import type {
  AccountProfile,
  AppPreferences,
  ChatMessage,
  Conversation,
  ConversationQueryOptions,
  EpubEdition,
  ModelDefinition,
} from '@/core/types';
import type { PlatformStorageAdapter, StorageStats } from '@/platform/storage-types';

const DB_NAME = 'ai2epub_storage_v1';
const DB_VERSION = 1;

const STORES = {
  conversations: 'conversations',
  messages: 'messages',
  accounts: 'accounts',
  models: 'models',
  editions: 'editions',
  editionBinaries: 'edition_binaries',
  preferences: 'preferences',
} as const;

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class WebIndexedDbStorage implements PlatformStorageAdapter {
  readonly platform = 'web' as const;
  readonly backendName = 'Browser IndexedDB (Local-First)';
  private dbPromise: Promise<IDBDatabase> | null = null;

  async init(): Promise<void> {
    await this.getDb();
  }

  private getDb(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORES.conversations)) {
            const convStore = db.createObjectStore(STORES.conversations, { keyPath: 'id' });
            convStore.createIndex('updatedAt', 'updatedAt', { unique: false });
            convStore.createIndex('folderTag', 'folderTag', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.messages)) {
            const msgStore = db.createObjectStore(STORES.messages, { keyPath: 'id' });
            msgStore.createIndex('conversationId', 'conversationId', { unique: false });
            msgStore.createIndex('convSeq', ['conversationId', 'sequenceIndex'], { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.accounts)) {
            const accStore = db.createObjectStore(STORES.accounts, { keyPath: 'id' });
            accStore.createIndex('providerId', 'providerId', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.models)) {
            const modStore = db.createObjectStore(STORES.models, { keyPath: 'compositeId' });
            modStore.createIndex('providerId', 'providerId', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.editions)) {
            const edStore = db.createObjectStore(STORES.editions, { keyPath: 'id' });
            edStore.createIndex('conversationId', 'conversationId', { unique: false });
            edStore.createIndex('createdAt', 'createdAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.editionBinaries)) {
            db.createObjectStore(STORES.editionBinaries, { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains(STORES.preferences)) {
            db.createObjectStore(STORES.preferences, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
      });
    }
    return this.dbPromise;
  }

  async listConversations(
    options: ConversationQueryOptions = {},
  ): Promise<{ items: Conversation[]; total: number }> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.conversations, STORES.messages], 'readonly');
    const convStore = tx.objectStore(STORES.conversations);
    const allConvs = (await reqToPromise(convStore.getAll())) as Conversation[];

    allConvs.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

    let filtered = allConvs;
    if (options.folderTag) {
      filtered = filtered.filter((c) => c.folderTag === options.folderTag);
    }

    const search = options.search?.trim().toLowerCase();
    if (search) {
      const titleMatches = new Set<string>();
      const nonTitleMatches: Conversation[] = [];
      for (const c of filtered) {
        if (
          c.title.toLowerCase().includes(search) ||
          (c.folderTag && c.folderTag.toLowerCase().includes(search)) ||
          (c.lastMessagePreview && c.lastMessagePreview.toLowerCase().includes(search))
        ) {
          titleMatches.add(c.id);
        } else {
          nonTitleMatches.push(c);
        }
      }

      if (nonTitleMatches.length > 0) {
        const msgStore = tx.objectStore(STORES.messages);
        const msgIndex = msgStore.index('conversationId');
        const matchedByBody = new Set<string>();
        await Promise.all(
          nonTitleMatches.map(async (conv) => {
            const msgs = (await reqToPromise(msgIndex.getAll(conv.id))) as ChatMessage[];
            if (msgs.some((m) => m.rawMarkdown.toLowerCase().includes(search))) {
              matchedByBody.add(conv.id);
            }
          }),
        );
        filtered = filtered.filter((c) => titleMatches.has(c.id) || matchedByBody.has(c.id));
      } else {
        filtered = filtered.filter((c) => titleMatches.has(c.id));
      }
    }

    const total = filtered.length;
    const offset = options.offset ?? 0;
    const limit = options.limit ?? filtered.length;
    return {
      items: filtered.slice(offset, offset + limit),
      total,
    };
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.conversations, 'readonly');
    const result = await reqToPromise(tx.objectStore(STORES.conversations).get(id));
    return (result as Conversation | undefined) ?? null;
  }

  async saveConversation(conversation: Conversation): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.conversations, 'readwrite');
    tx.objectStore(STORES.conversations).put(conversation);
    await txDone(tx);
  }

  async deleteConversation(id: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.conversations, STORES.messages], 'readwrite');
    tx.objectStore(STORES.conversations).delete(id);
    const msgStore = tx.objectStore(STORES.messages);
    const index = msgStore.index('conversationId');
    const keys = await reqToPromise(index.getAllKeys(id));
    for (const key of keys) {
      msgStore.delete(key);
    }
    // Note: EPUB editions are independent snapshots and are intentionally NOT deleted
    // when a conversation is removed or updated unless explicitly deleted by the user.
    await txDone(tx);
  }

  async getMessages(conversationId: string): Promise<ChatMessage[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.messages, 'readonly');
    const index = tx.objectStore(STORES.messages).index('conversationId');
    const messages = (await reqToPromise(index.getAll(conversationId))) as ChatMessage[];
    messages.sort((a, b) => a.sequenceIndex - b.sequenceIndex || a.createdAt.localeCompare(b.createdAt));
    return messages;
  }

  async saveMessage(message: ChatMessage): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.messages, 'readwrite');
    tx.objectStore(STORES.messages).put(message);
    await txDone(tx);
  }

  async deleteMessage(_conversationId: string, messageId: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.messages, 'readwrite');
    tx.objectStore(STORES.messages).delete(messageId);
    await txDone(tx);
  }

  async deleteMessagesAfter(conversationId: string, afterSequenceIndex: number): Promise<void> {
    const messages = await this.getMessages(conversationId);
    const toDelete = messages.filter((m) => m.sequenceIndex > afterSequenceIndex);
    if (toDelete.length === 0) return;
    const db = await this.getDb();
    const tx = db.transaction(STORES.messages, 'readwrite');
    const store = tx.objectStore(STORES.messages);
    for (const msg of toDelete) {
      store.delete(msg.id);
    }
    await txDone(tx);
  }

  async listAccounts(): Promise<AccountProfile[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.accounts, 'readonly');
    const all = (await reqToPromise(tx.objectStore(STORES.accounts).getAll())) as AccountProfile[];
    all.sort((a, b) => a.providerId.localeCompare(b.providerId) || a.label.localeCompare(b.label));
    return all;
  }

  async saveAccount(account: AccountProfile): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.accounts, 'readwrite');
    tx.objectStore(STORES.accounts).put(account);
    await txDone(tx);
  }

  async deleteAccount(accountId: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.accounts, 'readwrite');
    tx.objectStore(STORES.accounts).delete(accountId);
    await txDone(tx);
  }

  async listModels(): Promise<ModelDefinition[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.models, 'readonly');
    return (await reqToPromise(tx.objectStore(STORES.models).getAll())) as ModelDefinition[];
  }

  async saveModels(models: ModelDefinition[]): Promise<void> {
    if (models.length === 0) return;
    const db = await this.getDb();
    const tx = db.transaction(STORES.models, 'readwrite');
    const store = tx.objectStore(STORES.models);
    for (const model of models) {
      store.put(model);
    }
    await txDone(tx);
  }

  async saveModel(model: ModelDefinition): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.models, 'readwrite');
    tx.objectStore(STORES.models).put(model);
    await txDone(tx);
  }

  async deleteModel(compositeId: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.models, 'readwrite');
    tx.objectStore(STORES.models).delete(compositeId);
    await txDone(tx);
  }

  async listEditions(conversationId?: string): Promise<EpubEdition[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.editions, 'readonly');
    const store = tx.objectStore(STORES.editions);
    const items = conversationId
      ? ((await reqToPromise(store.index('conversationId').getAll(conversationId))) as EpubEdition[])
      : ((await reqToPromise(store.getAll())) as EpubEdition[]);
    items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return items;
  }

  async getEdition(editionId: string): Promise<EpubEdition | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.editions, 'readonly');
    const result = await reqToPromise(tx.objectStore(STORES.editions).get(editionId));
    return (result as EpubEdition | undefined) ?? null;
  }

  async saveEdition(edition: EpubEdition, epubBytes: Uint8Array): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.editions, STORES.editionBinaries], 'readwrite');
    tx.objectStore(STORES.editions).put(edition);
    const copy = new Uint8Array(epubBytes.byteLength);
    copy.set(epubBytes);
    tx.objectStore(STORES.editionBinaries).put({
      key: edition.binaryStorageKey,
      bytes: copy.buffer,
    });
    await txDone(tx);
  }

  async updateEditionMetadata(edition: EpubEdition): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.editions, 'readwrite');
    tx.objectStore(STORES.editions).put(edition);
    await txDone(tx);
  }

  async getEditionBinary(binaryStorageKey: string): Promise<Uint8Array | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.editionBinaries, 'readonly');
    const record = (await reqToPromise(
      tx.objectStore(STORES.editionBinaries).get(binaryStorageKey),
    )) as { key: string; bytes: ArrayBuffer | Uint8Array } | undefined;
    if (!record) return null;
    if (record.bytes instanceof Uint8Array) {
      return new Uint8Array(record.bytes);
    }
    return new Uint8Array(record.bytes);
  }

  async deleteEdition(editionId: string): Promise<void> {
    const edition = await this.getEdition(editionId);
    const db = await this.getDb();
    const tx = db.transaction([STORES.editions, STORES.editionBinaries], 'readwrite');
    tx.objectStore(STORES.editions).delete(editionId);
    if (edition) {
      tx.objectStore(STORES.editionBinaries).delete(edition.binaryStorageKey);
    }
    await txDone(tx);
  }

  async getPreferences(): Promise<AppPreferences | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.preferences, 'readonly');
    const record = (await reqToPromise(tx.objectStore(STORES.preferences).get('app_preferences'))) as
      | { key: string; value: AppPreferences }
      | undefined;
    return record?.value ?? null;
  }

  async savePreferences(prefs: AppPreferences): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.preferences, 'readwrite');
    tx.objectStore(STORES.preferences).put({ key: 'app_preferences', value: prefs });
    await txDone(tx);
  }

  async getStorageStats(): Promise<StorageStats> {
    const db = await this.getDb();
    const tx = db.transaction(
      [STORES.conversations, STORES.messages, STORES.editions],
      'readonly',
    );
    const [conversationCount, messageCount, editionCount] = await Promise.all([
      reqToPromise(tx.objectStore(STORES.conversations).count()),
      reqToPromise(tx.objectStore(STORES.messages).count()),
      reqToPromise(tx.objectStore(STORES.editions).count()),
    ]);

    let estimatedBytesUsed: number | undefined;
    let quotaBytes: number | undefined;
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        estimatedBytesUsed = est.usage;
        quotaBytes = est.quota;
      } catch {
        // StorageManager estimation unavailable in some contexts
      }
    }

    return {
      platform: this.platform,
      backendName: this.backendName,
      conversationCount,
      messageCount,
      editionCount,
      estimatedBytesUsed,
      quotaBytes,
    };
  }
}
