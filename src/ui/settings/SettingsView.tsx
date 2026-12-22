import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Cloud,
  Database,
  Download,
  ExternalLink,
  Info,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Shield,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import {
  APP_DISPLAY_VERSION,
  APP_VERSION,
  APP_VERSION_CODE,
  GITHUB_PAGES_URL,
  GITHUB_REPO_URL,
} from '@/generated/version';
import type { AppPreferences, ProviderId } from '@/core/types';
import { PROVIDER_LIST } from '@/core/models/capability-registry';
import {
  DEFAULT_FOLLOW_UP_CHIPS,
  getAllPersonas,
} from '@/core/chat/productivity-helpers';
import {
  createWorkspaceBackupZip,
  restoreWorkspaceBackupZip,
} from '@/core/backup/backup-engine';
import { ANDROID_RELEASE_SHA1 } from '@/core/sync/google-drive-sync';
import {
  DEFAULT_KOBO_DRIVE_FOLDER,
  getEffectiveGoogleOAuthClientIds,
  normalizeDriveFolderPath,
} from '@/core/sync/kobo-drive-export';
import {
  subscribePwaInstallAvailability,
  triggerPwaInstallPrompt,
} from '@/platform/web/pwa-register';
import { useApp } from '@/core/store/AppContext';
import { getPlatformServices } from '@/platform';
import { createId, formatBytes, formatRelativeDate } from '@/core/utils/ids';

