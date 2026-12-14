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
  ASTRAOS_FS_JSON_FILE,
  ASTRAOS_SNAPSHOT_FILE,
  ASTRAOS_SNAPSHOT_VERSION,
  astraosPreloadUrls,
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

export type PrecomputeKind = 'snapshot-state' | 'fs-json' | 'prefetch-manifest';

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
  { label: 'Neois', glyph: '🤖', hue: 160 },
  { label: 'Self-Heal', glyph: '🩹', hue: 350 },
  { label: 'Browser', glyph: '🌐', hue: 200 },
  { label: 'App Store', glyph: '🛍', hue: 225 },
  { label: 'Terminal', glyph: '⌨', hue: 240 },
  { label: 'Files', glyph: '🗂', hue: 45 },
  { label: 'Settings', glyph: '⚙', hue: 220 },
];

export const PRECOMPUTED_TASKBAR_APPS: PrecomputedDesktopIcon[] = [
  { label: 'Start', glyph: '✦', hue: 210 },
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
