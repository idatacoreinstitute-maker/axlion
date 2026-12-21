// AstraOS precomputation (Afraz 2026-12-13: "make a chart of
// every pixel and calculation it has to do like a board to do it
// faster with the answers already written").
//
// Two precomputed answers:
//  1. A pre-drawn desktop frame (PrecomputedDesktop.tsx) shown the
//     instant AstraOS opens, swapped for the real guest only when
//     the pixel gate confirms the guest actually painted. It is a
//     picture, not a fake desktop: clicks say "starting", they
//     never fake-launch apps.
//  2. A permanent on-device cache of the expensive repeat work:
//     the decompressed desktop snapshot, the parsed fs metadata,
//     and the critical-asset prefetch manifest, in IndexedDB,
//     version-keyed so a new guest image invalidates everything.
//
// Cache reality check (v86 0.5.494): the emulator JIT-translates
// guest x86 to WebAssembly at runtime, but libv86 exposes NO API
// to persist/export those translated code blocks — the public
// surface is save_state/restore_state/initial_state only. So a
// true cross-boot JIT translation cache is not possible without
// forking v86; we do not fake one. The snapshot restore is the
// real precomputation: the whole boot's calculations are already
// done and written down as guest RAM. IndexedDB keeps that answer
// (decompressed, ready to hand to initial_state) plus fs metadata
// so repeat boots skip download AND gunzip AND fs fetch.

import {
  ALPINE_ASSET_BASE_URL,
  ASTRAOS_FS_JSON_FILE,
  ASTRAOS_SNAPSHOT_FILE,
  ASTRAOS_SNAPSHOT_PART_URLS,
  ASTRAOS_SNAPSHOT_VERSION,
  ASTRAOS_WARM_BLOB_FILES,
  LINUX_IMAGE,
  astraosPreloadUrls,
  astraosWarmBlobUrls,
} from './linux.ts';

/** Bump implicitly via snapshot/fs version: any guest image or
 * snapshot change produces a new precompute version, and stale
 * records are pruned instead of restored. */
export const ASTRAOS_PRECOMPUTE_VERSION =
  `${ASTRAOS_SNAPSHOT_VERSION}:${ASTRAOS_FS_JSON_FILE}:${ASTRAOS_SNAPSHOT_FILE}`;

export const ASTRAOS_PRECOMPUTE_DB = 'axlion-astraos-precompute';
export const ASTRAOS_PRECOMPUTE_STORE = 'entries';
/** Precomputed answers older than this are re-fetched. */
export const ASTRAOS_PRECOMPUTE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type PrecomputeKind = 'snapshot-state' | 'fs-json' | 'prefetch-manifest' | 'desktop-tiles' | 'cache-manifest';

export interface PrecomputeRecord<T = unknown> {
  key: string;
  kind: PrecomputeKind;
  version: string;
  savedAt: number;
  value: T;
}

export function precomputeKey(
  kind: PrecomputeKind,
  version: string = ASTRAOS_PRECOMPUTE_VERSION,
): string {
  return `${kind}@${version}`;
}

export function makePrecomputeRecord<T>(
  kind: PrecomputeKind,
  value: T,
  now: number = Date.now(),
  version: string = ASTRAOS_PRECOMPUTE_VERSION,
): PrecomputeRecord<T> {
  return { key: precomputeKey(kind, version), kind, version, savedAt: now, value };
}

/** Fresh = right version and inside TTL. Anything else is stale
 * and must never be restored against a newer guest image. */
export function isPrecomputeFresh(
  record: PrecomputeRecord | null | undefined,
  now: number = Date.now(),
  version: string = ASTRAOS_PRECOMPUTE_VERSION,
  ttlMs: number = ASTRAOS_PRECOMPUTE_TTL_MS,
): boolean {
  if (!record || record.version !== version) return false;
  if (!(record.savedAt > 0) || now < record.savedAt) return false;
  return now - record.savedAt <= ttlMs;
}

/** Keys to delete: every precompute record not at keepVersion. */
export function stalePrecomputeKeys(
  keys: string[],
  keepVersion: string = ASTRAOS_PRECOMPUTE_VERSION,
): string[] {
  return keys.filter((k) => !k.endsWith(`@${keepVersion}`));
}

// ---- Pre-drawn desktop frame model (pure, testable) ----

