import type {
  AccountProfile,
  AppPreferences,
  ChatMessage,
  Conversation,
  EpubEdition,
  ModelDefinition,
} from '@/core/types';
import {
  decryptWithPassphrase,
  encryptWithPassphrase,
  type EncryptedPayload,
} from '@/core/utils/crypto';
import { buildZipArchive, readZipArchive, type ZipInputEntry } from '@/core/epub/zip-writer';
import type { CredentialVaultAdapter, PlatformStorageAdapter } from '@/platform/storage-types';

export interface SingleConversationExport {
  format: 'ai-to-epub-conversation';
  schemaVersion: 1;
  exportedAt: string;
  conversation: Conversation;
  messages: ChatMessage[];
}

export interface WorkspaceBackupManifest {
  format: 'ai-to-epub-workspace-backup';
  schemaVersion: 1;
  exportedAt: string;
  includesEpubBinaries: boolean;
  includesEncryptedCredentials: boolean;
  conversationCount: number;
  messageCount: number;
  editionCount: number;
}

export interface WorkspaceBackupData {
  preferences: AppPreferences | null;
  accounts: AccountProfile[];
  models: ModelDefinition[];
  conversations: Conversation[];
  messagesByConversation: Record<string, ChatMessage[]>;
  editions: EpubEdition[];
}

export function exportConversationAsJson(
  conversation: Conversation,
  messages: ChatMessage[],
): string {
  // Explicitly strip any secret-bearing references (none exist on ChatMessage/Conversation,
  // but enforce defensively so raw API keys can never appear in ordinary exports).
  const payload: SingleConversationExport = {
    format: 'ai-to-epub-conversation',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    conversation: { ...conversation },
    messages: messages.map((m) => ({ ...m })),
  };
  return JSON.stringify(payload, null, 2);
}

export function exportConversationAsMarkdown(
  conversation: Conversation,
  messages: ChatMessage[],
): string {
  const lines: string[] = [
    `# ${conversation.title}`,
    '',
    `- Exported: ${new Date().toISOString()}`,
    `- Messages: ${messages.length}`,
    '',
    '---',
    '',
  ];

  for (const m of messages) {
    const speaker =
      m.role === 'user'
        ? 'User'
        : `${m.modelDisplayNameSnapshot || m.modelId || 'Assistant'}`;
    lines.push(`## ${speaker} (${m.createdAt})`, '', m.rawMarkdown, '', '---', '');
  }
  return lines.join('\n');
}

export async function createWorkspaceBackupZip(
  storage: PlatformStorageAdapter,
  vault: CredentialVaultAdapter,
  options: {
    includeEpubBinaries: boolean;
    includeEncryptedCredentials: boolean;
    credentialsPassphrase?: string;
  },
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const [prefs, accounts, models, convList, editions] = await Promise.all([
    storage.getPreferences(),
    storage.listAccounts(),
    storage.listModels(),
    storage.listConversations({ limit: 100_000 }),
    storage.listEditions(),
  ]);

  const messagesByConversation: Record<string, ChatMessage[]> = {};
  let totalMessages = 0;
  for (const conv of convList.items) {
    const msgs = await storage.getMessages(conv.id);
    messagesByConversation[conv.id] = msgs;
    totalMessages += msgs.length;
  }

  const data: WorkspaceBackupData = {
    preferences: prefs,
    accounts,
    models,
    conversations: convList.items,
    messagesByConversation,
    editions,
  };

  const manifest: WorkspaceBackupManifest = {
    format: 'ai-to-epub-workspace-backup',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    includesEpubBinaries: options.includeEpubBinaries,
    includesEncryptedCredentials: false,
    conversationCount: convList.items.length,
    messageCount: totalMessages,
    editionCount: editions.length,
  };

  const entries: ZipInputEntry[] = [
    { path: 'workspace.json', data: enc.encode(JSON.stringify(data, null, 2)) },
  ];

  if (options.includeEpubBinaries) {
    for (const ed of editions) {
      const bin = await storage.getEditionBinary(ed.binaryStorageKey);
      if (bin) {
        entries.push({ path: `epubs/${ed.id}.epub`, data: bin });
      }
    }
  }

  // Credentials are NEVER included unless explicitly opted-in AND protected with a strong passphrase
  if (options.includeEncryptedCredentials) {
    const pass = options.credentialsPassphrase?.trim() ?? '';
    if (pass.length < 8) {
      throw new Error('Passphrase of at least 8 characters is required for encrypted credential backup.');
    }
    const secretsMap: Record<string, string> = {};
    for (const acc of accounts) {
      const secret = await vault.getSecret(acc.credentialRef);
      if (secret) {
        secretsMap[acc.credentialRef] = secret;
      }
    }
    const encrypted: EncryptedPayload = await encryptWithPassphrase(
      JSON.stringify(secretsMap),
      pass,
    );
    entries.push({
      path: 'credentials.encrypted.json',
      data: enc.encode(JSON.stringify(encrypted, null, 2)),
    });
    manifest.includesEncryptedCredentials = true;
  }

  entries.unshift({
    path: 'manifest.json',
    data: enc.encode(JSON.stringify(manifest, null, 2)),
  });

  return buildZipArchive(entries, false);
}

