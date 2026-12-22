import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import type {
  AccountProfile,
  AppPreferences,
  ChatAttachment,
  ChatMessage,
  ContextStrategyState,
  Conversation,
  CredentialStorageMode,
  EpubEdition,
  EpubExportSettings,
  MessageStatus,
  MessageUsageMetadata,
  ModelDefinition,
  NavSection,
  ProviderId,
  SystemPromptPersona,
  ThinkingCapability,
  ThinkingSelection,
} from '@/core/types';
import {
  BUILTIN_MODELS,
  getEffectiveThinkingCapability,
  makeCompositeModelId,
  PROVIDERS,
  resolveDiscoveredModel,
  validateThinkingSelection,
} from '@/core/models/capability-registry';
import { getProviderAdapter, ProviderError } from '@/core/providers';
import {
  getPersonaById,
  polishConversationTitle,
} from '@/core/chat/productivity-helpers';
import {
  accumulateAccountLocalUsage,
  computeTurnCost,
  pickLighterModelForQuotaRecovery,
} from '@/core/usage/pricing-and-usage';
import {
  assessConversationContext,
  prepareMessagesForApi,
  type ContextAssessment,
} from '@/core/chat/context-manager';
import {
  generateAnthologyEpub,
  generateValidatedEpub,
  type GeneratedEpubArtifact,
} from '@/core/epub/epub-generator';
import {
  syncWorkspaceWithGoogleDrive,
  type GoogleDriveSyncResult,
} from '@/core/sync/google-drive-sync';
import {
  fetchGoogleUserProfile,
  getEffectiveGoogleOAuthClientIds,
  GOOGLE_UNIFIED_SCOPES,
  normalizeDriveFolderPath,
  uploadEpubToKoboDrive,
  type GoogleAccountProfile,
  type KoboDriveUploadResult,
} from '@/core/sync/kobo-drive-export';
import { buildEpubFilename } from '@/platform/web/web-delivery';
import {
  consumeAndroidSharedIntent,
  subscribeAndroidSharedIntent,
} from '@/platform/android/capacitor-plugins';
import { createId, maskApiKey, nowIso } from '@/core/utils/ids';
import { getPlatformServices } from '@/platform';
import type {
  CredentialVaultStatus,
  DeliveryResult,
  StorageStats,
} from '@/platform/storage-types';

export interface ToastNotice {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}

const DEFAULT_PREFERENCES: AppPreferences = {
  theme: 'system',
  uiFontScale: 1.0,
  defaultProviderId: 'gemini',
  defaultAccountByProvider: {},
  defaultModelByProvider: {
    gemini: 'gemini-3-flash-preview',
    claude: 'claude-sonnet-4-6',
    openai: 'gpt-5',
    openrouter: 'anthropic/claude-sonnet-4.6',
  },
  perModelThinkingPrefs: {},
  defaultAuthorName: 'Personal Knowledge Archive',
  defaultSystemPrompt:
    'You are a thoughtful, thorough AI assistant. Structure long explanations clearly with headings, lists, tables, and well-formatted code blocks when helpful.',
  vaultPassphraseEnabled: false,
};

export interface CompareTargetConfig {
  providerId: ProviderId;
  accountId?: string;
  modelId: string;
  thinkingSelection?: ThinkingSelection;
}

export interface CompareCandidate {
  providerId: ProviderId;
  accountProfileId?: string;
  accountLabelSnapshot?: string;
  modelId: string;
  modelDisplayNameSnapshot: string;
  thinkingConfigUsed?: ThinkingSelection;
  apiParameterSnapshot?: Record<string, unknown>;
  rawMarkdown: string;
  reasoningSummary?: string;
  usageMetadata?: MessageUsageMetadata;
  status: MessageStatus;
  errorDetails?: string;
}

export interface CompareSessionState {
  conversationId: string;
  userMessageId: string;
  left: CompareCandidate;
  right: CompareCandidate;
}

interface AppContextValue {
  isReady: boolean;
  isAndroidNative: boolean;
  activeNav: NavSection;
  setActiveNav: (nav: NavSection) => void;
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => Promise<void>;
  resolvedTheme: 'light' | 'dark';

  // Storage & Vault status
  vaultStatus: CredentialVaultStatus | null;
  storageStats: StorageStats | null;
  refreshStorageStats: () => Promise<void>;
  enableVaultPassphrase: (passphrase: string) => Promise<void>;
  unlockVaultPassphrase: (passphrase: string) => Promise<boolean>;
  lockVault: () => void;
  disableVaultPassphrase: (currentPassphrase: string) => Promise<boolean>;

  // Accounts (Multiple API Keys per Provider)
  accounts: AccountProfile[];
  addAccount: (input: {
    providerId: ProviderId;
    label: string;
    rawApiKey: string;
    customBaseUrl?: string;
    storageMode: CredentialStorageMode;
    isDefaultForProvider: boolean;
    userBudgetLimitUsd?: number;
  }) => Promise<AccountProfile>;
  updateAccount: (
    accountId: string,
    patch: {
      label?: string;
      rawApiKey?: string;
      customBaseUrl?: string;
      storageMode?: CredentialStorageMode;
      isDefaultForProvider?: boolean;
      userBudgetLimitUsd?: number | null;
    },
  ) => Promise<void>;
  deleteAccount: (accountId: string) => Promise<void>;
  syncingAccountIds: string[];
  testAndDiscoverForAccount: (
    accountId: string,
    options?: { silent?: boolean; accountOverride?: AccountProfile },
  ) => Promise<{
    ok: boolean;
    message: string;
    discoveredCount: number;
  }>;
  clearUnavailableModelsForAccount: (accountId: string) => Promise<void>;
  refreshLiveCreditsForAccount: (accountId: string) => Promise<void>;
  resetLocalUsageForAccount: (accountId: string) => Promise<void>;

  // Models & Capability Registry
  models: ModelDefinition[];
  getModelsForProvider: (providerId: ProviderId, accountId?: string) => ModelDefinition[];
  getAllCatalogModelsForProvider: (providerId: ProviderId) => ModelDefinition[];
  getModelById: (providerId: ProviderId, modelId: string) => ModelDefinition | undefined;
  addManualModel: (input: {
    providerId: ProviderId;
    modelId: string;
    displayName: string;
    contextWindow: number;
    maxOutputTokens: number;
    thinkingCapability?: ThinkingCapability;
  }) => Promise<ModelDefinition>;
  saveModelCapabilityOverride: (
    compositeId: string,
    override: ThinkingCapability | undefined,
  ) => Promise<void>;
  deleteCustomModel: (compositeId: string) => Promise<void>;

  // Active Chat Selection (Provider -> Account -> Model -> Thinking)
  activeProviderId: ProviderId;
  activeAccountId: string | undefined;
  activeModelId: string;
  activeModel: ModelDefinition | undefined;
  activeThinkingCapability: ThinkingCapability;
  activeThinkingSelection: ThinkingSelection;
  thinkingAdjustmentNotice: string | null;
  selectProvider: (providerId: ProviderId) => Promise<void>;
  selectAccount: (accountId: string | undefined) => Promise<void>;
  selectModel: (modelId: string, providerOverride?: ProviderId) => Promise<void>;
  selectThinking: (selection: ThinkingSelection, saveAsModelDefault?: boolean) => Promise<void>;

  // Conversations & History
  conversations: Conversation[];
  totalConversationCount: number;
  activeConversation: Conversation | null;
  activeMessages: ChatMessage[];
  searchConversations: (query: string, folderTag?: string) => Promise<Conversation[]>;
  startNewChat: () => void;
  openConversation: (conversationId: string) => Promise<void>;
  renameConversation: (conversationId: string, newTitle: string) => Promise<void>;
  polishConversationTitleById: (conversationId: string) => Promise<void>;
  togglePinConversation: (conversationId: string) => Promise<void>;
  setConversationTag: (conversationId: string, folderTag: string) => Promise<void>;
  deleteConversation: (conversationId: string) => Promise<void>;
  deleteConversations: (conversationIds: string[]) => Promise<void>;
  toggleStarMessage: (messageId: string) => Promise<void>;
  branchConversationFromMessage: (messageId: string) => Promise<void>;

  // Personas, Reader Mode & Command Palette
  activePersonaId: string;
  setConversationPersona: (personaId: string) => Promise<void>;
  saveCustomPersona: (persona: Omit<SystemPromptPersona, 'isBuiltin'>) => Promise<void>;
  deleteCustomPersona: (personaId: string) => Promise<void>;
  readerMode: boolean;
  setReaderMode: (enabled: boolean) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;

  // Streaming Chat Execution, Multimodal Attachments & Side-by-Side Model Compare
  isStreaming: boolean;
  contextAssessment: ContextAssessment;
  compareSession: CompareSessionState | null;
  sendMessage: (promptText: string, attachments?: ChatAttachment[]) => Promise<void>;
  sendComparePrompt: (
    promptText: string,
    targetB: CompareTargetConfig,
    attachments?: ChatAttachment[],
  ) => Promise<void>;
  resolveCompareSession: (choice: 'left' | 'right' | 'both') => Promise<void>;
  dismissCompareSession: () => void;
  stopGeneration: () => void;
  regenerateAssistantMessage: (assistantMessageId: string) => Promise<void>;
  switchModelAndRetryMessage: (assistantMessageId: string, replacementModelId: string) => Promise<void>;
  switchAccountAndRetryMessage: (assistantMessageId: string, backupAccountId: string) => Promise<void>;
  editAndResendUserMessage: (userMessageId: string, newText: string) => Promise<void>;
  deleteSingleMessage: (messageId: string) => Promise<void>;
  updateContextStrategy: (strategy: ContextStrategyState) => Promise<void>;
  generateAiContextSummary: () => Promise<void>;

  // EPUB Library & Delivery
  editions: EpubEdition[];
  epubModalConversationId: string | null;
  epubModalAnthologyIds: string[];
  openEpubCustomizer: (conversationId: string) => void;
  openAnthologyEpubCustomizer: (conversationIds: string[]) => void;
  closeEpubCustomizer: () => void;
  createEpubEdition: (
    conversationId: string,
    settings: EpubExportSettings,
  ) => Promise<GeneratedEpubArtifact>;
  createAnthologyEpubEdition: (
    conversationIds: string[],
    settings: EpubExportSettings,
  ) => Promise<GeneratedEpubArtifact>;
  renameEdition: (editionId: string, editionName: string, bookTitle: string) => Promise<void>;
  deleteEdition: (editionId: string) => Promise<void>;
  deliverEdition: (
    editionId: string,
    action: 'download' | 'send_to_kindle' | 'open_with_ereader' | 'share_epub',
  ) => Promise<DeliveryResult>;
  getEditionBytes: (edition: EpubEdition) => Promise<Uint8Array | null>;

  // Incoming Android Share-to-AI-to-EPUB, Export to Kobo (Google Drive) & Cloud Sync
  incomingSharedContent: { text: string; subject?: string } | null;
  clearIncomingSharedContent: () => void;
  koboModalEditionIds: string[];
  openKoboExportModal: (editionIds: string[]) => void;
  closeKoboExportModal: () => void;
  driveConnected: boolean;
  googleUserProfile: GoogleAccountProfile | null;
  driveSyncing: boolean;
  signInGoogleDrive: (options?: { forceAccountChooser?: boolean }) => Promise<string | null>;
  syncWithGoogleDrive: (overrideAccessToken?: string) => Promise<GoogleDriveSyncResult | null>;
  exportEditionsToKoboDrive: (
    editionIds: string[],
    options: { folderPath: string; overwriteExisting: boolean },
  ) => Promise<KoboDriveUploadResult[]>;
  signOutGoogleDrive: () => Promise<void>;

  // Toasts & Reload
  toasts: ToastNotice[];
  pushToast: (toast: Omit<ToastNotice, 'id'>) => void;
  dismissToast: (id: string) => void;
  reloadAllData: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const services = useMemo(() => getPlatformServices(), []);
  const { storage, vault, delivery, isAndroidNative } = services;

