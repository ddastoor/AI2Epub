import googleOAuthConfig from '@/config/google-oauth.json';
import type { AppPreferences } from '@/core/types';

export const DEFAULT_KOBO_DRIVE_FOLDER = 'Rakuten Kobo';

export const DRIVE_FULL_SCOPE = 'https://www.googleapis.com/auth/drive';
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const USERINFO_EMAIL_SCOPE = 'https://www.googleapis.com/auth/userinfo.email';
export const USERINFO_PROFILE_SCOPE = 'https://www.googleapis.com/auth/userinfo.profile';

export const GOOGLE_UNIFIED_SCOPES = [
  DRIVE_FULL_SCOPE,
  DRIVE_APPDATA_SCOPE,
  USERINFO_EMAIL_SCOPE,
  USERINFO_PROFILE_SCOPE,
];

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const EPUB_MIME = 'application/epub+zip';

export interface GoogleAccountProfile {
  email: string;
  name?: string;
  picture?: string;
}

export interface KoboDriveUploadResult {
  fileId: string;
  finalFilename: string;
  folderId: string;
  folderPath: string;
  folderUrl: string;
  fileUrl: string;
  overwritten: boolean;
  createdFolder: boolean;
}

/**
 * Resolves the active Google Cloud OAuth Client IDs (hardcoded repo config with optional
 * runtime overrides in Settings so builds work out of the box once populated).
 */
export function getEffectiveGoogleOAuthClientIds(prefs?: Partial<AppPreferences>): {
  webClientId: string;
  androidClientId: string;
  hasHardcodedWeb: boolean;
  hasHardcodedAndroid: boolean;
} {
  const hardcodedWeb = (googleOAuthConfig.webClientId || '').trim();
  const hardcodedAndroid = (googleOAuthConfig.androidClientId || '').trim();
  const overrideWeb = (prefs?.googleDriveSync?.clientId || '').trim();
  const overrideAndroid = (prefs?.googleDriveSync?.androidClientId || '').trim();

  return {
    webClientId: overrideWeb || hardcodedWeb,
    androidClientId: overrideAndroid || hardcodedAndroid,
    hasHardcodedWeb: Boolean(hardcodedWeb),
    hasHardcodedAndroid: Boolean(hardcodedAndroid),
  };
}

/**
 * Splits a user-entered Google Drive directory path (e.g. "Rakuten Kobo" or
 * "/Rakuten Kobo/AI Research/") into clean path segments, defaulting to ["Rakuten Kobo"].
 */
export function parseDriveFolderPath(rawPath: string | undefined): string[] {
  const segments = (rawPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');
  return segments.length > 0 ? segments : [DEFAULT_KOBO_DRIVE_FOLDER];
}

export function normalizeDriveFolderPath(rawPath: string | undefined): string {
  return parseDriveFolderPath(rawPath).join('/');
}

export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function fetchGoogleUserProfile(
  accessToken: string,
): Promise<GoogleAccountProfile | null> {
  try {
    const res = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      email?: string;
      name?: string;
      picture?: string;
    };
    if (!json.email) return null;
    return {
      email: json.email,
      name: json.name,
      picture: json.picture,
    };
  } catch {
    return null;
  }
}

async function findChildFolder(
  accessToken: string,
  parentId: string,
  folderName: string,
): Promise<string | null> {
  const q = `name = '${escapeDriveQueryLiteral(folderName)}' and mimeType = '${FOLDER_MIME}' and '${escapeDriveQueryLiteral(parentId)}' in parents and trashed = false`;
  const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&spaces=drive&fields=files(id,name)&pageSize=5&orderBy=createdTime`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive folder lookup failed (${res.status}): ${errText.slice(0, 220)}`);
  }
  const json = (await res.json()) as { files?: Array<{ id: string; name: string }> };
  return json.files?.[0]?.id ?? null;
}

async function createChildFolder(
  accessToken: string,
  parentId: string,
  folderName: string,
): Promise<string> {
  const res = await fetch(`${DRIVE_API_BASE}/files?fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: FOLDER_MIME,
      parents: [parentId],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Could not create Drive folder "${folderName}" (${res.status}): ${errText.slice(0, 220)}`);
  }
  const json = (await res.json()) as { id: string };
  return json.id;
}

/**
 * Resolves (and creates any missing segments of) a Google Drive folder path starting from My Drive root.
 * Matches Kobo's existing "Rakuten Kobo" folder without creating duplicates.
 */
export async function ensureDriveFolderPath(
  accessToken: string,
  rawFolderPath: string,
): Promise<{
  folderId: string;
  normalizedPath: string;
  createdAny: boolean;
  folderUrl: string;
}> {
  const segments = parseDriveFolderPath(rawFolderPath);
  let currentParentId = 'root';
  let createdAny = false;

  for (const segment of segments) {
    const existingId = await findChildFolder(accessToken, currentParentId, segment);
    if (existingId) {
      currentParentId = existingId;
    } else {
      currentParentId = await createChildFolder(accessToken, currentParentId, segment);
      createdAny = true;
    }
  }

  return {
    folderId: currentParentId,
    normalizedPath: segments.join('/'),
    createdAny,
    folderUrl: `https://drive.google.com/drive/folders/${currentParentId}`,
  };
}

