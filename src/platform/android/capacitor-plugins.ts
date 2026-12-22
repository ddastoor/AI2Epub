import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type {
  AccountProfile,
  AppPreferences,
  ChatMessage,
  Conversation,
  ConversationQueryOptions,
  CredentialStorageMode,
  EpubEdition,
  ModelDefinition,
} from '@/core/types';
import { base64ToBytes, bytesToBase64 } from '@/core/utils/crypto';
import type {
  CredentialVaultAdapter,
  CredentialVaultStatus,
  DeliveryResult,
  DictationAvailability,
  DictationCallbacks,
  DictationState,
  EpubDeliveryAdapter,
  GoogleAuthAdapter,
  GoogleAuthSignInOptions,
  GoogleAuthTokenResult,
  PlatformStorageAdapter,
  StorageStats,
  TextToSpeechAdapter,
  TtsSpeakOptions,
  VoiceDictationAdapter,
} from '@/platform/storage-types';
import { buildEpubFilename } from '@/platform/web/web-delivery';

// Native Kotlin Capacitor plugin interfaces

interface SecureCredentialsNative {
  getStatus(): Promise<{
    isHardwareBacked: boolean;
    securitySummary: string;
    detailedDisclosure: string;
  }>;
  setSecret(options: { credentialRef: string; rawApiKey: string }): Promise<void>;
  getSecret(options: { credentialRef: string }): Promise<{ value: string | null }>;
  hasSecret(options: { credentialRef: string }): Promise<{ exists: boolean }>;
  deleteSecret(options: { credentialRef: string }): Promise<void>;
}

interface NativeDatabaseNative {
  init(): Promise<void>;
  listConversations(options: ConversationQueryOptions): Promise<{ items: Conversation[]; total: number }>;
  getConversation(options: { id: string }): Promise<{ item: Conversation | null }>;
  saveConversation(options: { conversation: Conversation }): Promise<void>;
  deleteConversation(options: { id: string }): Promise<void>;
  getMessages(options: { conversationId: string }): Promise<{ items: ChatMessage[] }>;
  saveMessage(options: { message: ChatMessage }): Promise<void>;
  deleteMessage(options: { conversationId: string; messageId: string }): Promise<void>;
  deleteMessagesAfter(options: { conversationId: string; afterSequenceIndex: number }): Promise<void>;
  listAccounts(): Promise<{ items: AccountProfile[] }>;
  saveAccount(options: { account: AccountProfile }): Promise<void>;
  deleteAccount(options: { accountId: string }): Promise<void>;
  listModels(): Promise<{ items: ModelDefinition[] }>;
  saveModels(options: { models: ModelDefinition[] }): Promise<void>;
  saveModel(options: { model: ModelDefinition }): Promise<void>;
  deleteModel(options: { compositeId: string }): Promise<void>;
  listEditions(options: { conversationId?: string }): Promise<{ items: EpubEdition[] }>;
  getEdition(options: { editionId: string }): Promise<{ item: EpubEdition | null }>;
  saveEdition(options: { edition: EpubEdition; epubBase64: string }): Promise<void>;
  updateEditionMetadata(options: { edition: EpubEdition }): Promise<void>;
  getEditionBinary(options: { binaryStorageKey: string }): Promise<{ epubBase64: string | null }>;
  deleteEdition(options: { editionId: string }): Promise<void>;
  getPreferences(): Promise<{ value: AppPreferences | null }>;
  savePreferences(options: { prefs: AppPreferences }): Promise<void>;
  getStorageStats(): Promise<StorageStats>;
}

interface EpubDeliveryNative {
  getInstalledReadersInfo(): Promise<{
    kindleInstalled: boolean;
    koboInstalled: boolean;
    epubHandlerCount: number;
  }>;
  sendToKindle(options: {
    binaryStorageKey: string;
    filename: string;
    title: string;
    epubBase64?: string;
  }): Promise<DeliveryResult>;
  openWithEreader(options: {
    binaryStorageKey: string;
    filename: string;
    title: string;
    epubBase64?: string;
  }): Promise<DeliveryResult>;
  shareEpub(options: {
    binaryStorageKey: string;
    filename: string;
    title: string;
    epubBase64?: string;
  }): Promise<DeliveryResult>;
  saveToDevice(options: {
    binaryStorageKey: string;
    filename: string;
    epubBase64?: string;
  }): Promise<DeliveryResult>;
}

