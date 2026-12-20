import React, { useMemo, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  ChevronDown,
  Info,
  KeyRound,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { ProviderId, ThinkingSelection } from '@/core/types';
import {
  formatThinkingSelectionShort,
  PROVIDER_LIST,
  PROVIDERS,
} from '@/core/models/capability-registry';
import { formatRelativeDate } from '@/core/utils/ids';
import { useApp } from '@/core/store/AppContext';

export const ModelThinkingSelector: React.FC = () => {
  const {
    accounts,
    syncingAccountIds,
    testAndDiscoverForAccount,
    getModelsForProvider,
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
    setActiveNav,
  } = useApp();

  const [panelOpen, setPanelOpen] = useState(false);
  const [saveAsDefault, setSaveAsDefault] = useState(true);
  const [customBudgetInput, setCustomBudgetInput] = useState<string>('');

  const providerAccounts = useMemo(
    () => accounts.filter((a) => a.providerId === activeProviderId),
    [accounts, activeProviderId],
  );
  const activeAccount = useMemo(
    () => providerAccounts.find((a) => a.id === activeAccountId),
    [providerAccounts, activeAccountId],
  );
  const providerModels = useMemo(
    () => getModelsForProvider(activeProviderId, activeAccountId),
    [getModelsForProvider, activeProviderId, activeAccountId],
  );
  const isSyncingModels = Boolean(activeAccount && syncingAccountIds.includes(activeAccount.id));
  const hasSyncedLiveModels = Boolean(
    activeAccount?.discoveredModelIds && activeAccount.discoveredModelIds.length > 0,
  );

  const handleThinkingChange = (next: ThinkingSelection) => {
    selectThinking(next, saveAsDefault);
  };

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setPanelOpen((v) => !v)}
          data-testid="model-selector-trigger"
          className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] hover:bg-black/5 dark:hover:bg-white/10 border border-[var(--border-subtle)] text-sm font-medium transition-colors cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-indigo-500 shrink-0" />
          <span className="font-semibold text-[var(--text-primary)]" data-testid="active-provider-label">
            {PROVIDERS[activeProviderId].shortName}
          </span>
          <span className="text-[var(--text-secondary)]">·</span>
          <span className="truncate max-w-[140px] sm:max-w-[200px]" data-testid="active-model-label">
            {activeModel?.displayName || activeModelId}
          </span>
          {activeAccount ? (
            <span
              className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-xs"
              data-testid="active-account-badge"
            >
              <KeyRound className="w-3 h-3" />
              {activeAccount.label}
            </span>
          ) : (
            <span className="hidden sm:inline-flex px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs">
              No Key
            </span>
          )}
          <ChevronDown className={`w-4 h-4 text-[var(--text-secondary)] transition-transform ${panelOpen ? 'rotate-180' : ''}`} />
        </button>

        {activeThinkingCapability.kind === 'unsupported' ? (
          <div
            data-testid="thinking-unsupported-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]"
            title={activeThinkingCapability.reason}
          >
            <Brain className="w-4 h-4 opacity-55 shrink-0" />
            <span>Thinking effort not configurable for this model.</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            data-testid="thinking-pill-trigger"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600/10 hover:bg-indigo-600/18 border border-indigo-500/30 text-xs font-medium text-indigo-700 dark:text-indigo-300 transition-colors cursor-pointer"
          >
            <Brain className="w-4 h-4 shrink-0" />
            <span>{activeThinkingCapability.label}:</span>
            <strong data-testid="active-thinking-label">
              {formatThinkingSelectionShort(activeThinkingSelection)}
            </strong>
          </button>
        )}
      </div>

      {panelOpen && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setPanelOpen(false)} />
          <div
            data-testid="model-selector-panel"
            className="absolute left-0 top-full mt-2 z-40 w-[min(92vw,520px)] rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-2xl p-4 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <Layers className="w-4 h-4 text-indigo-500" />
                <span>Provider → Account → Model → Thinking</span>
              </div>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                data-testid="model-selector-done"
                className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Done
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5">
                1. AI Provider
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {PROVIDER_LIST.map((prov) => {
                  const selected = prov.id === activeProviderId;
                  return (
                    <button
                      key={prov.id}
                      type="button"
                      data-testid={`select-provider-${prov.id}`}
                      onClick={() => selectProvider(prov.id as ProviderId)}
                      className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                      }`}
                    >
                      {prov.shortName}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="selector-account-dropdown"
                  className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
                >
                  2. Account / API Key Profile
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPanelOpen(false);
                    setActiveNav('accounts');
                  }}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Manage keys
                </button>
              </div>
              {providerAccounts.length === 0 ? (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs">
                  <span className="text-amber-800 dark:text-amber-200">
                    No API key added for {PROVIDERS[activeProviderId].name} yet.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPanelOpen(false);
                      setActiveNav('accounts');
                    }}
                    className="px-2.5 py-1 rounded-md bg-amber-600 text-white text-xs font-medium shrink-0 cursor-pointer"
                  >
                    Add Key
                  </button>
                </div>
              ) : (
            <select
              id="selector-account-dropdown"
              data-testid="selector-account-dropdown"
              value={activeAccountId || ''}
              onChange={(e) => selectAccount(e.target.value || undefined)}
              className="w-full px-3 py-2.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            >
                  {providerAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.label} ({acc.keyPreview})
                      {acc.lastHealthStatus === 'valid'
                        ? ' ✓'
                        : acc.lastHealthStatus === 'invalid'
                          ? ' [Invalid]'
                          : acc.lastHealthStatus === 'rate_limited'
                            ? ' [Rate Limited]'
                            : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="selector-model-dropdown"
                  className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
                >
                  3. Model
                </label>
                <div className="flex items-center gap-2.5">
                  {activeAccount && (
                    <button
                      type="button"
                      disabled={isSyncingModels}
                      onClick={() => testAndDiscoverForAccount(activeAccount.id)}
                      data-testid="selector-sync-models-btn"
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncingModels ? 'animate-spin' : ''}`} />
                      <span>{isSyncingModels ? 'Syncing…' : 'Sync from key'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPanelOpen(false);
                      setActiveNav('models');
                    }}
                    className="text-xs text-[var(--text-secondary)] hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline cursor-pointer"
                  >
                    All models
                  </button>
                </div>
              </div>
              <select
                id="selector-model-dropdown"
                data-testid="selector-model-dropdown"
                value={activeModelId}
                onChange={(e) => selectModel(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              >
                {providerModels.map((m) => (
                  <option key={m.compositeId} value={m.modelId}>
                    {m.displayName} ({m.modelId}) — {(m.contextWindow / 1000).toFixed(0)}k ctx
                  </option>
                ))}
              </select>
              <div
                data-testid="selector-model-source-note"
                className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]"
              >
                {isSyncingModels ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin text-indigo-500 shrink-0" />
                    <span>Querying live models for &quot;{activeAccount?.label}&quot;…</span>
                  </>
                ) : hasSyncedLiveModels && activeAccount ? (
                  <>
                    <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                    <span>
                      Live models for &quot;{activeAccount.label}&quot; ({providerModels.length}{' '}
                      available
                      {activeAccount.unavailableModelIds &&
                      activeAccount.unavailableModelIds.length > 0
                        ? ` · ${activeAccount.unavailableModelIds.length} unavailable hidden`
                        : ''}
                      {activeAccount.lastModelsSyncedAt
                        ? ` · synced ${formatRelativeDate(activeAccount.lastModelsSyncedAt)}`
                        : ''}
                      )
                    </span>
                  </>
                ) : activeAccount ? (
                  <span>
                    Showing built-in catalog · Tap &quot;Sync from key&quot; to load exact models for{' '}
                    &quot;{activeAccount.label}&quot;.
                  </span>
                ) : (
                  <span>Add an API key to auto-populate your key&apos;s exact available models.</span>
                )}
              </div>
            </div>

            <div
              className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] space-y-2.5"
              data-testid="thinking-config-section"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-500" />
                  <span>
                    4.{' '}
                    {activeThinkingCapability.kind === 'unsupported'
                      ? 'Thinking / Reasoning'
                      : activeThinkingCapability.label}
                  </span>
                </div>
                {activeThinkingCapability.kind !== 'unsupported' && (
                  <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveAsDefault}
                      onChange={(e) => setSaveAsDefault(e.target.checked)}
                      data-testid="thinking-save-default-checkbox"
                      className="rounded border-slate-400 text-indigo-600"
                    />
                    <span>Save as model default</span>
                  </label>
                )}
              </div>

              {thinkingAdjustmentNotice && (
                <div className="flex items-start gap-1.5 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{thinkingAdjustmentNotice}</span>
                </div>
              )}

              {activeThinkingCapability.kind === 'unsupported' && (
                <div
                  data-testid="thinking-unsupported-panel-notice"
                  className="text-xs text-[var(--text-secondary)] py-1"
                >
                  {activeThinkingCapability.reason}
                </div>
              )}

              {activeThinkingCapability.kind === 'discrete_levels' && (
                <div className="flex flex-wrap gap-1.5" data-testid="thinking-discrete-options">
                  {activeThinkingCapability.allowOff && (
                    <button
                      type="button"
                      data-testid="thinking-option-off"
                      onClick={() =>
                        handleThinkingChange({
                          kind: 'discrete_levels',
                          level: 'off',
                          label: 'Off',
                        })
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                        activeThinkingSelection.kind === 'discrete_levels' &&
                        activeThinkingSelection.level === 'off'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                      }`}
                    >
                      Off
                    </button>
                  )}
                  {activeThinkingCapability.options.map((opt) => {
                    const selected =
                      activeThinkingSelection.kind === 'discrete_levels' &&
                      activeThinkingSelection.level === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={`thinking-option-${opt.value}`}
                        title={opt.description}
                        onClick={() =>
                          handleThinkingChange({
                            kind: 'discrete_levels',
                            level: opt.value,
                            label: opt.label,
                          })
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                          selected
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {activeThinkingCapability.kind === 'token_budget' && (
                <div className="space-y-2.5" data-testid="thinking-budget-options">
                  <div className="flex flex-wrap gap-1.5">
                    {activeThinkingCapability.allowOff && (
                      <button
                        type="button"
                        data-testid="thinking-budget-off"
                        onClick={() =>
                          handleThinkingChange({
                            kind: 'token_budget',
                            mode: 'off',
                            label: 'Off',
                          })
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                          activeThinkingSelection.kind === 'token_budget' &&
                          activeThinkingSelection.mode === 'off'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                        }`}
                      >
                        Off (0)
                      </button>
                    )}
                    {activeThinkingCapability.allowAuto && (
                      <button
                        type="button"
                        data-testid="thinking-budget-auto"
                        onClick={() =>
                          handleThinkingChange({
                            kind: 'token_budget',
                            mode: 'auto',
                            label: 'Dynamic (Auto)',
                          })
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                          activeThinkingSelection.kind === 'token_budget' &&
                          activeThinkingSelection.mode === 'auto'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                        }`}
                      >
                        Dynamic (Auto)
                      </button>
                    )}
                    {activeThinkingCapability.presets.map((preset) => {
                      const selected =
                        activeThinkingSelection.kind === 'token_budget' &&
                        activeThinkingSelection.mode === 'budget' &&
                        activeThinkingSelection.budgetTokens === preset.value;
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          data-testid={`thinking-budget-${preset.value}`}
                          onClick={() =>
                            handleThinkingChange({
                              kind: 'token_budget',
                              mode: 'budget',
                              budgetTokens: preset.value,
                              label: preset.label,
                            })
                          }
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                            selected
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min={Math.max(1, activeThinkingCapability.minTokens)}
                      max={activeThinkingCapability.maxTokens}
                      step={256}
                      placeholder={`Custom tokens (${Math.max(1, activeThinkingCapability.minTokens)}–${activeThinkingCapability.maxTokens})`}
                      value={customBudgetInput}
                      onChange={(e) => setCustomBudgetInput(e.target.value)}
                      data-testid="thinking-custom-budget-input"
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      data-testid="thinking-custom-budget-apply"
                      onClick={() => {
                        const n = Number(customBudgetInput);
                        if (Number.isFinite(n) && n > 0) {
                          handleThinkingChange({
                            kind: 'token_budget',
                            mode: 'budget',
                            budgetTokens: n,
                            label: `${n.toLocaleString()} tokens`,
                          });
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}

              {activeThinkingCapability.kind === 'adaptive_effort' && (
                <div className="flex flex-wrap gap-1.5" data-testid="thinking-adaptive-options">
                  {activeThinkingCapability.allowOff && (
                    <button
                      type="button"
                      data-testid="thinking-adaptive-off"
                      onClick={() =>
                        handleThinkingChange({
                          kind: 'adaptive_effort',
                          enabled: false,
                          label: 'Disabled',
                        })
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                        activeThinkingSelection.kind === 'adaptive_effort' &&
                        !activeThinkingSelection.enabled
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                      }`}
                    >
                      Disabled
                    </button>
                  )}
                  {activeThinkingCapability.effortOptions.map((opt) => {
                    const selected =
                      activeThinkingSelection.kind === 'adaptive_effort' &&
                      activeThinkingSelection.enabled &&
                      activeThinkingSelection.effort === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={`thinking-adaptive-${opt.value}`}
                        title={opt.description}
                        onClick={() =>
                          handleThinkingChange({
                            kind: 'adaptive_effort',
                            enabled: true,
                            effort: opt.value,
                            label: `Adaptive · ${opt.label}`,
                          })
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                          selected
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-indigo-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
