import type {
  AppPreferences,
  ChatMessage,
  Conversation,
  EpubEdition,
} from '@/core/types';
import type { PlatformStorageAdapter } from '@/platform/storage-types';
import { base64ToBytes, bytesToBase64 } from '@/core/utils/crypto';
import { GOOGLE_UNIFIED_SCOPES } from '@/core/sync/kobo-drive-export';

export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
export const WORKSPACE_SNAPSHOT_FILENAME = 'ai2epub-workspace-v1.json';
export const ANDROID_RELEASE_SHA1 = '72:5d:3d:56:42:00:fa:82:d9:d9:32:b4:fe:c0:e3:17:89:4a:dd:2d';

export interface CloudWorkspaceSnapshot {
  schemaVersion: 1;
  exportedAt: string;
  conversations: Conversation[];
  messagesByConversation: Record<string, ChatMessage[]>;
  editions: EpubEdition[];
  /** Non-secret preferences only (API keys are NEVER included) */
  preferences: Partial<AppPreferences>;
}

export interface GoogleDriveSyncResult {
  syncedAt: string;
  conversationsMerged: number;
  messagesMerged: number;
  editionsMerged: number;
  epubBinariesUploaded: number;
  epubBinariesDownloaded: number;
}

interface GisTokenClient {
  requestAccessToken: (opts?: { prompt?: string }) => void;
}

interface GoogleGisWindow {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          callback: (response: { access_token?: string; error?: string; expires_in?: number }) => void;
        }) => GisTokenClient;
        revoke?: (token: string, done?: () => void) => void;
      };
    };
  };
}

let gisScriptPromise: Promise<void> | null = null;

/**
 * Loads Google Identity Services lazily ONLY when the user clicks "Sign in with Google".
 * Local-first offline mode never makes any request to Google.
 */
export function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Sign-In requires a browser environment.'));
  }
  const gw = window as unknown as GoogleGisWindow;
  if (gw.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve();
  }
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-ai2epub-gis="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Identity Services.')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.ai2epubGis = '1';
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Could not load Google Identity Services (check network connectivity).'));
    };
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

export async function requestGoogleDriveAccessToken(
  clientId: string,
  prompt: '' | 'consent' | 'select_account' = 'consent',
  scopes: string[] = GOOGLE_UNIFIED_SCOPES,
): Promise<{ accessToken: string; expiresAt: number }> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error('Google OAuth Web Client ID is not configured yet.');
  }
  await loadGoogleIdentityScript();
  const gw = window as unknown as GoogleGisWindow;
  const oauth2 = gw.google?.accounts?.oauth2;
  if (!oauth2?.initTokenClient) {
    throw new Error('Google Identity Services OAuth2 client did not initialize.');
  }

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: cleanId,
      scope: scopes.join(' '),
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error || 'Google Sign-In was cancelled or failed.'));
          return;
        }
        const expiresInSec = Number(resp.expires_in) || 3500;
        resolve({
          accessToken: resp.access_token,
          expiresAt: Date.now() + expiresInSec * 1000,
        });
      },
    });
    client.requestAccessToken({ prompt });
  });
}

export function revokeGoogleDriveAccessToken(accessToken: string): void {
  try {
    const gw = window as unknown as GoogleGisWindow;
    gw.google?.accounts?.oauth2?.revoke?.(accessToken);
  } catch {
    // Ignore revoke errors
  }
}

/**
 * Pure deterministic bi-directional merge between local and remote snapshots.
 * Newer `updatedAt` wins per conversation/message; EPUB editions are unioned by immutable ID.
 */