  const [isReady, setIsReady] = useState(false);
  const [activeNav, setActiveNav] = useState<NavSection>('chat');
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [vaultStatus, setVaultStatus] = useState<CredentialVaultStatus | null>(null);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);

  const [accounts, setAccounts] = useState<AccountProfile[]>([]);
  const [models, setModels] = useState<ModelDefinition[]>(BUILTIN_MODELS);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [totalConversationCount, setTotalConversationCount] = useState(0);
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [activeMessages, setActiveMessages] = useState<ChatMessage[]>([]);
  const [editions, setEditions] = useState<EpubEdition[]>([]);

  // Active 4-tier selection state
  const [activeProviderId, setActiveProviderId] = useState<ProviderId>('gemini');
  const [activeAccountId, setActiveAccountId] = useState<string | undefined>(undefined);
  const [activeModelId, setActiveModelId] = useState<string>('gemini-3-flash-preview');
  const [activeThinkingSelection, setActiveThinkingSelection] = useState<ThinkingSelection>({
    kind: 'discrete_levels',
    level: 'medium',
    label: 'Medium',
  });
  const [thinkingAdjustmentNotice, setThinkingAdjustmentNotice] = useState<string | null>(null);

  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const compareAbortRef = useRef<AbortController | null>(null);
  const [compareSession, setCompareSession] = useState<CompareSessionState | null>(null);
  const [syncingAccountIds, setSyncingAccountIds] = useState<string[]>([]);
  const autoSyncedAccountIdsRef = useRef<Set<string>>(new Set());
  const [epubModalConversationId, setEpubModalConversationId] = useState<string | null>(null);
  const [epubModalAnthologyIds, setEpubModalAnthologyIds] = useState<string[]>([]);
  const [activePersonaId, setActivePersonaId] = useState<string>('balanced');
  const [readerMode, setReaderMode] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [incomingSharedContent, setIncomingSharedContent] = useState<{
    text: string;
    subject?: string;
  } | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [driveTokenExpiresAt, setDriveTokenExpiresAt] = useState<number>(0);
  const [googleUserProfile, setGoogleUserProfile] = useState<GoogleAccountProfile | null>(null);
  const [koboModalEditionIds, setKoboModalEditionIds] = useState<string[]>([]);
  const [driveSyncing, setDriveSyncing] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  // Listen for incoming Android "Share to AI-to-EPUB" text/URL intents
  useEffect(() => {
    if (!isAndroidNative) return;
    let cleanup = () => {};
    void consumeAndroidSharedIntent().then((shared) => {
      if (shared) {
        setIncomingSharedContent(shared);
        setActiveNav('chat');
      }
    });
    void subscribeAndroidSharedIntent((shared) => {
      setIncomingSharedContent(shared);
      setActiveNav('chat');
    }).then((unsub) => {
      cleanup = unsub;
    });
    return () => cleanup();
  }, [isAndroidNative]);

  // Global Ctrl+K / Cmd+K Command Palette & Escape Reader Mode keyboard shortcuts
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      } else if (e.key === 'Escape' && readerMode && !commandPaletteOpen) {
        setReaderMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [readerMode, commandPaletteOpen]);

  const pushToast = useCallback((toast: Omit<ToastNotice, 'id'>) => {
    const id = createId('toast');
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Theme resolution
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    preferences.theme === 'system' ? (systemDark ? 'dark' : 'light') : preferences.theme;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
    }
  }, [resolvedTheme]);

  // Apply dynamic user UI font scale multiplier cleanly to CSS root
  useEffect(() => {
    if (typeof document !== 'undefined') {
      const clamped = Math.max(0.85, Math.min(1.5, Number(preferences.uiFontScale) || 1.0));
      document.documentElement.style.setProperty('--ui-font-scale', clamped.toFixed(2));
    }
  }, [preferences.uiFontScale]);

  // Android hardware back button handling
  useEffect(() => {
    if (!isAndroidNative) return;
    let handle: { remove: () => Promise<void> } | null = null;
    CapApp.addListener('backButton', ({ canGoBack }) => {
      if (epubModalConversationId) {
        setEpubModalConversationId(null);
      } else if (activeNav !== 'chat') {
        setActiveNav('chat');
      } else if (!canGoBack) {
        CapApp.minimizeApp().catch(() => {});
      }
    })
      .then((h) => {
        handle = h;
      })
      .catch(() => {});
    return () => {
      handle?.remove().catch(() => {});
    };
  }, [isAndroidNative, epubModalConversationId, activeNav]);

  const mergeWithBuiltinModels = useCallback((stored: ModelDefinition[]): ModelDefinition[] => {
    const map = new Map<string, ModelDefinition>();
    for (const b of BUILTIN_MODELS) {
      map.set(b.compositeId, b);
    }
    for (const s of stored) {
      const existing = map.get(s.compositeId);
      if (existing) {
        // Keep fresh built-in definitions while preserving user capability overrides
        map.set(s.compositeId, {
          ...existing,
          contextWindow: s.contextWindow || existing.contextWindow,
          maxOutputTokens: s.maxOutputTokens || existing.maxOutputTokens,
          userCapabilityOverride: s.userCapabilityOverride,
          updatedAt: s.updatedAt || existing.updatedAt,
        });
      } else {
        map.set(s.compositeId, s);
      }
    }
    return Array.from(map.values());
  }, []);

  const refreshStorageStats = useCallback(async () => {
    const stats = await storage.getStorageStats();
    setStorageStats(stats);
  }, [storage]);

  const reloadAllData = useCallback(async () => {
    await storage.init();
    await vault.init();
    const [storedPrefs, storedAccounts, storedModels, convResult, storedEditions, vStatus, stats] =
      await Promise.all([
        storage.getPreferences(),
        storage.listAccounts(),
        storage.listModels(),
        storage.listConversations({ limit: 500 }),
        storage.listEditions(),
        vault.getStatus(),
        storage.getStorageStats(),
      ]);

    const mergedPrefs: AppPreferences = {
      ...DEFAULT_PREFERENCES,
      ...(storedPrefs ?? {}),
      defaultAccountByProvider: {
        ...DEFAULT_PREFERENCES.defaultAccountByProvider,
        ...(storedPrefs?.defaultAccountByProvider ?? {}),
      },
      defaultModelByProvider: {
        ...DEFAULT_PREFERENCES.defaultModelByProvider,
        ...(storedPrefs?.defaultModelByProvider ?? {}),
      },
      perModelThinkingPrefs: {
        ...(storedPrefs?.perModelThinkingPrefs ?? {}),
      },
    };

    const mergedModels = mergeWithBuiltinModels(storedModels);
    setPreferences(mergedPrefs);
    setAccounts(storedAccounts);
    setModels(mergedModels);
    setConversations(convResult.items);
    setTotalConversationCount(convResult.total);
    setEditions(storedEditions);
    setVaultStatus(vStatus);
    setStorageStats(stats);

    // Initialize default selection
    const prov = mergedPrefs.defaultProviderId || 'gemini';
    const providerAccounts = storedAccounts.filter((a) => a.providerId === prov);
    const defaultAcc =
      providerAccounts.find((a) => a.id === mergedPrefs.defaultAccountByProvider[prov]) ??
      providerAccounts.find((a) => a.isDefaultForProvider) ??
      providerAccounts[0];

    const providerModels = (() => {
      const unavailableSet = new Set(defaultAcc?.unavailableModelIds ?? []);
      if (defaultAcc?.discoveredModelIds && defaultAcc.discoveredModelIds.length > 0) {
        const byModelId = new Map(
          mergedModels.filter((m) => m.providerId === prov).map((m) => [m.modelId, m]),
        );
        const liveList: ModelDefinition[] = [];
        const seen = new Set<string>();
        for (const id of defaultAcc.discoveredModelIds) {
          if (seen.has(id) || unavailableSet.has(id)) continue;
          seen.add(id);
          liveList.push(byModelId.get(id) ?? resolveDiscoveredModel(prov, id, 'discovered'));
        }
        for (const m of mergedModels) {
          if (m.providerId === prov && m.source === 'manual' && !seen.has(m.modelId) && !unavailableSet.has(m.modelId)) {
            seen.add(m.modelId);
            liveList.push(m);
          }
        }
        if (liveList.length > 0) return liveList;
      }
      const fallbackAll = mergedModels.filter((m) => m.providerId === prov);
      const filteredFallback = fallbackAll.filter((m) => !unavailableSet.has(m.modelId));
      return filteredFallback.length > 0 ? filteredFallback : fallbackAll;
    })();
    const defaultModelId =
      mergedPrefs.defaultModelByProvider[prov] ?? providerModels[0]?.modelId ?? 'gemini-3-flash-preview';
    const selectedModel =
      providerModels.find((m) => m.modelId === defaultModelId) ?? providerModels[0];

    setActiveProviderId(prov);
    setActiveAccountId(defaultAcc?.id);
    setActivePersonaId(mergedPrefs.defaultPersonaId || 'balanced');
    if (selectedModel) {
      setActiveModelId(selectedModel.modelId);
      const cap = getEffectiveThinkingCapability(selectedModel);
      const savedPref = mergedPrefs.perModelThinkingPrefs[selectedModel.compositeId];
      const validated = validateThinkingSelection(cap, savedPref);
      setActiveThinkingSelection(validated.selection);
    }
    setIsReady(true);
  }, [storage, vault, mergeWithBuiltinModels]);

  useEffect(() => {
    reloadAllData().catch((err) => {
      console.error('Initialization failed:', err);
      setIsReady(true);
    });
  }, [reloadAllData]);

  const updatePreferences = useCallback(
    async (patch: Partial<AppPreferences>) => {
      setPreferences((prev) => {
        const next: AppPreferences = {
          ...prev,
          ...patch,
          defaultAccountByProvider: {
            ...prev.defaultAccountByProvider,
            ...(patch.defaultAccountByProvider ?? {}),
          },
          defaultModelByProvider: {
            ...prev.defaultModelByProvider,
            ...(patch.defaultModelByProvider ?? {}),
          },
          perModelThinkingPrefs: {
            ...prev.perModelThinkingPrefs,
            ...(patch.perModelThinkingPrefs ?? {}),
          },
        };
        storage.savePreferences(next).catch(console.error);
        return next;
      });
    },
    [storage],
  );

  // Vault controls
  const enableVaultPassphrase = useCallback(
    async (passphrase: string) => {
      await vault.enablePassphrase(passphrase);
      await updatePreferences({ vaultPassphraseEnabled: true });
      setVaultStatus(await vault.getStatus());
      pushToast({
        kind: 'success',
        title: 'Passphrase Vault Enabled',
        detail: 'All stored API keys in this browser are now AES-256-GCM encrypted at rest.',
      });
    },
    [vault, updatePreferences, pushToast],
  );

  const unlockVaultPassphrase = useCallback(
    async (passphrase: string) => {
      const ok = await vault.unlockWithPassphrase(passphrase);
      setVaultStatus(await vault.getStatus());
      if (ok) {
        pushToast({ kind: 'success', title: 'Credential Vault Unlocked' });
      } else {
        pushToast({ kind: 'error', title: 'Incorrect Master Passphrase' });
      }
      return ok;
    },
    [vault, pushToast],
  );

  const lockVault = useCallback(() => {
    vault.lock();
    vault.getStatus().then(setVaultStatus).catch(console.error);
    pushToast({ kind: 'info', title: 'Credential Vault Locked' });
  }, [vault, pushToast]);

  const disableVaultPassphrase = useCallback(
    async (currentPassphrase: string) => {
      const ok = await vault.disablePassphrase(currentPassphrase);
      if (ok) {
        await updatePreferences({ vaultPassphraseEnabled: false });
        setVaultStatus(await vault.getStatus());
        pushToast({ kind: 'info', title: 'Master Passphrase Disabled' });
      }
      return ok;
    },
    [vault, updatePreferences, pushToast],
  );

  // Model helpers — scopes dropdown strictly to the selected API key's live discovered models
  // (plus any manually added models) once synced, falling back gracefully to built-in catalog before first sync.
  const resolveModelsForAccountList = useCallback(
    (
      providerId: ProviderId,
      account: AccountProfile | undefined,
      catalog: ModelDefinition[],
    ): ModelDefinition[] => {
      const providerCatalog = catalog.filter((m) => m.providerId === providerId);
      const unavailableSet = new Set(account?.unavailableModelIds ?? []);
      if (account?.discoveredModelIds && account.discoveredModelIds.length > 0) {
        const byModelId = new Map(providerCatalog.map((m) => [m.modelId, m]));
        const scoped: ModelDefinition[] = [];
        const seen = new Set<string>();
        for (const id of account.discoveredModelIds) {
          if (seen.has(id) || unavailableSet.has(id)) continue;
          seen.add(id);
          scoped.push(byModelId.get(id) ?? resolveDiscoveredModel(providerId, id, 'discovered'));
        }
        // Always retain user-added manual models alongside live-discovered key models
        for (const m of providerCatalog) {
          if (m.source === 'manual' && !seen.has(m.modelId) && !unavailableSet.has(m.modelId)) {
            seen.add(m.modelId);
            scoped.push(m);
          }
        }
        if (scoped.length > 0) return scoped;
      }
      const filteredCatalog = providerCatalog.filter((m) => !unavailableSet.has(m.modelId));
      return filteredCatalog.length > 0 ? filteredCatalog : providerCatalog;
    },
    [],
  );

  const getAllCatalogModelsForProvider = useCallback(
    (providerId: ProviderId) => models.filter((m) => m.providerId === providerId),
    [models],
  );

  const getModelsForProvider = useCallback(
    (providerId: ProviderId, accountId?: string) => {
      const targetAccountId =
        accountId ??
        (providerId === activeProviderId
          ? activeAccountId
          : preferences.defaultAccountByProvider[providerId] ??
            accounts.find((a) => a.providerId === providerId && a.isDefaultForProvider)?.id ??
            accounts.find((a) => a.providerId === providerId)?.id);
      const account = targetAccountId
        ? accounts.find((a) => a.id === targetAccountId)
        : undefined;
      return resolveModelsForAccountList(providerId, account, models);
    },
    [
      models,
      accounts,
      activeProviderId,
      activeAccountId,
      preferences.defaultAccountByProvider,
      resolveModelsForAccountList,
    ],
  );

  const getModelById = useCallback(
    (providerId: ProviderId, modelId: string) =>
      models.find((m) => m.providerId === providerId && m.modelId === modelId),
    [models],
  );

  const activeModel = useMemo(
    () => getModelById(activeProviderId, activeModelId),
    [getModelById, activeProviderId, activeModelId],
  );

  const activeThinkingCapability = useMemo(
    () => getEffectiveThinkingCapability(activeModel),
    [activeModel],
  );

  // Live model discovery & key validation (UI equivalent of client.models.list())
  const testAndDiscoverForAccount = useCallback(
    async (
      accountId: string,
      options?: { silent?: boolean; accountOverride?: AccountProfile },
    ) => {
      const account = options?.accountOverride ?? accounts.find((a) => a.id === accountId);
      if (!account) {
        return { ok: false, message: 'Account profile not found.', discoveredCount: 0 };
      }

      setSyncingAccountIds((prev) => (prev.includes(account.id) ? prev : [...prev, account.id]));
      try {
        const rawKey = await vault.getSecret(account.credentialRef);
        if (!rawKey) {
          return {
            ok: false,
            message:
              vaultStatus?.isLocked
                ? 'Credential Vault is locked. Unlock it first.'
                : 'No API key found for this profile (session-only keys clear on restart).',
            discoveredCount: 0,
          };
        }

        const adapter = getProviderAdapter(account.providerId);
        const result = await adapter.validateAndDiscoverModels(rawKey, account.customBaseUrl);
        const now = nowIso();
        const discoveredIds = result.discoveredModels.map((m) => m.modelId);

        // Re-read the latest persisted account row so concurrent edits (e.g. default flag changes) are never clobbered
        const latestAccounts = await storage.listAccounts();
        const freshAccount = latestAccounts.find((a) => a.id === account.id);
        if (!freshAccount) {
          return { ok: false, message: 'Account was removed while syncing.', discoveredCount: 0 };
        }

        const updatedAccount: AccountProfile = {
          ...freshAccount,
          lastValidatedAt: now,
          lastHealthStatus: result.status,
          lastHealthMessage: result.message,
          discoveredModelIds:
            discoveredIds.length > 0 ? discoveredIds : freshAccount.discoveredModelIds,
          discoveredRawModelNames:
            result.rawModelNames && result.rawModelNames.length > 0
              ? result.rawModelNames
              : freshAccount.discoveredRawModelNames,
          liveCreditsInfo: result.liveCreditsInfo ?? freshAccount.liveCreditsInfo,
          lastModelsSyncedAt: discoveredIds.length > 0 ? now : freshAccount.lastModelsSyncedAt,
          updatedAt: now,
        };
        await storage.saveAccount(updatedAccount);
        setAccounts(await storage.listAccounts());

        let latestModels = models;
        if (result.discoveredModels.length > 0) {
          // Preserve any existing user capability overrides while merging newly discovered models
          const currentById = new Map(models.map((m) => [m.compositeId, m]));
          const toSave: ModelDefinition[] = result.discoveredModels.map((disc) => {
            const prev = currentById.get(disc.compositeId);
            return prev?.userCapabilityOverride
              ? { ...disc, userCapabilityOverride: prev.userCapabilityOverride }
              : disc;
          });
          await storage.saveModels(toSave);
          latestModels = mergeWithBuiltinModels(await storage.listModels());
          setModels(latestModels);

          // If this account is currently active (or no account was active yet for activeProviderId),
          // ensure activeModelId is valid for this key's exact live model list!
          const isRelevantActive =
            account.providerId === activeProviderId &&
            (!activeAccountId || activeAccountId === account.id);
          if (isRelevantActive) {
            const scoped = resolveModelsForAccountList(
              account.providerId,
              updatedAccount,
              latestModels,
            );
            const stillValid = scoped.some((m) => m.modelId === activeModelId);
            if (!stillValid && scoped.length > 0) {
              const preferredId = preferences.defaultModelByProvider[account.providerId];
              const chosen = scoped.find((m) => m.modelId === preferredId) ?? scoped[0];
              setActiveModelId(chosen.modelId);
              const cap = getEffectiveThinkingCapability(chosen);
              const savedPref = preferences.perModelThinkingPrefs[chosen.compositeId];
              const validated = validateThinkingSelection(cap, savedPref);
              setActiveThinkingSelection(validated.selection);
              setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);
            }
          }
        }

        const ok = result.status === 'valid';
        if (!options?.silent) {
          pushToast({
            kind: ok ? 'success' : result.status === 'rate_limited' ? 'warning' : 'error',
            title: ok ? `${account.label} Verified` : `${account.label}: ${result.status}`,
            detail: result.message,
          });
        }

        return {
          ok,
          message: result.message,
          discoveredCount: result.discoveredModels.length,
        };
      } finally {
        setSyncingAccountIds((prev) => prev.filter((id) => id !== account.id));
      }
    },
    [
      accounts,
      vault,
      vaultStatus,
      storage,
      models,
      mergeWithBuiltinModels,
      activeProviderId,
      activeAccountId,
      activeModelId,
      preferences.defaultModelByProvider,
      preferences.perModelThinkingPrefs,
      resolveModelsForAccountList,
      pushToast,
    ],
  );

  // Automatically sync live models on startup for previously saved keys that haven't synced yet
  useEffect(() => {
    if (!isReady || vaultStatus?.isLocked || accounts.length === 0) return;
    const unsynced = accounts.filter(
      (acc) =>
        (!acc.discoveredModelIds || acc.discoveredModelIds.length === 0) &&
        !autoSyncedAccountIdsRef.current.has(acc.id),
    );
    if (unsynced.length === 0) return;

    // Prioritize the currently active account first
    const ordered = [...unsynced].sort((a, b) =>
      a.id === activeAccountId ? -1 : b.id === activeAccountId ? 1 : 0,
    );
    for (const acc of ordered) {
      autoSyncedAccountIdsRef.current.add(acc.id);
      testAndDiscoverForAccount(acc.id, { silent: true, accountOverride: acc }).catch(() => {});
    }
  }, [isReady, vaultStatus?.isLocked, accounts, activeAccountId, testAndDiscoverForAccount]);

  // Account CRUD (Multiple API keys per provider)
  const addAccount = useCallback(
    async (input: {
      providerId: ProviderId;
      label: string;
      rawApiKey: string;
      customBaseUrl?: string;
      storageMode: CredentialStorageMode;
      isDefaultForProvider: boolean;
      userBudgetLimitUsd?: number;
    }): Promise<AccountProfile> => {
      const now = nowIso();
      const id = createId('acct');
      const credentialRef = `cred_${id}`;
      await vault.setSecret(credentialRef, input.rawApiKey, input.storageMode);

      const existingSameProvider = accounts.filter((a) => a.providerId === input.providerId);
      const shouldBeDefault = input.isDefaultForProvider || existingSameProvider.length === 0;

      if (shouldBeDefault) {
        for (const other of existingSameProvider) {
          if (other.isDefaultForProvider) {
            await storage.saveAccount({ ...other, isDefaultForProvider: false, updatedAt: now });
          }
        }
      }

      const profile: AccountProfile = {
        id,
        providerId: input.providerId,
        label: input.label.trim() || `${PROVIDERS[input.providerId].shortName} Key ${existingSameProvider.length + 1}`,
        customBaseUrl: input.customBaseUrl?.trim() || undefined,
        storageMode: input.storageMode,
        credentialRef,
        keyPreview: maskApiKey(input.rawApiKey),
        isDefaultForProvider: shouldBeDefault,
        lastHealthStatus: 'untested',
        userBudgetLimitUsd:
          typeof input.userBudgetLimitUsd === 'number' && input.userBudgetLimitUsd > 0
            ? input.userBudgetLimitUsd
            : undefined,
        createdAt: now,
        updatedAt: now,
      };

      await storage.saveAccount(profile);
      const updated = await storage.listAccounts();
      setAccounts(updated);

      if (shouldBeDefault) {
        await updatePreferences({
          defaultAccountByProvider: { [input.providerId]: profile.id },
        });
      }

      if (activeProviderId === input.providerId && !activeAccountId) {
        setActiveAccountId(profile.id);
      }

      // Immediately kick off live models.list() discovery in the background without blocking the form!
      autoSyncedAccountIdsRef.current.add(profile.id);
      void testAndDiscoverForAccount(profile.id, {
        silent: false,
        accountOverride: profile,
      }).catch(() => {});

      pushToast({
        kind: 'info',
        title: `Saved "${profile.label}"`,
        detail: `Syncing available ${PROVIDERS[profile.providerId].shortName} models for this key…`,
      });
      return profile;
    },
    [
      accounts,
      vault,
      storage,
      updatePreferences,
      activeProviderId,
      activeAccountId,
      testAndDiscoverForAccount,
      pushToast,
    ],
  );

  const updateAccount = useCallback(
    async (
      accountId: string,
      patch: {
        label?: string;
        rawApiKey?: string;
        customBaseUrl?: string;
        storageMode?: CredentialStorageMode;
        isDefaultForProvider?: boolean;
        userBudgetLimitUsd?: number | null;
      },
    ) => {
      const existing = accounts.find((a) => a.id === accountId);
      if (!existing) return;
      const now = nowIso();

      const nextStorageMode = patch.storageMode ?? existing.storageMode;
      const keyOrBaseChanged = Boolean(
        (patch.rawApiKey && patch.rawApiKey.trim()) ||
          (patch.customBaseUrl !== undefined &&
            patch.customBaseUrl.trim() !== (existing.customBaseUrl || '')),
      );
      if (patch.rawApiKey && patch.rawApiKey.trim()) {
        await vault.setSecret(existing.credentialRef, patch.rawApiKey.trim(), nextStorageMode);
      } else if (patch.storageMode && patch.storageMode !== existing.storageMode) {
        const currentSecret = await vault.getSecret(existing.credentialRef);
        if (currentSecret) {
          await vault.setSecret(existing.credentialRef, currentSecret, nextStorageMode);
        }
      }

      if (patch.isDefaultForProvider) {
        for (const other of accounts) {
          if (other.providerId === existing.providerId && other.id !== existing.id && other.isDefaultForProvider) {
            await storage.saveAccount({ ...other, isDefaultForProvider: false, updatedAt: now });
          }
        }
      }

      const nextAccount: AccountProfile = {
        ...existing,
        label: patch.label?.trim() || existing.label,
        customBaseUrl:
          patch.customBaseUrl !== undefined
            ? patch.customBaseUrl.trim() || undefined
            : existing.customBaseUrl,
        storageMode: nextStorageMode,
        keyPreview:
          patch.rawApiKey && patch.rawApiKey.trim()
            ? maskApiKey(patch.rawApiKey.trim())
            : existing.keyPreview,
        isDefaultForProvider: patch.isDefaultForProvider ?? existing.isDefaultForProvider,
        userBudgetLimitUsd:
          patch.userBudgetLimitUsd === null
            ? undefined
            : typeof patch.userBudgetLimitUsd === 'number' && patch.userBudgetLimitUsd > 0
              ? patch.userBudgetLimitUsd
              : existing.userBudgetLimitUsd,
        updatedAt: now,
      };

      await storage.saveAccount(nextAccount);
      setAccounts(await storage.listAccounts());
      if (nextAccount.isDefaultForProvider) {
        await updatePreferences({
          defaultAccountByProvider: { [nextAccount.providerId]: nextAccount.id },
        });
      }

      if (keyOrBaseChanged) {
        void testAndDiscoverForAccount(nextAccount.id, {
          silent: false,
          accountOverride: nextAccount,
        }).catch(() => {});
        pushToast({
          kind: 'info',
          title: `Updated "${nextAccount.label}"`,
          detail: 'Re-syncing available models for the updated key…',
        });
      } else {
        pushToast({ kind: 'success', title: `Updated "${nextAccount.label}"` });
      }
    },
    [accounts, vault, storage, updatePreferences, testAndDiscoverForAccount, pushToast],
  );

  const deleteAccount = useCallback(
    async (accountId: string) => {
      const target = accounts.find((a) => a.id === accountId);
      if (!target) return;
      await vault.deleteSecret(target.credentialRef);
      await storage.deleteAccount(accountId);
      const updated = await storage.listAccounts();
      setAccounts(updated);
      if (activeAccountId === accountId) {
        const fallback = updated.find((a) => a.providerId === activeProviderId);
        setActiveAccountId(fallback?.id);
      }
      pushToast({ kind: 'info', title: `Removed API key "${target.label}"` });
    },
    [accounts, vault, storage, activeAccountId, activeProviderId, pushToast],
  );

  // Manual models & capability overrides
  const addManualModel = useCallback(
    async (input: {
      providerId: ProviderId;
      modelId: string;
      displayName: string;
      contextWindow: number;
      maxOutputTokens: number;
      thinkingCapability?: ThinkingCapability;
    }): Promise<ModelDefinition> => {
      const base = resolveDiscoveredModel(input.providerId, input.modelId.trim(), 'manual', {
        displayName: input.displayName.trim() || input.modelId.trim(),
        contextWindow: input.contextWindow,
        maxOutputTokens: input.maxOutputTokens,
      });
      const finalModel: ModelDefinition = {
        ...base,
        userCapabilityOverride: input.thinkingCapability,
        updatedAt: nowIso(),
      };
      await storage.saveModel(finalModel);
      setModels(mergeWithBuiltinModels(await storage.listModels()));
      pushToast({
        kind: 'success',
        title: `Added model "${finalModel.displayName}"`,
      });
      return finalModel;
    },
    [storage, mergeWithBuiltinModels, pushToast],
  );

  const saveModelCapabilityOverride = useCallback(
    async (compositeId: string, override: ThinkingCapability | undefined) => {
      const target = models.find((m) => m.compositeId === compositeId);
      if (!target) return;
      const updated: ModelDefinition = {
        ...target,
        userCapabilityOverride: override,
        updatedAt: nowIso(),
      };
      await storage.saveModel(updated);
      const nextList = mergeWithBuiltinModels(await storage.listModels());
      setModels(nextList);

      // Re-validate active thinking selection immediately if this is the active model
      if (activeModel?.compositeId === compositeId) {
        const nextCap = getEffectiveThinkingCapability(updated);
        const validated = validateThinkingSelection(nextCap, activeThinkingSelection);
        setActiveThinkingSelection(validated.selection);
        setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);
      }
      pushToast({
        kind: 'success',
        title: override ? 'Saved Capability Override' : 'Restored Default Model Capabilities',
      });
    },
    [models, storage, mergeWithBuiltinModels, activeModel, activeThinkingSelection, pushToast],
  );

  const deleteCustomModel = useCallback(
    async (compositeId: string) => {
      await storage.deleteModel(compositeId);
      setModels(mergeWithBuiltinModels(await storage.listModels()));
      pushToast({ kind: 'info', title: 'Removed custom model' });
    },
    [storage, mergeWithBuiltinModels, pushToast],
  );

  // Sync active selection onto active conversation cleanly
  const persistSelectionToActiveConversation = useCallback(
    async (
      nextProviderId: ProviderId,
      nextAccountId: string | undefined,
      nextModelId: string,
      nextThinking: ThinkingSelection,
    ) => {
      if (!activeConversation) return;
      const updated: Conversation = {
        ...activeConversation,
        activeProviderId: nextProviderId,
        activeAccountId: nextAccountId,
        activeModelId: nextModelId,
        activeThinkingSelection: nextThinking,
      };
      setActiveConversation(updated);
      await storage.saveConversation(updated);
      setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    },
    [activeConversation, storage],
  );

  const selectProvider = useCallback(
    async (providerId: ProviderId) => {
      setActiveProviderId(providerId);
      const provAccounts = accounts.filter((a) => a.providerId === providerId);
      const chosenAccount =
        provAccounts.find((a) => a.id === preferences.defaultAccountByProvider[providerId]) ??
        provAccounts.find((a) => a.isDefaultForProvider) ??
        provAccounts[0];
      const nextAccId = chosenAccount?.id;
      setActiveAccountId(nextAccId);

      const provModels = resolveModelsForAccountList(providerId, chosenAccount, models);
      const preferredModelId = preferences.defaultModelByProvider[providerId];
      const chosenModel =
        provModels.find((m) => m.modelId === preferredModelId) ?? provModels[0];

      const nextModelId = chosenModel?.modelId ?? '';
      setActiveModelId(nextModelId);

      const cap = getEffectiveThinkingCapability(chosenModel);
      const savedModelPref = chosenModel
        ? preferences.perModelThinkingPrefs[chosenModel.compositeId]
        : undefined;
      const validated = validateThinkingSelection(cap, savedModelPref);
      setActiveThinkingSelection(validated.selection);
      setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);

      await persistSelectionToActiveConversation(
        providerId,
        nextAccId,
        nextModelId,
        validated.selection,
      );

      if (
        chosenAccount &&
        (!chosenAccount.discoveredModelIds || chosenAccount.discoveredModelIds.length === 0) &&
        !autoSyncedAccountIdsRef.current.has(chosenAccount.id)
      ) {
        autoSyncedAccountIdsRef.current.add(chosenAccount.id);
        testAndDiscoverForAccount(chosenAccount.id, {
          silent: true,
          accountOverride: chosenAccount,
        }).catch(() => {});
      }
    },
    [
      accounts,
      models,
      preferences,
      resolveModelsForAccountList,
      persistSelectionToActiveConversation,
      testAndDiscoverForAccount,
    ],
  );

  const selectAccount = useCallback(
    async (accountId: string | undefined) => {
      setActiveAccountId(accountId);
      const chosenAccount = accountId ? accounts.find((a) => a.id === accountId) : undefined;
      const scopedModels = resolveModelsForAccountList(activeProviderId, chosenAccount, models);

      let nextModelId = activeModelId;
      let nextThinking = activeThinkingSelection;
      if (scopedModels.length > 0 && !scopedModels.some((m) => m.modelId === activeModelId)) {
        const preferred = preferences.defaultModelByProvider[activeProviderId];
        const fallbackModel = scopedModels.find((m) => m.modelId === preferred) ?? scopedModels[0];
        nextModelId = fallbackModel.modelId;
        setActiveModelId(nextModelId);
        const cap = getEffectiveThinkingCapability(fallbackModel);
        const savedPref = preferences.perModelThinkingPrefs[fallbackModel.compositeId];
        const validated = validateThinkingSelection(cap, savedPref);
        nextThinking = validated.selection;
        setActiveThinkingSelection(nextThinking);
        setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);
      }

      await persistSelectionToActiveConversation(
        activeProviderId,
        accountId,
        nextModelId,
        nextThinking,
      );

      if (
        chosenAccount &&
        (!chosenAccount.discoveredModelIds || chosenAccount.discoveredModelIds.length === 0) &&
        !autoSyncedAccountIdsRef.current.has(chosenAccount.id)
      ) {
        autoSyncedAccountIdsRef.current.add(chosenAccount.id);
        testAndDiscoverForAccount(chosenAccount.id, {
          silent: true,
          accountOverride: chosenAccount,
        }).catch(() => {});
      }
    },
    [
      accounts,
      models,
      activeProviderId,
      activeModelId,
      activeThinkingSelection,
      preferences.defaultModelByProvider,
      preferences.perModelThinkingPrefs,
      resolveModelsForAccountList,
      persistSelectionToActiveConversation,
      testAndDiscoverForAccount,
    ],
  );

  const selectModel = useCallback(
    async (modelId: string, providerOverride?: ProviderId) => {
      const targetProvider = providerOverride ?? activeProviderId;
      let nextAccId = activeAccountId;
      if (targetProvider !== activeProviderId) {
        setActiveProviderId(targetProvider);
        const provAccounts = accounts.filter((a) => a.providerId === targetProvider);
        const chosenAccount =
          provAccounts.find((a) => a.id === preferences.defaultAccountByProvider[targetProvider]) ??
          provAccounts.find((a) => a.isDefaultForProvider) ??
          provAccounts[0];
        nextAccId = chosenAccount?.id;
        setActiveAccountId(nextAccId);
      }

      setActiveModelId(modelId);
      const chosenModel = models.find(
        (m) => m.providerId === targetProvider && m.modelId === modelId,
      );
      const cap = getEffectiveThinkingCapability(chosenModel);
      const compositeId = makeCompositeModelId(targetProvider, modelId);
      const savedPref = preferences.perModelThinkingPrefs[compositeId];
      const validated = validateThinkingSelection(cap, savedPref);
      setActiveThinkingSelection(validated.selection);
      setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);

      await persistSelectionToActiveConversation(
        targetProvider,
        nextAccId,
        modelId,
        validated.selection,
      );
    },
    [
      activeProviderId,
      activeAccountId,
      accounts,
      models,
      preferences,
      persistSelectionToActiveConversation,
    ],
  );

  const selectThinking = useCallback(
    async (selection: ThinkingSelection, saveAsModelDefault = true) => {
      const validated = validateThinkingSelection(activeThinkingCapability, selection);
      setActiveThinkingSelection(validated.selection);
      setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);

      if (saveAsModelDefault && activeModel) {
        await updatePreferences({
          perModelThinkingPrefs: {
            [activeModel.compositeId]: validated.selection,
          },
        });
      }

      await persistSelectionToActiveConversation(
        activeProviderId,
        activeAccountId,
        activeModelId,
        validated.selection,
      );
    },
    [
      activeThinkingCapability,
      activeModel,
      updatePreferences,
      persistSelectionToActiveConversation,
      activeProviderId,
      activeAccountId,
      activeModelId,
    ],
  );

  // Conversations & History
  const refreshConversationList = useCallback(async () => {
    const res = await storage.listConversations({ limit: 500 });
    setConversations(res.items);
    setTotalConversationCount(res.total);
    await refreshStorageStats();
  }, [storage, refreshStorageStats]);

  const searchConversations = useCallback(
    async (query: string, folderTag?: string) => {
      const res = await storage.listConversations({
        search: query,
        folderTag,
        limit: 500,
      });
      return res.items;
    },
    [storage],
  );

  const startNewChat = useCallback(() => {
    if (isStreaming) {
      abortRef.current?.abort();
    }
    setActiveConversation(null);
    setActiveMessages([]);
    setActivePersonaId(preferences.defaultPersonaId || 'balanced');
    setActiveNav('chat');
    setThinkingAdjustmentNotice(null);

    // Restore saved default thinking for current model
    const cap = getEffectiveThinkingCapability(activeModel);
    const savedPref = activeModel ? preferences.perModelThinkingPrefs[activeModel.compositeId] : undefined;
    const validated = validateThinkingSelection(cap, savedPref);
    setActiveThinkingSelection(validated.selection);
  }, [isStreaming, activeModel, preferences]);

  const openConversation = useCallback(
    async (conversationId: string) => {
      if (isStreaming) {
        abortRef.current?.abort();
      }
      const [conv, msgs] = await Promise.all([
        storage.getConversation(conversationId),
        storage.getMessages(conversationId),
      ]);
      if (!conv) {
        pushToast({ kind: 'error', title: 'Conversation not found' });
        return;
      }

      setActiveConversation(conv);
      setActiveMessages(msgs);
      setActiveProviderId(conv.activeProviderId);
      setActivePersonaId(conv.personaId || preferences.defaultPersonaId || 'balanced');

      // Verify saved account still exists, otherwise pick default for provider
      const provAccounts = accounts.filter((a) => a.providerId === conv.activeProviderId);
      const matchedAcc =
        provAccounts.find((a) => a.id === conv.activeAccountId) ??
        provAccounts.find((a) => a.isDefaultForProvider) ??
        provAccounts[0];
      setActiveAccountId(matchedAcc?.id);

      setActiveModelId(conv.activeModelId);
      const matchedModel = models.find(
        (m) => m.providerId === conv.activeProviderId && m.modelId === conv.activeModelId,
      );
      const cap = getEffectiveThinkingCapability(matchedModel);
      const preferred =
        conv.activeThinkingSelection ??
        (matchedModel ? preferences.perModelThinkingPrefs[matchedModel.compositeId] : undefined);
      const validated = validateThinkingSelection(cap, preferred);
      setActiveThinkingSelection(validated.selection);
      setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);
      setActiveNav('chat');
    },
    [isStreaming, storage, accounts, models, preferences, pushToast],
  );

  const renameConversation = useCallback(
    async (conversationId: string, newTitle: string) => {
      const trimmed = newTitle.trim();
      if (!trimmed) return;
      const existing = await storage.getConversation(conversationId);
      if (!existing) return;
      const updated: Conversation = {
        ...existing,
        title: trimmed,
        updatedAt: nowIso(),
      };
      await storage.saveConversation(updated);
      if (activeConversation?.id === conversationId) {
        setActiveConversation(updated);
      }
      await refreshConversationList();
    },
    [storage, activeConversation, refreshConversationList],
  );

  const setConversationTag = useCallback(
    async (conversationId: string, folderTag: string) => {
      const existing = await storage.getConversation(conversationId);
      if (!existing) return;
      const updated: Conversation = {
        ...existing,
        folderTag: folderTag.trim() || undefined,
        updatedAt: nowIso(),
      };
      await storage.saveConversation(updated);
      if (activeConversation?.id === conversationId) {
        setActiveConversation(updated);
      }
      await refreshConversationList();
    },
    [storage, activeConversation, refreshConversationList],
  );

  const polishConversationTitleById = useCallback(
    async (conversationId: string) => {
      const existing = await storage.getConversation(conversationId);
      if (!existing) return;
      const polished = polishConversationTitle(existing.title);
      if (!polished || polished === existing.title) {
        pushToast({ kind: 'info', title: 'Title is already clean' });
        return;
      }
      const updated: Conversation = {
        ...existing,
        title: polished,
        updatedAt: nowIso(),
      };
      await storage.saveConversation(updated);
      if (activeConversation?.id === conversationId) {
        setActiveConversation(updated);
      }
      await refreshConversationList();
      pushToast({ kind: 'success', title: `Polished title: "${polished}"` });
    },
    [storage, activeConversation, refreshConversationList, pushToast],
  );

  const togglePinConversation = useCallback(
    async (conversationId: string) => {
      const existing = await storage.getConversation(conversationId);
      if (!existing) return;
      const nextPinned = !existing.isPinned;
      const updated: Conversation = {
        ...existing,
        isPinned: nextPinned,
      };
      await storage.saveConversation(updated);
      if (activeConversation?.id === conversationId) {
        setActiveConversation(updated);
      }
      await refreshConversationList();
      pushToast({
        kind: 'info',
        title: nextPinned ? `Pinned "${existing.title}"` : `Unpinned "${existing.title}"`,
      });
    },
    [storage, activeConversation, refreshConversationList, pushToast],
  );

  const toggleStarMessage = useCallback(
    async (messageId: string) => {
      const target = activeMessages.find((m) => m.id === messageId);
      if (!target) return;
      const updated: ChatMessage = {
        ...target,
        isStarred: !target.isStarred,
        updatedAt: nowIso(),
      };
      await storage.saveMessage(updated);
      setActiveMessages((prev) => prev.map((m) => (m.id === messageId ? updated : m)));
    },
    [activeMessages, storage],
  );

  const branchConversationFromMessage = useCallback(
    async (messageId: string) => {
      if (!activeConversation || isStreaming) return;
      const idx = activeMessages.findIndex((m) => m.id === messageId);
      if (idx === -1) return;

      const slice = activeMessages.slice(0, idx + 1);
      const now = nowIso();
      const newConvId = createId('conv');
      const branchTitle = activeConversation.title.endsWith('(Branch)')
        ? activeConversation.title
        : `${activeConversation.title} (Branch)`;

      const branchedConv: Conversation = {
        ...activeConversation,
        id: newConvId,
        title: branchTitle,
        isPinned: false,
        messageCount: slice.length,
        lastMessagePreview: slice[slice.length - 1]?.rawMarkdown.replace(/\s+/g, ' ').slice(0, 140),
        createdAt: now,
        updatedAt: now,
      };
      await storage.saveConversation(branchedConv);

      const clonedMsgs: ChatMessage[] = [];
      for (let i = 0; i < slice.length; i++) {
        const cloned: ChatMessage = {
          ...slice[i],
          id: createId('msg'),
          conversationId: newConvId,
          sequenceIndex: i,
        };
        await storage.saveMessage(cloned);
        clonedMsgs.push(cloned);
      }

      setActiveConversation(branchedConv);
      setActiveMessages(clonedMsgs);
      await refreshConversationList();
      pushToast({
        kind: 'success',
        title: `Branched into "${branchTitle}"`,
        detail: `${clonedMsgs.length} messages copied — original conversation remains untouched.`,
      });
    },
    [activeConversation, activeMessages, isStreaming, storage, refreshConversationList, pushToast],
  );

  const setConversationPersona = useCallback(
    async (personaId: string) => {
      const persona = getPersonaById(personaId, preferences.customPersonas);
      setActivePersonaId(persona.id);
      if (activeConversation) {
        const updated: Conversation = {
          ...activeConversation,
          personaId: persona.id,
          systemPrompt: persona.systemPrompt,
          updatedAt: nowIso(),
        };
        setActiveConversation(updated);
        await storage.saveConversation(updated);
      } else {
        await updatePreferences({ defaultPersonaId: persona.id });
      }
      pushToast({
        kind: 'info',
        title: `Persona: ${persona.name}`,
        detail: persona.description,
      });
    },
    [preferences.customPersonas, activeConversation, storage, updatePreferences, pushToast],
  );

  const saveCustomPersona = useCallback(
    async (persona: Omit<SystemPromptPersona, 'isBuiltin'>) => {
      const existing = preferences.customPersonas ?? [];
      const nextItem: SystemPromptPersona = { ...persona, isBuiltin: false };
      const nextList = existing.some((p) => p.id === persona.id)
        ? existing.map((p) => (p.id === persona.id ? nextItem : p))
        : [...existing, nextItem];
      await updatePreferences({ customPersonas: nextList });
      pushToast({ kind: 'success', title: `Saved persona "${persona.name}"` });
    },
    [preferences.customPersonas, updatePreferences, pushToast],
  );

  const deleteCustomPersona = useCallback(
    async (personaId: string) => {
      const existing = preferences.customPersonas ?? [];
      const nextList = existing.filter((p) => p.id !== personaId);
      await updatePreferences({ customPersonas: nextList });
      if (activePersonaId === personaId) setActivePersonaId('balanced');
      pushToast({ kind: 'info', title: 'Removed custom persona' });
    },
    [preferences.customPersonas, activePersonaId, updatePreferences, pushToast],
  );

  const deleteConversation = useCallback(
    async (conversationId: string) => {
      if (activeConversation?.id === conversationId && isStreaming) {
        abortRef.current?.abort();
      }
      await storage.deleteConversation(conversationId);
      if (activeConversation?.id === conversationId) {
        setActiveConversation(null);
        setActiveMessages([]);
      }
      await refreshConversationList();
      pushToast({
        kind: 'info',
        title: 'Conversation Deleted',
        detail: 'Existing EPUB editions created from it remain preserved in your EPUB Library.',
      });
    },
    [storage, activeConversation, isStreaming, refreshConversationList, pushToast],
  );

  const deleteConversations = useCallback(
    async (conversationIds: string[]) => {
      const uniqueIds = Array.from(new Set(conversationIds)).filter(Boolean);
      if (uniqueIds.length === 0) return;
      if (activeConversation && uniqueIds.includes(activeConversation.id)) {
        if (isStreaming) {
          abortRef.current?.abort();
        }
        setActiveConversation(null);
        setActiveMessages([]);
      }
      for (const id of uniqueIds) {
        await storage.deleteConversation(id);
      }
      await refreshConversationList();
      pushToast({
        kind: 'info',
        title: `Deleted ${uniqueIds.length} Conversation${uniqueIds.length === 1 ? '' : 's'}`,
        detail: 'Any EPUB editions previously created remain preserved in your EPUB Library.',
      });
    },
    [storage, activeConversation, isStreaming, refreshConversationList, pushToast],
  );

  // Context assessment
  const contextAssessment = useMemo(
    () =>
      assessConversationContext(
        activeMessages,
        activeConversation?.systemPrompt ?? preferences.defaultSystemPrompt,
        activeModel,
      ),
    [activeMessages, activeConversation, preferences.defaultSystemPrompt, activeModel],
  );

  const updateContextStrategy = useCallback(
    async (strategy: ContextStrategyState) => {
      if (!activeConversation) return;
      const updated: Conversation = {
        ...activeConversation,
        contextStrategyState: { ...strategy, updatedAt: nowIso() },
      };
      setActiveConversation(updated);
      await storage.saveConversation(updated);
      setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    },
    [activeConversation, storage],
  );

  const clearUnavailableModelsForAccount = useCallback(
    async (accountId: string) => {
      const latest = await storage.listAccounts();
      const target = latest.find((a) => a.id === accountId);
      if (!target) return;
      const count = target.unavailableModelIds?.length ?? 0;
      const updated: AccountProfile = {
        ...target,
        unavailableModelIds: [],
        updatedAt: nowIso(),
      };
      await storage.saveAccount(updated);
      setAccounts(await storage.listAccounts());
      pushToast({
        kind: 'info',
        title: `Restored ${count} hidden model${count === 1 ? '' : 's'} for "${target.label}"`,
      });
    },
    [storage, pushToast],
  );

  const refreshLiveCreditsForAccount = useCallback(
    async (accountId: string) => {
      const latest = await storage.listAccounts();
      const target = latest.find((a) => a.id === accountId);
      if (!target) return;
      const adapter = getProviderAdapter(target.providerId);
      if (!adapter.fetchLiveCredits) return;
      const rawKey = await vault.getSecret(target.credentialRef);
      if (!rawKey) return;
      const liveCredits = await adapter.fetchLiveCredits(rawKey, target.customBaseUrl);
      if (!liveCredits) return;
      const refreshed = await storage.listAccounts();
      const freshTarget = refreshed.find((a) => a.id === accountId);
      if (!freshTarget) return;
      await storage.saveAccount({
        ...freshTarget,
        liveCreditsInfo: liveCredits,
        updatedAt: nowIso(),
      });
      setAccounts(await storage.listAccounts());
    },
    [storage, vault],
  );

  const resetLocalUsageForAccount = useCallback(
    async (accountId: string) => {
      const latest = await storage.listAccounts();
      const target = latest.find((a) => a.id === accountId);
      if (!target) return;
      await storage.saveAccount({
        ...target,
        localUsageStats: {
          totalRequests: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalReasoningTokens: 0,
          totalEstimatedCostUsd: 0,
        },
        updatedAt: nowIso(),
      });
      setAccounts(await storage.listAccounts());
      pushToast({
        kind: 'info',
        title: `Reset local usage counter for "${target.label}"`,
      });
    },
    [storage, pushToast],
  );

  // Core helper to stream an assistant turn against the selected provider/account/model/thinking
  const runAssistantTurn = useCallback(
    async (
      conv: Conversation,
      historyBeforeAssistant: ChatMessage[],
      override?: {
        accountId?: string;
        modelId?: string;
        thinkingSelection?: ThinkingSelection;
        modelDef?: ModelDefinition;
        isFailoverRetry?: boolean;
        failoverNote?: string;
      },
    ) => {
      const targetAccountId = override?.accountId ?? activeAccountId;
      const account = accounts.find((a) => a.id === targetAccountId);
      if (!account) {
        pushToast({
          kind: 'warning',
          title: `No ${PROVIDERS[activeProviderId].name} API key configured`,
          detail: 'Add an API key profile in API Key Configuration to start chatting.',
        });
        setActiveNav('accounts');
        return;
      }

      const rawApiKey = await vault.getSecret(account.credentialRef);
      if (!rawApiKey) {
        pushToast({
          kind: 'warning',
          title: vaultStatus?.isLocked ? 'Credential Vault Locked' : 'Missing API Key',
          detail: vaultStatus?.isLocked
            ? 'Unlock your Master Passphrase Vault in API Key Configuration.'
            : 'Re-enter this session-only API key in API Key Configuration.',
        });
        setActiveNav('accounts');
        return;
      }

      const targetModelId = override?.modelId ?? activeModelId;
      const modelDef =
        override?.modelDef ??
        getModelById(activeProviderId, targetModelId) ??
        resolveDiscoveredModel(activeProviderId, targetModelId, 'discovered');
      const capability = getEffectiveThinkingCapability(modelDef);
      const { selection: validatedThinking } = validateThinkingSelection(
        capability,
        override?.thinkingSelection ?? activeThinkingSelection,
      );

      const nextSeq =
        historyBeforeAssistant.length > 0
          ? Math.max(...historyBeforeAssistant.map((m) => m.sequenceIndex)) + 1
          : 0;
      const now = nowIso();
      const assistantMsgId = createId('msg');

      const assistantPlaceholder: ChatMessage = {
        id: assistantMsgId,
        conversationId: conv.id,
        sequenceIndex: nextSeq,
        role: 'assistant',
        rawMarkdown: '',
        reasoningSummary: '',
        providerId: activeProviderId,
        accountProfileId: account.id,
        accountLabelSnapshot: account.label,
        modelId: modelDef.modelId,
        modelDisplayNameSnapshot: modelDef.displayName,
        thinkingConfigUsed: validatedThinking,
        failoverNote: override?.failoverNote,
        status: 'streaming',
        createdAt: now,
        updatedAt: now,
      };

      await storage.saveMessage(assistantPlaceholder);
      setActiveMessages([...historyBeforeAssistant, assistantPlaceholder]);

      const prepared = prepareMessagesForApi(
        historyBeforeAssistant,
        conv.systemPrompt ?? preferences.defaultSystemPrompt,
        conv.contextStrategyState,
      );

      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);

      let accText = '';
      let accReasoning = '';
      let lastUsage = assistantPlaceholder.usageMetadata;
      let lastFlushTs = Date.now();
      let handedOffToFailover = false;

      try {
        const adapter = getProviderAdapter(activeProviderId);
        const result = await adapter.streamChat(
          {
            apiKey: rawApiKey,
            baseUrl: account.customBaseUrl,
            model: modelDef,
            messages: prepared.messagesToSend,
            systemPrompt: prepared.systemPromptWithContext,
            thinkingCapability: capability,
            thinkingSelection: validatedThinking,
            signal: controller.signal,
          },
          (chunk) => {
            if (chunk.textDelta) accText += chunk.textDelta;
            if (chunk.reasoningSummaryDelta) accReasoning += chunk.reasoningSummaryDelta;
            if (chunk.usage) lastUsage = chunk.usage;

            const snapshotMsg: ChatMessage = {
              ...assistantPlaceholder,
              rawMarkdown: accText,
              reasoningSummary: accReasoning || undefined,
              usageMetadata: lastUsage,
              updatedAt: nowIso(),
            };
            setActiveMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? snapshotMsg : m)),
            );

            // Periodically checkpoint streamed progress to IndexedDB/SQLite so sudden crashes never lose text
            if (Date.now() - lastFlushTs > 1500) {
              lastFlushTs = Date.now();
              storage.saveMessage(snapshotMsg).catch(() => {});
            }
          },
        );

        const rawUsage = result.usage ?? lastUsage;
        const turnCost = computeTurnCost(activeProviderId, modelDef.modelId, rawUsage);
        const enrichedUsage = rawUsage
          ? {
              ...rawUsage,
              exactCostUsd: turnCost.isExact ? turnCost.costUsd : rawUsage.exactCostUsd,
              estimatedCostUsd: !turnCost.isExact ? turnCost.costUsd : undefined,
            }
          : undefined;
        const doneAt = nowIso();

        const completedMsg: ChatMessage = {
          ...assistantPlaceholder,
          rawMarkdown: result.fullText || accText,
          reasoningSummary: (result.reasoningSummary || accReasoning) || undefined,
          usageMetadata: enrichedUsage,
          apiParameterSnapshot: result.thinkingApiFragment ?? undefined,
          status: 'complete',
          updatedAt: doneAt,
        };

        await storage.saveMessage(completedMsg);
        const finalMessages = [...historyBeforeAssistant, completedMsg];
        setActiveMessages(finalMessages);

        // Persist per-query & cumulative usage stats on this API key profile
        const latestAccountsForUsage = await storage.listAccounts();
        const freshAccForUsage = latestAccountsForUsage.find((a) => a.id === account.id);
        if (freshAccForUsage) {
          const nextUsageStats = accumulateAccountLocalUsage(
            freshAccForUsage.localUsageStats,
            enrichedUsage,
            turnCost,
            doneAt,
          );
          await storage.saveAccount({
            ...freshAccForUsage,
            lastHealthStatus: 'valid',
            localUsageStats: nextUsageStats,
            updatedAt: doneAt,
          });
          setAccounts(await storage.listAccounts());
        }

        // Refresh live credit balance after query when supported by provider (e.g. OpenRouter)
        if (adapter.fetchLiveCredits) {
          void refreshLiveCreditsForAccount(account.id).catch(() => {});
        }

        const updatedConv: Conversation = {
          ...conv,
          activeProviderId,
          activeAccountId: account.id,
          activeModelId: modelDef.modelId,
          activeThinkingSelection: validatedThinking,
          messageCount: finalMessages.length,
          lastMessagePreview: completedMsg.rawMarkdown.replace(/\s+/g, ' ').slice(0, 140),
          updatedAt: doneAt,
        };
        await storage.saveConversation(updatedConv);
        setActiveConversation(updatedConv);
        await refreshConversationList();
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          (err instanceof ProviderError && err.code === 'aborted');

        const errMsg = err instanceof Error ? err.message : String(err);
        const guidance = err instanceof ProviderError ? err.guidance : undefined;
        const errCode = err instanceof ProviderError ? err.code : 'provider_error';
        let suggestedReplacementModelId: string | undefined;
        let suggestedBackupAccountId: string | undefined;

        if (!isAbort && err instanceof ProviderError && err.code === 'model_unavailable') {
          // Auto-hide this retired/blocked model for this specific API key so it won't clutter future chats!
          const latestAccounts = await storage.listAccounts();
          const freshAccount = latestAccounts.find((a) => a.id === account.id) ?? account;
          const prevUnavailable = freshAccount.unavailableModelIds ?? [];
          const nextUnavailable = prevUnavailable.includes(modelDef.modelId)
            ? prevUnavailable
            : [...prevUnavailable, modelDef.modelId];

          let nextDiscoveredIds = freshAccount.discoveredModelIds;
          const parsedReplacement =
            err.suggestedReplacementModelId && err.suggestedReplacementModelId !== modelDef.modelId
              ? err.suggestedReplacementModelId
              : undefined;

          let latestModels = models;
          if (parsedReplacement) {
            // Ensure the provider-recommended replacement model exists in our registry & key list
            if (!latestModels.some((m) => m.providerId === activeProviderId && m.modelId === parsedReplacement)) {
              const newDef = resolveDiscoveredModel(activeProviderId, parsedReplacement, 'discovered');
              await storage.saveModel(newDef);
              latestModels = mergeWithBuiltinModels(await storage.listModels());
              setModels(latestModels);
            }
            if (nextDiscoveredIds && !nextDiscoveredIds.includes(parsedReplacement)) {
              nextDiscoveredIds = [parsedReplacement, ...nextDiscoveredIds];
            }
          }

          const updatedAccount: AccountProfile = {
            ...freshAccount,
            unavailableModelIds: nextUnavailable,
            discoveredModelIds: nextDiscoveredIds,
            updatedAt: nowIso(),
          };
          await storage.saveAccount(updatedAccount);
          setAccounts(await storage.listAccounts());

          const remainingModels = resolveModelsForAccountList(
            activeProviderId,
            updatedAccount,
            latestModels,
          );
          suggestedReplacementModelId =
            parsedReplacement ??
            remainingModels.find((m) => m.modelId !== modelDef.modelId)?.modelId;
        } else if (
          !isAbort &&
          err instanceof ProviderError &&
          (err.code === 'rate_limit' || err.code === 'out_of_credits')
        ) {
          // On quota/rate-limit/out-of-credits errors: never silently switch,
          // instead suggest the best lighter model AND any configured backup key for this provider!
          const latestAccounts = await storage.listAccounts();
          const freshAcc = latestAccounts.find((a) => a.id === account.id) ?? account;
          const availableModels = resolveModelsForAccountList(activeProviderId, freshAcc, models);
          const lighter = pickLighterModelForQuotaRecovery(
            activeProviderId,
            modelDef.modelId,
            availableModels,
          );
          suggestedReplacementModelId = lighter?.modelId;

          const backupAcc = latestAccounts.find(
            (a) =>
              a.providerId === activeProviderId &&
              a.id !== account.id &&
              a.lastHealthStatus !== 'invalid',
          );
          suggestedBackupAccountId = backupAcc?.id;

          // Strictly OPT-IN Transparent Auto-Failover (max 1 hop, visibly badged on the reply)
          const failoverCfg = preferences.autoFailoverConfig;
          if (failoverCfg?.enabled && !override?.isFailoverRetry) {
            if (failoverCfg.preferBackupKey && backupAcc) {
              const note = `Auto-failover: switched key "${account.label}" → "${backupAcc.label}" (${err.code.replace('_', ' ')})`;
              await storage.deleteMessage(conv.id, assistantMsgId);
              handedOffToFailover = true;
              setActiveAccountId(backupAcc.id);
              pushToast({
                kind: 'info',
                title: 'Auto-Failover Activated',
                detail: note,
              });
              await runAssistantTurn(conv, historyBeforeAssistant, {
                accountId: backupAcc.id,
                modelId: modelDef.modelId,
                thinkingSelection: validatedThinking,
                isFailoverRetry: true,
                failoverNote: note,
              });
              return;
            }
            if (failoverCfg.fallbackToLighterModel && lighter) {
              const note = `Auto-failover: switched model ${modelDef.displayName} → ${lighter.displayName} (${err.code.replace('_', ' ')})`;
              await storage.deleteMessage(conv.id, assistantMsgId);
              handedOffToFailover = true;
              setActiveModelId(lighter.modelId);
              pushToast({
                kind: 'info',
                title: 'Auto-Failover Activated',
                detail: note,
              });
              await runAssistantTurn(conv, historyBeforeAssistant, {
                accountId: account.id,
                modelId: lighter.modelId,
                modelDef: lighter,
                isFailoverRetry: true,
                failoverNote: note,
              });
              return;
            }
          }
        }

        const failedOrInterrupted: ChatMessage = {
          ...assistantPlaceholder,
          rawMarkdown: accText,
          reasoningSummary: accReasoning || undefined,
          usageMetadata: lastUsage,
          status: isAbort ? 'interrupted' : 'error',
          errorCode: isAbort ? 'aborted' : errCode,
          errorDetails: isAbort
            ? 'Generation stopped by user. Partial response preserved.'
            : `${errMsg}${guidance ? `\n${guidance}` : ''}`,
          suggestedReplacementModelId,
          suggestedBackupAccountId,
          updatedAt: nowIso(),
        };

        await storage.saveMessage(failedOrInterrupted);
        const finalMessages = [...historyBeforeAssistant, failedOrInterrupted];
        setActiveMessages(finalMessages);

        const updatedConv: Conversation = {
          ...conv,
          messageCount: finalMessages.length,
          updatedAt: nowIso(),
        };
        await storage.saveConversation(updatedConv);
        setActiveConversation(updatedConv);
        await refreshConversationList();

        if (!isAbort) {
          // Reflect credential/rate-limit/out-of-credits health on the account profile
          if (
            err instanceof ProviderError &&
            (err.code === 'invalid_key' ||
              err.code === 'rate_limit' ||
              err.code === 'out_of_credits')
          ) {
            const latestAccounts = await storage.listAccounts();
            const freshAcc = latestAccounts.find((a) => a.id === account.id) ?? account;
            await storage.saveAccount({
              ...freshAcc,
              lastHealthStatus: err.code === 'invalid_key' ? 'invalid' : 'rate_limited',
              lastHealthMessage: err.message,
              lastValidatedAt: nowIso(),
              updatedAt: nowIso(),
            });
            setAccounts(await storage.listAccounts());
          }
          pushToast({
            kind:
              err instanceof ProviderError &&
              (err.code === 'model_unavailable' ||
                err.code === 'rate_limit' ||
                err.code === 'out_of_credits')
                ? 'warning'
                : 'error',
            title:
              err instanceof ProviderError && err.code === 'model_unavailable'
                ? `Hidden unavailable model for "${account.label}"`
                : err instanceof ProviderError && err.code === 'out_of_credits'
                  ? `Out of credits / quota on "${account.label}"`
                  : err instanceof ProviderError
                    ? err.code.replace('_', ' ')
                    : 'Request Failed',
            detail:
              err instanceof ProviderError &&
              err.code === 'model_unavailable' &&
              suggestedReplacementModelId
                ? `${modelDef.modelId} is unavailable on this key. Click "Switch to ${suggestedReplacementModelId} & Retry" below.`
                : errMsg,
          });
        }
      } finally {
        if (!handedOffToFailover) {
          setIsStreaming(false);
          abortRef.current = null;
        }
      }
    },
    [
      accounts,
      models,
      activeAccountId,
      activeProviderId,
      activeModelId,
      activeThinkingSelection,
      vault,
      vaultStatus,
      getModelById,
      mergeWithBuiltinModels,
      resolveModelsForAccountList,
      storage,
      preferences.defaultSystemPrompt,
      preferences.autoFailoverConfig,
      refreshConversationList,
      refreshLiveCreditsForAccount,
      pushToast,
    ],
  );

  const sendMessage = useCallback(
    async (promptText: string, attachments?: ChatAttachment[]) => {
      const cleaned = promptText.trim();
      const validAttachments = attachments && attachments.length > 0 ? attachments : undefined;
      if ((!cleaned && !validAttachments) || isStreaming) return;

      const now = nowIso();
      let conv = activeConversation;
      let currentMsgs = activeMessages;
      const previewSource = cleaned || validAttachments?.map((a) => `[${a.name}]`).join(' ') || 'New Conversation';

      if (!conv) {
        const autoTitle = polishConversationTitle(previewSource);
        const persona = getPersonaById(activePersonaId, preferences.customPersonas);
        const effectivePrompt =
          persona.id === 'balanced' && preferences.defaultSystemPrompt
            ? preferences.defaultSystemPrompt
            : persona.systemPrompt;
        conv = {
          id: createId('conv'),
          title: autoTitle,
          personaId: persona.id,
          systemPrompt: effectivePrompt,
          activeProviderId,
          activeAccountId,
          activeModelId,
          activeThinkingSelection,
          messageCount: 0,
          lastMessagePreview: previewSource.slice(0, 140),
          createdAt: now,
          updatedAt: now,
        };
        await storage.saveConversation(conv);
        setActiveConversation(conv);
        currentMsgs = [];
      }

      const nextSeq =
        currentMsgs.length > 0 ? Math.max(...currentMsgs.map((m) => m.sequenceIndex)) + 1 : 0;

      const userMsg: ChatMessage = {
        id: createId('msg'),
        conversationId: conv.id,
        sequenceIndex: nextSeq,
        role: 'user',
        rawMarkdown: cleaned,
        attachments: validAttachments,
        status: 'complete',
        createdAt: now,
        updatedAt: now,
      };

      await storage.saveMessage(userMsg);
      const updatedMsgs = [...currentMsgs, userMsg];
      setActiveMessages(updatedMsgs);

      const updatedConv: Conversation = {
        ...conv,
        messageCount: updatedMsgs.length,
        lastMessagePreview: previewSource.slice(0, 140),
        updatedAt: now,
      };
      await storage.saveConversation(updatedConv);
      setActiveConversation(updatedConv);
      await refreshConversationList();

      await runAssistantTurn(updatedConv, updatedMsgs);
    },
    [
      isStreaming,
      activeConversation,
      activeMessages,
      preferences.defaultSystemPrompt,
      preferences.customPersonas,
      activePersonaId,
      activeProviderId,
      activeAccountId,
      activeModelId,
      activeThinkingSelection,
      storage,
      refreshConversationList,
      runAssistantTurn,
    ],
  );

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    compareAbortRef.current?.abort();
  }, []);

  const dismissCompareSession = useCallback(() => {
    compareAbortRef.current?.abort();
    setCompareSession(null);
  }, []);

  const sendComparePrompt = useCallback(
    async (
      promptText: string,
      targetB: CompareTargetConfig,
      attachments?: ChatAttachment[],
    ) => {
      const cleaned = promptText.trim();
      const validAttachments = attachments && attachments.length > 0 ? attachments : undefined;
      if ((!cleaned && !validAttachments) || isStreaming) return;

      const accountA = accounts.find((a) => a.id === activeAccountId);
      const accountB =
        accounts.find((a) => a.id === targetB.accountId) ??
        accounts.find((a) => a.providerId === targetB.providerId);

      if (!accountA || !accountB) {
        pushToast({
          kind: 'warning',
          title: 'Configure API keys for both models first',
          detail: 'Side-by-side compare requires an active API key for both Model A and Model B.',
        });
        return;
      }

      const [keyA, keyB] = await Promise.all([
        vault.getSecret(accountA.credentialRef),
        vault.getSecret(accountB.credentialRef),
      ]);
      if (!keyA || !keyB) {
        pushToast({
          kind: 'warning',
          title: 'Missing or locked API key',
          detail: 'Unlock or re-enter your API keys in API Key Configuration.',
        });
        return;
      }

      const now = nowIso();
      let conv = activeConversation;
      let currentMsgs = activeMessages;
      const previewSource = cleaned || validAttachments?.map((a) => `[${a.name}]`).join(' ') || 'Model Comparison';

      if (!conv) {
        const autoTitle = polishConversationTitle(previewSource);
        const persona = getPersonaById(activePersonaId, preferences.customPersonas);
        const effectivePrompt =
          persona.id === 'balanced' && preferences.defaultSystemPrompt
            ? preferences.defaultSystemPrompt
            : persona.systemPrompt;
        conv = {
          id: createId('conv'),
          title: autoTitle,
          personaId: persona.id,
          systemPrompt: effectivePrompt,
          activeProviderId,
          activeAccountId,
          activeModelId,
          activeThinkingSelection,
          messageCount: 0,
          lastMessagePreview: previewSource.slice(0, 140),
          createdAt: now,
          updatedAt: now,
        };
        await storage.saveConversation(conv);
        setActiveConversation(conv);
        currentMsgs = [];
      }

      const nextSeq =
        currentMsgs.length > 0 ? Math.max(...currentMsgs.map((m) => m.sequenceIndex)) + 1 : 0;
      const userMsg: ChatMessage = {
        id: createId('msg'),
        conversationId: conv.id,
        sequenceIndex: nextSeq,
        role: 'user',
        rawMarkdown: cleaned,
        attachments: validAttachments,
        status: 'complete',
        createdAt: now,
        updatedAt: now,
      };
      await storage.saveMessage(userMsg);
      const updatedMsgs = [...currentMsgs, userMsg];
      setActiveMessages(updatedMsgs);

      const updatedConv: Conversation = {
        ...conv,
        messageCount: updatedMsgs.length,
        lastMessagePreview: previewSource.slice(0, 140),
        updatedAt: now,
      };
      await storage.saveConversation(updatedConv);
      setActiveConversation(updatedConv);
      await refreshConversationList();

      const modelA =
        getModelById(activeProviderId, activeModelId) ??
        resolveDiscoveredModel(activeProviderId, activeModelId, 'discovered');
      const modelB =
        getModelById(targetB.providerId, targetB.modelId) ??
        resolveDiscoveredModel(targetB.providerId, targetB.modelId, 'discovered');

      const capA = getEffectiveThinkingCapability(modelA);
      const capB = getEffectiveThinkingCapability(modelB);
      const { selection: thinkA } = validateThinkingSelection(capA, activeThinkingSelection);
      const { selection: thinkB } = validateThinkingSelection(capB, targetB.thinkingSelection);

      const prepared = prepareMessagesForApi(
        updatedMsgs,
        updatedConv.systemPrompt ?? preferences.defaultSystemPrompt,
        updatedConv.contextStrategyState,
      );

      const initialLeft: CompareCandidate = {
        providerId: activeProviderId,
        accountProfileId: accountA.id,
        accountLabelSnapshot: accountA.label,
        modelId: modelA.modelId,
        modelDisplayNameSnapshot: modelA.displayName,
        thinkingConfigUsed: thinkA,
        rawMarkdown: '',
        status: 'streaming',
      };
      const initialRight: CompareCandidate = {
        providerId: targetB.providerId,
        accountProfileId: accountB.id,
        accountLabelSnapshot: accountB.label,
        modelId: modelB.modelId,
        modelDisplayNameSnapshot: modelB.displayName,
        thinkingConfigUsed: thinkB,
        rawMarkdown: '',
        status: 'streaming',
      };

      setCompareSession({
        conversationId: updatedConv.id,
        userMessageId: userMsg.id,
        left: initialLeft,
        right: initialRight,
      });

      const controller = new AbortController();
      compareAbortRef.current = controller;
      setIsStreaming(true);

      const streamCandidate = async (
        side: 'left' | 'right',
        providerId: ProviderId,
        account: AccountProfile,
        apiKey: string,
        modelDef: ModelDefinition,
        capability: ThinkingCapability,
        thinkingSelection: ThinkingSelection,
      ) => {
        let accText = '';
        let accReasoning = '';
        let lastUsage: MessageUsageMetadata | undefined;
        try {
          const adapter = getProviderAdapter(providerId);
          const res = await adapter.streamChat(
            {
              apiKey,
              baseUrl: account.customBaseUrl,
              model: modelDef,
              messages: prepared.messagesToSend,
              systemPrompt: prepared.systemPromptWithContext,
              thinkingCapability: capability,
              thinkingSelection,
              signal: controller.signal,
            },
            (chunk) => {
              if (chunk.textDelta) accText += chunk.textDelta;
              if (chunk.reasoningSummaryDelta) accReasoning += chunk.reasoningSummaryDelta;
              if (chunk.usage) lastUsage = chunk.usage;
              setCompareSession((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  [side]: {
                    ...prev[side],
                    rawMarkdown: accText,
                    reasoningSummary: accReasoning || undefined,
                    usageMetadata: lastUsage,
                  },
                };
              });
            },
          );

          const rawUsage = res.usage ?? lastUsage;
          const turnCost = computeTurnCost(providerId, modelDef.modelId, rawUsage);
          const enrichedUsage = rawUsage
            ? {
                ...rawUsage,
                exactCostUsd: turnCost.isExact ? turnCost.costUsd : rawUsage.exactCostUsd,
                estimatedCostUsd: !turnCost.isExact ? turnCost.costUsd : undefined,
              }
            : undefined;

          setCompareSession((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              [side]: {
                ...prev[side],
                rawMarkdown: res.fullText || accText,
                reasoningSummary: (res.reasoningSummary || accReasoning) || undefined,
                usageMetadata: enrichedUsage,
                apiParameterSnapshot: res.thinkingApiFragment ?? undefined,
                status: 'complete',
              },
            };
          });
        } catch (err) {
          const isAborted = err instanceof ProviderError && err.code === 'aborted';
          setCompareSession((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              [side]: {
                ...prev[side],
                rawMarkdown: accText,
                status: isAborted ? 'interrupted' : 'error',
                errorDetails: err instanceof Error ? err.message : String(err),
              },
            };
          });
        }
      };

      try {
        await Promise.all([
          streamCandidate('left', activeProviderId, accountA, keyA, modelA, capA, thinkA),
          streamCandidate('right', targetB.providerId, accountB, keyB, modelB, capB, thinkB),
        ]);
      } finally {
        setIsStreaming(false);
        compareAbortRef.current = null;
      }
    },
    [
      isStreaming,
      accounts,
      activeAccountId,
      activeProviderId,
      activeModelId,
      activeThinkingSelection,
      activeConversation,
      activeMessages,
      activePersonaId,
      preferences.customPersonas,
      preferences.defaultSystemPrompt,
      vault,
      storage,
      getModelById,
      refreshConversationList,
      pushToast,
    ],
  );

  const resolveCompareSession = useCallback(
    async (choice: 'left' | 'right' | 'both') => {
      if (!compareSession) return;
      const conv = await storage.getConversation(compareSession.conversationId);
      if (!conv) {
        setCompareSession(null);
        return;
      }
      const existingMsgs = await storage.getMessages(conv.id);
      let nextSeq =
        existingMsgs.length > 0 ? Math.max(...existingMsgs.map((m) => m.sequenceIndex)) + 1 : 0;

      const selectedCandidates =
        choice === 'left'
          ? [compareSession.left]
          : choice === 'right'
            ? [compareSession.right]
            : [compareSession.left, compareSession.right];

      const now = nowIso();
      const savedNew: ChatMessage[] = [];
      for (const cand of selectedCandidates) {
        const msg: ChatMessage = {
          id: createId('msg'),
          conversationId: conv.id,
          sequenceIndex: nextSeq++,
          role: 'assistant',
          rawMarkdown: cand.rawMarkdown || (cand.errorDetails ? `Error: ${cand.errorDetails}` : ''),
          reasoningSummary: cand.reasoningSummary,
          providerId: cand.providerId,
          accountProfileId: cand.accountProfileId,
          accountLabelSnapshot: cand.accountLabelSnapshot,
          modelId: cand.modelId,
          modelDisplayNameSnapshot: cand.modelDisplayNameSnapshot,
          thinkingConfigUsed: cand.thinkingConfigUsed,
          apiParameterSnapshot: cand.apiParameterSnapshot,
          usageMetadata: cand.usageMetadata,
          status: cand.status === 'streaming' ? 'complete' : cand.status,
          errorDetails: cand.errorDetails,
          createdAt: now,
          updatedAt: now,
        };
        await storage.saveMessage(msg);
        savedNew.push(msg);
      }

      const finalMsgs = [...existingMsgs, ...savedNew];
      const lastSaved = savedNew[savedNew.length - 1];
      const updatedConv: Conversation = {
        ...conv,
        messageCount: finalMsgs.length,
        lastMessagePreview: (lastSaved?.rawMarkdown || conv.lastMessagePreview || '').slice(0, 140),
        updatedAt: now,
      };
      await storage.saveConversation(updatedConv);
      if (activeConversation?.id === conv.id) {
        setActiveConversation(updatedConv);
        setActiveMessages(finalMsgs);
      }
      setCompareSession(null);
      await refreshConversationList();
      pushToast({
        kind: 'success',
        title:
          choice === 'both'
            ? 'Kept both model responses in conversation'
            : `Kept ${selectedCandidates[0].modelDisplayNameSnapshot} response`,
      });
    },
    [compareSession, storage, activeConversation?.id, refreshConversationList, pushToast],
  );

  const regenerateAssistantMessage = useCallback(
    async (assistantMessageId: string) => {
      if (!activeConversation || isStreaming) return;
      const idx = activeMessages.findIndex((m) => m.id === assistantMessageId);
      if (idx === -1) return;
      const target = activeMessages[idx];
      const priorMsgs = activeMessages.slice(0, idx);
      await storage.deleteMessagesAfter(activeConversation.id, target.sequenceIndex - 1);
      setActiveMessages(priorMsgs);
      await runAssistantTurn(activeConversation, priorMsgs);
    },
    [activeConversation, isStreaming, activeMessages, storage, runAssistantTurn],
  );

  const switchModelAndRetryMessage = useCallback(
    async (assistantMessageId: string, replacementModelId: string) => {
      if (!activeConversation || isStreaming || !replacementModelId.trim()) return;
      const idx = activeMessages.findIndex((m) => m.id === assistantMessageId);
      if (idx === -1) return;
      const target = activeMessages[idx];
      const targetProvider = target.providerId ?? activeProviderId;

      let chosenDef = getModelById(targetProvider, replacementModelId);
      if (!chosenDef) {
        chosenDef = resolveDiscoveredModel(targetProvider, replacementModelId, 'discovered');
        await storage.saveModel(chosenDef);
        setModels(mergeWithBuiltinModels(await storage.listModels()));
      }

      const cap = getEffectiveThinkingCapability(chosenDef);
      const savedPref = preferences.perModelThinkingPrefs[chosenDef.compositeId];
      const validated = validateThinkingSelection(cap, savedPref);

      setActiveModelId(chosenDef.modelId);
      setActiveThinkingSelection(validated.selection);
      setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);

      // Update default model for this provider if the previous default was the unavailable model
      if (preferences.defaultModelByProvider[targetProvider] === target.modelId) {
        await updatePreferences({
          defaultModelByProvider: { [targetProvider]: chosenDef.modelId },
        });
      }

      const updatedConv: Conversation = {
        ...activeConversation,
        activeProviderId: targetProvider,
        activeModelId: chosenDef.modelId,
        activeThinkingSelection: validated.selection,
      };
      setActiveConversation(updatedConv);
      await storage.saveConversation(updatedConv);

      const priorMsgs = activeMessages.slice(0, idx);
      await storage.deleteMessagesAfter(updatedConv.id, target.sequenceIndex - 1);
      setActiveMessages(priorMsgs);

      await runAssistantTurn(updatedConv, priorMsgs, {
        modelId: chosenDef.modelId,
        thinkingSelection: validated.selection,
        modelDef: chosenDef,
      });
    },
    [
      activeConversation,
      isStreaming,
      activeMessages,
      activeProviderId,
      getModelById,
      mergeWithBuiltinModels,
      preferences.perModelThinkingPrefs,
      preferences.defaultModelByProvider,
      updatePreferences,
      storage,
      runAssistantTurn,
    ],
  );

  const switchAccountAndRetryMessage = useCallback(
    async (assistantMessageId: string, backupAccountId: string) => {
      if (!activeConversation || isStreaming || !backupAccountId) return;
      const idx = activeMessages.findIndex((m) => m.id === assistantMessageId);
      if (idx === -1) return;
      const target = activeMessages[idx];
      const backupAccount = accounts.find((a) => a.id === backupAccountId);
      if (!backupAccount) return;

      const targetProvider = backupAccount.providerId;
      const scoped = resolveModelsForAccountList(targetProvider, backupAccount, models);
      const chosenDef =
        scoped.find((m) => m.modelId === activeModelId) ??
        scoped.find((m) => m.modelId === preferences.defaultModelByProvider[targetProvider]) ??
        scoped[0] ??
        getModelById(targetProvider, activeModelId);

      const cap = getEffectiveThinkingCapability(chosenDef);
      const savedPref = chosenDef ? preferences.perModelThinkingPrefs[chosenDef.compositeId] : undefined;
      const validated = validateThinkingSelection(cap, savedPref);

      setActiveAccountId(backupAccount.id);
      if (chosenDef) {
        setActiveModelId(chosenDef.modelId);
        setActiveThinkingSelection(validated.selection);
        setThinkingAdjustmentNotice(validated.adjustmentReason ?? null);
      }

      const updatedConv: Conversation = {
        ...activeConversation,
        activeProviderId: targetProvider,
        activeAccountId: backupAccount.id,
        activeModelId: chosenDef?.modelId ?? activeModelId,
        activeThinkingSelection: validated.selection,
      };
      setActiveConversation(updatedConv);
      await storage.saveConversation(updatedConv);

      const priorMsgs = activeMessages.slice(0, idx);
      await storage.deleteMessagesAfter(updatedConv.id, target.sequenceIndex - 1);
      setActiveMessages(priorMsgs);

      await runAssistantTurn(updatedConv, priorMsgs, {
        accountId: backupAccount.id,
        modelId: chosenDef?.modelId ?? activeModelId,
        thinkingSelection: validated.selection,
        modelDef: chosenDef,
      });
    },
    [
      activeConversation,
      isStreaming,
      activeMessages,
      accounts,
      models,
      activeModelId,
      preferences.defaultModelByProvider,
      preferences.perModelThinkingPrefs,
      resolveModelsForAccountList,
      getModelById,
      storage,
      runAssistantTurn,
    ],
  );

  const editAndResendUserMessage = useCallback(
    async (userMessageId: string, newText: string) => {
      if (!activeConversation || isStreaming || !newText.trim()) return;
      const idx = activeMessages.findIndex((m) => m.id === userMessageId);
      if (idx === -1) return;
      const target = activeMessages[idx];
      await storage.deleteMessagesAfter(activeConversation.id, target.sequenceIndex);
      const updatedUserMsg: ChatMessage = {
        ...target,
        rawMarkdown: newText.trim(),
        updatedAt: nowIso(),
      };
      await storage.saveMessage(updatedUserMsg);
      const nextMsgs = [...activeMessages.slice(0, idx), updatedUserMsg];
      setActiveMessages(nextMsgs);
      await runAssistantTurn(activeConversation, nextMsgs);
    },
    [activeConversation, isStreaming, activeMessages, storage, runAssistantTurn],
  );

  const deleteSingleMessage = useCallback(
    async (messageId: string) => {
      if (!activeConversation || isStreaming) return;
      await storage.deleteMessage(activeConversation.id, messageId);
      const nextMsgs = activeMessages.filter((m) => m.id !== messageId);
      setActiveMessages(nextMsgs);
      const updatedConv: Conversation = {
        ...activeConversation,
        messageCount: nextMsgs.length,
        updatedAt: nowIso(),
      };
      await storage.saveConversation(updatedConv);
      setActiveConversation(updatedConv);
      await refreshConversationList();
    },
    [activeConversation, isStreaming, storage, activeMessages, refreshConversationList],
  );

  const generateAiContextSummary = useCallback(async () => {
    if (!activeConversation || activeMessages.length < 4) return;
    const account = accounts.find((a) => a.id === activeAccountId);
    if (!account) {
      pushToast({ kind: 'warning', title: 'Select a configured API key first' });
      return;
    }
    const rawKey = await vault.getSecret(account.credentialRef);
    if (!rawKey) return;
    const modelDef = getModelById(activeProviderId, activeModelId);
    if (!modelDef) return;

    const keepRecent = 4;
    const toSummarize = activeMessages.slice(0, -keepRecent);
    if (toSummarize.length === 0) return;

    const transcript = toSummarize
      .map((m) => `${m.role.toUpperCase()}: ${m.rawMarkdown.slice(0, 2000)}`)
      .join('\n\n');

    const adapter = getProviderAdapter(activeProviderId);
    const res = await adapter.streamChat(
      {
        apiKey: rawKey,
        baseUrl: account.customBaseUrl,
        model: modelDef,
        messages: [
          {
            role: 'user',
            content: `Produce a dense, factual context summary preserving key decisions, technical details, code symbols, and open questions from this earlier part of the conversation:\n\n${transcript}`,
          },
        ],
        systemPrompt: 'Summarize accurately for continuation context. Do not drop technical details.',
        thinkingCapability: { kind: 'unsupported', reason: 'Summary helper' },
        maxOutputTokens: 1500,
      },
      () => {},
    );

    const lastSummarizedSeq = toSummarize[toSummarize.length - 1].sequenceIndex;
    await updateContextStrategy({
      mode: 'summary_checkpoint',
      summaryText: res.fullText,
      summarizedUpToSequence: lastSummarizedSeq,
      updatedAt: nowIso(),
    });
    pushToast({
      kind: 'success',
      title: 'Non-Destructive Context Summary Ready',
      detail: `Earlier ${toSummarize.length} messages summarized for API calls; 100% of original messages remain preserved locally and in EPUBs.`,
    });
  }, [
    activeConversation,
    activeMessages,
    accounts,
    activeAccountId,
    vault,
    getModelById,
    activeProviderId,
    activeModelId,
    updateContextStrategy,
    pushToast,
  ]);

  // EPUB Library & Edition Operations
  const openEpubCustomizer = useCallback((conversationId: string) => {
    setEpubModalAnthologyIds([]);
    setEpubModalConversationId(conversationId);
  }, []);

  const openAnthologyEpubCustomizer = useCallback((conversationIds: string[]) => {
    if (conversationIds.length === 0) return;
    setEpubModalAnthologyIds(conversationIds);
    setEpubModalConversationId(conversationIds[0]);
  }, []);

  const closeEpubCustomizer = useCallback(() => {
    setEpubModalConversationId(null);
    setEpubModalAnthologyIds([]);
  }, []);

  const rememberPublishingDefaults = useCallback(
    async (settings: EpubExportSettings) => {
      const remembered: Partial<EpubExportSettings> = {
        author: settings.author,
        language: settings.language,
        chapterMode: settings.chapterMode,
        includeUserQuestions: settings.includeUserQuestions,
        includeTimestamps: settings.includeTimestamps,
        includeProviderMetadata: settings.includeProviderMetadata,
        includeReasoningSummaries: settings.includeReasoningSummaries,
        includeToc: settings.includeToc,
        fontSizeScale: settings.fontSizeScale,
        fontFamily: settings.fontFamily,
        lineHeight: settings.lineHeight,
        coverTemplate: settings.coverTemplate === 'custom_image' ? 'editorial_classic' : settings.coverTemplate,
        showChapterNumbers: settings.showChapterNumbers,
        skipErroredTurns: settings.skipErroredTurns,
        bookPolishMode: settings.bookPolishMode,
      };
      await updatePreferences({ lastEpubSettings: remembered });
    },
    [updatePreferences],
  );

  const createEpubEdition = useCallback(
    async (
      conversationId: string,
      settings: EpubExportSettings,
    ): Promise<GeneratedEpubArtifact> => {
      // ALWAYS load complete persisted conversation + messages from storage (never rely on partial UI state)
      const [conv, allMsgs] = await Promise.all([
        storage.getConversation(conversationId),
        storage.getMessages(conversationId),
      ]);
      if (!conv) {
        throw new Error('Source conversation not found in storage.');
      }
      if (allMsgs.length === 0) {
        throw new Error('Cannot create an EPUB from an empty conversation.');
      }

      const artifact = await generateValidatedEpub(conv, allMsgs, settings);
      await storage.saveEdition(artifact.edition, artifact.epubBytes);
      setEditions(await storage.listEditions());
      await rememberPublishingDefaults(settings);
      await refreshStorageStats();

      pushToast({
        kind: 'success',
        title: `Created EPUB "${artifact.edition.bookTitle}" (${artifact.edition.editionName})`,
        detail: `Validated EPUB 3 (${artifact.edition.messageCountSnapshot} messages, ${artifact.edition.chapterCount} chapter${artifact.edition.chapterCount === 1 ? '' : 's'}).`,
      });
      return artifact;
    },
    [storage, rememberPublishingDefaults, refreshStorageStats, pushToast],
  );

  const createAnthologyEpubEdition = useCallback(
    async (
      conversationIds: string[],
      settings: EpubExportSettings,
    ): Promise<GeneratedEpubArtifact> => {
      const loaded = await Promise.all(
        conversationIds.map(async (id) => {
          const [conversation, messages] = await Promise.all([
            storage.getConversation(id),
            storage.getMessages(id),
          ]);
          return conversation && messages.length > 0 ? { conversation, messages } : null;
        }),
      );
      const validSources = loaded.filter(
        (x): x is { conversation: Conversation; messages: ChatMessage[] } => x !== null,
      );
      if (validSources.length === 0) {
        throw new Error('Selected conversations have no messages to compile into an Anthology EPUB.');
      }

      const artifact = await generateAnthologyEpub(validSources, settings);
      await storage.saveEdition(artifact.edition, artifact.epubBytes);
      setEditions(await storage.listEditions());
      await rememberPublishingDefaults(settings);
      await refreshStorageStats();

      pushToast({
        kind: 'success',
        title: `Created Anthology EPUB "${artifact.edition.bookTitle}"`,
        detail: `Compiled ${validSources.length} conversations (${artifact.edition.messageCountSnapshot} messages) into one validated EPUB 3.`,
      });
      return artifact;
    },
    [storage, rememberPublishingDefaults, refreshStorageStats, pushToast],
  );

  const renameEdition = useCallback(
    async (editionId: string, editionName: string, bookTitle: string) => {
      const existing = await storage.getEdition(editionId);
      if (!existing) return;
      const updated: EpubEdition = {
        ...existing,
        editionName: editionName.trim() || existing.editionName,
        bookTitle: bookTitle.trim() || existing.bookTitle,
      };
      await storage.updateEditionMetadata(updated);
      setEditions(await storage.listEditions());
      pushToast({ kind: 'success', title: 'Edition metadata updated' });
    },
    [storage, pushToast],
  );

  const deleteEdition = useCallback(
    async (editionId: string) => {
      await storage.deleteEdition(editionId);
      setEditions(await storage.listEditions());
      await refreshStorageStats();
      pushToast({ kind: 'info', title: 'EPUB edition deleted' });
    },
    [storage, refreshStorageStats, pushToast],
  );

  const getEditionBytes = useCallback(
    async (edition: EpubEdition) => storage.getEditionBinary(edition.binaryStorageKey),
    [storage],
  );

  const deliverEdition = useCallback(
    async (
      editionId: string,
      action: 'download' | 'send_to_kindle' | 'open_with_ereader' | 'share_epub',
    ): Promise<DeliveryResult> => {
      const edition = await storage.getEdition(editionId);
      if (!edition) {
        throw new Error('EPUB edition not found.');
      }
      const bytes = await storage.getEditionBinary(edition.binaryStorageKey);
      if (!bytes) {
        throw new Error('EPUB binary file missing from storage.');
      }

      let res: DeliveryResult;
      if (action === 'download') {
        res = await delivery.downloadOrSaveToDevice(edition, bytes);
      } else if (action === 'send_to_kindle') {
        res = await delivery.sendToKindle(edition, bytes);
      } else if (action === 'open_with_ereader') {
        res = await delivery.openWithEreader(edition, bytes);
      } else {
        res = await delivery.shareEpub(edition, bytes);
      }

      pushToast({
        kind: res.success ? 'success' : 'warning',
        title: res.targetApp || 'EPUB Delivery',
        detail: res.message,
      });
      return res;
    },
    [storage, delivery, pushToast],
  );

  const clearIncomingSharedContent = useCallback(() => {
    setIncomingSharedContent(null);
  }, []);

  const openKoboExportModal = useCallback((editionIds: string[]) => {
    if (editionIds.length === 0) return;
    setKoboModalEditionIds(editionIds);
  }, []);

  const closeKoboExportModal = useCallback(() => {
    setKoboModalEditionIds([]);
  }, []);

  const driveConnected = Boolean(driveAccessToken && Date.now() < driveTokenExpiresAt);

  const signInGoogleDrive = useCallback(
    async (options?: { forceAccountChooser?: boolean }): Promise<string | null> => {
      const { webClientId, androidClientId } = getEffectiveGoogleOAuthClientIds(preferences);
      if (!isAndroidNative && !webClientId) {
        pushToast({
          kind: 'warning',
          title: 'Google OAuth Client ID required',
          detail: 'Add your Google Cloud Web OAuth Client ID in Settings (or src/config/google-oauth.json) before signing in.',
        });
        return null;
      }

      try {
        const tokenInfo = await services.googleAuth.signIn({
          webClientId,
          androidClientId,
          scopes: GOOGLE_UNIFIED_SCOPES,
          forceAccountChooser: options?.forceAccountChooser,
        });
        setDriveAccessToken(tokenInfo.accessToken);
        setDriveTokenExpiresAt(tokenInfo.expiresAt);

        const profile = await fetchGoogleUserProfile(tokenInfo.accessToken);
        if (profile) {
          setGoogleUserProfile(profile);
          await updatePreferences({
            googleDriveSync: {
              clientId: preferences.googleDriveSync?.clientId || '',
              androidClientId: preferences.googleDriveSync?.androidClientId || '',
              syncEpubBinaries: preferences.googleDriveSync?.syncEpubBinaries ?? true,
              lastSyncedAt: preferences.googleDriveSync?.lastSyncedAt,
              connectedEmail: profile.email,
            },
          });
        }

        pushToast({
          kind: 'success',
          title: profile?.email ? `Signed in as ${profile.email}` : 'Signed in to Google Drive',
          detail: 'Ready for Export to Kobo (Rakuten Kobo folder) and optional Google Drive sync.',
        });
        return tokenInfo.accessToken;
      } catch (err) {
        pushToast({
          kind: 'error',
          title: 'Google Sign-In failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    },
    [isAndroidNative, preferences, services.googleAuth, updatePreferences, pushToast],
  );

  const exportEditionsToKoboDrive = useCallback(
    async (
      editionIds: string[],
      options: { folderPath: string; overwriteExisting: boolean },
    ): Promise<KoboDriveUploadResult[]> => {
      if (editionIds.length === 0) return [];
      const normalizedFolder = normalizeDriveFolderPath(options.folderPath);

      let token =
        driveAccessToken && Date.now() < driveTokenExpiresAt ? driveAccessToken : null;
      if (!token) {
        token = await signInGoogleDrive();
      }
      if (!token) {
        throw new Error('Sign in with your Google account to export EPUBs to Kobo via Google Drive.');
      }

      // Persist remembered Kobo folder path & overwrite preference
      await updatePreferences({
        koboDriveFolder: normalizedFolder,
        koboOverwriteExisting: options.overwriteExisting,
      });

      const results: KoboDriveUploadResult[] = [];
      for (const editionId of editionIds) {
        const edition = await storage.getEdition(editionId);
        if (!edition) continue;
        const bytes = await storage.getEditionBinary(edition.binaryStorageKey);
        if (!bytes) {
          throw new Error(`EPUB binary missing for "${edition.bookTitle}".`);
        }
        const uploaded = await uploadEpubToKoboDrive({
          accessToken: token,
          folderPath: normalizedFolder,
          filename: buildEpubFilename(edition),
          epubBytes: bytes,
          overwriteExisting: options.overwriteExisting,
          description: `${edition.bookTitle} (${edition.editionName}) — Published by AI-to-EPUB`,
        });
        results.push(uploaded);
      }

      if (results.length > 0) {
        pushToast({
          kind: 'success',
          title:
            results.length === 1
              ? `Exported "${results[0].finalFilename}" to Kobo`
              : `Exported ${results.length} EPUBs to Kobo`,
          detail: `Uploaded to Google Drive → ${normalizedFolder}. Tap Sync on your Kobo e-reader to download.`,
        });
      }
      return results;
    },
    [
      driveAccessToken,
      driveTokenExpiresAt,
      signInGoogleDrive,
      updatePreferences,
      storage,
      pushToast,
    ],
  );

  const syncWithGoogleDrive = useCallback(
    async (overrideAccessToken?: string): Promise<GoogleDriveSyncResult | null> => {
      const token =
        overrideAccessToken ||
        (driveAccessToken && Date.now() < driveTokenExpiresAt ? driveAccessToken : null);
      if (!token) {
        pushToast({
          kind: 'warning',
          title: 'Sign in with Google first',
          detail: 'Your Google Drive session is not connected or has expired.',
        });
        return null;
      }

      setDriveSyncing(true);
      try {
        const res = await syncWorkspaceWithGoogleDrive({
          accessToken: token,
          storage,
          currentPreferences: preferences,
          syncEpubBinaries: preferences.googleDriveSync?.syncEpubBinaries ?? true,
        });
        await reloadAllData();
        pushToast({
          kind: 'success',
          title: 'Google Drive sync complete',
          detail: `Merged ${res.conversationsMerged} conversations, ${res.editionsMerged} EPUB editions (${res.epubBinariesUploaded}↑ / ${res.epubBinariesDownloaded}↓ binaries).`,
        });
        return res;
      } catch (err) {
        pushToast({
          kind: 'error',
          title: 'Google Drive sync failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        return null;
      } finally {
        setDriveSyncing(false);
      }
    },
    [driveAccessToken, driveTokenExpiresAt, storage, preferences, reloadAllData, pushToast],
  );

  const signOutGoogleDrive = useCallback(async () => {
    try {
      await services.googleAuth.signOut(driveAccessToken ?? undefined);
    } catch {
      // Ignore revoke network errors
    }
    setDriveAccessToken(null);
    setDriveTokenExpiresAt(0);
    setGoogleUserProfile(null);
    pushToast({ kind: 'info', title: 'Signed out of Google Account' });
  }, [driveAccessToken, services.googleAuth, pushToast]);

  const value: AppContextValue = {
    isReady,
    isAndroidNative,
    activeNav,
    setActiveNav,
    preferences,
    updatePreferences,
    resolvedTheme,
    vaultStatus,
    storageStats,
    refreshStorageStats,
    enableVaultPassphrase,
    unlockVaultPassphrase,
    lockVault,
    disableVaultPassphrase,
    accounts,
    addAccount,
    updateAccount,
    deleteAccount,
    syncingAccountIds,
    testAndDiscoverForAccount,
    clearUnavailableModelsForAccount,
    refreshLiveCreditsForAccount,
    resetLocalUsageForAccount,
    models,
    getModelsForProvider,
    getAllCatalogModelsForProvider,
    getModelById,
    addManualModel,
    saveModelCapabilityOverride,
    deleteCustomModel,
    activeProviderId,
    activeAccountId,
    activeModelId,
    activeModel,
    activeThinkingCapability,
    activeThinkingSelection,
    thinkingAdjustmentNotice,
    selectProvider,
    selectAccount,
    selectModel,
    selectThinking,
    conversations,
    totalConversationCount,
    activeConversation,
    activeMessages,
    searchConversations,
    startNewChat,
    openConversation,
    renameConversation,
    polishConversationTitleById,
    togglePinConversation,
    setConversationTag,
    deleteConversation,
    deleteConversations,
    toggleStarMessage,
    branchConversationFromMessage,
    activePersonaId,
    setConversationPersona,
    saveCustomPersona,
    deleteCustomPersona,
    readerMode,
    setReaderMode,
    commandPaletteOpen,
    setCommandPaletteOpen,
    isStreaming,
    contextAssessment,
    compareSession,
    sendMessage,
    sendComparePrompt,
    resolveCompareSession,
    dismissCompareSession,
    stopGeneration,
    regenerateAssistantMessage,
    switchModelAndRetryMessage,
    switchAccountAndRetryMessage,
    editAndResendUserMessage,
    deleteSingleMessage,
    updateContextStrategy,
    generateAiContextSummary,
    editions,
    epubModalConversationId,
    epubModalAnthologyIds,
    openEpubCustomizer,
    openAnthologyEpubCustomizer,
    closeEpubCustomizer,
    createEpubEdition,
    createAnthologyEpubEdition,
    renameEdition,
    deleteEdition,
    deliverEdition,
    getEditionBytes,
    incomingSharedContent,
    clearIncomingSharedContent,
    koboModalEditionIds,
    openKoboExportModal,
    closeKoboExportModal,
    driveConnected,
    googleUserProfile,
    driveSyncing,
    signInGoogleDrive,
    syncWithGoogleDrive,
    exportEditionsToKoboDrive,
    signOutGoogleDrive,
    toasts,
    pushToast,
    dismissToast,
    reloadAllData,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within AppProvider');
  }
  return ctx;
}