interface VoiceDictationNative {
  checkAvailability(): Promise<DictationAvailability>;
  start(options?: { language?: string }): Promise<{ started: boolean; engine: string }>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  addListener(
    eventName: 'dictationPartial',
    listenerFunc: (data: { text: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'dictationFinal',
    listenerFunc: (data: { text: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'dictationState',
    listenerFunc: (data: { state: DictationState }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'dictationError',
    listenerFunc: (data: { code?: number; message: string }) => void,
  ): Promise<PluginListenerHandle>;
}

interface TextToSpeechNative {
  isSupported(): Promise<{ supported: boolean }>;
  speak(options: { text: string; rate?: number }): Promise<{ started: boolean }>;
  stop(): Promise<void>;
  addListener(
    eventName: 'ttsState',
    listenerFunc: (data: { state: 'speaking' | 'idle' }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'ttsError',
    listenerFunc: (data: { message: string }) => void,
  ): Promise<PluginListenerHandle>;
}

interface SharedIntentNative {
  consumePendingShare(): Promise<{ text: string | null; subject?: string | null }>;
  addListener(
    eventName: 'sharedTextReceived',
    listenerFunc: (data: { text: string; subject?: string }) => void,
  ): Promise<PluginListenerHandle>;
}

interface GoogleAuthNative {
  isAvailable(): Promise<{ playServicesAvailable: boolean; customTabsAvailable: boolean }>;
  authorize(options: {
    scopes?: string[];
    androidClientId?: string;
    forceAccountChooser?: boolean;
  }): Promise<{
    accessToken: string;
    expiresIn?: number;
    method: 'play_services' | 'custom_tabs_pkce';
  }>;
  signOut(options?: { accessToken?: string }): Promise<void>;
}

const SecureCredentials = registerPlugin<SecureCredentialsNative>('SecureCredentials');
const NativeDatabase = registerPlugin<NativeDatabaseNative>('NativeDatabase');
const EpubDelivery = registerPlugin<EpubDeliveryNative>('EpubDelivery');
const VoiceDictation = registerPlugin<VoiceDictationNative>('VoiceDictation');
const TextToSpeech = registerPlugin<TextToSpeechNative>('TextToSpeech');
const SharedIntent = registerPlugin<SharedIntentNative>('SharedIntent');
const GoogleAuth = registerPlugin<GoogleAuthNative>('GoogleAuth');

export async function consumeAndroidSharedIntent(): Promise<{ text: string; subject?: string } | null> {
  try {
    const res = await SharedIntent.consumePendingShare();
    if (res?.text && res.text.trim()) {
      return { text: res.text.trim(), subject: res.subject || undefined };
    }
    return null;
  } catch {
    return null;
  }
}

export async function subscribeAndroidSharedIntent(
  onShare: (payload: { text: string; subject?: string }) => void,
): Promise<() => void> {
  try {
    const handle = await SharedIntent.addListener('sharedTextReceived', (data) => {
      if (data?.text?.trim()) {
        onShare({ text: data.text.trim(), subject: data.subject });
      }
    });
    return () => {
      handle.remove().catch(() => {});
    };
  } catch {
    return () => {};
  }
}

export class AndroidKeystoreVault implements CredentialVaultAdapter {
  private sessionSecrets = new Map<string, string>();

  async init(): Promise<void> {
    // Keystore initializes lazily on native plugin side
  }

  async getStatus(): Promise<CredentialVaultStatus> {
    const nativeStatus = await SecureCredentials.getStatus();
    return {
      isHardwareBacked: nativeStatus.isHardwareBacked,
      passphraseEnabled: false,
      isLocked: false,
      securitySummary: nativeStatus.securitySummary,
      detailedDisclosure: nativeStatus.detailedDisclosure,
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
      await SecureCredentials.deleteSecret({ credentialRef });
      return;
    }
    this.sessionSecrets.delete(credentialRef);
    await SecureCredentials.setSecret({ credentialRef, rawApiKey: cleaned });
  }

  async getSecret(credentialRef: string): Promise<string | null> {
    if (this.sessionSecrets.has(credentialRef)) {
      return this.sessionSecrets.get(credentialRef) ?? null;
    }
    const res = await SecureCredentials.getSecret({ credentialRef });
    return res.value ?? null;
  }

  async hasSecret(credentialRef: string): Promise<boolean> {
    if (this.sessionSecrets.has(credentialRef)) return true;
    const res = await SecureCredentials.hasSecret({ credentialRef });
    return res.exists;
  }

  async deleteSecret(credentialRef: string): Promise<void> {
    this.sessionSecrets.delete(credentialRef);
    await SecureCredentials.deleteSecret({ credentialRef });
  }

  async enablePassphrase(_passphrase: string): Promise<void> {
    // Hardware-backed Android Keystore handles encryption transparently
  }

  async unlockWithPassphrase(_passphrase: string): Promise<boolean> {
    return true;
  }

  lock(): void {
    // Handled by Android device lock screen / Keystore
  }

  async disablePassphrase(_currentPassphrase: string): Promise<boolean> {
    return true;
  }
}

export class AndroidSqliteStorage implements PlatformStorageAdapter {
  readonly platform = 'android' as const;
  readonly backendName = 'Android SQLite (WAL + FTS5) + App File Storage';

  async init(): Promise<void> {
    await NativeDatabase.init();
  }

  async listConversations(
    options: ConversationQueryOptions = {},
  ): Promise<{ items: Conversation[]; total: number }> {
    return NativeDatabase.listConversations(options);
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const res = await NativeDatabase.getConversation({ id });
    return res.item;
  }

  async saveConversation(conversation: Conversation): Promise<void> {
    await NativeDatabase.saveConversation({ conversation });
  }

  async deleteConversation(id: string): Promise<void> {
    await NativeDatabase.deleteConversation({ id });
  }

  async getMessages(conversationId: string): Promise<ChatMessage[]> {
    const res = await NativeDatabase.getMessages({ conversationId });
    return res.items;
  }

  async saveMessage(message: ChatMessage): Promise<void> {
    await NativeDatabase.saveMessage({ message });
  }

  async deleteMessage(conversationId: string, messageId: string): Promise<void> {
    await NativeDatabase.deleteMessage({ conversationId, messageId });
  }

  async deleteMessagesAfter(conversationId: string, afterSequenceIndex: number): Promise<void> {
    await NativeDatabase.deleteMessagesAfter({ conversationId, afterSequenceIndex });
  }

  async listAccounts(): Promise<AccountProfile[]> {
    const res = await NativeDatabase.listAccounts();
    return res.items;
  }

  async saveAccount(account: AccountProfile): Promise<void> {
    await NativeDatabase.saveAccount({ account });
  }

  async deleteAccount(accountId: string): Promise<void> {
    await NativeDatabase.deleteAccount({ accountId });
  }

  async listModels(): Promise<ModelDefinition[]> {
    const res = await NativeDatabase.listModels();
    return res.items;
  }

  async saveModels(models: ModelDefinition[]): Promise<void> {
    await NativeDatabase.saveModels({ models });
  }

  async saveModel(model: ModelDefinition): Promise<void> {
    await NativeDatabase.saveModel({ model });
  }

  async deleteModel(compositeId: string): Promise<void> {
    await NativeDatabase.deleteModel({ compositeId });
  }

  async listEditions(conversationId?: string): Promise<EpubEdition[]> {
    const res = await NativeDatabase.listEditions({ conversationId });
    return res.items;
  }

  async getEdition(editionId: string): Promise<EpubEdition | null> {
    const res = await NativeDatabase.getEdition({ editionId });
    return res.item;
  }

  async saveEdition(edition: EpubEdition, epubBytes: Uint8Array): Promise<void> {
    await NativeDatabase.saveEdition({
      edition,
      epubBase64: bytesToBase64(epubBytes),
    });
  }

  async updateEditionMetadata(edition: EpubEdition): Promise<void> {
    await NativeDatabase.updateEditionMetadata({ edition });
  }

  async getEditionBinary(binaryStorageKey: string): Promise<Uint8Array | null> {
    const res = await NativeDatabase.getEditionBinary({ binaryStorageKey });
    if (!res.epubBase64) return null;
    return base64ToBytes(res.epubBase64);
  }

  async deleteEdition(editionId: string): Promise<void> {
    await NativeDatabase.deleteEdition({ editionId });
  }

  async getPreferences(): Promise<AppPreferences | null> {
    const res = await NativeDatabase.getPreferences();
    return res.value;
  }

  async savePreferences(prefs: AppPreferences): Promise<void> {
    await NativeDatabase.savePreferences({ prefs });
  }

  async getStorageStats(): Promise<StorageStats> {
    return NativeDatabase.getStorageStats();
  }
}

export class AndroidEpubDelivery implements EpubDeliveryAdapter {
  readonly platform = 'android' as const;

  async getInstalledReadersInfo(): Promise<{
    kindleInstalled: boolean;
    koboInstalled: boolean;
    epubHandlerCount: number;
  }> {
    return EpubDelivery.getInstalledReadersInfo();
  }

  async downloadOrSaveToDevice(
    edition: EpubEdition,
    epubBytes: Uint8Array,
  ): Promise<DeliveryResult> {
    return EpubDelivery.saveToDevice({
      binaryStorageKey: edition.binaryStorageKey,
      filename: buildEpubFilename(edition),
      epubBase64: bytesToBase64(epubBytes),
    });
  }

  async sendToKindle(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult> {
    return EpubDelivery.sendToKindle({
      binaryStorageKey: edition.binaryStorageKey,
      filename: buildEpubFilename(edition),
      title: edition.bookTitle,
      epubBase64: bytesToBase64(epubBytes),
    });
  }

  async openWithEreader(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult> {
    return EpubDelivery.openWithEreader({
      binaryStorageKey: edition.binaryStorageKey,
      filename: buildEpubFilename(edition),
      title: edition.bookTitle,
      epubBase64: bytesToBase64(epubBytes),
    });
  }

  async shareEpub(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult> {
    return EpubDelivery.shareEpub({
      binaryStorageKey: edition.binaryStorageKey,
      filename: buildEpubFilename(edition),
      title: edition.bookTitle,
      epubBase64: bytesToBase64(epubBytes),
    });
  }
}

export class AndroidVoiceDictation implements VoiceDictationAdapter {
  readonly platform = 'android' as const;
  private listenerHandles: PluginListenerHandle[] = [];

  private async clearListeners(): Promise<void> {
    const old = this.listenerHandles;
    this.listenerHandles = [];
    for (const handle of old) {
      try {
        await handle.remove();
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async checkAvailability(): Promise<DictationAvailability> {
    return VoiceDictation.checkAvailability();
  }

  async start(
    callbacks: DictationCallbacks,
    options?: { language?: string },
  ): Promise<void> {
    await this.clearListeners();

    const handles = await Promise.all([
      VoiceDictation.addListener('dictationPartial', ({ text }) => {
        callbacks.onPartial(text || '');
      }),
      VoiceDictation.addListener('dictationFinal', ({ text }) => {
        if (text) callbacks.onFinal(text);
      }),
      VoiceDictation.addListener('dictationState', ({ state }) => {
        callbacks.onStateChange(state || 'idle');
      }),
      VoiceDictation.addListener('dictationError', ({ message }) => {
        if (message) callbacks.onError(message);
      }),
    ]);
    this.listenerHandles = handles;

    try {
      await VoiceDictation.start({
        language:
          options?.language ||
          (typeof navigator !== 'undefined' && navigator.language) ||
          'en-US',
      });
    } catch (err) {
      callbacks.onStateChange('idle');
      callbacks.onError(
        err instanceof Error ? err.message : 'Unable to start Android voice dictation.',
      );
    }
  }

  async stop(): Promise<void> {
    await VoiceDictation.stop();
  }

  async cancel(): Promise<void> {
    await VoiceDictation.cancel();
    await this.clearListeners();
  }
}

export class AndroidTextToSpeech implements TextToSpeechAdapter {
  readonly platform = 'android' as const;
  private listenerHandles: PluginListenerHandle[] = [];

  private async clearListeners(): Promise<void> {
    const old = this.listenerHandles;
    this.listenerHandles = [];
    for (const handle of old) {
      try {
        await handle.remove();
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async isSupported(): Promise<boolean> {
    try {
      const res = await TextToSpeech.isSupported();
      return Boolean(res.supported);
    } catch {
      return false;
    }
  }

  async speak(text: string, options: TtsSpeakOptions = {}): Promise<void> {
    await this.clearListeners();
    const handles = await Promise.all([
      TextToSpeech.addListener('ttsState', ({ state }) => {
        if (state === 'idle') {
          options.onDone?.();
        }
      }),
      TextToSpeech.addListener('ttsError', ({ message }) => {
        if (message) options.onError?.(message);
      }),
    ]);
    this.listenerHandles = handles;

    try {
      await TextToSpeech.speak({
        text,
        rate: options.rate ?? 1.0,
      });
    } catch (err) {
      options.onError?.(
        err instanceof Error ? err.message : 'Unable to start Android Text-to-Speech.',
      );
    }
  }

  async stop(): Promise<void> {
    try {
      await TextToSpeech.stop();
    } finally {
      await this.clearListeners();
    }
  }
}

export class AndroidGoogleAuth implements GoogleAuthAdapter {
  readonly platform = 'android' as const;

  async signIn(options: GoogleAuthSignInOptions): Promise<GoogleAuthTokenResult> {
    const res = await GoogleAuth.authorize({
      scopes: options.scopes,
      androidClientId: options.androidClientId,
      forceAccountChooser: options.forceAccountChooser,
    });
    const expiresInSec = Number(res.expiresIn) || 3500;
    return {
      accessToken: res.accessToken,
      expiresAt: Date.now() + expiresInSec * 1000,
      method: res.method || 'play_services',
    };
  }

  async signOut(accessToken?: string): Promise<void> {
    await GoogleAuth.signOut({ accessToken });
  }
}