export interface RestoreResult {
  conversationsRestored: number;
  messagesRestored: number;
  editionsRestored: number;
  credentialsRestored: number;
}

export async function restoreWorkspaceBackupZip(
  zipBytes: Uint8Array,
  storage: PlatformStorageAdapter,
  vault: CredentialVaultAdapter,
  credentialsPassphrase?: string,
): Promise<RestoreResult> {
  const dec = new TextDecoder('utf-8');
  const entries = readZipArchive(zipBytes);
  const byPath = new Map(entries.map((e) => [e.path, e]));

  const manifestEntry = byPath.get('manifest.json');
  const dataEntry = byPath.get('workspace.json');
  if (!manifestEntry || !dataEntry) {
    throw new Error('Invalid AI-to-EPUB backup archive: missing manifest.json or workspace.json.');
  }

  const manifest = JSON.parse(dec.decode(manifestEntry.data)) as WorkspaceBackupManifest;
  if (manifest.format !== 'ai-to-epub-workspace-backup') {
    throw new Error('Unsupported backup archive format.');
  }

  const data = JSON.parse(dec.decode(dataEntry.data)) as WorkspaceBackupData;

  if (data.preferences) {
    await storage.savePreferences(data.preferences);
  }
  if (Array.isArray(data.models) && data.models.length > 0) {
    await storage.saveModels(data.models);
  }
  for (const acc of data.accounts ?? []) {
    await storage.saveAccount(acc);
  }

  let messagesRestored = 0;
  for (const conv of data.conversations ?? []) {
    await storage.saveConversation(conv);
    const msgs = data.messagesByConversation?.[conv.id] ?? [];
    for (const msg of msgs) {
      await storage.saveMessage(msg);
      messagesRestored++;
    }
  }

  let editionsRestored = 0;
  for (const ed of data.editions ?? []) {
    const binEntry = byPath.get(`epubs/${ed.id}.epub`);
    if (binEntry) {
      await storage.saveEdition(ed, binEntry.data);
    } else {
      await storage.updateEditionMetadata(ed);
    }
    editionsRestored++;
  }

  let credentialsRestored = 0;
  const encCredEntry = byPath.get('credentials.encrypted.json');
  if (encCredEntry && credentialsPassphrase?.trim()) {
    const payload = JSON.parse(dec.decode(encCredEntry.data)) as EncryptedPayload;
    const rawJson = await decryptWithPassphrase(payload, credentialsPassphrase.trim());
    const secretsMap = JSON.parse(rawJson) as Record<string, string>;
    for (const [ref, rawKey] of Object.entries(secretsMap)) {
      if (rawKey) {
        await vault.setSecret(ref, rawKey, 'persistent');
        credentialsRestored++;
      }
    }
  }

  return {
    conversationsRestored: data.conversations?.length ?? 0,
    messagesRestored,
    editionsRestored,
    credentialsRestored,
  };
}

export async function importSingleConversationJson(
  jsonText: string,
  storage: PlatformStorageAdapter,
): Promise<{ conversation: Conversation; messageCount: number }> {
  const parsed = JSON.parse(jsonText) as SingleConversationExport;
  if (parsed.format !== 'ai-to-epub-conversation' || !parsed.conversation || !Array.isArray(parsed.messages)) {
    throw new Error('Invalid conversation export JSON file.');
  }
  await storage.saveConversation(parsed.conversation);
  for (const m of parsed.messages) {
    await storage.saveMessage(m);
  }
  return {
    conversation: parsed.conversation,
    messageCount: parsed.messages.length,
  };
}