export interface PrecomputedDesktopIcon {
  label: string;
  glyph: string;
  hue: number;
}

/** Matches the guest desktop icons (themed Xfce) as close as a
 * procedural picture can: same apps, same order family. */
export const PRECOMPUTED_DESKTOP_ICONS: PrecomputedDesktopIcon[] = [
  { label: 'Animatus', glyph: '🎞', hue: 265 },
  { label: 'MiniCAD', glyph: '⬢', hue: 205 },
  { label: 'Arkons', glyph: '🤖', hue: 160 },
  { label: 'Self-Heal', glyph: '🩹', hue: 350 },
  { label: 'Browser', glyph: '🌐', hue: 200 },
  { label: 'App Store', glyph: '🛍', hue: 225 },
  { label: 'Terminal', glyph: '⌨', hue: 240 },
  { label: 'Files', glyph: '🗂', hue: 45 },
  { label: 'Settings', glyph: '⚙', hue: 220 },
];

export const PRECOMPUTED_TASKBAR_APPS: PrecomputedDesktopIcon[] = [
  { label: 'Start', glyph: '∞', hue: 210 },
  { label: 'Browser', glyph: '🌐', hue: 200 },
  { label: 'App Store', glyph: '🛍', hue: 225 },
  { label: 'Files', glyph: '🗂', hue: 45 },
  { label: 'Terminal', glyph: '⌨', hue: 240 },
];

export const PRECOMPUTED_FRAME_NOTE =
  'Pre-drawn desktop picture while the real AstraOS starts — ' +
  'not interactive yet.';

export function formatDesktopClock(date: Date): { time: string; day: string } {
  const time = date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  const day = date.toLocaleDateString([], {
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
  });
  return { time, day };
}

/** Swap logic: the picture shows exactly while boot overlay is up
 * (guest not pixel-confirmed, user hasn't forced Show desktop). */
export function shouldShowPrecomputedFrame(input: {
  running: boolean;
  desktopReady: boolean;
  manualShow: boolean;
  alpine: boolean;
}): boolean {
  return input.alpine && input.running && !input.desktopReady && !input.manualShow;
}

// ---- Critical-asset prefetch manifest ----

export interface PrefetchManifestEntry {
  url: string;
  kind: 'driver' | 'wasm' | 'bios' | 'fs-json' | 'snapshot' | 'asset';
}

export function prefetchManifest(): PrefetchManifestEntry[] {
  return astraosPreloadUrls().map((url) => ({
    url,
    kind: url.endsWith('.wasm')
      ? 'wasm'
      : url.includes('bios')
        ? 'bios'
        : url.endsWith(ASTRAOS_FS_JSON_FILE)
          ? 'fs-json'
          : url.includes(ASTRAOS_SNAPSHOT_FILE)
            ? 'snapshot'
            : url.endsWith('.js')
              ? 'driver'
              : 'asset',
  }));
}

// ---- IndexedDB wrapper (injectable factory for tests) ----

