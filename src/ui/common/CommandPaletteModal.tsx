import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Cpu,
  KeyRound,
  Maximize2,
  MessageSquare,
  Moon,
  Pin,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { PROVIDERS } from '@/core/models/capability-registry';
import { useApp } from '@/core/store/AppContext';

interface CommandItem {
  id: string;
  group: 'Actions' | 'Conversations' | 'Models';
  label: string;
  sublabel?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

export const CommandPaletteModal: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    conversations,
    activeConversation,
    activeMessages,
    activeProviderId,
    getModelsForProvider,
    resolvedTheme,
    readerMode,
    setReaderMode,
    updatePreferences,
    startNewChat,
    openConversation,
    openEpubCustomizer,
    selectModel,
    setActiveNav,
  } = useApp();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [commandPaletteOpen]);

  const items = useMemo<CommandItem[]>(() => {
    const close = () => setCommandPaletteOpen(false);
    const all: CommandItem[] = [
      {
        id: 'act-new-chat',
        group: 'Actions',
        label: 'New Chat',
        sublabel: 'Start a fresh conversation',
        icon: <Plus className="w-4 h-4 text-indigo-500" />,
        onSelect: () => {
          startNewChat();
          close();
        },
      },
      ...(activeConversation && activeMessages.length > 0
        ? [
            {
              id: 'act-export-epub',
              group: 'Actions' as const,
              label: 'Export Current Conversation as EPUB',
              sublabel: activeConversation.title,
              icon: <BookOpen className="w-4 h-4 text-indigo-500" />,
              onSelect: () => {
                openEpubCustomizer(activeConversation.id);
                close();
              },
            },
          ]
        : []),
      {
        id: 'act-reader-mode',
        group: 'Actions',
        label: readerMode ? 'Exit Distraction-Free Reader Mode' : 'Enter Distraction-Free Reader Mode',
        sublabel: 'Focus on clean book-style reading',
        icon: <Maximize2 className="w-4 h-4 text-indigo-500" />,
        onSelect: () => {
          setReaderMode(!readerMode);
          close();
        },
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: resolvedTheme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        sublabel: 'Toggle color theme',
        icon:
          resolvedTheme === 'dark' ? (
            <Sun className="w-4 h-4 text-amber-500" />
          ) : (
            <Moon className="w-4 h-4 text-indigo-500" />
          ),
        onSelect: () => {
          updatePreferences({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' });
          close();
        },
      },
      {
        id: 'act-nav-library',
        group: 'Actions',
        label: 'Open EPUB Library',
        sublabel: 'Manage, download & share ebook editions',
        icon: <BookOpen className="w-4 h-4 text-[var(--text-secondary)]" />,
        onSelect: () => {
          setActiveNav('library');
          close();
        },
      },
      {
        id: 'act-nav-accounts',
        group: 'Actions',
        label: 'Open API Keys & Accounts',
        sublabel: 'Manage keys, budgets & live model discovery',
        icon: <KeyRound className="w-4 h-4 text-[var(--text-secondary)]" />,
        onSelect: () => {
          setActiveNav('accounts');
          close();
        },
      },
      {
        id: 'act-nav-models',
        group: 'Actions',
        label: 'Open AI Models & Thinking Registry',
        sublabel: 'Inspect live models.list() and thinking schemas',
        icon: <Cpu className="w-4 h-4 text-[var(--text-secondary)]" />,
        onSelect: () => {
          setActiveNav('models');
          close();
        },
      },
      {
        id: 'act-nav-settings',
        group: 'Actions',
        label: 'Open Settings',
        sublabel: 'Font size, personas, follow-up chips & backups',
        icon: <Settings className="w-4 h-4 text-[var(--text-secondary)]" />,
        onSelect: () => {
          setActiveNav('settings');
          close();
        },
      },
    ];

    // Add conversations (pinned first)
    const sortedConvs = [...conversations].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
    for (const c of sortedConvs.slice(0, 25)) {
      all.push({
        id: `conv-${c.id}`,
        group: 'Conversations',
        label: c.title,
        sublabel: `${PROVIDERS[c.activeProviderId]?.shortName} · ${c.messageCount} msgs`,
        icon: c.isPinned ? (
          <Pin className="w-4 h-4 text-amber-500" />
        ) : (
          <MessageSquare className="w-4 h-4 text-[var(--text-secondary)]" />
        ),
        onSelect: () => {
          openConversation(c.id);
          close();
        },
      });
    }

    // Add active provider's available models
    for (const m of getModelsForProvider(activeProviderId).slice(0, 20)) {
      all.push({
        id: `model-${m.compositeId}`,
        group: 'Models',
        label: `Use ${m.displayName}`,
        sublabel: `${PROVIDERS[m.providerId].shortName} · ${m.modelId}`,
        icon: <Cpu className="w-4 h-4 text-indigo-500" />,
        onSelect: () => {
          selectModel(m.modelId, m.providerId);
          setActiveNav('chat');
          close();
        },
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.sublabel && item.sublabel.toLowerCase().includes(q)) ||
        item.group.toLowerCase().includes(q),
    );
  }, [
    query,
    conversations,
    activeConversation,
    activeMessages.length,
    activeProviderId,
    getModelsForProvider,
    resolvedTheme,
    readerMode,
    setReaderMode,
    updatePreferences,
    startNewChat,
    openConversation,
    openEpubCustomizer,
    selectModel,
    setActiveNav,
    setCommandPaletteOpen,
  ]);

  if (!commandPaletteOpen) return null;

  const clampedIdx = Math.min(selectedIndex, Math.max(0, items.length - 1));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      data-testid="command-palette-modal"
      className="fixed inset-0 z-[85] flex items-start justify-center pt-[12vh] px-4 bg-black/55 backdrop-blur-[1px]"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setCommandPaletteOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && items[clampedIdx]) {
                e.preventDefault();
                items[clampedIdx].onSelect();
              }
            }}
            placeholder="Jump to chat, switch model, export EPUB, toggle theme..."
            data-testid="command-palette-input"
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(false)}
            aria-label="Close command palette"
            className="p-1 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[56vh] overflow-y-auto py-1.5" data-testid="command-palette-list">
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[var(--text-secondary)]">
              No matching commands, chats, or models.
            </div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onSelect}
                onMouseEnter={() => setSelectedIndex(idx)}
                data-testid={`cmd-item-${item.id}`}
                className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                  idx === clampedIdx
                    ? 'bg-indigo-600/12 text-indigo-700 dark:text-indigo-300'
                    : 'text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">{item.label}</div>
                  {item.sublabel && (
                    <div className="text-xs text-[var(--text-secondary)] truncate">
                      {item.sublabel}
                    </div>
                  )}
                </div>
                <span className="text-xs text-[var(--text-secondary)] shrink-0">
                  {item.group}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="px-4 py-2 bg-[var(--surface-elevated)] border-t border-[var(--border-subtle)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
          <span>↑↓ Navigate · Enter Select · Esc Close</span>
          <span>Ctrl+K / ⌘K</span>
        </div>
      </div>
    </div>
  );
};
