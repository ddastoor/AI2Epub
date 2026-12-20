import { describe, it, expect, vi, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import {
  mergeWorkspaceSnapshots,
  syncWorkspaceWithGoogleDrive,
  WORKSPACE_SNAPSHOT_FILENAME,
  type CloudWorkspaceSnapshot,
} from '@/core/sync/google-drive-sync';
import { WebIndexedDbStorage } from '@/platform/web/web-storage';
import type { AppPreferences, ChatMessage, Conversation, EpubEdition } from '@/core/types';

function makeConv(id: string, title: string, updatedAt: string): Conversation {
  return {
    id,
    title,
    activeProviderId: 'gemini',
    activeModelId: 'gemini-3-flash-preview',
    messageCount: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt,
  };
}

function makeMsg(id: string, convId: string, text: string, updatedAt: string): ChatMessage {
  return {
    id,
    conversationId: convId,
    sequenceIndex: 0,
    role: 'user',
    rawMarkdown: text,
    status: 'complete',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt,
  };
}

describe('Optional Google Drive appDataFolder Sync & Merge (v2.3.0)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('bi-directionally merges local & remote conversations, messages, and immutable EPUB editions cleanly', () => {
    const local: CloudWorkspaceSnapshot = {
      schemaVersion: 1,
      exportedAt: '2026-12-20T12:00:00.000Z',
      conversations: [
        makeConv('c_shared', 'Updated Locally', '2026-12-20T12:00:00.000Z'),
        makeConv('c_local_only', 'Local Laptop Chat', '2026-12-20T11:00:00.000Z'),
      ],
      messagesByConversation: {
        c_shared: [makeMsg('m1', 'c_shared', 'Local edited prompt', '2026-12-20T12:00:00.000Z')],
        c_local_only: [makeMsg('m2', 'c_local_only', 'Laptop question', '2026-12-20T11:00:00.000Z')],
      },
      editions: [],
      preferences: { defaultAuthorName: 'Local Author' },
    };

    const remote: CloudWorkspaceSnapshot = {
      schemaVersion: 1,
      exportedAt: '2026-12-20T11:30:00.000Z',
      conversations: [
        makeConv('c_shared', 'Stale Remote Title', '2026-12-20T10:00:00.000Z'),
        makeConv('c_phone_only', 'Phone Dictated Chat', '2026-12-20T11:30:00.000Z'),
      ],
      messagesByConversation: {
        c_shared: [makeMsg('m1', 'c_shared', 'Old prompt', '2026-12-20T10:00:00.000Z')],
        c_phone_only: [makeMsg('m3', 'c_phone_only', 'Phone note', '2026-12-20T11:30:00.000Z')],
      },
      editions: [
        {
          id: 'ed_remote_1',
          conversationId: 'c_phone_only',
          conversationTitleSnapshot: 'Phone Dictated Chat',
          editionName: 'First Edition',
          bookTitle: 'Phone Book',
          author: 'Reader',
          messageCountSnapshot: 1,
          chapterCount: 1,
          fileSha256: 'abc123',
          fileSizeBytes: 12,
          coverDataUrl: '',
          settings: {} as EpubEdition['settings'],
          binaryStorageKey: 'bin_remote_1',
          validationSummary: { valid: true, errors: [], warnings: [], messageCountVerified: 1, checkedAt: '2026-12-20T11:30:00.000Z' },
          createdAt: '2026-12-20T11:30:00.000Z',
        },
      ],
      preferences: { defaultAuthorName: 'Older Author' },
    };

    const merged = mergeWorkspaceSnapshots(local, remote);
    expect(merged.conversations.map((c) => c.id).sort()).toEqual([
      'c_local_only',
      'c_phone_only',
      'c_shared',
    ]);
    expect(merged.conversations.find((c) => c.id === 'c_shared')?.title).toBe('Updated Locally');
    expect(merged.messagesByConversation.c_phone_only[0].rawMarkdown).toBe('Phone note');
    expect(merged.editions).toHaveLength(1);
    expect(merged.editions[0].id).toBe('ed_remote_1');
    expect(merged.preferences.defaultAuthorName).toBe('Local Author');
  });

  it('syncs bidirectionally against mocked Drive v3 appDataFolder while excluding raw API secrets', async () => {
    const storage = new WebIndexedDbStorage();
    await storage.init();

    const localConv = makeConv('c_sync_local', 'Desktop Analysis', '2026-12-20T12:10:00.000Z');
    await storage.saveConversation(localConv);
    await storage.saveMessage(makeMsg('m_local', localConv.id, 'Local message', '2026-12-20T12:10:00.000Z'));

    const remoteSnapshot: CloudWorkspaceSnapshot = {
      schemaVersion: 1,
      exportedAt: '2026-12-20T12:05:00.000Z',
      conversations: [makeConv('c_sync_remote', 'Phone Research', '2026-12-20T12:05:00.000Z')],
      messagesByConversation: {
        c_sync_remote: [makeMsg('m_remote', 'c_sync_remote', 'Synced from phone', '2026-12-20T12:05:00.000Z')],
      },
      editions: [],
      preferences: {},
    };

    let uploadedSnapshotBody = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('spaces=appDataFolder')) {
        return new Response(
          JSON.stringify({
            files: [{ id: 'file_snap_1', name: WORKSPACE_SNAPSHOT_FILENAME }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('file_snap_1?alt=media')) {
        return new Response(JSON.stringify(remoteSnapshot), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/upload/drive/v3/files/file_snap_1')) {
        uploadedSnapshotBody = String(init?.body || '');
        return new Response(JSON.stringify({ id: 'file_snap_1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const prefs: AppPreferences = {
      theme: 'system',
      uiFontScale: 1,
      defaultProviderId: 'gemini',
      defaultAccountByProvider: {},
      defaultModelByProvider: {},
      perModelThinkingPrefs: {},
      defaultAuthorName: 'Sync Tester',
      defaultSystemPrompt: '',
      vaultPassphraseEnabled: false,
      googleDriveSync: { clientId: 'test-client-id', syncEpubBinaries: true },
    };

    const result = await syncWorkspaceWithGoogleDrive({
      accessToken: 'ya29.mock-token',
      storage,
      currentPreferences: prefs,
      syncEpubBinaries: true,
    });

    expect(result.conversationsMerged).toBeGreaterThanOrEqual(2);
    const pulled = await storage.getConversation('c_sync_remote');
    expect(pulled?.title).toBe('Phone Research');
    expect(uploadedSnapshotBody).toContain('Desktop Analysis');
    expect(uploadedSnapshotBody).toContain('Phone Research');
    // Strict security invariant: no vault or credential keys appear in uploaded snapshot
    expect(uploadedSnapshotBody).not.toContain('vaultPassphraseEnabled');
    expect(uploadedSnapshotBody).not.toContain('rawApiKey');
  });
});
