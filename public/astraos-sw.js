// AstraOS blob cache service worker (fast boot).
// Cache-first ONLY for immutable AstraOS assets: hash-named 9p
// rootfs blobs + fs json + snapshot on Supabase Storage, and the
// pinned v86 driver/bios on jsDelivr. Everything else passes
// through untouched (chat, APIs, pages are never cached here).
// Versioned cache name; old astraos-* caches deleted on activate.
const CACHE = 'astraos-blobs-v5';

function cacheable(url) {
  if (url.protocol !== 'https:') return false;
  if (
    url.hostname === 'rkltuinjsjfhrkdcxtrh.supabase.co' &&
    url.pathname.startsWith('/storage/v1/object/public/axlion-linux/')
  ) return true;
  if (
    url.hostname === 'cdn.jsdelivr.net' &&
    (url.pathname.startsWith('/npm/v86@0.5.494/') ||
      url.pathname.startsWith('/gh/copy/v86@master/bios/'))
  ) return true;
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((n) => n.startsWith('astraos-') && n !== CACHE && n !== 'astraos-snapshot-v5')
        .map((n) => caches.delete(n)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (!cacheable(url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res && res.status === 200) {
      // Non-blocking: awaiting cache.put of multi-MB blobs /
      // 27MB snapshot parts delayed serving bytes to the guest.
      // waitUntil keeps the SW alive for the write; response
      // goes out immediately.
      event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
    }
    return res;
  })());
});
