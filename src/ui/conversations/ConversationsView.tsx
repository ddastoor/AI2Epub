import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  Download,
  Layers,
  Tag,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Conversation, ProviderId } from '@/core/types';
import { PROVIDER_LIST, PROVIDERS } from '@/core/models/capability-registry';
import { useApp } from '@/core/store/AppContext';
import { formatRelativeDate, sanitizeFilename } from '@/core/utils/ids';
import {
  exportConversationAsJson,
  exportConversationAsMarkdown,
  importSingleConversationJson,
} from '@/core/backup/backup-engine';
import { getPlatformServices } from '@/platform';
import { ConfirmDialog } from '@/ui/common/ConfirmDialog';

const PAGE_SIZE = 40;

export const ConversationsView: React.FC = () => {
  const {
    conversations,
    editions,
    searchConversations,
    openConversation,
    startNewChat,
    renameConversation,
    togglePinConversation,
    setConversationTag,
    deleteConversation,
    deleteConversations,
    openEpubCustomizer,
    openAnthologyEpubCustomizer,
    pushToast,
    reloadAllData,
  } = useApp();

  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState('');
  const [smartFilter, setSmartFilter] = useState<
    'all' | 'pinned' | 'has_epubs' | 'needs_epub_update'
  >('all');
  const [providerFilter, setProviderFilter] = useState<ProviderId | ''>('');
  const [results, setResults] = useState<Conversation[]>(conversations);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTag, setEditTag] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pendingDeleteSingle, setPendingDeleteSingle] = useState<Conversation | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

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

  const filteredResults = useMemo(() => {
    const editionMap = new Map<string, { count: number; maxMsgSnapshot: number }>();
    for (const ed of editions) {
      const prev = editionMap.get(ed.conversationId) ?? { count: 0, maxMsgSnapshot: 0 };
      editionMap.set(ed.conversationId, {
        count: prev.count + 1,
        maxMsgSnapshot: Math.max(prev.maxMsgSnapshot, ed.messageCountSnapshot || 0),
      });
    }

    const list = results.filter((conv) => {
      if (providerFilter && conv.activeProviderId !== providerFilter) return false;
      if (smartFilter === 'pinned' && !conv.isPinned) return false;
      const edMeta = editionMap.get(conv.id);
      if (smartFilter === 'has_epubs' && !edMeta) return false;
      if (smartFilter === 'needs_epub_update') {
        if (!edMeta || conv.messageCount <= edMeta.maxMsgSnapshot) return false;
      }
      return true;
    });

    // Always float pinned chats to top cleanly
    return [...list].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [results, editions, smartFilter, providerFilter]);

  const visibleItems = filteredResults.slice(0, visibleLimit);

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
              onClick={() => {
                setSelectionMode((v) => !v);
                setSelectedIds(new Set());
              }}
              data-testid="archive-select-mode-btn"
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer ${
                selectionMode
                  ? 'border-indigo-500 bg-indigo-600/12 text-indigo-700 dark:text-indigo-300'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-indigo-400'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>{selectionMode ? 'Cancel Select' : 'Select'}</span>
            </button>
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
          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter((e.target.value || '') as ProviderId | '')}
            aria-label="Filter by AI provider"
            data-testid="archive-provider-filter"
            className="px-3 py-2.5 rounded-xl bg-[var(--surface-card)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
          >
            <option value="">All Providers</option>
            {PROVIDER_LIST.map((p) => (
              <option key={p.id} value={p.id}>
                {p.shortName}
              </option>
            ))}
          </select>
        </div>

        {/* Smart Archive Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5" data-testid="archive-smart-filters">
          {(
            [
              { id: 'all', label: 'All Chats' },
              { id: 'pinned', label: 'Pinned' },
              { id: 'has_epubs', label: 'Has EPUBs' },
              { id: 'needs_epub_update', label: 'New Msgs Since EPUB' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSmartFilter(f.id)}
              data-testid={`archive-filter-${f.id}`}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                smartFilter === f.id
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-indigo-400'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Bulk Selection Action Bar */}
        {selectionMode && filteredResults.length > 0 && (
          <div
            data-testid="archive-bulk-bar"
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-[var(--surface-card)] border border-indigo-500/40 text-xs"
          >
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (selectedIds.size === filteredResults.length) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(filteredResults.map((c) => c.id)));
                  }
                }}
                className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                {selectedIds.size === filteredResults.length
                  ? 'Clear All'
                  : `Select All (${filteredResults.length})`}
              </button>
              <span className="text-[var(--text-secondary)]">
                {selectedIds.size} selected
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedIds.size < 2}
                onClick={() => {
                  const orderedIds = filteredResults
                    .filter((c) => selectedIds.has(c.id))
                    .map((c) => c.id);
                  openAnthologyEpubCustomizer(orderedIds);
                }}
                data-testid="archive-anthology-epub-btn"
                title={
                  selectedIds.size < 2
                    ? 'Select 2 or more conversations to compile into a single Anthology EPUB'
                    : 'Compile selected conversations into one unified EPUB 3 ebook'
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white font-semibold cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Compile Anthology EPUB ({selectedIds.size})</span>
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={() => setConfirmBulkDelete(true)}
                data-testid="archive-bulk-delete-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Selected ({selectedIds.size})</span>
              </button>
            </div>
          </div>
        )}

        <div className="space-y-2.5" data-testid="archive-conversation-list">
          {visibleItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] p-10 text-center text-sm text-[var(--text-secondary)]">
              {query || selectedTag
                ? 'No conversations match your filter.'
                : 'No conversations saved yet. Start a new chat to begin building your archive.'}
            </div>
          ) : (
            visibleItems.map((conv) => {
              const convEds = editions.filter((e) => e.conversationId === conv.id);
              const edCount = convEds.length;
              const maxSnapshot =
                edCount > 0 ? Math.max(...convEds.map((e) => e.messageCountSnapshot || 0)) : 0;
              const newSinceEpub = edCount > 0 ? Math.max(0, conv.messageCount - maxSnapshot) : 0;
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
                      <div className="flex items-start gap-2.5 flex-1 min-w-0">
                        {selectionMode && (
                          <button
                            type="button"
                            onClick={() => toggleSelect(conv.id)}
                            aria-label={`Select ${conv.title}`}
                            data-testid={`archive-select-${conv.id}`}
                            className="mt-0.5 text-indigo-600 dark:text-indigo-400 shrink-0 cursor-pointer"
                          >
                            {selectedIds.has(conv.id) ? (
                              <CheckSquare className="w-5 h-5" />
                            ) : (
                              <Square className="w-5 h-5 text-[var(--text-secondary)]" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => (selectionMode ? toggleSelect(conv.id) : openConversation(conv.id))}
                          className="flex-1 text-left min-w-0 cursor-pointer"
                        >
                        <div className="flex flex-wrap items-center gap-2">
                          {conv.isPinned && (
                            <Pin className="w-3.5 h-3.5 text-amber-500 fill-amber-500 shrink-0" />
                          )}
                          <span className="font-semibold text-sm text-[var(--text-primary)] truncate">
                            {conv.title}
                          </span>
                          {conv.folderTag && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-xs font-medium">
                              <Tag className="w-2.5 h-2.5" />
                              {conv.folderTag}
                            </span>
                          )}
                          {edCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
                              {edCount} EPUB edition{edCount === 1 ? '' : 's'}
                            </span>
                          )}
                          {newSinceEpub > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-semibold">
                              +{newSinceEpub} new since EPUB
                            </span>
                          )}
                        </div>
                        {conv.lastMessagePreview && (
                          <p className="text-xs text-[var(--text-secondary)] truncate mt-1">
                            {conv.lastMessagePreview}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-[var(--text-secondary)]">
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
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => togglePinConversation(conv.id)}
                          aria-label={conv.isPinned ? 'Unpin conversation' : 'Pin conversation'}
                          title={conv.isPinned ? 'Unpin' : 'Pin to top'}
                          data-testid={`archive-pin-btn-${conv.id}`}
                          className={`p-1.5 rounded-lg cursor-pointer ${
                            conv.isPinned
                              ? 'text-amber-500 bg-amber-500/12'
                              : 'text-[var(--text-secondary)] hover:text-amber-500 hover:bg-amber-500/10'
                          }`}
                        >
                          <Pin className={`w-3.5 h-3.5 ${conv.isPinned ? 'fill-current' : ''}`} />
                        </button>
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
                          onClick={() => setPendingDeleteSingle(conv)}
                          aria-label={`Delete conversation ${conv.title}`}
                          data-testid={`archive-delete-btn-${conv.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/8 text-rose-600 dark:text-rose-400 hover:bg-rose-500/18 text-xs font-medium cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {filteredResults.length > visibleLimit && (
          <div className="text-center pt-2">
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
              className="px-4 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-xs font-medium hover:border-indigo-400 cursor-pointer"
            >
              Load more ({filteredResults.length - visibleLimit} remaining)
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDeleteSingle)}
        title="Delete Conversation?"
        description={
          pendingDeleteSingle
            ? `Permanently delete "${pendingDeleteSingle.title}" (${pendingDeleteSingle.messageCount} message${pendingDeleteSingle.messageCount === 1 ? '' : 's'})?`
            : ''
        }
        note="Any EPUB editions previously generated from this conversation remain preserved independently in your EPUB Library."
        confirmLabel="Delete Conversation"
        onCancel={() => setPendingDeleteSingle(null)}
        onConfirm={async () => {
          const target = pendingDeleteSingle;
          setPendingDeleteSingle(null);
          if (target) {
            await deleteConversation(target.id);
          }
        }}
      />

      <ConfirmDialog
        open={confirmBulkDelete}
        title={`Delete ${selectedIds.size} Conversation${selectedIds.size === 1 ? '' : 's'}?`}
        description={`Permanently delete the ${selectedIds.size} selected conversation${selectedIds.size === 1 ? '' : 's'} and all their messages?`}
        note="Any EPUB editions previously generated from these conversations remain preserved independently in your EPUB Library."
        confirmLabel={`Delete ${selectedIds.size}`}
        onCancel={() => setConfirmBulkDelete(false)}
        onConfirm={async () => {
          const ids = Array.from(selectedIds);
          setConfirmBulkDelete(false);
          setSelectedIds(new Set());
          setSelectionMode(false);
          await deleteConversations(ids);
        }}
      />
    </div>
  );
};