async function listFilesInFolder(
  accessToken: string,
  folderId: string,
): Promise<Array<{ id: string; name: string }>> {
  const q = `'${escapeDriveQueryLiteral(folderId)}' in parents and trashed = false and mimeType != '${FOLDER_MIME}'`;
  const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&spaces=drive&fields=files(id,name)&pageSize=200`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    return [];
  }
  const json = (await res.json()) as { files?: Array<{ id: string; name: string }> };
  return json.files ?? [];
}

export function buildNonCollidingFilename(desiredFilename: string, existingNames: Set<string>): string {
  if (!existingNames.has(desiredFilename)) return desiredFilename;
  const dotIdx = desiredFilename.lastIndexOf('.');
  const base = dotIdx > 0 ? desiredFilename.slice(0, dotIdx) : desiredFilename;
  const ext = dotIdx > 0 ? desiredFilename.slice(dotIdx) : '.epub';
  let counter = 2;
  while (existingNames.has(`${base}-${counter}${ext}`)) {
    counter++;
  }
  return `${base}-${counter}${ext}`;
}

/**
 * Uploads a validated EPUB 3 binary straight into the user's Kobo Google Drive directory
 * (defaulting to "Rakuten Kobo"). Uses binary-safe multipart/media payloads so ZIP/EPUB bytes
 * remain 100% bit-exact.
 */
export async function uploadEpubToKoboDrive(opts: {
  accessToken: string;
  folderPath: string;
  filename: string;
  epubBytes: Uint8Array;
  overwriteExisting: boolean;
  description?: string;
}): Promise<KoboDriveUploadResult> {
  const { accessToken, folderPath, epubBytes, overwriteExisting, description } = opts;
  const cleanFilename = opts.filename.trim().endsWith('.epub')
    ? opts.filename.trim()
    : `${opts.filename.trim() || 'AI-to-EPUB-Book'}.epub`;

  const folder = await ensureDriveFolderPath(accessToken, folderPath);
  const existingFiles = await listFilesInFolder(accessToken, folder.folderId);
  const exactMatch = existingFiles.find((f) => f.name === cleanFilename);

  if (exactMatch && overwriteExisting) {
    const patchRes = await fetch(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(exactMatch.id)}?uploadType=media&fields=id,name,webViewLink`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': EPUB_MIME,
        },
        body: epubBytes as unknown as BodyInit,
      },
    );
    if (!patchRes.ok) {
      const errText = await patchRes.text().catch(() => '');
      throw new Error(`Failed to update EPUB in Google Drive (${patchRes.status}): ${errText.slice(0, 220)}`);
    }
    const updated = (await patchRes.json()) as { id?: string; name?: string; webViewLink?: string };
    const finalId = updated.id || exactMatch.id;
    return {
      fileId: finalId,
      finalFilename: updated.name || cleanFilename,
      folderId: folder.folderId,
      folderPath: folder.normalizedPath,
      folderUrl: folder.folderUrl,
      fileUrl: updated.webViewLink || `https://drive.google.com/file/d/${finalId}/view`,
      overwritten: true,
      createdFolder: folder.createdAny,
    };
  }

  const existingNameSet = new Set(existingFiles.map((f) => f.name));
  const finalFilename = buildNonCollidingFilename(cleanFilename, existingNameSet);

  // Build binary-safe multipart/related body using Uint8Array concatenation (works in both Browser & Node/Vitest)
  const boundary = `ai2epub_kobo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata = JSON.stringify({
    name: finalFilename,
    mimeType: EPUB_MIME,
    parents: [folder.folderId],
    description: description || 'Published with AI-to-EPUB (Universal EPUB 3)',
  });

  const enc = new TextEncoder();
  const headBytes = enc.encode(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metadata}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${EPUB_MIME}\r\n\r\n`,
  );
  const tailBytes = enc.encode(`\r\n--${boundary}--`);
  const combined = new Uint8Array(headBytes.length + epubBytes.length + tailBytes.length);
  combined.set(headBytes, 0);
  combined.set(epubBytes, headBytes.length);
  combined.set(tailBytes, headBytes.length + epubBytes.length);

  const uploadRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,webViewLink`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: combined as unknown as BodyInit,
    },
  );
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`Failed to upload EPUB to Google Drive (${uploadRes.status}): ${errText.slice(0, 220)}`);
  }
  const uploaded = (await uploadRes.json()) as { id: string; name?: string; webViewLink?: string };
  return {
    fileId: uploaded.id,
    finalFilename: uploaded.name || finalFilename,
    folderId: folder.folderId,
    folderPath: folder.normalizedPath,
    folderUrl: folder.folderUrl,
    fileUrl: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    overwritten: false,
    createdFolder: folder.createdAny,
  };
}
