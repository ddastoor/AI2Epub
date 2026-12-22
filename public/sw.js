/* AI-to-EPUB Offline-First Service Worker (Subpath-Safe for GitHub Pages) */
const CACHE_NAME = 'ai2epub-shell-v3';
const PRECACHE_URLS = ['./', './index.html', './manifest.webmanifest', './favicon.svg', './icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Strictly ignore cross-origin API traffic (Gemini, Claude, OpenAI, OpenRouter, Google Drive)
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first with cached app shell fallback for offline reading/export
  // Leave standalone legal pages (privacy.html, terms.html) untouched so they never overwrite cached index.html
  if (req.mode === 'navigate') {
    const isStandaloneDoc = /\/(privacy|terms)\.html$/i.test(url.pathname);
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !isStandaloneDoc) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./'))),
    );
    return;
  }

  // Static app shell assets (JS, CSS, fonts, icons): stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    }),
  );
});
