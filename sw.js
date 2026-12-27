/* Supplierplan Service Worker — minimal.
   Strategie:
   - index.html / data/*.json / alles mit ?v= oder ?cb= → Network-First (Fallback auf Cache)
   - Statische Assets ohne Query (Fonts, Logo) → Stale-while-revalidate
*/

const CACHE_NAME = 'supplierplan-v2';
const STATIC_ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/layout-core.js',
  './js/layout.js',
  './logo.png',
  './manifest.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Ablage ohne Query (?cb=, ?v=): pro Datei genau ein Eintrag, der Cache wächst nicht.
function cacheKey(url) {
  return url.origin + url.pathname;
}

// Nur echte Treffer ablegen, nie Fehlerseiten (z.B. 502 vom Tunnel).
function fetchAndStore(req, key) {
  return fetch(req).then((resp) => {
    if (resp.status === 200) {
      const copy = resp.clone();
      caches.open(CACHE_NAME).then((c) => c.put(key, copy)).catch(() => {});
    }
    return resp;
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const key = cacheKey(url);
  const networkFirst =
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('.json') ||
    url.search !== '';  // ?v= / ?cb= verlangen die aktuelle Fassung

  if (networkFirst) {
    event.respondWith(
      fetchAndStore(req, key).catch(() =>
        caches.match(key)
          .then((r) => r || (req.mode === 'navigate' ? caches.match('./index.html') : undefined))
          .then((r) => r || Response.error())
      )
    );
  } else {
    // Static Assets: Stale-While-Revalidate
    event.respondWith(
      caches.match(key).then((cached) => {
        const fresh = fetchAndStore(req, key).catch(() => cached || Response.error());
        return cached || fresh;
      })
    );
  }
});
