import React from 'react';
import { AppProvider, useApp } from '@/core/store/AppContext';
import { AppShell } from '@/ui/layout/AppShell';
import { ChatView } from '@/ui/chat/ChatView';
import { ConversationsView } from '@/ui/conversations/ConversationsView';
import { ModelsView } from '@/ui/models/ModelsView';
import { AccountsView } from '@/ui/accounts/AccountsView';
import { EpubLibraryView } from '@/ui/epub/EpubLibraryView';
import { EpubCustomizerModal } from '@/ui/epub/EpubCustomizerModal';
import { KoboDriveExportModal } from '@/ui/epub/KoboDriveExportModal';
import { SettingsView } from '@/ui/settings/SettingsView';

const AppWorkspace: React.FC = () => {
  const { isReady, activeNav } = useApp();

  if (!isReady) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--surface-page)] text-[var(--text-primary)]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
          <div className="text-xs font-medium text-[var(--text-secondary)]">
            Loading AI-to-EPUB local archive...
          </div>
        </div>
      </div>
    );
  }

  return (
    <AppShell>
      {activeNav === 'chat' && <ChatView />}
      {activeNav === 'conversations' && <ConversationsView />}
      {activeNav === 'models' && <ModelsView />}
      {activeNav === 'accounts' && <AccountsView />}
      {activeNav === 'library' && <EpubLibraryView />}
      {activeNav === 'settings' && <SettingsView />}
      <EpubCustomizerModal />
      <KoboDriveExportModal />
    </AppShell>
  );
};

export const App: React.FC = () => (
  <AppProvider>
    <AppWorkspace />
  </AppProvider>
);

export default App;
