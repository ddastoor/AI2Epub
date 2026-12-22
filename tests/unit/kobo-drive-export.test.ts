import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildNonCollidingFilename,
  DEFAULT_KOBO_DRIVE_FOLDER,
  ensureDriveFolderPath,
  escapeDriveQueryLiteral,
  getEffectiveGoogleOAuthClientIds,
  normalizeDriveFolderPath,
  parseDriveFolderPath,
  uploadEpubToKoboDrive,
} from '@/core/sync/kobo-drive-export';

describe('Export to Kobo via Google Drive (v2.4.x)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves hardcoded Google OAuth Web and Android Client IDs and honors Settings overrides', () => {
    const builtIn = getEffectiveGoogleOAuthClientIds();
    expect(builtIn.hasHardcodedWeb).toBe(true);
    expect(builtIn.hasHardcodedAndroid).toBe(true);
    expect(builtIn.webClientId).toMatch(/\.apps\.googleusercontent\.com$/);
    expect(builtIn.androidClientId).toMatch(/\.apps\.googleusercontent\.com$/);
    expect(builtIn.webClientId).not.toBe(builtIn.androidClientId);

    const overridden = getEffectiveGoogleOAuthClientIds({
      googleDriveSync: {
        clientId: 'custom-web.apps.googleusercontent.com',
        androidClientId: 'custom-android.apps.googleusercontent.com',
        syncEpubBinaries: true,
      },
    });
    expect(overridden.webClientId).toBe('custom-web.apps.googleusercontent.com');
    expect(overridden.androidClientId).toBe('custom-android.apps.googleusercontent.com');
  });

  it('defaults folder path to "Rakuten Kobo" and normalizes custom nested paths cleanly', () => {
    expect(DEFAULT_KOBO_DRIVE_FOLDER).toBe('Rakuten Kobo');
    expect(parseDriveFolderPath('')).toEqual(['Rakuten Kobo']);
    expect(parseDriveFolderPath('   /  ')).toEqual(['Rakuten Kobo']);
    expect(normalizeDriveFolderPath('/Rakuten Kobo/AI Research/')).toBe('Rakuten Kobo/AI Research');
    expect(escapeDriveQueryLiteral("Dastoor's Books")).toBe("Dastoor\\'s Books");
  });

  it('generates non-colliding filenames when overwrite is disabled', () => {
    const existing = new Set(['Handbook.epub', 'Handbook-2.epub']);
    expect(buildNonCollidingFilename('Fresh.epub', existing)).toBe('Fresh.epub');
    expect(buildNonCollidingFilename('Handbook.epub', existing)).toBe('Handbook-3.epub');
  });

  it('reuses existing "Rakuten Kobo" folder and creates missing nested subfolders only', async () => {
    const createdFolders: Array<{ name: string; parents: string[] }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/drive/v3/files?q=')) {
        const decoded = decodeURIComponent(url);
        if (decoded.includes("name = 'Rakuten Kobo'")) {
          return new Response(
            JSON.stringify({ files: [{ id: 'existing_kobo_id', name: 'Rakuten Kobo' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ files: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init?.method === 'POST' && url.includes('/drive/v3/files?fields=id,name')) {
        const body = JSON.parse(String(init.body)) as { name: string; parents: string[] };
        createdFolders.push(body);
        return new Response(JSON.stringify({ id: 'new_sub_id', name: body.name }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const folder = await ensureDriveFolderPath('ya29.token', 'Rakuten Kobo/AI Research');
    expect(folder.folderId).toBe('new_sub_id');
    expect(folder.normalizedPath).toBe('Rakuten Kobo/AI Research');
    expect(folder.createdAny).toBe(true);
    // Must NEVER duplicate the existing "Rakuten Kobo" root folder
    expect(createdFolders).toEqual([
      {
        name: 'AI Research',
        mimeType: 'application/vnd.google-apps.folder',
        parents: ['existing_kobo_id'],
      },
    ]);
  });

  it('uploads binary EPUB, overwrites in place when enabled, and creates numbered copy when overwrite is off', async () => {
    const fakeEpubBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x61, 0x62]);
    let patchCalled = false;
    let postMultipartBodyText = '';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const decoded = decodeURIComponent(url);
      if (url.includes('/drive/v3/files?q=') && decoded.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        return new Response(
          JSON.stringify({ files: [{ id: 'kobo_folder_1', name: 'Rakuten Kobo' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/drive/v3/files?q=') && decoded.includes("'kobo_folder_1' in parents")) {
        return new Response(
          JSON.stringify({ files: [{ id: 'existing_epub_id', name: 'Consensus.epub' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (init?.method === 'PATCH' && url.includes('/upload/drive/v3/files/existing_epub_id')) {
        patchCalled = true;
        return new Response(
          JSON.stringify({ id: 'existing_epub_id', name: 'Consensus.epub' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (init?.method === 'POST' && url.includes('/upload/drive/v3/files?uploadType=multipart')) {
        const bytes = init.body as Uint8Array;
        postMultipartBodyText = new TextDecoder('latin1').decode(bytes);
        return new Response(
          JSON.stringify({ id: 'new_copy_id', name: 'Consensus-2.epub' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    // 1. Overwrite enabled -> updates existing_epub_id in place
    const resOverwrite = await uploadEpubToKoboDrive({
      accessToken: 'ya29.token',
      folderPath: 'Rakuten Kobo',
      filename: 'Consensus.epub',
      epubBytes: fakeEpubBytes,
      overwriteExisting: true,
    });
    expect(patchCalled).toBe(true);
    expect(resOverwrite.overwritten).toBe(true);
    expect(resOverwrite.finalFilename).toBe('Consensus.epub');

    // 2. Overwrite disabled -> uploads Consensus-2.epub with intact PK header bytes
    const resCopy = await uploadEpubToKoboDrive({
      accessToken: 'ya29.token',
      folderPath: 'Rakuten Kobo',
      filename: 'Consensus.epub',
      epubBytes: fakeEpubBytes,
      overwriteExisting: false,
    });
    expect(resCopy.overwritten).toBe(false);
    expect(resCopy.finalFilename).toBe('Consensus-2.epub');
    expect(postMultipartBodyText).toContain('"name":"Consensus-2.epub"');
    expect(postMultipartBodyText).toContain('PK\u0003\u0004');
  });
});