export const SettingsView: React.FC = () => {
  const {
    preferences,
    updatePreferences,
    saveCustomPersona,
    deleteCustomPersona,
    storageStats,
    vaultStatus,
    isAndroidNative,
    driveConnected,
    googleUserProfile,
    driveSyncing,
    signInGoogleDrive,
    syncWithGoogleDrive,
    signOutGoogleDrive,
    pushToast,
    reloadAllData,
  } = useApp();

  const [pwaCanInstall, setPwaCanInstall] = useState(false);
  const [driveClientIdDraft, setDriveClientIdDraft] = useState(
    () => preferences.googleDriveSync?.clientId || '',
  );
  const [androidClientIdDraft, setAndroidClientIdDraft] = useState(
    () => preferences.googleDriveSync?.androidClientId || '',
  );
  const [koboFolderDraft, setKoboFolderDraft] = useState(
    () => preferences.koboDriveFolder || DEFAULT_KOBO_DRIVE_FOLDER,
  );
  const [showDriveSetupGuide, setShowDriveSetupGuide] = useState(false);

  const effectiveOAuthIds = getEffectiveGoogleOAuthClientIds(preferences);

  useEffect(() => {
    setDriveClientIdDraft(preferences.googleDriveSync?.clientId || '');
    setAndroidClientIdDraft(preferences.googleDriveSync?.androidClientId || '');
    setKoboFolderDraft(preferences.koboDriveFolder || DEFAULT_KOBO_DRIVE_FOLDER);
  }, [
    preferences.googleDriveSync?.clientId,
    preferences.googleDriveSync?.androidClientId,
    preferences.koboDriveFolder,
  ]);

  useEffect(() => {
    if (isAndroidNative) return;
    return subscribePwaInstallAvailability(setPwaCanInstall);
  }, [isAndroidNative]);

  const failoverCfg = preferences.autoFailoverConfig ?? {
    enabled: false,
    preferBackupKey: true,
    fallbackToLighterModel: true,
  };

  const [newPersonaName, setNewPersonaName] = useState('');
  const [newPersonaDesc, setNewPersonaDesc] = useState('');
  const [newPersonaPrompt, setNewPersonaPrompt] = useState('');
  const [followUpText, setFollowUpText] = useState(() =>
    (preferences.customFollowUpChips && preferences.customFollowUpChips.length > 0
      ? preferences.customFollowUpChips
      : DEFAULT_FOLLOW_UP_CHIPS
    ).join('\n'),
  );

  const [includeEpubsInBackup, setIncludeEpubsInBackup] = useState(true);
  const [includeEncryptedCreds, setIncludeEncryptedCreds] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const handleExportWorkspaceZip = async () => {
    setBackupBusy(true);
    try {
      const { storage, vault } = getPlatformServices();
      const zipBytes = await createWorkspaceBackupZip(storage, vault, {
        includeEpubBinaries: includeEpubsInBackup,
        includeEncryptedCredentials: includeEncryptedCreds,
        credentialsPassphrase: backupPassphrase,
      });

      const copy = new Uint8Array(zipBytes.byteLength);
      copy.set(zipBytes);
      const blob = new Blob([copy.buffer], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = `ai-to-epub-backup-${stamp}.ai2epub.zip`;
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 10_000);

      pushToast({
        kind: 'success',
        title: `Backup Created (${formatBytes(zipBytes.byteLength)})`,
        detail: includeEncryptedCreds
          ? 'Includes conversations, settings, EPUBs, and passphrase-encrypted API keys.'
          : 'Includes conversations, settings, and EPUBs. API keys excluded.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Backup Export Failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreWorkspaceZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const { storage, vault } = getPlatformServices();
      const result = await restoreWorkspaceBackupZip(
        new Uint8Array(buf),
        storage,
        vault,
        restorePassphrase || undefined,
      );
      await reloadAllData();
      pushToast({
        kind: 'success',
        title: 'Workspace Backup Restored',
        detail: `${result.conversationsRestored} chats, ${result.messagesRestored} messages, ${result.editionsRestored} EPUBs${result.credentialsRestored > 0 ? `, ${result.credentialsRestored} keys` : ''}.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Restore Failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBackupBusy(false);
      e.target.value = '';
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Settings &amp; About</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5">
            Display text size, defaults, appearance, local storage diagnostics, and cross-platform backup/restore.
          </p>
        </div>

        <section
          data-testid="settings-font-section"
          className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Type className="w-4 h-4 text-indigo-500" />
              <h2 className="text-base font-semibold">Display &amp; App Text Size</h2>
            </div>
            <span
              data-testid="ui-font-scale-value"
              className="text-xs font-mono font-semibold px-2 py-1 rounded-lg bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
            >
              {Math.round((preferences.uiFontScale || 1) * 100)}%
            </span>
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            Text automatically scales to your phone or screen width. Adjust this multiplier anytime
            to make the entire app interface smaller or larger.
          </p>

          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {[
              { label: 'Compact', scale: 0.9 },
              { label: 'Default', scale: 1.0 },
              { label: 'Large', scale: 1.15 },
              { label: 'XL', scale: 1.3 },
              { label: 'Huge', scale: 1.45 },
            ].map((preset) => {
              const active = Math.abs((preferences.uiFontScale || 1) - preset.scale) < 0.025;
              return (
                <button
                  key={preset.label}
                  type="button"
                  data-testid={`ui-font-preset-${preset.label.toLowerCase()}`}
                  onClick={() => updatePreferences({ uiFontScale: preset.scale })}
                  className={`px-2.5 py-2.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)] hover:border-indigo-400'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 pt-1">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">A</span>
            <input
              type="range"
              min={0.85}
              max={1.5}
              step={0.05}
              aria-label="App text size multiplier"
              data-testid="ui-font-slider"
              value={preferences.uiFontScale || 1.0}
              onChange={(e) => updatePreferences({ uiFontScale: Number(e.target.value) })}
              className="flex-1 accent-indigo-600 cursor-pointer"
            />
            <span className="text-lg font-bold text-[var(--text-primary)]">A</span>
          </div>

          <div className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm leading-relaxed">
            <strong>Live Preview:</strong> Multi-model AI chats and navigation controls resize
            instantly across your phone and desktop browser.
          </div>
        </section>

        <section className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-4">
          <h2 className="text-base font-semibold">Appearance &amp; Chat Defaults</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1.5">Theme</label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['system', 'light', 'dark'] as AppPreferences['theme'][]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`settings-theme-${mode}`}
                    onClick={() => updatePreferences({ theme: mode })}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-xl border text-sm font-medium capitalize cursor-pointer ${
                      preferences.theme === mode
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)]'
                    }`}
                  >
                    {mode === 'light' && <Sun className="w-4 h-4" />}
                    {mode === 'dark' && <Moon className="w-4 h-4" />}
                    <span>{mode}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium mb-1.5">Default AI Provider</label>
              <select
                value={preferences.defaultProviderId}
                onChange={(e) =>
                  updatePreferences({ defaultProviderId: e.target.value as ProviderId })
                }
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm"
              >
                {PROVIDER_LIST.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium mb-1">Default EPUB Author Name</label>
              <input
                type="text"
                value={preferences.defaultAuthorName}
                onChange={(e) => updatePreferences({ defaultAuthorName: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium mb-1">Default System Instruction</label>
              <textarea
                rows={3}
                value={preferences.defaultSystemPrompt}
                onChange={(e) => updatePreferences({ defaultSystemPrompt: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-sm"
              />
            </div>
          </div>
        </section>

        <section className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-indigo-500" />
            <h2 className="text-sm font-semibold">Cross-Platform Workspace Backup &amp; Restore</h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Export a portable <code>.ai2epub.zip</code> archive to back up your conversations,
            settings, model overrides, and EPUB library — or move your workspace between Web and
            Android. API keys are <strong>never included</strong> unless you explicitly opt in with
            an encryption passphrase.
          </p>

          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeEpubsInBackup}
                onChange={(e) => setIncludeEpubsInBackup(e.target.checked)}
              />
              <span>Include binary EPUB edition files inside backup archive</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeEncryptedCreds}
                onChange={(e) => setIncludeEncryptedCreds(e.target.checked)}
              />
              <span>Opt-in: Include AES-256-GCM passphrase-encrypted API keys</span>
            </label>
            {includeEncryptedCreds && (
              <input
                type="password"
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder="Encryption passphrase (minimum 8 characters)"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={backupBusy}
              onClick={handleExportWorkspaceZip}
              data-testid="backup-export-zip-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Workspace Backup (.zip)</span>
            </button>

            <input
              ref={restoreInputRef}
              type="file"
              accept=".zip,.ai2epub.zip,application/zip"
              className="hidden"
              onChange={handleRestoreWorkspaceZip}
            />
            <button
              type="button"
              disabled={backupBusy}
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-indigo-400 text-xs font-semibold cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Restore from Backup (.zip)</span>
            </button>
          </div>

          <div>
            <input
              type="password"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              placeholder="Optional: decryption passphrase if restoring encrypted API keys"
              className="w-full px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
            />
          </div>
        </section>

        {/* Reusable System Prompt Personas & One-Tap Follow-Up Chips */}
        <section
          data-testid="settings-personas-section"
          className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-500" />
            <h2 className="text-sm font-semibold">Prompt Personas &amp; One-Tap Follow-Up Chips</h2>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--text-secondary)]">
              Available Personas (selectable on New Chat &amp; in the Chat header)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {getAllPersonas(preferences.customPersonas).map((p) => (
                <div
                  key={p.id}
                  className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">{p.name}</div>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                      {p.description}
                    </div>
                  </div>
                  {!p.isBuiltin && (
                    <button
                      type="button"
                      onClick={() => deleteCustomPersona(p.id)}
                      aria-label={`Delete persona ${p.name}`}
                      className="p-1 rounded text-[var(--text-secondary)] hover:text-rose-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
              <input
                type="text"
                value={newPersonaName}
                onChange={(e) => setNewPersonaName(e.target.value)}
                placeholder="Custom persona name (e.g. Legal Explainer)"
                data-testid="custom-persona-name-input"
                className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
              />
              <input
                type="text"
                value={newPersonaDesc}
                onChange={(e) => setNewPersonaDesc(e.target.value)}
                placeholder="Short description"
                className="px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
              />
              <textarea
                rows={2}
                value={newPersonaPrompt}
                onChange={(e) => setNewPersonaPrompt(e.target.value)}
                placeholder="System instruction for this custom persona..."
                data-testid="custom-persona-prompt-input"
                className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
              />
              <div className="sm:col-span-2 flex justify-end">
                <button
                  type="button"
                  disabled={!newPersonaName.trim() || !newPersonaPrompt.trim()}
                  data-testid="custom-persona-save-btn"
                  onClick={async () => {
                    await saveCustomPersona({
                      id: createId('persona'),
                      name: newPersonaName.trim(),
                      description: newPersonaDesc.trim() || 'Custom user persona',
                      systemPrompt: newPersonaPrompt.trim(),
                    });
                    setNewPersonaName('');
                    setNewPersonaDesc('');
                    setNewPersonaPrompt('');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Custom Persona</span>
                </button>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
            <label htmlFor="followup-chips-textarea" className="block text-xs font-medium">
              One-Tap Follow-Up Prompt Chips (one per line)
            </label>
            <textarea
              id="followup-chips-textarea"
              rows={4}
              value={followUpText}
              onChange={(e) => setFollowUpText(e.target.value)}
              data-testid="followup-chips-textarea"
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setFollowUpText(DEFAULT_FOLLOW_UP_CHIPS.join('\n'));
                  updatePreferences({ customFollowUpChips: DEFAULT_FOLLOW_UP_CHIPS });
                  pushToast({ kind: 'info', title: 'Restored default follow-up chips' });
                }}
                className="px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] text-xs cursor-pointer"
              >
                Reset Defaults
              </button>
              <button
                type="button"
                data-testid="followup-chips-save-btn"
                onClick={() => {
                  const list = followUpText
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  updatePreferences({ customFollowUpChips: list });
                  pushToast({ kind: 'success', title: `Saved ${list.length} follow-up chips` });
                }}
                className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                Save Chips
              </button>
            </div>
          </div>
        </section>

        {/* Opt-In Transparent Auto-Failover Rules */}
        <section
          data-testid="settings-autofailover-section"
          className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-3"
        >
          <div className="flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-indigo-500" />
            <h2 className="text-sm font-semibold">Auto-Failover Rules (Opt-In &amp; Transparent)</h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            By default, AI-to-EPUB <strong>never</strong> silently changes your API key or model —
            if you hit a rate limit (429) or run out of credits (402), it pauses and shows one-tap
            recovery buttons. Enable this option if you prefer automatic single-hop failover with a
            visible badge on every failover reply.
          </p>
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={failoverCfg.enabled}
                data-testid="autofailover-enabled-checkbox"
                onChange={(e) =>
                  updatePreferences({
                    autoFailoverConfig: { ...failoverCfg, enabled: e.target.checked },
                  })
                }
                className="rounded text-indigo-600"
              />
              <span>Enable automatic transparent failover on 429 / out-of-credits errors</span>
            </label>
            <div className={`pl-5 space-y-1.5 ${failoverCfg.enabled ? '' : 'opacity-50'}`}>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!failoverCfg.enabled}
                  checked={failoverCfg.preferBackupKey}
                  data-testid="autofailover-backup-key-checkbox"
                  onChange={(e) =>
                    updatePreferences({
                      autoFailoverConfig: { ...failoverCfg, preferBackupKey: e.target.checked },
                    })
                  }
                  className="rounded text-indigo-600"
                />
                <span>1. Prefer a backup API key configured for the same provider</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!failoverCfg.enabled}
                  checked={failoverCfg.fallbackToLighterModel}
                  data-testid="autofailover-lighter-model-checkbox"
                  onChange={(e) =>
                    updatePreferences({
                      autoFailoverConfig: {
                        ...failoverCfg,
                        fallbackToLighterModel: e.target.checked,
                      },
                    })
                  }
                  className="rounded text-indigo-600"
                />
                <span>2. Otherwise fall back to a lighter/lower-cost model on the same key</span>
              </label>
            </div>
          </div>
        </section>

        {/* Unified Google Account — Export to Kobo & Optional Google Drive Cloud Sync */}
        <section
          data-testid="settings-cloud-sync-section"
          className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cloud className="w-4 h-4 text-sky-500" />
              <h2 className="text-sm font-semibold">
                Google Account — Export to Kobo &amp; Drive Sync
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowDriveSetupGuide((v) => !v)}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              {showDriveSetupGuide ? 'Hide OAuth Setup Guide' : '3-Minute OAuth Setup Guide'}
            </button>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Sign in once with your Google account to unlock <strong>Export to Kobo</strong>{' '}
            (uploads EPUBs straight to your <code>Rakuten Kobo</code> Google Drive directory) AND
            optional cross-device workspace sync in your private <code>appDataFolder</code>.{' '}
            <strong>Raw AI API keys are NEVER uploaded to Google Drive.</strong>
          </p>

          {showDriveSetupGuide && (
            <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-indigo-500/30 text-xs space-y-1.5 text-[var(--text-secondary)]">
              <div className="font-semibold text-[var(--text-primary)]">
                Quick Setup in Google Cloud Console (Free, Zero Server / Zero Secret Required):
              </div>
              <ol className="list-decimal pl-5 space-y-1">
                <li>
                  Create a project in Google Cloud Console and enable the{' '}
                  <strong>Google Drive API</strong>.
                </li>
                <li>
                  Under <strong>Google Auth Platform → Audience / Test Users</strong>, add your
                  Google email as a Test User, and under <strong>Data Access</strong> enable scopes{' '}
                  <code>https://www.googleapis.com/auth/drive</code> and{' '}
                  <code>https://www.googleapis.com/auth/drive.appdata</code>.
                </li>
                <li>
                  Create a <strong>Web application</strong> OAuth 2.0 Client ID with Authorized
                  JavaScript Origin: <code>https://ddastoor.github.io</code>.
                </li>
                <li>
                  Create an <strong>Android</strong> OAuth 2.0 Client ID with Package Name{' '}
                  <code>com.ddastoor.ai2epub</code> and SHA-1 fingerprint:{' '}
                  <code className="break-all">{ANDROID_RELEASE_SHA1}</code>
                </li>
              </ol>
            </div>
          )}

          {/* Default Kobo Google Drive Directory */}
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-xs font-medium mb-1">
                Default Kobo Google Drive Directory
              </label>
              <input
                type="text"
                value={koboFolderDraft}
                onChange={(e) => setKoboFolderDraft(e.target.value)}
                placeholder={DEFAULT_KOBO_DRIVE_FOLDER}
                data-testid="settings-kobo-folder-input"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
              />
            </div>
            <button
              type="button"
              data-testid="settings-kobo-folder-save"
              onClick={() => {
                const normalized = normalizeDriveFolderPath(koboFolderDraft);
                setKoboFolderDraft(normalized);
                updatePreferences({ koboDriveFolder: normalized });
                pushToast({
                  kind: 'success',
                  title: `Default Kobo folder set to "${normalized}"`,
                });
              }}
              className="px-3.5 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-indigo-400 text-xs font-semibold cursor-pointer"
            >
              Save Folder
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium mb-1">
                Web OAuth 2.0 Client ID{' '}
                {effectiveOAuthIds.hasHardcodedWeb && !driveClientIdDraft && (
                  <span className="text-emerald-600 dark:text-emerald-400">(built-in active)</span>
                )}
              </label>
              <input
                type="text"
                value={driveClientIdDraft}
                onChange={(e) => setDriveClientIdDraft(e.target.value)}
                placeholder={
                  effectiveOAuthIds.hasHardcodedWeb
                    ? 'Using built-in Web Client ID (enter to override)'
                    : '1234567890-xxxx.apps.googleusercontent.com'
                }
                data-testid="gdrive-client-id-input"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Android OAuth 2.0 Client ID{' '}
                {effectiveOAuthIds.hasHardcodedAndroid && !androidClientIdDraft && (
                  <span className="text-emerald-600 dark:text-emerald-400">(built-in active)</span>
                )}
              </label>
              <input
                type="text"
                value={androidClientIdDraft}
                onChange={(e) => setAndroidClientIdDraft(e.target.value)}
                placeholder={
                  effectiveOAuthIds.hasHardcodedAndroid
                    ? 'Using built-in Android Client ID (enter to override)'
                    : '1234567890-yyyy.apps.googleusercontent.com'
                }
                data-testid="gdrive-android-client-id-input"
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="gdrive-save-client-btn"
              onClick={() => {
                updatePreferences({
                  googleDriveSync: {
                    clientId: driveClientIdDraft.trim(),
                    androidClientId: androidClientIdDraft.trim(),
                    syncEpubBinaries: preferences.googleDriveSync?.syncEpubBinaries ?? true,
                    lastSyncedAt: preferences.googleDriveSync?.lastSyncedAt,
                    connectedEmail: preferences.googleDriveSync?.connectedEmail,
                  },
                });
                pushToast({ kind: 'success', title: 'Saved Google OAuth Client IDs' });
              }}
              className="px-3.5 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-indigo-400 text-xs font-semibold cursor-pointer"
            >
              Save Client IDs
            </button>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={preferences.googleDriveSync?.syncEpubBinaries ?? true}
              data-testid="gdrive-sync-binaries-checkbox"
              onChange={(e) =>
                updatePreferences({
                  googleDriveSync: {
                    clientId: driveClientIdDraft.trim(),
                    androidClientId: androidClientIdDraft.trim(),
                    syncEpubBinaries: e.target.checked,
                    lastSyncedAt: preferences.googleDriveSync?.lastSyncedAt,
                    connectedEmail: preferences.googleDriveSync?.connectedEmail,
                  },
                })
              }
              className="rounded text-indigo-600"
            />
            <span>Sync immutable EPUB ebook files during workspace Cloud Sync</span>
          </label>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!driveConnected ? (
              <button
                type="button"
                disabled={!isAndroidNative && !driveClientIdDraft.trim() && !effectiveOAuthIds.hasHardcodedWeb}
                onClick={() => signInGoogleDrive()}
                data-testid="gdrive-signin-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Sign in with Google</span>
              </button>
            ) : (
              <>
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  Signed in{googleUserProfile?.email ? `: ${googleUserProfile.email}` : ''}
                </span>
                <button
                  type="button"
                  disabled={driveSyncing}
                  onClick={() => syncWithGoogleDrive()}
                  data-testid="gdrive-sync-now-btn"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${driveSyncing ? 'animate-spin' : ''}`} />
                  <span>{driveSyncing ? 'Syncing...' : 'Sync Workspace Now'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => signInGoogleDrive({ forceAccountChooser: true })}
                  className="px-3 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
                >
                  Switch Account
                </button>
                <button
                  type="button"
                  onClick={signOutGoogleDrive}
                  data-testid="gdrive-signout-btn"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </>
            )}
            {preferences.googleDriveSync?.lastSyncedAt && (
              <span className="text-xs text-[var(--text-secondary)]">
                Last synced: {formatRelativeDate(preferences.googleDriveSync.lastSyncedAt)}
              </span>
            )}
          </div>
        </section>

        {/* Installable Offline PWA Card (Web Only) */}
        {!isAndroidNative && (
          <section
            data-testid="settings-pwa-section"
            className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-2.5"
          >
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-indigo-500" />
              <h2 className="text-sm font-semibold">Installable Offline Web App (PWA)</h2>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              AI-to-EPUB caches its app shell offline via Service Worker so you can browse old
              conversations, read in Reader Mode, and export EPUB ebooks even on a flight without
              internet access.
            </p>
            {pwaCanInstall ? (
              <button
                type="button"
                data-testid="pwa-install-btn"
                onClick={async () => {
                  const outcome = await triggerPwaInstallPrompt();
                  if (outcome === 'accepted') {
                    pushToast({ kind: 'success', title: 'AI-to-EPUB installed as standalone app!' });
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install AI-to-EPUB App</span>
              </button>
            ) : (
              <div className="text-xs text-[var(--text-secondary)]">
                Use your browser&apos;s <strong>Install App</strong> / <strong>Add to Home Screen</strong>{' '}
                menu anytime to run AI-to-EPUB full-screen offline.
              </div>
            )}
          </section>
        )}

        <section className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-indigo-500" />
            <h2 className="text-sm font-semibold">Local-First Storage &amp; Security</h2>
          </div>
          {storageStats && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)]">
                <div className="text-xs text-[var(--text-secondary)]">Platform</div>
                <div className="font-semibold mt-0.5 capitalize">{storageStats.platform}</div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)]">
                <div className="text-xs text-[var(--text-secondary)]">Conversations</div>
                <div className="font-semibold mt-0.5">{storageStats.conversationCount}</div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)]">
                <div className="text-xs text-[var(--text-secondary)]">Messages</div>
                <div className="font-semibold mt-0.5">{storageStats.messageCount}</div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)]">
                <div className="text-xs text-[var(--text-secondary)]">EPUB Editions</div>
                <div className="font-semibold mt-0.5">{storageStats.editionCount}</div>
              </div>
            </div>
          )}
          <div className="text-xs text-[var(--text-secondary)] space-y-1">
            <div>
              <strong>Persistence Engine:</strong> {storageStats?.backendName}
            </div>
            {storageStats?.estimatedBytesUsed !== undefined && (
              <div>
                <strong>Estimated Local Storage Used:</strong>{' '}
                {formatBytes(storageStats.estimatedBytesUsed)}
                {storageStats.quotaBytes ? ` of ${formatBytes(storageStats.quotaBytes)}` : ''}
              </div>
            )}
            {vaultStatus && (
              <div className="flex items-center gap-1.5 pt-1">
                <Shield className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span>
                  <strong>Credential Protection:</strong> {vaultStatus.securitySummary}
                </span>
              </div>
            )}
          </div>
        </section>

        <section
          data-testid="settings-about-section"
          className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-5 space-y-2.5"
        >
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-indigo-500" />
            <h2 className="text-sm font-semibold">About AI-to-EPUB</h2>
          </div>
          <div className="text-sm font-bold" data-testid="about-display-version">
            {APP_DISPLAY_VERSION}
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            Unified Semantic Version: <code>v{APP_VERSION}</code> (Build Code{' '}
            <code>{APP_VERSION_CODE}</code>) · Running on{' '}
            {isAndroidNative ? 'Android Native Application' : 'Static Web Application'}
          </div>
          <div className="flex flex-wrap gap-3 pt-1 text-xs">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <span>GitHub Repository &amp; APK Releases</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={GITHUB_PAGES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <span>Web App (GitHub Pages)</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`${GITHUB_PAGES_URL}privacy.html`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <span>Privacy Policy</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`${GITHUB_PAGES_URL}terms.html`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <span>Terms of Service</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </section>
      </div>
    </div>
  );
};
