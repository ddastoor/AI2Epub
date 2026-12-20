import { Capacitor } from '@capacitor/core';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<(available: boolean) => void>();

export function isPwaInstallAvailable(): boolean {
  return deferredInstallPrompt !== null;
}

export function subscribePwaInstallAvailability(cb: (available: boolean) => void): () => void {
  installListeners.add(cb);
  cb(deferredInstallPrompt !== null);
  return () => {
    installListeners.delete(cb);
  };
}

export async function triggerPwaInstallPrompt(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredInstallPrompt) return 'unavailable';
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null;
  installListeners.forEach((cb) => cb(false));
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  return choice.outcome;
}

/**
 * Registers the subpath-safe offline Service Worker on Web browsers only
 * (never inside native Capacitor WebViews).
 */
export function initWebPwaSupport(): void {
  if (typeof window === 'undefined') return;
  if (Capacitor.isNativePlatform()) return;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    installListeners.forEach((cb) => cb(true));
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installListeners.forEach((cb) => cb(false));
  });

  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
        // Ignore non-fatal SW registration failure in restricted private contexts
      });
    });
  }
}
