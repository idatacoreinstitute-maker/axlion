// AstraOS precomputation: pre-drawn desktop frame + IndexedDB
// cache of decompressed snapshot / fs metadata / prefetch
// manifest. v86 exposes no persistent JIT translation cache API,
// so the snapshot (boot already calculated) is the precomputed
// answer; these tests pin version invalidation and swap logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASTRAOS_PRECOMPUTE_TTL_MS,
  ASTRAOS_PRECOMPUTE_VERSION,
  IndexedDbPrecomputeStore,
  PRECOMPUTED_DESKTOP_ICONS,
  PRECOMPUTED_FRAME_NOTE,
  formatDesktopClock,
  isPrecomputeFresh,
  makePrecomputeRecord,
  precomputeKey,
  prefetchManifest,
  readPrecomputed,
  shouldShowPrecomputedFrame,
  stalePrecomputeKeys,
  writePrecomputed,
} from '../src/precompute.ts';

const linuxApp = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
const frame = readFileSync(new URL('../src/PrecomputedDesktop.tsx', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

// Minimal fake IndexedDB matching the wrapper's used surface:
// open (+upgrade), transaction/objectStore get/put/delete/getAllKeys.
function fakeIndexedDb() {
  const data = new Map();
  const request = (result) => {
    const req = { result, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const store = {
    get: (key) => request(data.get(key)),
    put: (record) => { data.set(record.key, record); return request(record.key); },
    delete: (key) => { data.delete(key); return request(undefined); },
    getAllKeys: () => request([...data.keys()]),
  };
  const db = {
    objectStoreNames: { contains: () => data.has('__store__') },
    createObjectStore: () => { data.set('__store__', true); return store; },
    transaction: () => ({ objectStore: () => store }),
  };
  return {
    data,
    open: () => {
      const req = { result: db, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    },
  };
}

test('pre-drawn frame: guest apps, taskbar, honest starting note', () => {
  const labels = PRECOMPUTED_DESKTOP_ICONS.map((i) => i.label);
  for (const app of ['Animatus', 'MiniCAD', 'Neois', 'Self-Heal', 'Browser', 'App Store', 'Terminal', 'Files', 'Settings']) {
    assert.ok(labels.includes(app), app);
  }
  assert.match(PRECOMPUTED_FRAME_NOTE, /not interactive yet/);
  assert.match(frame, /Starting AstraOS…/);
  assert.match(frame, /opens when AstraOS finishes starting/);
  assert.doesNotMatch(frame, /https?:\/\//); // procedural, no external assets
  assert.match(styles, /\.precomputed-taskbar \{/);
  assert.match(styles, /\.precomputed-bloom \{/);
  const clock = formatDesktopClock(new Date(2026, 11, 13, 22, 8));
  assert.match(clock.time, /10:08|22:08/);
  assert.match(clock.day, /2026/);
});

test('swap logic: picture only until pixel-confirmed desktop', () => {
  const base = { running: true, desktopReady: false, manualShow: false, alpine: true };
  assert.equal(shouldShowPrecomputedFrame(base), true);
  assert.equal(shouldShowPrecomputedFrame({ ...base, desktopReady: true }), false);
  assert.equal(shouldShowPrecomputedFrame({ ...base, manualShow: true }), false);
  assert.equal(shouldShowPrecomputedFrame({ ...base, running: false }), false);
  assert.equal(shouldShowPrecomputedFrame({ ...base, alpine: false }), false);
  // LinuxApp swaps via the same bootOverlay/pixel gate, Snake toggle kept.
  assert.match(linuxApp, /<PrecomputedDesktop/);
  assert.match(linuxApp, /onToggleSnake/);
  assert.match(linuxApp, /frameHasPaint/);
});

test('cache version invalidation: stale image never restored', () => {
  const now = 1_800_000_000_000;
  const fresh = makePrecomputeRecord('snapshot-state', new ArrayBuffer(8), now);
  assert.equal(fresh.version, ASTRAOS_PRECOMPUTE_VERSION);
  assert.equal(isPrecomputeFresh(fresh, now + 1000), true);
  assert.equal(isPrecomputeFresh(fresh, now + ASTRAOS_PRECOMPUTE_TTL_MS + 1), false);
  const oldImage = makePrecomputeRecord('snapshot-state', new ArrayBuffer(8), now, 'v1:fs-old.json:old.bin.gz');
  assert.equal(isPrecomputeFresh(oldImage, now), false);
  assert.equal(isPrecomputeFresh(null, now), false);
  assert.deepEqual(
    stalePrecomputeKeys([precomputeKey('fs-json'), 'fs-json@v1:old', 'snapshot-state@v1:old']),
    ['fs-json@v1:old', 'snapshot-state@v1:old'],
  );
});

test('IndexedDB wrapper: round-trip, prune stale, read/write helpers', async () => {
  const fake = fakeIndexedDb();
  const store = new IndexedDbPrecomputeStore(fake, 'test-db');
  const now = 1_800_000_000_000;
  await store.put(makePrecomputeRecord('fs-json', '{"fsroot":[]}', now, 'v0:old'));
  assert.equal(await writePrecomputed('fs-json', '{"fsroot":[1]}', store, now), true);
  assert.equal(await readPrecomputed('fs-json', store, now + 5), '{"fsroot":[1]}');
  // Stale version pruned by the write.
  assert.deepEqual(await store.keys(), [precomputeKey('fs-json')]);
  // Expired record reads as a miss, not a restore.
  assert.equal(await readPrecomputed('fs-json', store, now + ASTRAOS_PRECOMPUTE_TTL_MS + 1), null);
  // Decompressed snapshot state round-trips as ArrayBuffer.
  const state = new Uint8Array([1, 2, 3, 4]).buffer;
  await writePrecomputed('snapshot-state', state, store, now);
  const back = await readPrecomputed('snapshot-state', store, now);
  assert.deepEqual([...new Uint8Array(back)], [1, 2, 3, 4]);
  await store.delete(precomputeKey('snapshot-state'));
  assert.equal(await readPrecomputed('snapshot-state', store, now), null);
});

test('prefetch manifest covers critical assets with kinds', () => {
  const manifest = prefetchManifest();
  const kinds = manifest.map((m) => m.kind);
  for (const kind of ['driver', 'wasm', 'bios', 'fs-json', 'snapshot']) {
    assert.ok(kinds.includes(kind), kind);
  }
  assert.ok(manifest.every((m) => m.url.startsWith('https://')));
  assert.match(linuxApp, /writePrecomputed\('prefetch-manifest'/);
  assert.match(linuxApp, /readPrecomputed<ArrayBuffer>\('snapshot-state'\)/);
  assert.match(linuxApp, /readPrecomputed<string>\('fs-json'\)/);
});
