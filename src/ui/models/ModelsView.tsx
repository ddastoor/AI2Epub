import React, { useMemo, useState } from 'react';
import {
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { ModelDefinition, ProviderId, ThinkingCapability } from '@/core/types';
import {
  getEffectiveThinkingCapability,
  PROVIDER_LIST,
  PROVIDERS,
  UNSUPPORTED_THINKING,
} from '@/core/models/capability-registry';
import { formatRelativeDate } from '@/core/utils/ids';
import { useApp } from '@/core/store/AppContext';

export const ModelsView: React.FC = () => {
  const {
    accounts,
    syncingAccountIds,
    testAndDiscoverForAccount,
    clearUnavailableModelsForAccount,
    getModelsForProvider,
    getAllCatalogModelsForProvider,
    preferences,
    updatePreferences,
    addManualModel,
    saveModelCapabilityOverride,
    deleteCustomModel,
    selectModel,
    setActiveNav,
  } = useApp();

  const [selectedProvider, setSelectedProvider] = useState<ProviderId>('gemini');
  const [selectedAccountByProvider, setSelectedAccountByProvider] = useState<
    Partial<Record<ProviderId, string>>
  >({});
  const [viewMode, setViewMode] = useState<'key_live' | 'all_catalog'>('key_live');
  const [showRawApiList, setShowRawApiList] = useState(false);
  const [copiedRawList, setCopiedRawList] = useState(false);
  const [manualId, setManualId] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualCtx, setManualCtx] = useState('200000');
  const [manualOut, setManualOut] = useState('16384');

  // Capability Override Editor modal/inline state
  const [editingModel, setEditingModel] = useState<ModelDefinition | null>(null);
  const [overrideKind, setOverrideKind] = useState<ThinkingCapability['kind']>('unsupported');
  const [overrideLevelsCsv, setOverrideLevelsCsv] = useState('low,medium,high');
  const [overrideMinTokens, setOverrideMinTokens] = useState('1024');
  const [overrideMaxTokens, setOverrideMaxTokens] = useState('32768');
  const [overrideAllowOff, setOverrideAllowOff] = useState(true);

  const providerAccounts = useMemo(
    () => accounts.filter((a) => a.providerId === selectedProvider),
    [accounts, selectedProvider],
  );
  const selectedAccount = useMemo(() => {
    const explicitId = selectedAccountByProvider[selectedProvider];
    return (
      providerAccounts.find((a) => a.id === explicitId) ??
      providerAccounts.find((a) => a.id === preferences.defaultAccountByProvider[selectedProvider]) ??
      providerAccounts.find((a) => a.isDefaultForProvider) ??
      providerAccounts[0]
    );
  }, [
    providerAccounts,
    selectedAccountByProvider,
    selectedProvider,
    preferences.defaultAccountByProvider,
  ]);

  const liveKeyModels = useMemo(
    () => getModelsForProvider(selectedProvider, selectedAccount?.id),
    [getModelsForProvider, selectedProvider, selectedAccount?.id],
  );
  const allCatalogModels = useMemo(
    () => getAllCatalogModelsForProvider(selectedProvider),
    [getAllCatalogModelsForProvider, selectedProvider],
  );
  const hasSyncedLive = Boolean(
    selectedAccount?.discoveredModelIds && selectedAccount.discoveredModelIds.length > 0,
  );
  const isSyncingSelected = Boolean(
    selectedAccount && syncingAccountIds.includes(selectedAccount.id),
  );
  const filteredModels =
    viewMode === 'key_live' && hasSyncedLive ? liveKeyModels : allCatalogModels;
  const rawNames = selectedAccount?.discoveredRawModelNames ?? [];

  const openCapabilityEditor = (model: ModelDefinition) => {
    const cap = getEffectiveThinkingCapability(model);
    setEditingModel(model);
    setOverrideKind(cap.kind);
    if (cap.kind === 'discrete_levels') {
      setOverrideLevelsCsv(cap.options.map((o) => o.value).join(','));
      setOverrideAllowOff(Boolean(cap.allowOff));
    } else if (cap.kind === 'adaptive_effort') {
      setOverrideLevelsCsv(cap.effortOptions.map((o) => o.value).join(','));
      setOverrideAllowOff(cap.allowOff);
    } else if (cap.kind === 'token_budget') {
      setOverrideMinTokens(String(cap.minTokens));
      setOverrideMaxTokens(String(cap.maxTokens));
      setOverrideAllowOff(cap.allowOff);
    }
  };

  const handleSaveOverride = async () => {
    if (!editingModel) return;
    let nextCap: ThinkingCapability = UNSUPPORTED_THINKING;
    const levels = overrideLevelsCsv
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    if (overrideKind === 'discrete_levels' && levels.length > 0) {
      const paramType =
        editingModel.providerId === 'gemini'
          ? 'gemini_thinking_level'
          : editingModel.providerId === 'openai'
            ? 'openai_reasoning_effort'
            : 'openrouter_reasoning_effort';
      nextCap = {
        kind: 'discrete_levels',
        label: editingModel.providerId === 'gemini' ? 'Thinking Level' : 'Reasoning Effort',
        parameterType: paramType,
        options: levels.map((v) => ({
          value: v,
          label: v.charAt(0).toUpperCase() + v.slice(1),
        })),
        defaultValue: levels[Math.floor(levels.length / 2)] || levels[0],
        allowOff: overrideAllowOff,
      };
    } else if (overrideKind === 'token_budget') {
      const min = Math.max(0, Number(overrideMinTokens) || 1024);
      const max = Math.max(min + 1024, Number(overrideMaxTokens) || 32768);
      const paramType =
        editingModel.providerId === 'gemini'
          ? 'gemini_thinking_budget'
          : editingModel.providerId === 'claude'
            ? 'claude_budget_tokens'
            : 'openrouter_max_tokens';
      nextCap = {
        kind: 'token_budget',
        label: 'Thinking Token Budget',
        parameterType: paramType,
        allowOff: overrideAllowOff,
        allowAuto: editingModel.providerId !== 'claude',
        minTokens: min,
        maxTokens: max,
        presets: [
          { value: Math.max(min, 1024), label: 'Low' },
          { value: Math.min(max, 8192), label: 'Medium' },
          { value: Math.min(max, 24576), label: 'High' },
        ],
        defaultMode: editingModel.providerId === 'claude' ? 'off' : 'auto',
        defaultBudgetTokens: Math.min(max, 8192),
      };
    } else if (overrideKind === 'adaptive_effort' && levels.length > 0) {
      nextCap = {
        kind: 'adaptive_effort',
        label: 'Adaptive Thinking Effort',
        parameterType: 'claude_adaptive_effort',
        allowOff: overrideAllowOff,
        effortOptions: levels.map((v) => ({
          value: v,
          label: v.charAt(0).toUpperCase() + v.slice(1),
        })),
        defaultEnabled: true,
        defaultEffort: levels[Math.floor(levels.length / 2)] || levels[0],
      };
    }

    await saveModelCapabilityOverride(editingModel.compositeId, nextCap);
    setEditingModel(null);
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualId.trim()) return;
    await addManualModel({
      providerId: selectedProvider,
      modelId: manualId.trim(),
      displayName: manualName.trim() || manualId.trim(),
      contextWindow: Number(manualCtx) || 128000,
      maxOutputTokens: Number(manualOut) || 16384,
    });
    setManualId('');
    setManualName('');
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight">AI Models &amp; Capability Registry</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Inspect model-specific thinking/reasoning schemas, add manual model IDs, or override
            thinking parameters for newly released models without waiting for an app update.
          </p>
        </div>

        {/* Provider Tabs */}
        <div className="flex flex-wrap gap-2">
          {PROVIDER_LIST.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedProvider(p.id)}
              data-testid={`models-tab-${p.id}`}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                selectedProvider === p.id
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
              }`}
            >
              {p.name} ({getModelsForProvider(p.id).length})
            </button>
          ))}
        </div>

        {/* Live Key Model Discovery Panel (UI Equivalent of client.models.list()) */}
        <div
          data-testid="live-models-sync-panel"
          className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <KeyRound className="w-4 h-4 text-indigo-500 shrink-0" />
                <span>Live Models for Your {PROVIDERS[selectedProvider].shortName} API Key</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Automatically queries <code className="text-xs">models.list()</code> using your
                installed API key so the chat dropdown shows the exact models your key supports.
              </p>
            </div>

            {selectedAccount ? (
              <div className="flex flex-wrap items-center gap-2">
                {providerAccounts.length > 1 && (
                  <select
                    value={selectedAccount.id}
                    onChange={(e) =>
                      setSelectedAccountByProvider((prev) => ({
                        ...prev,
                        [selectedProvider]: e.target.value,
                      }))
                    }
                    aria-label="Select API key to inspect models"
                    data-testid="models-account-select"
                    className="px-2.5 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                  >
                    {providerAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} ({a.keyPreview})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={isSyncingSelected}
                  onClick={() => testAndDiscoverForAccount(selectedAccount.id)}
                  data-testid="models-sync-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSelected ? 'animate-spin' : ''}`} />
                  <span>{isSyncingSelected ? 'Syncing Models…' : 'Sync Models from Key'}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setActiveNav('accounts')}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                Add {PROVIDERS[selectedProvider].shortName} Key
              </button>
            )}
          </div>

          {selectedAccount && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {hasSyncedLive ? (
                  <>
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Synced {liveKeyModels.length} chat models for &quot;{selectedAccount.label}&quot;
                      {selectedAccount.lastModelsSyncedAt
                        ? ` (${formatRelativeDate(selectedAccount.lastModelsSyncedAt)})`
                        : ''}
                    </span>
                    <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-0.5">
                      <button
                        type="button"
                        onClick={() => setViewMode('key_live')}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                          viewMode === 'key_live'
                            ? 'bg-indigo-600 text-white'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Key&apos;s Live Models ({liveKeyModels.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('all_catalog')}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                          viewMode === 'all_catalog'
                            ? 'bg-indigo-600 text-white'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        All Catalog ({allCatalogModels.length})
                      </button>
                    </div>
                  </>
                ) : (
                  <span className="text-[var(--text-secondary)]">
                    Not synced yet for &quot;{selectedAccount.label}&quot; — click{' '}
                    <strong>Sync Models from Key</strong> to fetch your live model list.
                  </span>
                )}
              </div>

              {selectedAccount.unavailableModelIds &&
                selectedAccount.unavailableModelIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => clearUnavailableModelsForAccount(selectedAccount.id)}
                    data-testid="restore-hidden-models-btn"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs font-medium hover:bg-amber-500/20 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>
                      Restore {selectedAccount.unavailableModelIds.length} hidden unavailable model
                      {selectedAccount.unavailableModelIds.length === 1 ? '' : 's'}
                    </span>
                  </button>
                )}

              {rawNames.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowRawApiList((v) => !v)}
                  data-testid="raw-models-list-toggle"
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  {showRawApiList ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <span>Raw models.list() output ({rawNames.length} total)</span>
                </button>
              )}
            </div>
          )}

          {showRawApiList && rawNames.length > 0 && (
            <div
              data-testid="raw-models-list-output"
              className="rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--text-secondary)]">
                  Exact model names returned by API for &quot;{selectedAccount?.label}&quot;:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(rawNames.join('\n')).then(() => {
                      setCopiedRawList(true);
                      setTimeout(() => setCopiedRawList(false), 1500);
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-card)] text-xs cursor-pointer"
                >
                  {copiedRawList ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedRawList ? 'Copied' : 'Copy list'}</span>
                </button>
              </div>
              <pre className="max-h-52 overflow-y-auto text-xs font-mono leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
                {rawNames.join('\n')}
              </pre>
            </div>
          )}
        </div>

        {/* Add Manual Model ID Form */}
        <form
          onSubmit={handleAddManual}
          className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-3"
        >
          <div className="text-xs font-semibold flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-indigo-500" />
            <span>Add Manual Model ID for {PROVIDERS[selectedProvider].name}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="text"
              required
              value={manualId}
              onChange={(e) => setManualId(e.target.value)}
              placeholder="Exact model ID (e.g. gemini-3.5-pro)"
              data-testid="manual-model-id-input"
              className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs font-mono"
            />
            <input
              type="text"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="Display name"
              data-testid="manual-model-name-input"
              className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
            />
            <button
              type="submit"
              data-testid="manual-model-add-btn"
              className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              Add Model
            </button>
          </div>
          <div className="flex flex-wrap gap-3 text-xs text-[var(--text-secondary)]">
            <label className="flex items-center gap-1.5">
              <span>Context window:</span>
              <input
                type="number"
                value={manualCtx}
                onChange={(e) => setManualCtx(e.target.value)}
                className="w-24 px-2 py-1 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)]"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span>Max output:</span>
              <input
                type="number"
                value={manualOut}
                onChange={(e) => setManualOut(e.target.value)}
                className="w-24 px-2 py-1 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)]"
              />
            </label>
          </div>
        </form>

        {/* Model List */}
        <div className="space-y-2.5">
          {filteredModels.map((model) => {
            const cap = getEffectiveThinkingCapability(model);
            const isDefault = preferences.defaultModelByProvider[model.providerId] === model.modelId;
            return (
              <div
                key={model.compositeId}
                className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Cpu className="w-4 h-4 text-indigo-500 shrink-0" />
                    <span className="font-semibold text-sm">{model.displayName}</span>
                    <code className="text-xs px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
                      {model.modelId}
                    </code>
                    <span className="text-xs uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                      {model.source}
                    </span>
                    {model.userCapabilityOverride && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                        Custom Override
                      </span>
                    )}
                    {isDefault && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold">
                        Default
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <span>Context: {(model.contextWindow / 1000).toFixed(0)}k</span>
                    <span>·</span>
                    <span>Max Out: {(model.maxOutputTokens / 1000).toFixed(0)}k</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <Brain className="w-3 h-3 text-indigo-500" />
                      {cap.kind === 'unsupported'
                        ? 'Thinking not configurable'
                        : cap.kind === 'discrete_levels'
                          ? `${cap.label}: ${cap.options.map((o) => o.label).join(' / ')}`
                          : cap.kind === 'adaptive_effort'
                            ? `${cap.label}: ${cap.effortOptions.map((o) => o.label).join(' / ')}`
                            : `${cap.label}: ${cap.minTokens}–${cap.maxTokens} tokens`}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      await selectModel(model.modelId, model.providerId);
                      setActiveNav('chat');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-600/12 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-600/20 text-xs font-medium cursor-pointer"
                  >
                    Use in Chat
                  </button>
                  {!isDefault && (
                    <button
                      type="button"
                      onClick={() =>
                        updatePreferences({
                          defaultModelByProvider: { [model.providerId]: model.modelId },
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs cursor-pointer"
                    >
                      Set Default
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openCapabilityEditor(model)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-indigo-400 text-xs cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Thinking Schema</span>
                  </button>
                  {model.source !== 'builtin' && (
                    <button
                      type="button"
                      onClick={() => deleteCustomModel(model.compositeId)}
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                      aria-label="Remove custom model"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Capability Override Modal */}
        {editingModel && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55">
            <div className="w-full max-w-lg rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold">
                    Thinking Capability Override — {editingModel.displayName}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] font-mono">
                    {editingModel.modelId}
                  </p>
                </div>
                {editingModel.userCapabilityOverride && (
                  <button
                    type="button"
                    onClick={async () => {
                      await saveModelCapabilityOverride(editingModel.compositeId, undefined);
                      setEditingModel(null);
                    }}
                    className="inline-flex items-center gap-1 text-xs text-amber-600 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset to Default</span>
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Reasoning Control Mode</label>
                <select
                  value={overrideKind}
                  onChange={(e) => setOverrideKind(e.target.value as ThinkingCapability['kind'])}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                >
                  <option value="unsupported">Unsupported (Not Configurable)</option>
                  <option value="discrete_levels">Discrete Levels (e.g., minimal, low, medium, high)</option>
                  <option value="token_budget">Token Budget (min–max thinking tokens)</option>
                  {editingModel.providerId === 'claude' && (
                    <option value="adaptive_effort">Claude Adaptive Thinking + Effort</option>
                  )}
                </select>
              </div>

              {(overrideKind === 'discrete_levels' || overrideKind === 'adaptive_effort') && (
                <div>
                  <label className="block text-xs font-medium mb-1">
                    Supported Levels (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={overrideLevelsCsv}
                    onChange={(e) => setOverrideLevelsCsv(e.target.value)}
                    placeholder="low,medium,high"
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs font-mono"
                  />
                </div>
              )}

              {overrideKind === 'token_budget' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Min Tokens</label>
                    <input
                      type="number"
                      value={overrideMinTokens}
                      onChange={(e) => setOverrideMinTokens(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Max Tokens</label>
                    <input
                      type="number"
                      value={overrideMaxTokens}
                      onChange={(e) => setOverrideMaxTokens(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                    />
                  </div>
                </div>
              )}

              {overrideKind !== 'unsupported' && (
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overrideAllowOff}
                    onChange={(e) => setOverrideAllowOff(e.target.checked)}
                  />
                  <span>Allow turning thinking Off / Disabled</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setEditingModel(null)}
                  className="px-3.5 py-2 rounded-xl border border-[var(--border-subtle)] text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveOverride}
                  className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Save Override
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
