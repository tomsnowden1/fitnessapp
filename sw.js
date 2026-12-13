// Offline cache. Bump VERSION whenever app files change so phones pick up the new copy.
const VERSION = 'gymlog-v8';
const FILES = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'src/app.js', 'src/lib.js', 'src/store.js', 'src/strong.js', 'src/stats.js', 'src/sync.js', 'src/motion.js', 'src/backup.js', 'data/catalog.json',
  'format/parse.js', 'data/exercises.json', 'data/planned/index.json', 'data/planned/community.txt',
  'data/planned/calisthenics.txt', 'data/planned/condo.txt', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first, skipping the browser's own cache (so updates arrive as soon as you have signal), fall back to cache when offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // sync calls go straight to the network
  e.respondWith(fetch(e.request, { cache: 'no-store' }).then(r => {
    if (r.ok && new URL(e.request.url).origin === location.origin) { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
