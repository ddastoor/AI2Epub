import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  Folder,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import {
  DEFAULT_KOBO_DRIVE_FOLDER,
  getEffectiveGoogleOAuthClientIds,
  normalizeDriveFolderPath,
  type KoboDriveUploadResult,
} from '@/core/sync/kobo-drive-export';
import { useApp } from '@/core/store/AppContext';

export const KoboDriveExportModal: React.FC = () => {
  const {
    koboModalEditionIds,
    closeKoboExportModal,
    editions,
    preferences,
    updatePreferences,
    isAndroidNative,
    driveConnected,
    googleUserProfile,
    signInGoogleDrive,
    signOutGoogleDrive,
    exportEditionsToKoboDrive,
    setActiveNav,
    pushToast,
  } = useApp();

  const [folderPath, setFolderPath] = useState(DEFAULT_KOBO_DRIVE_FOLDER);
  const [overwriteExisting, setOverwriteExisting] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [results, setResults] = useState<KoboDriveUploadResult[] | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inlineClientId, setInlineClientId] = useState('');

  const targetEditions = useMemo(
    () =>
      koboModalEditionIds
        .map((id) => editions.find((e) => e.id === id))
        .filter((e): e is NonNullable<typeof e> => Boolean(e)),
    [koboModalEditionIds, editions],
  );

  const oauthIds = useMemo(() => getEffectiveGoogleOAuthClientIds(preferences), [preferences]);
  const missingWebClientId = !isAndroidNative && !oauthIds.webClientId;

  useEffect(() => {
    if (koboModalEditionIds.length === 0) {
      setResults(null);
      setErrorMsg(null);
      return;
    }
    setFolderPath(preferences.koboDriveFolder?.trim() || DEFAULT_KOBO_DRIVE_FOLDER);
    setOverwriteExisting(preferences.koboOverwriteExisting ?? true);
    setInlineClientId(preferences.googleDriveSync?.clientId || '');
    setResults(null);
    setErrorMsg(null);
  }, [koboModalEditionIds, preferences.koboDriveFolder, preferences.koboOverwriteExisting, preferences.googleDriveSync?.clientId]);

  if (koboModalEditionIds.length === 0) return null;

  const isBatch = targetEditions.length > 1;
  const primaryEdition = targetEditions[0];

  const handleSignIn = async (forceAccountChooser = false) => {
    setSigningIn(true);
    setErrorMsg(null);
    try {
      await signInGoogleDrive({ forceAccountChooser });
    } finally {
      setSigningIn(false);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploading(true);
    setErrorMsg(null);
    try {
      const uploaded = await exportEditionsToKoboDrive(koboModalEditionIds, {
        folderPath: folderPath.trim() || DEFAULT_KOBO_DRIVE_FOLDER,
        overwriteExisting,
      });
      setResults(uploaded);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleSaveInlineClientId = async () => {
    const clean = inlineClientId.trim();
    if (!clean) return;
    await updatePreferences({
      googleDriveSync: {
        clientId: clean,
        androidClientId: preferences.googleDriveSync?.androidClientId || '',
        syncEpubBinaries: preferences.googleDriveSync?.syncEpubBinaries ?? true,
        lastSyncedAt: preferences.googleDriveSync?.lastSyncedAt,
        connectedEmail: preferences.googleDriveSync?.connectedEmail,
      },
    });
    pushToast({ kind: 'success', title: 'Saved Google OAuth Web Client ID' });
  };

  return (
    <div
      data-testid="kobo-export-modal"
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <CloudUpload className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">Export to Kobo (Google Drive)</h2>
              <p className="text-xs text-[var(--text-secondary)] truncate">
                {isBatch
                  ? `${targetEditions.length} selected EPUB editions`
                  : primaryEdition
                    ? `${primaryEdition.bookTitle} · ${primaryEdition.editionName}`
                    : 'Upload EPUB to your Kobo Google Drive folder'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeKoboExportModal}
            aria-label="Close Export to Kobo"
            data-testid="kobo-modal-close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {results && results.length > 0 ? (
          <div className="p-5 space-y-4 overflow-y-auto" data-testid="kobo-export-success">
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {results.length === 1
                    ? 'EPUB Uploaded to Google Drive for Kobo!'
                    : `${results.length} EPUBs Uploaded to Google Drive for Kobo!`}
                </span>
              </div>
              <div className="text-xs text-[var(--text-secondary)] space-y-1">
                <div>
                  <strong>Google Drive Directory:</strong>{' '}
                  <code>My Drive / {results[0].folderPath}</code>
                  {results[0].createdFolder && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[11px]">
                      Created folder
                    </span>
                  )}
                </div>
                <ul className="list-disc pl-5 space-y-0.5 pt-1 text-[var(--text-primary)]">
                  {results.map((r) => (
                    <li key={r.fileId}>
                      <span className="font-mono text-xs">{r.finalFilename}</span>{' '}
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        ({r.overwritten ? 'updated existing file' : 'new upload'})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">Next step on your Kobo:</strong> Open{' '}
              <strong>More → Google Drive</strong> on your Kobo Libra / Sage / Clara / Elipsa and
              tap <strong>Sync</strong>. Your new EPUB will appear automatically.
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <a
                href={results[0].folderUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="kobo-open-drive-folder-link"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline"
              >
                <span>Open Folder in Google Drive</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                onClick={closeKoboExportModal}
                data-testid="kobo-done-btn"
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleUpload} className="p-5 space-y-4 overflow-y-auto">
            {errorMsg && (
              <div
                data-testid="kobo-error-banner"
                className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300"
              >
                {errorMsg}
              </div>
            )}

            {/* Google Account Connection Card */}
            <div
              data-testid="kobo-google-account-card"
              className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">Google Account</span>
                {driveConnected ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                    <CheckCircle2 className="w-3 h-3" />
                    Connected
                  </span>
                ) : (
                  <span className="text-[11px] text-[var(--text-secondary)]">Not signed in</span>
                )}
              </div>

              {driveConnected ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[var(--text-primary)] truncate" data-testid="kobo-connected-email">
                    {googleUserProfile?.email ||
                      preferences.googleDriveSync?.connectedEmail ||
                      'Signed in to Google Drive'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={signingIn}
                      onClick={() => handleSignIn(true)}
                      data-testid="kobo-switch-account-btn"
                      className="px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-indigo-400 text-xs cursor-pointer"
                    >
                      Switch Account
                    </button>
                    <button
                      type="button"
                      onClick={signOutGoogleDrive}
                      data-testid="kobo-signout-btn"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-rose-600 cursor-pointer"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {missingWebClientId && (
                    <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs space-y-2">
                      <div className="text-amber-800 dark:text-amber-300 font-medium">
                        Enter your Google Cloud Web OAuth Client ID once to enable Google Sign-In
                        (or open Settings for the 3-minute setup guide):
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineClientId}
                          onChange={(e) => setInlineClientId(e.target.value)}
                          placeholder="1234567890-xxxx.apps.googleusercontent.com"
                          data-testid="kobo-inline-client-id-input"
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={handleSaveInlineClientId}
                          data-testid="kobo-inline-client-id-save"
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={signingIn || missingWebClientId}
                      onClick={() => handleSignIn(false)}
                      data-testid="kobo-google-signin-btn"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>
                        {signingIn
                          ? 'Signing in...'
                          : isAndroidNative
                            ? 'Sign in with Google (Android)'
                            : 'Sign in with Google'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeKoboExportModal();
                        setActiveNav('settings');
                      }}
                      className="inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      <Settings className="w-3 h-3" />
                      <span>OAuth Setup Guide</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Editable Target Google Drive Directory (default: "Rakuten Kobo") */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="kobo-folder-input" className="text-xs font-semibold flex items-center gap-1.5">
                  <Folder className="w-3.5 h-3.5 text-sky-500" />
                  <span>Google Drive Target Directory</span>
                </label>
                {normalizeDriveFolderPath(folderPath) !== DEFAULT_KOBO_DRIVE_FOLDER && (
                  <button
                    type="button"
                    onClick={() => setFolderPath(DEFAULT_KOBO_DRIVE_FOLDER)}
                    data-testid="kobo-folder-reset-btn"
                    className="inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset to &ldquo;{DEFAULT_KOBO_DRIVE_FOLDER}&rdquo;</span>
                  </button>
                )}
              </div>
              <input
                id="kobo-folder-input"
                type="text"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                data-testid="kobo-folder-input"
                placeholder={DEFAULT_KOBO_DRIVE_FOLDER}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] focus:border-sky-500 focus:outline-none text-sm font-medium"
              />
              <p className="text-[11px] text-[var(--text-secondary)]">
                Default is <code>Rakuten Kobo</code> (the folder Kobo syncs automatically). You can
                edit this to any folder or subfolder path (e.g.{' '}
                <code>Rakuten Kobo/AI Research</code>) — missing folders are created automatically.
              </p>
            </div>

            {/* Overwrite Toggle */}
            <label className="flex items-start gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={overwriteExisting}
                onChange={(e) => setOverwriteExisting(e.target.checked)}
                data-testid="kobo-overwrite-checkbox"
                className="mt-0.5 rounded text-sky-600"
              />
              <span className="text-[var(--text-secondary)]">
                <strong className="text-[var(--text-primary)]">Overwrite matching filename</strong>{' '}
                if this exact EPUB already exists in the folder (uncheck to keep as a new copy with
                a numbered suffix).
              </span>
            </label>

            {/* Footer Actions */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={closeKoboExportModal}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading || (!driveConnected && missingWebClientId)}
                data-testid="kobo-upload-submit-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
              >
                {uploading ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5" />
                )}
                <span>
                  {uploading
                    ? 'Uploading to Google Drive...'
                    : driveConnected
                      ? isBatch
                        ? `Upload ${targetEditions.length} EPUBs to Kobo`
                        : 'Upload EPUB to Kobo Drive'
                      : 'Sign in & Export to Kobo'}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
