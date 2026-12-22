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

export interface StorageStats {
  platform: 'web' | 'android';
  backendName: string;
  conversationCount: number;
  messageCount: number;
  editionCount: number;
  estimatedBytesUsed?: number;
  quotaBytes?: number;
}

export interface PlatformStorageAdapter {
  readonly platform: 'web' | 'android';
  readonly backendName: string;
  init(): Promise<void>;

  // Conversations
  listConversations(options?: ConversationQueryOptions): Promise<{ items: Conversation[]; total: number }>;
  getConversation(id: string): Promise<Conversation | null>;
  saveConversation(conversation: Conversation): Promise<void>;
  deleteConversation(id: string): Promise<void>;

  // Messages
  getMessages(conversationId: string): Promise<ChatMessage[]>;
  saveMessage(message: ChatMessage): Promise<void>;
  deleteMessage(conversationId: string, messageId: string): Promise<void>;
  deleteMessagesAfter(conversationId: string, afterSequenceIndex: number): Promise<void>;

  // Accounts (metadata only; secrets live exclusively in CredentialVaultAdapter)
  listAccounts(): Promise<AccountProfile[]>;
  saveAccount(account: AccountProfile): Promise<void>;
  deleteAccount(accountId: string): Promise<void>;

  // Models & Capability Overrides
  listModels(): Promise<ModelDefinition[]>;
  saveModels(models: ModelDefinition[]): Promise<void>;
  saveModel(model: ModelDefinition): Promise<void>;
  deleteModel(compositeId: string): Promise<void>;

  // EPUB Editions & Immutable Binary Snapshots
  listEditions(conversationId?: string): Promise<EpubEdition[]>;
  getEdition(editionId: string): Promise<EpubEdition | null>;
  saveEdition(edition: EpubEdition, epubBytes: Uint8Array): Promise<void>;
  updateEditionMetadata(edition: EpubEdition): Promise<void>;
  getEditionBinary(binaryStorageKey: string): Promise<Uint8Array | null>;
  deleteEdition(editionId: string): Promise<void>;

  // Preferences
  getPreferences(): Promise<AppPreferences | null>;
  savePreferences(prefs: AppPreferences): Promise<void>;

  // Diagnostics
  getStorageStats(): Promise<StorageStats>;
}

export interface CredentialVaultStatus {
  isHardwareBacked: boolean;
  passphraseEnabled: boolean;
  isLocked: boolean;
  securitySummary: string;
  detailedDisclosure: string;
}

export interface CredentialVaultAdapter {
  init(): Promise<void>;
  getStatus(): Promise<CredentialVaultStatus>;
  setSecret(credentialRef: string, rawApiKey: string, mode: CredentialStorageMode): Promise<void>;
  getSecret(credentialRef: string): Promise<string | null>;
  deleteSecret(credentialRef: string): Promise<void>;
  hasSecret(credentialRef: string): Promise<boolean>;
  enablePassphrase(passphrase: string): Promise<void>;
  unlockWithPassphrase(passphrase: string): Promise<boolean>;
  lock(): void;
  disablePassphrase(currentPassphrase: string): Promise<boolean>;
}

export interface DeliveryResult {
  success: boolean;
  action: 'download' | 'save_to_device' | 'send_to_kindle' | 'open_with_ereader' | 'share_epub';
  message: string;
  usedFallback?: boolean;
  targetApp?: string;
}

export interface EpubDeliveryAdapter {
  readonly platform: 'web' | 'android';
  downloadOrSaveToDevice(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult>;
  sendToKindle(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult>;
  openWithEreader(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult>;
  shareEpub(edition: EpubEdition, epubBytes: Uint8Array): Promise<DeliveryResult>;
  getInstalledReadersInfo?(): Promise<{
    kindleInstalled: boolean;
    koboInstalled: boolean;
    epubHandlerCount: number;
  }>;
}

export type DictationState = 'idle' | 'listening' | 'processing';

export interface DictationAvailability {
  available: boolean;
  engine: 'web_speech_api' | 'android_speech_recognizer' | 'android_intent_fallback' | 'unsupported';
  hasPermission?: boolean;
  reason?: string;
}

export interface DictationCallbacks {
  onPartial: (interimText: string) => void;
  onFinal: (finalText: string) => void;
  onStateChange: (state: DictationState) => void;
  onError: (message: string) => void;
}

export interface VoiceDictationAdapter {
  readonly platform: 'web' | 'android';
  checkAvailability(): Promise<DictationAvailability>;
  start(callbacks: DictationCallbacks, options?: { language?: string }): Promise<void>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
}

export interface TtsSpeakOptions {
  rate?: number;
  language?: string;
  onDone?: () => void;
  onError?: (message: string) => void;
}

export interface TextToSpeechAdapter {
  readonly platform: 'web' | 'android';
  isSupported(): Promise<boolean>;
  speak(text: string, options?: TtsSpeakOptions): Promise<void>;
  stop(): Promise<void>;
}

export interface GoogleAuthSignInOptions {
  webClientId?: string;
  androidClientId?: string;
  scopes?: string[];
  forceAccountChooser?: boolean;
}

export interface GoogleAuthTokenResult {
  accessToken: string;
  expiresAt: number;
  method: 'web_gis' | 'play_services' | 'custom_tabs_pkce';
}

export interface GoogleAuthAdapter {
  readonly platform: 'web' | 'android';
  signIn(options: GoogleAuthSignInOptions): Promise<GoogleAuthTokenResult>;
  signOut(accessToken?: string): Promise<void>;
}