export function mergeWorkspaceSnapshots(
  local: CloudWorkspaceSnapshot,
  remote: CloudWorkspaceSnapshot | null,
): CloudWorkspaceSnapshot {
  if (!remote) return local;

  const convMap = new Map<string, Conversation>();
  for (const c of remote.conversations ?? []) convMap.set(c.id, c);
  for (const c of local.conversations ?? []) {
    const existing = convMap.get(c.id);
    if (!existing || (c.updatedAt || '') >= (existing.updatedAt || '')) {
      convMap.set(c.id, c);
    }
  }

  const messagesByConversation: Record<string, ChatMessage[]> = {};
  for (const convId of convMap.keys()) {
    const msgMap = new Map<string, ChatMessage>();
    for (const m of remote.messagesByConversation?.[convId] ?? []) msgMap.set(m.id, m);
    for (const m of local.messagesByConversation?.[convId] ?? []) {
      const existing = msgMap.get(m.id);
      if (!existing || (m.updatedAt || '') >= (existing.updatedAt || '')) {
        msgMap.set(m.id, m);
      }
    }
    messagesByConversation[convId] = Array.from(msgMap.values()).sort(
      (a, b) => a.sequenceIndex - b.sequenceIndex || a.createdAt.localeCompare(b.createdAt),
    );
  }

  const edMap = new Map<string, EpubEdition>();
  for (const e of remote.editions ?? []) edMap.set(e.id, e);
  for (const e of local.editions ?? []) {
    const existing = edMap.get(e.id);
    if (!existing || (e.createdAt || '') >= (existing.createdAt || '')) {
      edMap.set(e.id, e);
    }
  }

  // Merge non-secret preferences favoring whichever snapshot is newer
  const remoteNewer = (remote.exportedAt || '') > (local.exportedAt || '');
  const mergedPrefs: Partial<AppPreferences> = remoteNewer
    ? { ...local.preferences, ...remote.preferences }
    : { ...remote.preferences, ...local.preferences };

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    conversations: Array.from(convMap.values()).sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || ''),
    ),
    messagesByConversation,
    editions: Array.from(edMap.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || ''),
    ),
    preferences: mergedPrefs,
  };
}

async function listAppDataFiles(
  accessToken: string,
): Promise<Array<{ id: string; name: string; modifiedTime?: string }>> {
  const url = `${DRIVE_API_BASE}/files?spaces=appDataFolder&fields=files(id,name,modifiedTime)&pageSize=200`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive API error (${res.status}): ${errText.slice(0, 220)}`);
  }
  const json = (await res.json()) as { files?: Array<{ id: string; name: string; modifiedTime?: string }> };
  return json.files ?? [];
}

async function downloadDriveFileText(accessToken: string, fileId: string): Promise<string> {
  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to download sync file (${res.status}).`);
  }
  return res.text();
}

async function upsertDriveAppDataFile(opts: {
  accessToken: string;
  existingFileId?: string;
  name: string;
  mimeType: string;
  body: string;
}): Promise<string> {
  const { accessToken, existingFileId, name, mimeType, body } = opts;

  if (existingFileId) {
    const res = await fetch(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existingFileId)}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': mimeType,
        },
        body,
      },
    );
    if (!res.ok) {
      throw new Error(`Failed to update Drive file "${name}" (${res.status}).`);
    }
    const json = (await res.json()) as { id?: string };
    return json.id || existingFileId;
  }

  const boundary = `ai2epub_boundary_${Date.now()}`;
  const metadata = JSON.stringify({
    name,
    parents: ['appDataFolder'],
  });
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    `Content-Type: ${mimeType}`,
    '',
    body,
    `--${boundary}--`,
  ].join('\r\n');

  const res = await fetch(`${DRIVE_UPLOAD_BASE}/files?uploadType=multipart`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });
  if (!res.ok) {
    throw new Error(`Failed to create Drive file "${name}" (${res.status}).`);
  }
  const json = (await res.json()) as { id: string };
  return json.id;
}

/**
 * Performs a full bi-directional sync with the user's hidden Google Drive `appDataFolder`.
 * API keys are strictly excluded and remain exclusively in local secure storage.
 */
