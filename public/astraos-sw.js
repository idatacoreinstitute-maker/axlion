// AstraOS blob cache service worker (fast boot).
// Cache-first ONLY for immutable AstraOS assets: hash-named 9p
// rootfs blobs + fs json + snapshot on Supabase Storage, and the
// pinned v86 driver/bios on jsDelivr. Everything else passes
// through untouched (chat, APIs, pages are never cached here).
// Versioned cache name; old astraos-* caches deleted on activate.
const CACHE = 'astraos-blobs-v7';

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
        .filter((n) => n.startsWith('astraos-') && n !== CACHE)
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
  // Tiny kernel/initrd: NETWORK-FIRST. A cached old kernel paired
  // with a new bundle breaks clicks (no vmmouse); cache is only an
  // offline fallback. Versioned ?v= URLs make this belt+braces.
  if (url.origin === self.location.origin &&
      url.pathname.startsWith('/astraos-tiny-')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res && res.status === 200) {
          event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
        }
        return res;
      } catch {
        // EXACT version only: ignoreSearch paired a new bundle with
        // a cached OLD guest (pre-click-fix) and clicks died again.
        const hit = await cache.match(req);
        if (hit) return hit;
        throw new Error('tiny asset offline and uncached');
      }
    })());
    return;
  }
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
