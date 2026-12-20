import type { CredentialStorageMode } from '@/core/types';
import {
  decryptWithPassphrase,
  encryptWithPassphrase,
  type EncryptedPayload,
} from '@/core/utils/crypto';
import type { CredentialVaultAdapter, CredentialVaultStatus } from '@/platform/storage-types';

const VAULT_DB_NAME = 'ai2epub_credentials_vault_v1';
const VAULT_DB_VERSION = 1;
const SECRETS_STORE = 'secrets';
const META_STORE = 'meta';

interface StoredSecretRecord {
  ref: string;
  encrypted: boolean;
  plaintext?: string;
  ciphertext?: EncryptedPayload;
  updatedAt: string;
}

interface PassphraseVerifier {
  key: 'passphrase_verifier';
  enabled: boolean;
  verifierPayload?: EncryptedPayload;
}

const VERIFIER_SENTINEL = 'AI2EPUB_VAULT_VERIFIED_V1';

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Vault IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Vault IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('Vault IndexedDB transaction aborted'));
  });
}

export class WebCredentialVault implements CredentialVaultAdapter {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private sessionSecrets = new Map<string, string>();
  private unlockedPassphrase: string | null = null;
  private passphraseEnabled = false;

  async init(): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(META_STORE, 'readonly');
    const verifier = (await reqToPromise(
      tx.objectStore(META_STORE).get('passphrase_verifier'),
    )) as PassphraseVerifier | undefined;
    this.passphraseEnabled = Boolean(verifier?.enabled && verifier?.verifierPayload);
  }

  private getDb(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(VAULT_DB_NAME, VAULT_DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(SECRETS_STORE)) {
            db.createObjectStore(SECRETS_STORE, { keyPath: 'ref' });
          }
          if (!db.objectStoreNames.contains(META_STORE)) {
            db.createObjectStore(META_STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Failed to open credential vault DB'));
      });
    }
    return this.dbPromise;
  }

  async getStatus(): Promise<CredentialVaultStatus> {
    await this.init();
    const isLocked = this.passphraseEnabled && this.unlockedPassphrase === null;
    return {
      isHardwareBacked: false,
      passphraseEnabled: this.passphraseEnabled,
      isLocked,
      securitySummary: this.passphraseEnabled
        ? isLocked
          ? 'Browser AES-256-GCM Passphrase Vault (Locked)'
          : 'Browser AES-256-GCM Passphrase Vault (Unlocked)'
        : 'Browser Local IndexedDB (Not Hardware-Backed)',
      detailedDisclosure:
        'Browser storage cannot match hardware-backed Android Keystore isolation. API keys stay strictly on this device, are isolated from conversation exports, and are sent only to your chosen AI provider. Enable a Master Passphrase for AES-256-GCM encryption at rest, or mark sensitive keys as Session-only.',
    };
  }

  async setSecret(
    credentialRef: string,
    rawApiKey: string,
    mode: CredentialStorageMode,
  ): Promise<void> {
    const cleaned = rawApiKey.trim();
    if (!cleaned) {
      await this.deleteSecret(credentialRef);
      return;
    }

    if (mode === 'session_only') {
      this.sessionSecrets.set(credentialRef, cleaned);
      await this.removeFromIndexedDb(credentialRef);
      return;
    }

    this.sessionSecrets.delete(credentialRef);

    let record: StoredSecretRecord;
    if (this.passphraseEnabled) {
      if (!this.unlockedPassphrase) {
        throw new Error('Credential Vault is locked. Unlock it with your Master Passphrase first.');
      }
      const ciphertext = await encryptWithPassphrase(cleaned, this.unlockedPassphrase);
      record = {
        ref: credentialRef,
        encrypted: true,
        ciphertext,
        updatedAt: new Date().toISOString(),
      };
    } else {
      record = {
        ref: credentialRef,
        encrypted: false,
        plaintext: cleaned,
        updatedAt: new Date().toISOString(),
      };
    }

    const db = await this.getDb();
    const tx = db.transaction(SECRETS_STORE, 'readwrite');
    tx.objectStore(SECRETS_STORE).put(record);
    await txDone(tx);
  }

  async getSecret(credentialRef: string): Promise<string | null> {
    if (this.sessionSecrets.has(credentialRef)) {
      return this.sessionSecrets.get(credentialRef) ?? null;
    }

    const db = await this.getDb();
    const tx = db.transaction(SECRETS_STORE, 'readonly');
    const record = (await reqToPromise(
      tx.objectStore(SECRETS_STORE).get(credentialRef),
    )) as StoredSecretRecord | undefined;

    if (!record) return null;
    if (!record.encrypted) {
      return record.plaintext ?? null;
    }

    if (!this.unlockedPassphrase || !record.ciphertext) {
      return null;
    }

    try {
      return await decryptWithPassphrase(record.ciphertext, this.unlockedPassphrase);
    } catch {
      return null;
    }
  }

  async hasSecret(credentialRef: string): Promise<boolean> {
    if (this.sessionSecrets.has(credentialRef)) return true;
    const db = await this.getDb();
    const tx = db.transaction(SECRETS_STORE, 'readonly');
    const count = await reqToPromise(tx.objectStore(SECRETS_STORE).count(credentialRef));
    return count > 0;
  }

  async deleteSecret(credentialRef: string): Promise<void> {
    this.sessionSecrets.delete(credentialRef);
    await this.removeFromIndexedDb(credentialRef);
  }

  private async removeFromIndexedDb(credentialRef: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(SECRETS_STORE, 'readwrite');
    tx.objectStore(SECRETS_STORE).delete(credentialRef);
    await txDone(tx);
  }

  async enablePassphrase(passphrase: string): Promise<void> {
    if (passphrase.length < 6) {
      throw new Error('Master Passphrase must be at least 6 characters.');
    }
    const db = await this.getDb();
    const readTx = db.transaction(SECRETS_STORE, 'readonly');
    const allRecords = (await reqToPromise(
      readTx.objectStore(SECRETS_STORE).getAll(),
    )) as StoredSecretRecord[];

    const verifierPayload = await encryptWithPassphrase(VERIFIER_SENTINEL, passphrase);
    const reEncrypted: StoredSecretRecord[] = [];
    for (const rec of allRecords) {
      let plain: string | null = null;
      if (!rec.encrypted && rec.plaintext) {
        plain = rec.plaintext;
      } else if (rec.encrypted && rec.ciphertext && this.unlockedPassphrase) {
        plain = await decryptWithPassphrase(rec.ciphertext, this.unlockedPassphrase);
      }
      if (plain) {
        const ciphertext = await encryptWithPassphrase(plain, passphrase);
        reEncrypted.push({
          ref: rec.ref,
          encrypted: true,
          ciphertext,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const writeTx = db.transaction([META_STORE, SECRETS_STORE], 'readwrite');
    const metaStore = writeTx.objectStore(META_STORE);
    const secretStore = writeTx.objectStore(SECRETS_STORE);
    metaStore.put({
      key: 'passphrase_verifier',
      enabled: true,
      verifierPayload,
    } satisfies PassphraseVerifier);
    for (const rec of reEncrypted) {
      secretStore.put(rec);
    }
    await txDone(writeTx);

    this.passphraseEnabled = true;
    this.unlockedPassphrase = passphrase;
  }

  async unlockWithPassphrase(passphrase: string): Promise<boolean> {
    const db = await this.getDb();
    const tx = db.transaction(META_STORE, 'readonly');
    const verifier = (await reqToPromise(
      tx.objectStore(META_STORE).get('passphrase_verifier'),
    )) as PassphraseVerifier | undefined;

    if (!verifier?.enabled || !verifier.verifierPayload) {
      this.passphraseEnabled = false;
      this.unlockedPassphrase = null;
      return true;
    }

    try {
      const decrypted = await decryptWithPassphrase(verifier.verifierPayload, passphrase);
      if (decrypted === VERIFIER_SENTINEL) {
        this.unlockedPassphrase = passphrase;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  lock(): void {
    this.unlockedPassphrase = null;
  }

  async disablePassphrase(currentPassphrase: string): Promise<boolean> {
    const ok = await this.unlockWithPassphrase(currentPassphrase);
    if (!ok) return false;

    const db = await this.getDb();
    const readTx = db.transaction(SECRETS_STORE, 'readonly');
    const allRecords = (await reqToPromise(
      readTx.objectStore(SECRETS_STORE).getAll(),
    )) as StoredSecretRecord[];

    const decryptedRecords: StoredSecretRecord[] = [];
    for (const rec of allRecords) {
      let plain = rec.plaintext ?? null;
      if (rec.encrypted && rec.ciphertext) {
        plain = await decryptWithPassphrase(rec.ciphertext, currentPassphrase);
      }
      if (plain) {
        decryptedRecords.push({
          ref: rec.ref,
          encrypted: false,
          plaintext: plain,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const writeTx = db.transaction([META_STORE, SECRETS_STORE], 'readwrite');
    writeTx.objectStore(META_STORE).put({
      key: 'passphrase_verifier',
      enabled: false,
    } satisfies PassphraseVerifier);
    const secretStore = writeTx.objectStore(SECRETS_STORE);
    for (const rec of decryptedRecords) {
      secretStore.put(rec);
    }
    await txDone(writeTx);

    this.passphraseEnabled = false;
    this.unlockedPassphrase = null;
    return true;
  }
}
