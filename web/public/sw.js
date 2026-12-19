// Lets the site open without a connection. Every page, script, picture and the engine itself is kept
// as it is fetched; the network is tried first, so a connected visitor always gets the newest version,
// and the kept copy is used only when the network fails. Lichess and the live-game sockets are never kept.
const CACHE = 'chessy-v1';

// On install, keep every file of the site (the server lists them), so the engine and trainers work offline
// even if they have not been opened yet. A failure here only means they are kept as they are used.
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      const files = await (await fetch('/precache.json')).json();
      await Promise.allSettled(files.map(file => cache.add(file)));
    } catch { /* kept as used */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

const skip = url => url.origin !== self.location.origin || /^\/(api|socket\.io|healthz|precache\.json)\b/.test(url.pathname);

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || skip(url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    } catch (error) {
      const kept = await cache.match(request, { ignoreSearch: true }) ?? (request.mode === 'navigate' ? await cache.match('/') : null);
      if (kept) return kept;
      throw error;
    }
  })());
});