export interface PrecomputeStore {
  get<T>(key: string): Promise<PrecomputeRecord<T> | null>;
  put<T>(record: PrecomputeRecord<T>): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

type IdbFactory = Pick<IDBFactory, 'open'>;

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export class IndexedDbPrecomputeStore implements PrecomputeStore {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private factory: IdbFactory | undefined;
  private dbName: string;

  constructor(
    factory: IdbFactory | undefined =
      typeof indexedDB !== 'undefined' ? indexedDB : undefined,
    dbName: string = ASTRAOS_PRECOMPUTE_DB,
  ) {
    this.factory = factory;
    this.dbName = dbName;
  }

  private db(): Promise<IDBDatabase> {
    if (!this.factory) return Promise.reject(new Error('IndexedDB unavailable'));
    if (!this.dbPromise) {
      const factory = this.factory;
      this.dbPromise = new Promise((resolve, reject) => {
        const req = factory.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(ASTRAOS_PRECOMPUTE_STORE)) {
            db.createObjectStore(ASTRAOS_PRECOMPUTE_STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      });
    }
    return this.dbPromise;
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await this.db();
    return db.transaction(ASTRAOS_PRECOMPUTE_STORE, mode)
      .objectStore(ASTRAOS_PRECOMPUTE_STORE);
  }

  async get<T>(key: string): Promise<PrecomputeRecord<T> | null> {
    const store = await this.store('readonly');
    const value = await requestToPromise(store.get(key));
    return (value as PrecomputeRecord<T> | undefined) ?? null;
  }

  async put<T>(record: PrecomputeRecord<T>): Promise<void> {
    const store = await this.store('readwrite');
    await requestToPromise(store.put(record));
  }

  async delete(key: string): Promise<void> {
    const store = await this.store('readwrite');
    await requestToPromise(store.delete(key));
  }

  async keys(): Promise<string[]> {
    const store = await this.store('readonly');
    const keys = await requestToPromise(store.getAllKeys());
    return keys.map(String);
  }
}

let sharedStore: PrecomputeStore | null = null;
export function precomputeStore(): PrecomputeStore {
  if (!sharedStore) sharedStore = new IndexedDbPrecomputeStore();
  return sharedStore;
}

/** Read a fresh record or null. Never throws: cache is a speedup. */
export async function readPrecomputed<T>(
  kind: PrecomputeKind,
  store: PrecomputeStore = precomputeStore(),
  now: number = Date.now(),
): Promise<T | null> {
  try {
    const record = await store.get<T>(precomputeKey(kind));
    return isPrecomputeFresh(record, now) ? record!.value : null;
  } catch {
    return null;
  }
}

/** Write a record + prune stale versions. Never throws (quota). */
export async function writePrecomputed<T>(
  kind: PrecomputeKind,
  value: T,
  store: PrecomputeStore = precomputeStore(),
  now: number = Date.now(),
): Promise<boolean> {
  try {
    await store.put(makePrecomputeRecord(kind, value, now));
    const stale = stalePrecomputeKeys(await store.keys());
    await Promise.all(stale.map((k) => store.delete(k).catch(() => undefined)));
    return true;
  } catch {
    return false;
  }
}

// ---- Precompute EVERYTHING (Afraz 2026-12-14) ----
// App window frames, full cache manifest with sizes/hashes,
// idle priority prefetch with real completeness, asset decode,
// and pixel tiles of the desktop frame in IndexedDB.

// 1. Pre-drawn app launch frames. Shown instantly on icon click
// while AstraOS starts; honest pill, never fake-interactive.
// They swap away with the whole overlay when the pixel gate
// confirms the real guest desktop painted.
export interface PrecomputedAppFrame {
  label: string;
  title: string;
  glyph: string;
  hue: number;
  lines: string[];
}
export const PRECOMPUTED_APP_FRAMES: PrecomputedAppFrame[] = [
  { label: 'Terminal', title: 'Terminal — astraos', glyph: '⌨', hue: 240,
    lines: ['astraos:~$ ', 'Alpine 3.25 · Xfce · AstraOS shell'] },
  { label: 'Files', title: 'Files — Home', glyph: '🗂', hue: 45,
    lines: ['Home   Desktop   Documents', 'Downloads   Pictures   Music'] },
  { label: 'App Store', title: 'AstraOS App Store', glyph: '🛍', hue: 225,
    lines: ['Featured · Internet · Games · Media', 'Real apk installs inside AstraOS'] },
  { label: 'Browser', title: 'Browser — AstraOS start', glyph: '🌐', hue: 200,
    lines: ['AstraOS start page', 'Lite Browser · multi-tab · reader engine (no JS)'] },
  { label: 'Settings', title: 'Settings', glyph: '⚙', hue: 220,
    lines: ['Appearance · Display · Sound', 'Network · Keyboard · About AstraOS'] },
];
export function appFrameFor(label: string): PrecomputedAppFrame | null {
  return PRECOMPUTED_APP_FRAMES.find((f) => f.label === label) ?? null;
}
export const PRECOMPUTED_APP_FRAME_NOTE =
  'Pre-drawn window picture — the real app opens when AstraOS finishes starting.';
/** App frame shows only while guest desktop is not yet painted. */
export function shouldShowAppFrame(input: {
  selected: string | null;
  desktopReady: boolean;
}): boolean {
  return !!input.selected && !!appFrameFor(input.selected) && !input.desktopReady;
}

// 2. Full precompute manifest: every critical asset with real
// byte size + content hash where the name carries one (warm
// blobs are hash-named; snapshot/fs sizes measured at upload).
export interface CacheManifestEntry {
  url: string;
  kind: 'driver' | 'wasm' | 'bios' | 'fs-json' | 'snapshot' | 'warm-blob';
  priority: number; // lower = prefetch earlier
  bytes: number;
  hash: string | null;
}
// GENERATED sizes from fs-astraos5 slim export (stat, 2026-12-15).
export const ASTRAOS_WARM_BLOB_SIZES: Record<string, number> = {
  'ed9b8169d4.bin': 245360, '7dcc5155d5.bin': 743232,
  'e021f138d5.bin': 286, '38792677e5.bin': 13584,
  '0f7c906423.bin': 18704, 'e921364d45.bin': 13540,
  '9fa4b5d8c1.bin': 8439380, '2ff58b6380.bin': 5289312,
  '1906fa8a47.bin': 13392,
};
export const ASTRAOS_FS_JSON_BYTES = 539758;
export const ASTRAOS_SNAPSHOT_PART_BYTES = [28000000, 26166512];
export function cacheManifest(): CacheManifestEntry[] {
  const entries: CacheManifestEntry[] = [
    { url: LINUX_IMAGE.libUrl, kind: 'driver', priority: 0, bytes: LINUX_IMAGE.sizes.lib, hash: null },
    { url: LINUX_IMAGE.wasmUrl, kind: 'wasm', priority: 0, bytes: LINUX_IMAGE.sizes.wasm, hash: null },
    { url: LINUX_IMAGE.biosUrl, kind: 'bios', priority: 1, bytes: LINUX_IMAGE.sizes.bios, hash: null },
    { url: LINUX_IMAGE.vgaBiosUrl, kind: 'bios', priority: 1, bytes: LINUX_IMAGE.sizes.vgaBios, hash: null },
    { url: `${ALPINE_ASSET_BASE_URL}/${ASTRAOS_FS_JSON_FILE}`, kind: 'fs-json', priority: 1, bytes: ASTRAOS_FS_JSON_BYTES, hash: null },
    ...ASTRAOS_SNAPSHOT_PART_URLS.map((url, i) => ({
      url, kind: 'snapshot' as const, priority: 2,
      bytes: ASTRAOS_SNAPSHOT_PART_BYTES[i] ?? 0, hash: null,
    })),
    ...astraosWarmBlobUrls().map((url, i) => {
      const file = ASTRAOS_WARM_BLOB_FILES[i];
      return {
        url, kind: 'warm-blob' as const, priority: 3,
        bytes: ASTRAOS_WARM_BLOB_SIZES[file] ?? 0,
        hash: file.replace(/\.bin$/, ''),
      };
    }),
  ];
  return entries.sort((a, b) => a.priority - b.priority || b.bytes - a.bytes);
}
export interface CacheCompleteness {
  cachedCount: number; totalCount: number;
  cachedBytes: number; totalBytes: number;
  percent: number; // by bytes, real
}
export function cacheCompleteness(
  manifest: CacheManifestEntry[],
  cachedUrls: ReadonlySet<string>,
): CacheCompleteness {
  const totalBytes = manifest.reduce((n, e) => n + e.bytes, 0);
  const cached = manifest.filter((e) => cachedUrls.has(e.url));
  const cachedBytes = cached.reduce((n, e) => n + e.bytes, 0);
  return {
    cachedCount: cached.length, totalCount: manifest.length,
    cachedBytes, totalBytes,
    percent: totalBytes ? Math.round((cachedBytes / totalBytes) * 100) : 100,
  };
}

// Idle priority prefetch with real progress. Injectable fetch +
// cache probe + idle scheduler for tests. Parallel (x4) within
// a priority; priorities run in order so boot-critical assets
// never fight warm blobs.
export interface PrefetchProgress extends CacheCompleteness { done: boolean }
type IdleFn = (cb: () => void) => void;
const defaultIdle: IdleFn = (cb) => {
  const ric = (globalThis as { requestIdleCallback?: (c: () => void) => void })
    .requestIdleCallback;
  if (ric) ric(cb); else setTimeout(cb, 0);
};
export async function prefetchManifestIdle(
  manifest: CacheManifestEntry[],
  opts: {
    fetchFn?: (url: string) => Promise<unknown>;
    isCached?: (url: string) => Promise<boolean>;
    idle?: IdleFn;
    onProgress?: (p: PrefetchProgress) => void;
    cancelled?: () => boolean;
  } = {},
): Promise<CacheCompleteness> {
  const fetchFn = opts.fetchFn
    ?? ((url: string) => fetch(url, { credentials: 'omit' }));
  const idle = opts.idle ?? defaultIdle;
  const cached = new Set<string>();
  const emit = (done: boolean) =>
    opts.onProgress?.({ ...cacheCompleteness(manifest, cached), done });
  // Parallel within a priority (concurrency 4): the two 27MB
  // snapshot parts and warm blobs no longer waterfall one by
  // one. Priority order still holds — boot-critical assets
  // finish before warm blobs start, and warm blobs still wait
  // for idle so they never fight interaction.
  const priorities = [...new Set(manifest.map((e) => e.priority))].sort((a, b) => a - b);
  for (const priority of priorities) {
    if (opts.cancelled?.()) break;
    const group = manifest.filter((e) => e.priority === priority);
    if (priority >= 3) await new Promise<void>((r) => idle(r));
    let next = 0;
    const worker = async () => {
      while (next < group.length) {
        if (opts.cancelled?.()) return;
        const entry = group[next++];
        try {
          if (opts.isCached && await opts.isCached(entry.url)) {
            cached.add(entry.url); emit(false); continue;
          }
        } catch { /* probe is best-effort */ }
        try { await fetchFn(entry.url); cached.add(entry.url); }
        catch { /* offline: completeness stays honest */ }
        emit(false);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(4, group.length) }, () => worker()),
    );
  }
  emit(true);
  return cacheCompleteness(manifest, cached);
}

// Module-level progress so intent preload (App hover) can report
// into the AstraOS overlay when it mounts.
let lastProgress: PrefetchProgress | null = null;
const progressListeners = new Set<(p: PrefetchProgress) => void>();
export function reportPrefetchProgress(p: PrefetchProgress): void {
  lastProgress = p;
  progressListeners.forEach((fn) => fn(p));
}
export function subscribePrefetchProgress(
  fn: (p: PrefetchProgress) => void,
): () => void {
  progressListeners.add(fn);
  if (lastProgress) fn(lastProgress);
  return () => { progressListeners.delete(fn); };
}

// 3. Asset decode before guest swap: fonts + procedural
// wallpaper/icon bitmaps decoded ahead so first paint of the
// pre-drawn frame (and its tiles) never waits on decode.
export async function decodePrecomputedAssets(): Promise<{
  fonts: number; bitmaps: number;
}> {
  let fonts = 0; let bitmaps = 0;
  try {
    const loaded = await document.fonts.load('600 14px system-ui');
    fonts = loaded.length;
    await document.fonts.ready;
  } catch { /* font decode is a speedup */ }
  try {
    if (typeof createImageBitmap !== 'undefined') {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="144">'
        + '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
        + '<stop offset="0" stop-color="#dbeeff"/><stop offset="1" stop-color="#5ea8d8"/>'
        + '</linearGradient></defs><rect width="256" height="144" fill="url(#g)"/></svg>';
      const bmp = await createImageBitmap(
        new Blob([svg], { type: 'image/svg+xml' }),
      );
      bitmaps += 1; bmp.close?.();
    }
  } catch { /* bitmap decode is a speedup */ }
  return { fonts, bitmaps };
}

// 5. Pixel tiles: desktop frame sliced into tiles, cached in
// IndexedDB keyed by version+viewport, painted instantly on
// repeat opens under the live frame.
export const ASTRAOS_TILE_SIZE = 256;
export interface DesktopTile { x: number; y: number; w: number; h: number; index: number }
export function desktopTileGrid(
  width: number, height: number, tile: number = ASTRAOS_TILE_SIZE,
): DesktopTile[] {
  const tiles: DesktopTile[] = [];
  let index = 0;
  for (let y = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) {
      tiles.push({
        x, y, index: index++,
        w: Math.min(tile, width - x), h: Math.min(tile, height - y),
      });
    }
  }
  return tiles;
}
export function desktopTilesKey(
  width: number, height: number,
  version: string = ASTRAOS_PRECOMPUTE_VERSION,
): string {
  return `desktop-tiles@${version}:${width}x${height}`;
}
export interface DesktopTilesRecord {
  width: number; height: number; tileSize: number;
  tiles: Array<DesktopTile & { blob: Blob }>;
}
