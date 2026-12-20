import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Command,
  Cpu,
  KeyRound,
  Menu,
  MessageSquare,
  Minimize2,
  Moon,
  Pin,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Info,
} from 'lucide-react';
import { APP_DISPLAY_VERSION } from '@/generated/version';
import type { NavSection } from '@/core/types';
import { useApp } from '@/core/store/AppContext';
import { formatRelativeDate } from '@/core/utils/ids';
import { PROVIDERS } from '@/core/models/capability-registry';
import { ConfirmDialog } from '@/ui/common/ConfirmDialog';
import { CommandPaletteModal } from '@/ui/common/CommandPaletteModal';
import type { Conversation } from '@/core/types';

interface AppShellProps {
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'conversations', label: 'Conversations', icon: MessageSquare },
  { id: 'models', label: 'AI Models', icon: Cpu },
  { id: 'accounts', label: 'API Keys', icon: KeyRound },
  { id: 'library', label: 'EPUB Library', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const {
    activeNav,
    setActiveNav,
    conversations,
    activeConversation,
    openConversation,
    startNewChat,
    togglePinConversation,
    deleteConversation,
    readerMode,
    setReaderMode,
    setCommandPaletteOpen,
    editions,
    preferences,
    resolvedTheme,
    updatePreferences,
    toasts,
    dismissToast,
  } = useApp();

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [pendingDeleteConv, setPendingDeleteConv] = useState<Conversation | null>(null);

  const filteredSidebarConversations = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    const list = q
      ? conversations.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            (c.lastMessagePreview && c.lastMessagePreview.toLowerCase().includes(q)),
        )
      : conversations;
    // Always float pinned conversations cleanly to the top
    const sorted = [...list].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
    return sorted.slice(0, 40);
  }, [conversations, sidebarSearch]);

  const toggleTheme = () => {
    updatePreferences({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' });
  };

  const stepFontScale = (delta: number) => {
    const next = Math.round(Math.max(0.85, Math.min(1.5, (preferences.uiFontScale || 1.0) + delta)) * 100) / 100;
    updatePreferences({ uiFontScale: next });
  };

  const handleSelectNav = (nav: NavSection) => {
    setActiveNav(nav);
    setMobileDrawerOpen(false);
  };

  const handleNewChat = () => {
    startNewChat();
    setMobileDrawerOpen(false);
  };

  const handleOpenConversation = (id: string) => {
    openConversation(id);
    setMobileDrawerOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--surface-sidebar)] border-r border-[var(--border-subtle)] text-[var(--text-primary)]">
      {/* Brand header */}
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={handleNewChat}
          className="flex items-center gap-2.5 text-left group cursor-pointer"
        >
          <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white font-bold shadow-sm">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <div className="text-base font-semibold tracking-tight leading-tight">AI-to-EPUB</div>
            <div className="text-xs text-[var(--text-secondary)] leading-tight" data-testid="sidebar-version">
              {APP_DISPLAY_VERSION}
            </div>
          </div>
        </button>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => stepFontScale(-0.1)}
            aria-label="Decrease text size"
            title="Decrease text size"
            data-testid="quick-font-decrease"
            className="px-1.5 py-1.5 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            A−
          </button>
          <button
            type="button"
            onClick={() => stepFontScale(0.1)}
            aria-label="Increase text size"
            title="Increase text size"
            data-testid="quick-font-increase"
            className="px-1.5 py-1.5 rounded-lg text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            A+
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            data-testid="theme-toggle-btn"
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            aria-label="Close navigation menu"
            className="p-2 rounded-lg md:hidden text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Primary New Chat + Quick Command Palette trigger */}
      <div className="p-3 flex items-center gap-1.5">
        <button
          type="button"
          onClick={handleNewChat}
          data-testid="nav-new-chat"
          className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium shadow-sm transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New Chat</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileDrawerOpen(false);
            setCommandPaletteOpen(true);
          }}
          aria-label="Open command palette (Ctrl+K)"
          title="Quick Command Palette (Ctrl+K)"
          data-testid="open-command-palette-btn"
          className="px-2.5 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-indigo-400 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <Command className="w-4 h-4" />
        </button>
      </div>

      {/* Main Navigation Links */}
      <nav aria-label="Main navigation" className="px-2.5 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectNav(item.id)}
              data-testid={`nav-${item.id}`}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-indigo-600/12 text-indigo-600 dark:text-indigo-400'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {item.id === 'library' && editions.length > 0 && (
                <span className="text-xs px-1.5 py-0.5 rounded-full bg-indigo-600/15 text-indigo-700 dark:text-indigo-300 font-semibold">
                  {editions.length}
                </span>
              )}
              {item.id === 'conversations' && conversations.length > 0 && (
                <span className="text-xs text-[var(--text-secondary)]">
                  {conversations.length}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Quick Recent Conversations Search & List */}
      <div className="mt-4 px-3 flex flex-col flex-1 min-h-0">
        <div className="flex items-center justify-between mb-1.5 px-0.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            Recent Chats
          </span>
        </div>
        <div className="relative mb-2">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
          <input
            type="text"
            value={sidebarSearch}
            onChange={(e) => setSidebarSearch(e.target.value)}
            placeholder="Filter recent..."
            aria-label="Filter recent conversations"
            className="w-full pl-8 pr-2.5 py-2 text-sm rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-1 pb-4" data-testid="sidebar-conversation-list">
          {filteredSidebarConversations.length === 0 ? (
            <div className="text-sm text-[var(--text-secondary)] px-2 py-4 text-center">
              {conversations.length === 0
                ? 'No saved conversations yet.'
                : 'No matching chats.'}
            </div>
          ) : (
            filteredSidebarConversations.map((conv) => {
              const isCurrent = activeNav === 'chat' && activeConversation?.id === conv.id;
              return (
                <div
                  key={conv.id}
                  data-testid={`sidebar-conv-${conv.id}`}
                  className={`group flex items-center gap-1 rounded-lg transition-colors ${
                    isCurrent
                      ? 'bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-xs'
                      : 'hover:bg-black/5 dark:hover:bg-white/5 border border-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenConversation(conv.id)}
                    className="flex-1 min-w-0 text-left px-2.5 py-2.5 cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                      {conv.isPinned && (
                        <Pin className="w-3 h-3 text-amber-500 fill-amber-500 shrink-0" />
                      )}
                      <span className="truncate">{conv.title}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5 text-xs text-[var(--text-secondary)]">
                      <span className="truncate">
                        {PROVIDERS[conv.activeProviderId]?.shortName} · {conv.messageCount} msg
                        {conv.messageCount === 1 ? '' : 's'}
                      </span>
                      <span className="shrink-0">{formatRelativeDate(conv.updatedAt)}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePinConversation(conv.id);
                    }}
                    aria-label={conv.isPinned ? `Unpin ${conv.title}` : `Pin ${conv.title}`}
                    title={conv.isPinned ? 'Unpin chat' : 'Pin chat'}
                    data-testid={`sidebar-pin-conv-${conv.id}`}
                    className={`p-1.5 rounded-lg transition-opacity shrink-0 cursor-pointer ${
                      conv.isPinned
                        ? 'text-amber-500 opacity-100'
                        : 'text-[var(--text-secondary)] hover:text-amber-500 opacity-70 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100'
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDeleteConv(conv);
                    }}
                    aria-label={`Delete conversation ${conv.title}`}
                    title="Delete conversation"
                    data-testid={`sidebar-delete-conv-${conv.id}`}
                    className="p-2 mr-1 rounded-lg text-[var(--text-secondary)] hover:text-rose-600 hover:bg-rose-500/10 opacity-80 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="flex h-screen w-screen overflow-hidden bg-[var(--surface-page)] text-[var(--text-primary)]"
      style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom)' }}
    >
      {/* Desktop persistent sidebar (hidden in distraction-free Reader Mode) */}
      {!readerMode && (
        <aside className="hidden md:block w-72 shrink-0 h-full">{sidebarContent}</aside>
      )}

      {/* Mobile slide-over drawer */}
      {!readerMode && mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative w-76 max-w-[85vw] h-full z-10 shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-col flex-1 min-w-0 h-full relative">
        {readerMode && (
          <button
            type="button"
            onClick={() => setReaderMode(false)}
            data-testid="exit-reader-mode-btn"
            className="fixed top-4 right-4 z-[60] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-lg text-xs font-semibold text-[var(--text-primary)] hover:border-indigo-400 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5 text-indigo-500" />
            <span>Exit Reader Mode</span>
          </button>
        )}

        {/* Mobile top navigation bar */}
        {!readerMode && (
        <header className="md:hidden flex items-center justify-between px-3 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-card)] shrink-0">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Open navigation menu"
            data-testid="mobile-menu-btn"
            className="p-2 rounded-lg text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-base font-semibold truncate px-2">
            {activeNav === 'chat'
              ? activeConversation?.title || 'AI-to-EPUB'
              : NAV_ITEMS.find((n) => n.id === activeNav)?.label || 'AI-to-EPUB'}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleNewChat}
              aria-label="New chat"
              className="p-2 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 cursor-pointer"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>
        </header>
        )}

        <main className="flex-1 min-h-0 overflow-hidden relative">{children}</main>

        {/* Mobile bottom quick navigation */}
        {!readerMode && (
        <nav
          aria-label="Mobile quick navigation"
          className="md:hidden grid grid-cols-5 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] shrink-0"
        >
          {[
            { id: 'chat' as NavSection, label: 'Chat', icon: MessageSquare },
            { id: 'conversations' as NavSection, label: 'Archive', icon: Search },
            { id: 'library' as NavSection, label: 'EPUBs', icon: BookOpen },
            { id: 'accounts' as NavSection, label: 'Keys', icon: KeyRound },
            { id: 'settings' as NavSection, label: 'Settings', icon: Settings },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeNav === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveNav(tab.id)}
                data-testid={`mobile-tab-${tab.id}`}
                className={`flex flex-col items-center justify-center py-2.5 text-xs font-medium cursor-pointer ${
                  active
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <Icon className="w-5 h-5 mb-0.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
        )}
      </div>

      {/* Global Toast Notifications (top-right so they never block the Send/Mic composer buttons) */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-16 md:top-4 right-4 z-[70] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
        >
          {toasts.map((toast) => {
            const Icon =
              toast.kind === 'success'
                ? CheckCircle2
                : toast.kind === 'warning'
                  ? AlertTriangle
                  : toast.kind === 'error'
                    ? AlertCircle
                    : Info;
            const accent =
              toast.kind === 'success'
                ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                : toast.kind === 'warning'
                  ? 'border-amber-500/40 text-amber-600 dark:text-amber-400'
                  : toast.kind === 'error'
                    ? 'border-rose-500/40 text-rose-600 dark:text-rose-400'
                    : 'border-indigo-500/40 text-indigo-600 dark:text-indigo-400';

            return (
              <div
                key={toast.id}
                data-testid="toast-notice"
                className={`pointer-events-auto flex items-start gap-2.5 p-3 rounded-xl bg-[var(--surface-card)] border shadow-lg ${accent}`}
              >
                <Icon className="w-4 h-4 mt-0.5 shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">{toast.title}</div>
                  {toast.detail && (
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5 break-words">
                      {toast.detail}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Dismiss notification"
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(pendingDeleteConv)}
        title="Delete Conversation?"
        description={
          pendingDeleteConv
            ? `Permanently delete "${pendingDeleteConv.title}" (${pendingDeleteConv.messageCount} message${pendingDeleteConv.messageCount === 1 ? '' : 's'})?`
            : ''
        }
        note="Any EPUB editions previously generated from this conversation remain preserved independently in your EPUB Library."
        confirmLabel="Delete Conversation"
        onCancel={() => setPendingDeleteConv(null)}
        onConfirm={async () => {
          const target = pendingDeleteConv;
          setPendingDeleteConv(null);
          if (target) {
            await deleteConversation(target.id);
          }
        }}
      />
      <CommandPaletteModal />
    </div>
  );
};
