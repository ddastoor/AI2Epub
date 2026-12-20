import { describe, expect, it } from 'vitest';
import {
  assessConversationContext,
  prepareMessagesForApi,
} from '@/core/chat/context-manager';
import {
  createWorkspaceBackupZip,
  exportConversationAsJson,
  restoreWorkspaceBackupZip,
} from '@/core/backup/backup-engine';
import { BUILTIN_MODELS } from '@/core/models/capability-registry';
import { WebIndexedDbStorage } from '@/platform/web/web-storage';
import { WebCredentialVault } from '@/platform/web/web-vault';
import type { ChatMessage, Conversation } from '@/core/types';
import { createId, nowIso } from '@/core/utils/ids';

describe('Long-Context Management & Cross-Platform Backup/Restore', () => {
  it('detects context overflow and prepares non-destructive sliding window / summary payloads', () => {
    const smallModel = {
      ...BUILTIN_MODELS[0],
      contextWindow: 8000,
      maxOutputTokens: 2048,
    };

    const bigMsgs: ChatMessage[] = Array.from({ length: 24 }, (_, idx) => ({
      id: `m_${idx}`,
      conversationId: 'c_long',
      sequenceIndex: idx,
      role: idx % 2 === 0 ? 'user' : 'assistant',
      rawMarkdown: `Turn ${idx}: ` + 'detailed technical analysis text '.repeat(120),
      status: 'complete',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }));

    const assessment = assessConversationContext(bigMsgs, 'System prompt', smallModel);
    expect(assessment.exceedsLimit).toBe(true);
    expect(assessment.totalMessages).toBe(24);
    expect(assessment.recommendedKeepCount).toBeLessThan(24);

    // Sliding window keeps opening turn + recent turns without mutating original array
    const preparedWindow = prepareMessagesForApi(bigMsgs, 'System prompt', {
      mode: 'sliding_window',
      slidingWindowKeepCount: 5,
    });
    expect(preparedWindow.messagesToSend).toHaveLength(5);
    expect(preparedWindow.messagesToSend[0].content).toContain('Turn 0:');
    expect(preparedWindow.messagesToSend[4].content).toContain('Turn 23:');
    expect(preparedWindow.omittedMessageCount).toBe(19);
    expect(bigMsgs).toHaveLength(24); // Original history untouched

    // Summary checkpoint injects summary preamble and sends only turns after checkpoint
    const preparedSummary = prepareMessagesForApi(bigMsgs, 'System prompt', {
      mode: 'summary_checkpoint',
      summaryText: 'Key findings from turns 0..19.',
      summarizedUpToSequence: 19,
    });
    expect(preparedSummary.messagesToSend).toHaveLength(4);
    expect(preparedSummary.systemPromptWithContext).toContain('Key findings from turns 0..19.');
  });

  it('never leaks raw API keys in ordinary conversation JSON or default workspace backups', async () => {
    const storage = new WebIndexedDbStorage();
    const vault = new WebCredentialVault();
    await storage.init();
    await vault.init();

    const secretKey = 'sk-SUPER-SECRET-DO-NOT-LEAK-99999';
    await vault.setSecret('cred_leak_test', secretKey, 'persistent');
    await storage.saveAccount({
      id: 'acct_leak_test',
      providerId: 'openai',
      label: 'Personal OpenAI',
      storageMode: 'persistent',
      credentialRef: 'cred_leak_test',
      keyPreview: 'sk-SUP••••9999',
      isDefaultForProvider: true,
      lastHealthStatus: 'valid',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });

    const conv: Conversation = {
      id: createId('conv'),
      title: 'Privacy Audit Chat',
      activeProviderId: 'openai',
      activeAccountId: 'acct_leak_test',
      activeModelId: 'gpt-5',
      messageCount: 1,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    const msg: ChatMessage = {
      id: createId('msg'),
      conversationId: conv.id,
      sequenceIndex: 0,
      role: 'user',
      rawMarkdown: 'Check export safety.',
      status: 'complete',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    await storage.saveConversation(conv);
    await storage.saveMessage(msg);

    const singleJson = exportConversationAsJson(conv, [msg]);
    expect(singleJson).not.toContain(secretKey);

    const defaultBackupBytes = await createWorkspaceBackupZip(storage, vault, {
      includeEpubBinaries: true,
      includeEncryptedCredentials: false,
    });
    const decodedRaw = new TextDecoder('latin1').decode(defaultBackupBytes);
    expect(decodedRaw).not.toContain(secretKey);

    // Opt-in encrypted credential backup protects secret in ciphertext and restores cleanly
    const encryptedBackupBytes = await createWorkspaceBackupZip(storage, vault, {
      includeEpubBinaries: true,
      includeEncryptedCredentials: true,
      credentialsPassphrase: 'BackupVaultPass#2026',
    });
    const decodedEnc = new TextDecoder('latin1').decode(encryptedBackupBytes);
    expect(decodedEnc).not.toContain(secretKey);

    await vault.deleteSecret('cred_leak_test');
    expect(await vault.getSecret('cred_leak_test')).toBeNull();

    const restored = await restoreWorkspaceBackupZip(
      encryptedBackupBytes,
      storage,
      vault,
      'BackupVaultPass#2026',
    );
    expect(restored.credentialsRestored).toBeGreaterThanOrEqual(1);
    expect(await vault.getSecret('cred_leak_test')).toBe(secretKey);
  });
});
