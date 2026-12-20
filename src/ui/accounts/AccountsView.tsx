import React, { useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Edit3,
  ExternalLink,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  Star,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { AccountProfile, CredentialStorageMode, ProviderId } from '@/core/types';
import { PROVIDER_LIST, PROVIDERS } from '@/core/models/capability-registry';
import { formatUsd, PROVIDER_BILLING_URLS } from '@/core/usage/pricing-and-usage';
import { useApp } from '@/core/store/AppContext';

export const AccountsView: React.FC = () => {
  const {
    accounts,
    syncingAccountIds,
    vaultStatus,
    isAndroidNative,
    addAccount,
    updateAccount,
    deleteAccount,
    testAndDiscoverForAccount,
    resetLocalUsageForAccount,
    enableVaultPassphrase,
    unlockVaultPassphrase,
    lockVault,
    disableVaultPassphrase,
    pushToast,
  } = useApp();

  // Add / Edit form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [providerId, setProviderId] = useState<ProviderId>('gemini');
  const [label, setLabel] = useState('');
  const [rawApiKey, setRawApiKey] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [budgetUsdInput, setBudgetUsdInput] = useState('');
  const [storageMode, setStorageMode] = useState<CredentialStorageMode>('persistent');
  const [isDefault, setIsDefault] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  // Vault Passphrase form (Web)
  const [passphraseInput, setPassphraseInput] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setLabel('');
    setRawApiKey('');
    setCustomBaseUrl('');
    setBudgetUsdInput('');
    setStorageMode('persistent');
    setIsDefault(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingKey(true);
    try {
      const parsedBudget = budgetUsdInput.trim() ? Number(budgetUsdInput.trim()) : undefined;
      const validBudget =
        parsedBudget !== undefined && Number.isFinite(parsedBudget) && parsedBudget > 0
          ? parsedBudget
          : undefined;
      if (editingId) {
        await updateAccount(editingId, {
          label,
          rawApiKey: rawApiKey.trim() || undefined,
          customBaseUrl,
          storageMode,
          isDefaultForProvider: isDefault,
          userBudgetLimitUsd: budgetUsdInput.trim() === '' ? null : validBudget,
        });
      } else {
        if (!rawApiKey.trim()) {
          pushToast({ kind: 'warning', title: 'API key is required' });
          return;
        }
        await addAccount({
          providerId,
          label,
          rawApiKey,
          customBaseUrl: customBaseUrl.trim() || undefined,
          storageMode,
          isDefaultForProvider: isDefault,
          userBudgetLimitUsd: validBudget,
        });
      }
      resetForm();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not save API key profile',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingKey(false);
    }
  };

  const startEdit = (acc: AccountProfile) => {
    setEditingId(acc.id);
    setProviderId(acc.providerId);
    setLabel(acc.label);
    setRawApiKey('');
    setCustomBaseUrl(acc.customBaseUrl || '');
    setBudgetUsdInput(acc.userBudgetLimitUsd ? String(acc.userBudgetLimitUsd) : '');
    setStorageMode(acc.storageMode);
    setIsDefault(acc.isDefaultForProvider);
  };

  const handleTest = async (accountId: string) => {
    setTestingId(accountId);
    try {
      await testAndDiscoverForAccount(accountId);
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight">API Key &amp; Account Profiles</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Configure multiple labeled API keys and accounts per AI provider (e.g., Personal, Work,
            Backup). Keys are never logged, committed, or exported in conversations or EPUBs.
          </p>
        </div>

        {/* Security Status & Optional Web Passphrase Vault */}
        {vaultStatus && (
          <div className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 space-y-3">
            <div className="flex items-start gap-3">
              {vaultStatus.isHardwareBacked ? (
                <Shield className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-indigo-500 shrink-0 mt-0.5" />
              )}
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  {vaultStatus.securitySummary}
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                  {vaultStatus.detailedDisclosure}
                </p>
              </div>
            </div>

            {!isAndroidNative && (
              <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
                {vaultStatus.passphraseEnabled ? (
                  vaultStatus.isLocked ? (
                    <>
                      <input
                        type="password"
                        value={passphraseInput}
                        onChange={(e) => setPassphraseInput(e.target.value)}
                        placeholder="Enter Master Passphrase to unlock..."
                        data-testid="vault-passphrase-input"
                        className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                      />
                      <button
                        type="button"
                        disabled={vaultBusy}
                        data-testid="vault-unlock-btn"
                        onClick={async () => {
                          setVaultBusy(true);
                          try {
                            const ok = await unlockVaultPassphrase(passphraseInput);
                            if (ok) setPassphraseInput('');
                          } finally {
                            setVaultBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium cursor-pointer"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        <span>Unlock Vault</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={lockVault}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Lock Now</span>
                      </button>
                      <input
                        type="password"
                        value={passphraseInput}
                        onChange={(e) => setPassphraseInput(e.target.value)}
                        placeholder="Current passphrase to disable vault encryption"
                        className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                      />
                      <button
                        type="button"
                        disabled={vaultBusy || !passphraseInput}
                        onClick={async () => {
                          setVaultBusy(true);
                          try {
                            const ok = await disableVaultPassphrase(passphraseInput);
                            if (ok) setPassphraseInput('');
                            else pushToast({ kind: 'error', title: 'Incorrect passphrase' });
                          } finally {
                            setVaultBusy(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 text-xs font-medium cursor-pointer"
                      >
                        Disable Passphrase
                      </button>
                    </>
                  )
                ) : (
                  <>
                    <input
                      type="password"
                      value={passphraseInput}
                      onChange={(e) => setPassphraseInput(e.target.value)}
                      placeholder="Optional: set Master Passphrase (min 6 chars) to AES-GCM encrypt browser keys..."
                      data-testid="vault-enable-input"
                      className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                    />
                    <button
                      type="button"
                      disabled={vaultBusy || passphraseInput.length < 6}
                      data-testid="vault-enable-btn"
                      onClick={async () => {
                        setVaultBusy(true);
                        try {
                          await enableVaultPassphrase(passphraseInput);
                          setPassphraseInput('');
                        } catch (err) {
                          pushToast({
                            kind: 'error',
                            title: 'Vault Setup Failed',
                            detail: err instanceof Error ? err.message : String(err),
                          });
                        } finally {
                          setVaultBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 text-white text-xs font-medium cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Enable Passphrase Vault</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Add / Edit API Key Profile Form */}
        <form
          onSubmit={handleSubmit}
          data-testid="account-form"
          className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Plus className="w-4 h-4 text-indigo-500" />
              <span>{editingId ? 'Edit API Key Profile' : 'Add API Key / Account Profile'}</span>
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="account-provider" className="block text-xs font-medium mb-1">
                Provider
              </label>
              <select
                id="account-provider"
                data-testid="account-provider-select"
                disabled={Boolean(editingId)}
                value={providerId}
                onChange={(e) => setProviderId(e.target.value as ProviderId)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm"
              >
                {PROVIDER_LIST.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="account-label" className="block text-xs font-medium mb-1">
                Account / Key Label
              </label>
              <input
                id="account-label"
                type="text"
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={`e.g., ${PROVIDERS[providerId].shortName} Key 1 (Personal)`}
                data-testid="account-label-input"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="account-apikey" className="block text-xs font-medium mb-1">
                API Key {editingId ? '(leave blank to keep existing key)' : ''}
              </label>
              <input
                id="account-apikey"
                type="password"
                required={!editingId}
                autoComplete="off"
                value={rawApiKey}
                onChange={(e) => setRawApiKey(e.target.value)}
                placeholder={PROVIDERS[providerId].apiKeyPlaceholder}
                data-testid="account-apikey-input"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm font-mono"
              />
            </div>

            <div>
              <label htmlFor="account-baseurl" className="block text-xs font-medium mb-1">
                Custom Base URL (optional)
              </label>
              <input
                id="account-baseurl"
                type="url"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder={PROVIDERS[providerId].defaultBaseUrl}
                data-testid="account-baseurl-input"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs font-mono"
              />
            </div>

            <div>
              <label htmlFor="account-storage-mode" className="block text-xs font-medium mb-1">
                Key Storage Mode
              </label>
              <select
                id="account-storage-mode"
                value={storageMode}
                onChange={(e) => setStorageMode(e.target.value as CredentialStorageMode)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
              >
                <option value="persistent">
                  {isAndroidNative
                    ? 'Persistent (Android Keystore AES-GCM)'
                    : vaultStatus?.passphraseEnabled
                      ? 'Persistent (Passphrase AES-GCM Vault)'
                      : 'Persistent (Browser IndexedDB)'}
                </option>
                <option value="session_only">Session-Only (Memory Only — Cleared on Close)</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="account-budget" className="block text-xs font-medium mb-1">
                Optional Local Budget / Starting Credits (USD)
              </label>
              <input
                id="account-budget"
                type="number"
                min="0"
                step="0.01"
                value={budgetUsdInput}
                onChange={(e) => setBudgetUsdInput(e.target.value)}
                placeholder={
                  providerId === 'openrouter'
                    ? 'Optional — OpenRouter fetches exact live credits automatically'
                    : 'e.g. 20.00 (tracks local estimated remaining balance since API does not expose live billing)'
                }
                data-testid="account-budget-input"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="rounded border-slate-400 text-indigo-600"
              />
              <span>Set as default account for {PROVIDERS[providerId].name}</span>
            </label>
            <button
              type="submit"
              disabled={savingKey}
              data-testid="account-save-btn"
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-55 text-white text-xs font-semibold cursor-pointer"
            >
              {savingKey
                ? 'Saving & Syncing Models…'
                : editingId
                  ? 'Save Changes'
                  : 'Add API Key & Sync Models'}
            </button>
          </div>
        </form>

        {/* Grouped Provider Key List */}
        <div className="space-y-4">
          {PROVIDER_LIST.map((prov) => {
            const provAccounts = accounts.filter((a) => a.providerId === prov.id);
            return (
              <section
                key={prov.id}
                data-testid={`provider-accounts-${prov.id}`}
                className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] overflow-hidden"
              >
                <div className="px-4 py-3 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">{prov.name}</h3>
                    <p className="text-xs text-[var(--text-secondary)]">{prov.browserCorsNote}</p>
                  </div>
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    {provAccounts.length} key{provAccounts.length === 1 ? '' : 's'} configured
                  </span>
                </div>

                {provAccounts.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-[var(--text-secondary)]">
                    No API key profiles added for {prov.name} yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {provAccounts.map((acc) => (
                      <div
                        key={acc.id}
                        data-testid={`account-row-${acc.id}`}
                        className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <KeyRound className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                            <span className="text-sm font-semibold">{acc.label}</span>
                            <code className="text-xs px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
                              {acc.keyPreview}
                            </code>
                            {acc.isDefaultForProvider && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-xs font-semibold">
                                <Star className="w-2.5 h-2.5 fill-current" />
                                Default
                              </span>
                            )}
                            {acc.storageMode === 'session_only' && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-medium">
                                Session Only
                              </span>
                            )}
                            {acc.lastHealthStatus === 'valid' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
                                <CheckCircle2 className="w-2.5 h-2.5" />
                                Valid
                                {acc.discoveredModelIds && acc.discoveredModelIds.length > 0
                                  ? ` · ${acc.discoveredModelIds.length} models`
                                  : ''}
                              </span>
                            )}
                            {acc.lastHealthStatus === 'invalid' && (
                              <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs font-medium">
                                Invalid Key
                              </span>
                            )}
                            {acc.lastHealthStatus === 'rate_limited' && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-medium">
                                Rate Limited
                              </span>
                            )}
                          </div>
                          {acc.lastHealthMessage && (
                            <p className="text-xs text-[var(--text-secondary)]">
                              {acc.lastHealthMessage}
                            </p>
                          )}
                          {(acc.liveCreditsInfo || acc.userBudgetLimitUsd || acc.localUsageStats) && (
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] pt-0.5">
                              <Coins className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                              {acc.liveCreditsInfo ? (
                                <span>
                                  Live OpenRouter balance:{' '}
                                  <strong className="text-emerald-600 dark:text-emerald-400">
                                    {acc.liveCreditsInfo.remainingUsd !== null
                                      ? `${formatUsd(acc.liveCreditsInfo.remainingUsd)} remaining`
                                      : 'Unlimited'}
                                  </strong>{' '}
                                  (spent {formatUsd(acc.liveCreditsInfo.usageUsd)})
                                </span>
                              ) : acc.userBudgetLimitUsd ? (
                                <span>
                                  Local budget (est.):{' '}
                                  <strong className="text-emerald-600 dark:text-emerald-400">
                                    {formatUsd(
                                      Math.max(
                                        0,
                                        acc.userBudgetLimitUsd -
                                          (acc.localUsageStats?.totalEstimatedCostUsd ?? 0),
                                      ),
                                    )}{' '}
                                    left
                                  </strong>{' '}
                                  of {formatUsd(acc.userBudgetLimitUsd)}
                                </span>
                              ) : null}
                              {acc.localUsageStats && acc.localUsageStats.totalRequests > 0 && (
                                <span>
                                  · {acc.localUsageStats.totalRequests} quer
                                  {acc.localUsageStats.totalRequests === 1 ? 'y' : 'ies'} (
                                  {(
                                    acc.localUsageStats.totalInputTokens +
                                    acc.localUsageStats.totalOutputTokens +
                                    acc.localUsageStats.totalReasoningTokens
                                  ).toLocaleString()}{' '}
                                  tok, est. {formatUsd(acc.localUsageStats.totalEstimatedCostUsd)})
                                </span>
                              )}
                              {acc.localUsageStats && acc.localUsageStats.totalRequests > 0 && (
                                <button
                                  type="button"
                                  onClick={() => resetLocalUsageForAccount(acc.id)}
                                  className="inline-flex items-center gap-0.5 text-xs text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Reset counter</span>
                                </button>
                              )}
                              <a
                                href={PROVIDER_BILLING_URLS[acc.providerId]}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                              >
                                <span>Billing</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {(() => {
                            const isSyncing =
                              testingId === acc.id || syncingAccountIds.includes(acc.id);
                            return (
                              <button
                                type="button"
                                disabled={isSyncing}
                                onClick={() => handleTest(acc.id)}
                                data-testid={`test-account-${acc.id}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--surface-elevated)] hover:border-indigo-400 border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                                <span>{isSyncing ? 'Syncing…' : 'Sync & Test'}</span>
                              </button>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => startEdit(acc)}
                            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                            aria-label="Edit account profile"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteAccount(acc.id)}
                            data-testid={`delete-account-${acc.id}`}
                            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                            aria-label="Delete account profile"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};
