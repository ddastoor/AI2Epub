import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  Tag,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Conversation } from '@/core/types';
import { PROVIDERS } from '@/core/models/capability-registry';
import { useApp } from '@/core/store/AppContext';
import { formatRelativeDate, sanitizeFilename } from '@/core/utils/ids';
import {
  exportConversationAsJson,
  exportConversationAsMarkdown,
  importSingleConversationJson,
} from '@/core/backup/backup-engine';
import { getPlatformServices } from '@/platform';

const PAGE_SIZE = 40;

export const ConversationsView: React.FC = () => {
  const {
    conversations,
    editions,
    searchConversations,
    openConversation,
    startNewChat,
    renameConversation,
    setConversationTag,
    deleteConversation,
    openEpubCustomizer,
    pushToast,
    reloadAllData,
  } = useApp();

  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState('');
  const [results, setResults] = useState<Conversation[]>(conversations);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTag, setEditTag] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uniqueTags = Array.from(
    new Set(conversations.map((c) => c.folderTag).filter(Boolean) as string[]),
  ).sort();

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      if (!query.trim() && !selectedTag) {
        if (active) setResults(conversations);
        return;
      }
      searchConversations(query, selectedTag || undefined)
        .then((res) => {
          if (active) setResults(res);
        })
        .catch(console.error);
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, selectedTag, conversations, searchConversations]);

  const handleExportSingle = async (conv: Conversation, format: 'json' | 'md') => {
    const { storage } = getPlatformServices();
    const msgs = await storage.getMessages(conv.id);
    const content =
      format === 'json'
        ? exportConversationAsJson(conv, msgs)
        : exportConversationAsMarkdown(conv, msgs);
    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json' : 'text/markdown',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(conv.title)}.${format}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    pushToast({
      kind: 'success',
      title: `Exported "${conv.title}" as ${format.toUpperCase()}`,
      detail: 'API keys are never included in conversation exports.',
    });
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { storage } = getPlatformServices();
      const imported = await importSingleConversationJson(text, storage);
      await reloadAllData();
      pushToast({
        kind: 'success',
        title: `Imported "${imported.conversation.title}"`,
        detail: `${imported.messageCount} messages restored.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Import Failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      e.target.value = '';
    }
  };

  const visibleItems = results.slice(0, visibleLimit);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Conversation Archive</h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {conversations.length} permanently saved conversation
              {conversations.length === 1 ? '' : 's'} — reopen anytime to continue chatting or
              publish new EPUB editions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportJson}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-indigo-400 text-xs font-medium cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import JSON</span>
            </button>
            <button
              type="button"
              onClick={startNewChat}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Chat</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search conversations by title, tag, or message content..."
              data-testid="archive-search-input"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[var(--surface-card)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>
          {uniqueTags.length > 0 && (
            <select
              value={selectedTag}
              onChange={(e) => setSelectedTag(e.target.value)}
              aria-label="Filter by folder tag"
              className="px-3 py-2.5 rounded-xl bg-[var(--surface-card)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            >
              <option value="">All Folders / Tags</option>
              {uniqueTags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="space-y-2.5" data-testid="archive-conversation-list">
          {visibleItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] p-10 text-center text-sm text-[var(--text-secondary)]">
              {query || selectedTag
                ? 'No conversations match your filter.'
                : 'No conversations saved yet. Start a new chat to begin building your archive.'}
            </div>
          ) : (
            visibleItems.map((conv) => {
              const edCount = editions.filter((e) => e.conversationId === conv.id).length;
              const isEditing = editingId === conv.id;

              return (
                <div
                  key={conv.id}
                  data-testid={`archive-conv-${conv.id}`}
                  className="rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] p-4 hover:border-indigo-400/60 transition-colors"
                >
                  {isEditing ? (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="Conversation title"
                        data-testid="archive-rename-input"
                        className="w-full px-3 py-2 rounded-lg bg-[var(--surface-elevated)] border border-indigo-500 text-sm"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editTag}
                          onChange={(e) => setEditTag(e.target.value)}
                          placeholder="Optional folder / tag (e.g. Research, Books)"
                          className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-subtle)] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          data-testid="archive-rename-save"
                          onClick={async () => {
                            await renameConversation(conv.id, editTitle);
                            await setConversationTag(conv.id, editTag);
                            setEditingId(null);
                          }}
                          className="px-3 py-1.5 rounded-lg text-xs bg-indigo-600 text-white font-medium cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => openConversation(conv.id)}
                        className="flex-1 text-left min-w-0 cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-[var(--text-primary)] truncate">
                            {conv.title}
                          </span>
                          {conv.folderTag && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-[10px] font-medium">
                              <Tag className="w-2.5 h-2.5" />
                              {conv.folderTag}
                            </span>
                          )}
                          {edCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium">
                              {edCount} EPUB edition{edCount === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                        {conv.lastMessagePreview && (
                          <p className="text-xs text-[var(--text-secondary)] truncate mt-1">
                            {conv.lastMessagePreview}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-[var(--text-secondary)]">
                          <span>
                            {PROVIDERS[conv.activeProviderId]?.shortName} · {conv.activeModelId}
                          </span>
                          <span>·</span>
                          <span>
                            {conv.messageCount} message{conv.messageCount === 1 ? '' : 's'}
                          </span>
                          <span>·</span>
                          <span>Updated {formatRelativeDate(conv.updatedAt)}</span>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openConversation(conv.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--surface-elevated)] hover:border-indigo-400 border border-[var(--border-subtle)] text-xs font-medium cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Open</span>
                        </button>
                        <button
                          type="button"
                          disabled={conv.messageCount === 0}
                          onClick={() => openEpubCustomizer(conv.id)}
                          data-testid={`archive-export-epub-${conv.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600/12 hover:bg-indigo-600/20 text-indigo-700 dark:text-indigo-300 disabled:opacity-40 text-xs font-medium cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Create EPUB</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportSingle(conv, 'json')}
                          title="Export JSON (no API keys)"
                          className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(conv.id);
                            setEditTitle(conv.title);
                            setEditTag(conv.folderTag || '');
                          }}
                          aria-label="Rename conversation"
                          data-testid={`archive-rename-btn-${conv.id}`}
                          className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteConversation(conv.id)}
                          aria-label="Delete conversation"
                          data-testid={`archive-delete-btn-${conv.id}`}
                          className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {results.length > visibleLimit && (
          <div className="text-center pt-2">
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
              className="px-4 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-xs font-medium hover:border-indigo-400 cursor-pointer"
            >
              Load more ({results.length - visibleLimit} remaining)
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
