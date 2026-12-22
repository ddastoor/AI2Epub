export type ProviderId = 'gemini' | 'claude' | 'openai' | 'openrouter';

export type CredentialStorageMode = 'persistent' | 'encrypted_vault' | 'session_only';

export type AccountHealthStatus =
  | 'untested'
  | 'valid'
  | 'invalid'
  | 'rate_limited'
  | 'network_error';

export interface ProviderMetadata {
  id: ProviderId;
  name: string;
  shortName: string;
  defaultBaseUrl: string;
  apiKeyPlaceholder: string;
  docsUrl: string;
  supportsLiveModelDiscovery: boolean;
  browserCorsNote: string;
}

export interface AccountProfile {
  id: string;
  providerId: ProviderId;
  label: string;
  customBaseUrl?: string;
  storageMode: CredentialStorageMode;
  credentialRef: string;
  /** Masked preview such as "sk-...8f2a" — never the raw API key */
  keyPreview: string;
  isDefaultForProvider: boolean;
  lastValidatedAt?: string;
  lastHealthStatus: AccountHealthStatus;
  lastHealthMessage?: string;
  /** Exact chat-compatible model IDs returned by live /models discovery for this specific key */
  discoveredModelIds?: string[];
  /** Full raw model names returned by the provider list endpoint (e.g. "models/gemini-2.5-flash") */
  discoveredRawModelNames?: string[];
  /** Model IDs confirmed retired/unavailable/blocked (404) for this specific API key */
  unavailableModelIds?: string[];
  /** ISO timestamp when live model discovery last succeeded for this key */
  lastModelsSyncedAt?: string;
  /** Live credit balance snapshot fetched from provider API (natively supported by OpenRouter) */
  liveCreditsInfo?: {
    limitUsd: number | null;
    remainingUsd: number | null;
    usageUsd: number;
    usageDailyUsd?: number;
    isFreeTier?: boolean;
    fetchedAt: string;
  };
  /** Optional user-entered starting credit/budget in USD for local tracking */
  userBudgetLimitUsd?: number;
  /** Cumulative local usage counters tracked across queries made with this key */
  localUsageStats?: {
    totalRequests: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalReasoningTokens: number;
    totalEstimatedCostUsd: number;
    lastQueryInputTokens?: number;
    lastQueryOutputTokens?: number;
    lastQueryReasoningTokens?: number;
    lastQueryCostUsd?: number;
    lastQueryIsExactCost?: boolean;
    lastQueryAt?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface DiscreteLevelOption {
  value: string;
  label: string;
  description?: string;
}

export interface TokenBudgetPreset {
  value: number;
  label: string;
  description?: string;
}

export type ThinkingCapability =
  | {
      kind: 'unsupported';
      reason: string;
    }
  | {
      kind: 'discrete_levels';
      label: string;
      parameterType:
        | 'gemini_thinking_level'
        | 'openai_reasoning_effort'
        | 'openrouter_reasoning_effort';
      options: DiscreteLevelOption[];
      defaultValue: string;
      allowOff?: boolean;
    }
  | {
      kind: 'token_budget';
      label: string;
      parameterType:
        | 'gemini_thinking_budget'
        | 'claude_budget_tokens'
        | 'openrouter_max_tokens';
      allowOff: boolean;
      allowAuto: boolean;
      minTokens: number;
      maxTokens: number;
      presets: TokenBudgetPreset[];
      defaultMode: 'off' | 'auto' | 'budget';
      defaultBudgetTokens: number;
    }
  | {
      kind: 'adaptive_effort';
      label: string;
      parameterType: 'claude_adaptive_effort';
      allowOff: boolean;
      effortOptions: DiscreteLevelOption[];
      defaultEnabled: boolean;
      defaultEffort: string;
    };

export type ThinkingSelection =
  | {
      kind: 'unsupported';
    }
  | {
      kind: 'discrete_levels';
      level: string;
      label: string;
    }
  | {
      kind: 'token_budget';
      mode: 'off' | 'auto' | 'budget';
      budgetTokens?: number;
      label: string;
    }
  | {
      kind: 'adaptive_effort';
      enabled: boolean;
      effort?: string;
      label: string;
    };

export interface ModelDefinition {
  /** Composite key: `${providerId}::${modelId}` */
  compositeId: string;
  providerId: ProviderId;
  modelId: string;
  displayName: string;
  contextWindow: number;
  maxOutputTokens: number;
  supportsStreaming: boolean;
  supportsTools: boolean;
  supportsVision: boolean;
  source: 'builtin' | 'discovered' | 'manual';
  thinkingCapability: ThinkingCapability;
  userCapabilityOverride?: ThinkingCapability;
  description?: string;
  updatedAt: string;
}

export interface ContextStrategyState {
  mode: 'full' | 'sliding_window' | 'summary_checkpoint';
  slidingWindowKeepCount?: number;
  summaryText?: string;
  summarizedUpToSequence?: number;
  updatedAt?: string;
}

export interface MessageUsageMetadata {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  /** Exact USD cost when returned directly by the provider (e.g., OpenRouter) */
  exactCostUsd?: number;
  /** Transparent estimated USD cost computed from published token rates */
  estimatedCostUsd?: number;
}

export type MessageStatus = 'streaming' | 'complete' | 'interrupted' | 'error';

export interface ChatAttachment {
  id: string;
  kind: 'image' | 'text_file' | 'pdf_text';
  name: string;
  mimeType: string;
  /** Data URL (`data:image/...;base64,...`) for image attachments */
  dataUrl?: string;
  /** Extracted UTF-8 text content for text/code/markdown/PDF files */
  extractedText?: string;
  sizeBytes: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  sequenceIndex: number;
  role: 'user' | 'assistant' | 'system';
  /** Complete original unmodified Markdown/text content */
  rawMarkdown: string;
  /** Optional local multimodal/file attachments associated with this message */
  attachments?: ChatAttachment[];
  /** Optional provider-returned public reasoning summary (never claimed to be full private CoT) */
  reasoningSummary?: string;
  providerId?: ProviderId;
  accountProfileId?: string;
  accountLabelSnapshot?: string;
  modelId?: string;
  modelDisplayNameSnapshot?: string;
  /** Immutable snapshot of thinking configuration used for this turn */
  thinkingConfigUsed?: ThinkingSelection;
  /** Exact provider-specific reasoning payload fragment sent for audit/debugging */
  apiParameterSnapshot?: Record<string, unknown>;
  usageMetadata?: MessageUsageMetadata;
  status: MessageStatus;
  errorDetails?: string;
  /** Classified error code for tailored recovery UI (e.g., model_unavailable, out_of_credits, rate_limit) */
  errorCode?: string;
  /** Optional replacement model ID suggested when a provider returns a 404/quota error */
  suggestedReplacementModelId?: string;
  /** Optional backup API key profile ID suggested on quota/out-of-credits errors */
  suggestedBackupAccountId?: string;
  /** Whether the user starred/bookmarked this message for quick reference or highlights export */
  isStarred?: boolean;
  /** Transparent badge explaining when opt-in Auto-Failover switched keys or models */
  failoverNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  folderTag?: string;
  /** Pinned conversations stay at the top of Recent Chats and Archive */
  isPinned?: boolean;
  /** Selected system prompt persona ID (e.g. 'balanced', 'book_author', 'socratic_tutor') */
  personaId?: string;
  systemPrompt?: string;
  activeProviderId: ProviderId;
  activeAccountId?: string;
  activeModelId: string;
  activeThinkingSelection?: ThinkingSelection;
  contextStrategyState?: ContextStrategyState;
  messageCount: number;
  lastMessagePreview?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationQueryOptions {
  search?: string;
  folderTag?: string;
  offset?: number;
  limit?: number;
}

export type EpubChapterMode = 'continuous' | 'qa_chapters' | 'auto_logical';

export type EpubCoverTemplate =
  | 'editorial_classic'
  | 'midnight_slate'
  | 'warm_linen'
  | 'botanical_ink'
  | 'custom_image';

export interface ChapterBreakSpec {
  /** Zero-based index into logical user/assistant message turns */
  startMessageIndex: number;
  title: string;
}

export interface EpubExportSettings {
  editionName: string;
  editionDescription?: string;
  bookTitle: string;
  subtitle?: string;
  author: string;
  language: string;
  chapterMode: EpubChapterMode;
  customChapterBreaks?: ChapterBreakSpec[];
  includeUserQuestions: boolean;
  includeTimestamps: boolean;
  includeProviderMetadata: boolean;
  includeReasoningSummaries: boolean;
  includeToc: boolean;
  fontSizeScale: number;
  fontFamily: 'reader_default' | 'serif' | 'sans-serif';
  lineHeight: number;
  coverTemplate: EpubCoverTemplate;
  customCoverDataUrl?: string;
  showChapterNumbers: boolean;
  /** Optional explicit subset of message IDs to include (non-destructive turn curation) */
  includedMessageIds?: string[];
  /** Export only starred highlights (and paired prompts when includeUserQuestions is true) */
  starredOnly?: boolean;
  /** Skip errored/empty assistant turns in the compiled ebook only */
  skipErroredTurns?: boolean;
  /** Non-destructive Book Polish: skips errored turns & strips AI chat filler openers/closers */
  bookPolishMode?: boolean;
  /** Append a non-destructive Key Takeaways & Glossary appendix chapter at the back of the ebook */
  includeAiAppendix?: boolean;
  /** Markdown content for the optional back-matter Appendix chapter */
  aiAppendixMarkdown?: string;
}

export interface EpubValidationSummary {
  valid: boolean;
  errors: string[];
  warnings: string[];
  messageCountVerified: number;
  checkedAt: string;
}

export interface EpubEdition {
  id: string;
  conversationId: string;
  /** For multi-conversation anthology / omnibus EPUBs, all included source conversation IDs */
  sourceConversationIds?: string[];
  isAnthology?: boolean;
  conversationTitleSnapshot: string;
  editionName: string;
  editionDescription?: string;
  bookTitle: string;
  subtitle?: string;
  author: string;
  messageCountSnapshot: number;
  chapterCount: number;
  fileSha256: string;
  fileSizeBytes: number;
  coverDataUrl: string;
  settings: EpubExportSettings;
  binaryStorageKey: string;
  validationSummary: EpubValidationSummary;
  createdAt: string;
}

export interface SystemPromptPersona {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  isBuiltin?: boolean;
}

export interface AutoFailoverConfig {
  /** Strictly opt-in: false by default so models/keys never switch automatically unless enabled */
  enabled: boolean;
  /** Try another configured API key for the same provider when hitting 429/402 */
  preferBackupKey: boolean;
  /** Fall back to a lighter/lower-cost model on the same key when hitting 429/402 */
  fallbackToLighterModel: boolean;
}

export interface GoogleDriveSyncConfig {
  /** Optional override for Web OAuth 2.0 Client ID (falls back to hardcoded repo config) */
  clientId: string;
  /** Optional override for Android OAuth 2.0 Client ID (falls back to hardcoded repo config) */
  androidClientId?: string;
  /** Also sync immutable EPUB binaries alongside conversations, settings, and library metadata */
  syncEpubBinaries: boolean;
  lastSyncedAt?: string;
  /** Cached email of the last connected Google account for UI display */
  connectedEmail?: string;
}

export interface AppPreferences {
  theme: 'system' | 'light' | 'dark';
  /** User-configurable UI font scale multiplier (0.85 to 1.50, default 1.0) combined with dynamic viewport scaling */
  uiFontScale: number;
  defaultProviderId: ProviderId;
  defaultAccountByProvider: Partial<Record<ProviderId, string>>;
  defaultModelByProvider: Partial<Record<ProviderId, string>>;
  perModelThinkingPrefs: Record<string, ThinkingSelection>;
  defaultAuthorName: string;
  defaultSystemPrompt: string;
  /** Default persona ID applied to newly started chats */
  defaultPersonaId?: string;
  /** User-created reusable system prompt personas */
  customPersonas?: SystemPromptPersona[];
  /** Customizable one-tap follow-up prompt chips displayed under AI replies */
  customFollowUpChips?: string[];
  /** Last EPUB export customization settings remembered for effortless re-exports */
  lastEpubSettings?: Partial<EpubExportSettings>;
  /** Remembered Google Drive directory for Export to Kobo (default: "Rakuten Kobo") */
  koboDriveFolder?: string;
  /** Whether Export to Kobo overwrites an EPUB with the exact same filename (default: true) */
  koboOverwriteExisting?: boolean;
  /** Opt-in transparent auto-failover rules on 429/out-of-credits */
  autoFailoverConfig?: AutoFailoverConfig;
  /** Optional zero-backend Google Drive appDataFolder cloud sync configuration */
  googleDriveSync?: GoogleDriveSyncConfig;
  vaultPassphraseEnabled: boolean;
}

export type NavSection =
  | 'chat'
  | 'conversations'
  | 'models'
  | 'accounts'
  | 'library'
  | 'settings';
