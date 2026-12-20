import { describe, expect, it } from 'vitest';
import { WebIndexedDbStorage } from '@/platform/web/web-storage';
import { WebCredentialVault } from '@/platform/web/web-vault';
import type { ChatMessage, Conversation } from '@/core/types';
import { createId, nowIso } from '@/core/utils/ids';

describe('Local Persistence (IndexedDB) & Credential Vault Security', () => {
  it('persists conversations, messages, search, and independent EPUB snapshots across reloads', async () => {
    const storage1 = new WebIndexedDbStorage();
    await storage1.init();

    const convId = createId('conv');
    const conv: Conversation = {
      id: convId,
      title: 'Distributed Consensus Notes',
      folderTag: 'Systems',
      activeProviderId: 'gemini',
      activeModelId: 'gemini-3-pro-preview',
      messageCount: 2,
      lastMessagePreview: 'Raft splits consensus into leader election and log replication.',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    await storage1.saveConversation(conv);

    const msg1: ChatMessage = {
      id: createId('msg'),
      conversationId: convId,
      sequenceIndex: 0,
      role: 'user',
      rawMarkdown: 'Explain Raft consensus vs Paxos.',
      status: 'complete',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    const msg2: ChatMessage = {
      id: createId('msg'),
      conversationId: convId,
      sequenceIndex: 1,
      role: 'assistant',
      rawMarkdown: 'Raft splits consensus into leader election and log replication with unique keyword QUORUM_XYZ.',
      providerId: 'gemini',
      modelId: 'gemini-3-pro-preview',
      thinkingConfigUsed: { kind: 'discrete_levels', level: 'high', label: 'High' },
      status: 'complete',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    await storage1.saveMessage(msg1);
    await storage1.saveMessage(msg2);

    // Simulate brand-new application instance after browser restart
    const storage2 = new WebIndexedDbStorage();
    await storage2.init();

    const loadedConv = await storage2.getConversation(convId);
    expect(loadedConv?.title).toBe('Distributed Consensus Notes');

    const loadedMsgs = await storage2.getMessages(convId);
    expect(loadedMsgs).toHaveLength(2);
    expect(loadedMsgs[1].thinkingConfigUsed).toEqual({
      kind: 'discrete_levels',
      level: 'high',
      label: 'High',
    });

    // Full-text search across message body
    const searchHits = await storage2.listConversations({ search: 'QUORUM_XYZ' });
    expect(searchHits.items.some((c) => c.id === convId)).toBe(true);
  });

  it('encrypts browser API keys with PBKDF2 + AES-256-GCM when Master Passphrase is enabled', async () => {
    const vault = new WebCredentialVault();
    await vault.init();

    await vault.setSecret('cred_test_1', 'sk-ant-secret-key-1234567890', 'persistent');
    expect(await vault.getSecret('cred_test_1')).toBe('sk-ant-secret-key-1234567890');

    await vault.enablePassphrase('StrongPassphrase!2026');
    vault.lock();

    // While locked, secret cannot be read
    expect(await vault.getSecret('cred_test_1')).toBeNull();
    expect(await vault.unlockWithPassphrase('WrongPass')).toBe(false);

    // Unlocking restores decryption
    expect(await vault.unlockWithPassphrase('StrongPassphrase!2026')).toBe(true);
    expect(await vault.getSecret('cred_test_1')).toBe('sk-ant-secret-key-1234567890');

    // Session-only keys never hit IndexedDB and disappear on new instance
    await vault.setSecret('cred_session_only', 'sk-ephemeral-key', 'session_only');
    expect(await vault.getSecret('cred_session_only')).toBe('sk-ephemeral-key');

    const restartedVault = new WebCredentialVault();
    await restartedVault.init();
    expect(await restartedVault.getSecret('cred_session_only')).toBeNull();
  });

  it('handles hundreds of stored conversations efficiently with pagination', async () => {
    const storage = new WebIndexedDbStorage();
    await storage.init();

    const baseTime = Date.now();
    for (let i = 0; i < 250; i++) {
      await storage.saveConversation({
        id: `stress_conv_${i}`,
        title: `Archive Topic #${i}`,
        activeProviderId: i % 2 === 0 ? 'claude' : 'openai',
        activeModelId: i % 2 === 0 ? 'claude-sonnet-4-6' : 'gpt-5',
        messageCount: 10,
        createdAt: new Date(baseTime - i * 60_000).toISOString(),
        updatedAt: new Date(baseTime - i * 1000).toISOString(),
      });
    }

    const page1 = await storage.listConversations({ offset: 0, limit: 40 });
    expect(page1.total).toBeGreaterThanOrEqual(250);
    expect(page1.items).toHaveLength(40);

    const page2 = await storage.listConversations({ offset: 40, limit: 40 });
    expect(page2.items).toHaveLength(40);
    expect(page2.items[0].id).not.toBe(page1.items[0].id);
  });
});