export async function syncWorkspaceWithGoogleDrive(opts: {
  accessToken: string;
  storage: PlatformStorageAdapter;
  currentPreferences: AppPreferences;
  syncEpubBinaries?: boolean;
}): Promise<GoogleDriveSyncResult> {
  const { accessToken, storage, currentPreferences, syncEpubBinaries = true } = opts;

  // 1. Gather complete local snapshot (zero API secrets!)
  const { items: localConvs } = await storage.listConversations({ limit: 10000 });
  const localMessagesByConv: Record<string, ChatMessage[]> = {};
  for (const c of localConvs) {
    localMessagesByConv[c.id] = await storage.getMessages(c.id);
  }
  const localEditions = await storage.listEditions();

  // Strip local-only vault state from cloud preferences
  const safeLocalPrefs: Partial<AppPreferences> = {
    theme: currentPreferences.theme,
    uiFontScale: currentPreferences.uiFontScale,
    defaultProviderId: currentPreferences.defaultProviderId,
    defaultModelByProvider: currentPreferences.defaultModelByProvider,
    perModelThinkingPrefs: currentPreferences.perModelThinkingPrefs,
    defaultAuthorName: currentPreferences.defaultAuthorName,
    defaultSystemPrompt: currentPreferences.defaultSystemPrompt,
    defaultPersonaId: currentPreferences.defaultPersonaId,
    customPersonas: currentPreferences.customPersonas,
    customFollowUpChips: currentPreferences.customFollowUpChips,
    lastEpubSettings: currentPreferences.lastEpubSettings,
    autoFailoverConfig: currentPreferences.autoFailoverConfig,
  };

  const localSnapshot: CloudWorkspaceSnapshot = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    conversations: localConvs,
    messagesByConversation: localMessagesByConv,
    editions: localEditions,
    preferences: safeLocalPrefs,
  };

  // 2. Discover existing Drive appDataFolder files
  const driveFiles = await listAppDataFiles(accessToken);
  const byName = new Map(driveFiles.map((f) => [f.name, f]));

  let remoteSnapshot: CloudWorkspaceSnapshot | null = null;
  const existingSnapshotFile = byName.get(WORKSPACE_SNAPSHOT_FILENAME);
  if (existingSnapshotFile) {
    const raw = await downloadDriveFileText(accessToken, existingSnapshotFile.id);
    try {
      const parsed = JSON.parse(raw) as CloudWorkspaceSnapshot;
      if (parsed && parsed.schemaVersion === 1) {
        remoteSnapshot = parsed;
      }
    } catch {
      // Ignore corrupt remote JSON and overwrite cleanly with local data
    }
  }

  // 3. Bi-directional merge
  const merged = mergeWorkspaceSnapshots(localSnapshot, remoteSnapshot);

  // 4. Persist merged conversations & messages locally
  let totalMessages = 0;
  for (const conv of merged.conversations) {
    await storage.saveConversation(conv);
    const msgs = merged.messagesByConversation[conv.id] ?? [];
    for (const m of msgs) {
      await storage.saveMessage(m);
      totalMessages++;
    }
  }

  // 5. Sync immutable EPUB binaries (base64 text files in appDataFolder)
  let epubBinariesUploaded = 0;
  let epubBinariesDownloaded = 0;

  for (const ed of merged.editions) {
    const binFileName = `ai2epub-bin-${ed.binaryStorageKey}.b64`;
    const localBytes = await storage.getEditionBinary(ed.binaryStorageKey);
    const remoteBinFile = byName.get(binFileName);

    if (syncEpubBinaries) {
      if (localBytes && !remoteBinFile) {
        await upsertDriveAppDataFile({
          accessToken,
          name: binFileName,
          mimeType: 'text/plain',
          body: bytesToBase64(localBytes),
        });
        epubBinariesUploaded++;
      } else if (!localBytes && remoteBinFile) {
        const b64 = await downloadDriveFileText(accessToken, remoteBinFile.id);
        const downloadedBytes = base64ToBytes(b64.trim());
        await storage.saveEdition(ed, downloadedBytes);
        epubBinariesDownloaded++;
      }
    }
    if (localBytes) {
      await storage.updateEditionMetadata(ed);
    }
  }

  // 6. Save merged preferences locally (preserving local vaultPassphraseEnabled & googleDriveSync config)
  const syncedAt = new Date().toISOString();
  await storage.savePreferences({
    ...currentPreferences,
    ...merged.preferences,
    vaultPassphraseEnabled: currentPreferences.vaultPassphraseEnabled,
    googleDriveSync: {
      ...currentPreferences.googleDriveSync,
      clientId: currentPreferences.googleDriveSync?.clientId || '',
      syncEpubBinaries,
      lastSyncedAt: syncedAt,
    },
  });

  // 7. Upload merged workspace snapshot back to Drive appDataFolder
  await upsertDriveAppDataFile({
    accessToken,
    existingFileId: existingSnapshotFile?.id,
    name: WORKSPACE_SNAPSHOT_FILENAME,
    mimeType: 'application/json',
    body: JSON.stringify(merged),
  });

  return {
    syncedAt,
    conversationsMerged: merged.conversations.length,
    messagesMerged: totalMessages,
    editionsMerged: merged.editions.length,
    epubBinariesUploaded,
    epubBinariesDownloaded,
  };
}
