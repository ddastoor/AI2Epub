import React, { useRef, useState } from 'react';
import {
  Archive,
  Database,
  Download,
  ExternalLink,
  Info,
  Moon,
  Plus,
  Shield,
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
import { useApp } from '@/core/store/AppContext';
import { getPlatformServices } from '@/platform';
import { createId, formatBytes } from '@/core/utils/ids';

export const SettingsView: React.FC = () => {
  const {
    preferences,
    updatePreferences,
    saveCustomPersona,
    deleteCustomPersona,
    storageStats,
    vaultStatus,
    isAndroidNative,
    pushToast,
    reloadAllData,
  } = useApp();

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
          </div>
        </section>
      </div>
    </div>
  );
};
