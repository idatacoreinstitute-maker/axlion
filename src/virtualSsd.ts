// AstraOS virtual SSD: IndexedDB-backed persistent guest disk.
// Files are stored on this device and injected into the guest at
// ~/ssd on boot (v86 create_file), extracted back on sync/power
// off (serial find + read_file). Guest apps' file pickers/save
// dialogs therefore use the SSD naturally; the Axlion panel is a
// file manager for the SSD only, with device import/export as
// separate explicit actions. Nothing leaves the device.

import {
  SSD_SEED_README,
  effectiveCapacity,
  guestPathFor,
  parseSsdManifest,
  SSD_MANIFEST,
  tinyGuestPathFor,
  parseSsdFindOutput,
  sortSsdRecords,
  ssdFindCommand,
  ssdMkdirCommand,
  ssdSyncPlan,
  ssdUsage,
  validateSsdFile,
  type SsdUsage,
} from '../shared/virtualSsd.mjs';
import { subscribeLinuxSerial } from './linux';

export interface SsdRecord {
  path: string;
  size: number;
  updatedAt: number;
  data: ArrayBuffer;
}
export type SsdMeta = Omit<SsdRecord, 'data'>;

export interface SsdStore {
  list(): Promise<SsdMeta[]>;
  get(path: string): Promise<SsdRecord | null>;
  put(record: SsdRecord): Promise<void>;
  remove(path: string): Promise<void>;
}

export const SSD_DB = 'axlion-astraos-ssd';
const SSD_STORE = 'files';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB failed'));
  });
}

export class IndexedDbSsdStore implements SsdStore {
  private dbPromise: Promise<IDBDatabase> | null = null;
  constructor(
    private factory: Pick<IDBFactory, 'open'> | undefined =
      typeof indexedDB !== 'undefined' ? indexedDB : undefined,
    private dbName: string = SSD_DB,
  ) {}

  private db(): Promise<IDBDatabase> {
    if (!this.factory) return Promise.reject(new Error('IndexedDB unavailable'));
    if (!this.dbPromise) {
      const factory = this.factory;
      this.dbPromise = new Promise((resolve, reject) => {
        const open = factory.open(this.dbName, 1);
        open.onupgradeneeded = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(SSD_STORE)) {
            db.createObjectStore(SSD_STORE, { keyPath: 'path' });
          }
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error ?? new Error('IndexedDB open failed'));
      });
    }
    return this.dbPromise;
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await this.db();
    return db.transaction(SSD_STORE, mode).objectStore(SSD_STORE);
  }

  async list(): Promise<SsdMeta[]> {
    const all = await req((await this.store('readonly')).getAll()) as SsdRecord[];
    return sortSsdRecords(all.map(({ path, size, updatedAt }) =>
      ({ path, size, updatedAt })));
  }

  async get(path: string): Promise<SsdRecord | null> {
    const value = await req((await this.store('readonly')).get(path));
    return (value as SsdRecord | undefined) ?? null;
  }

  async put(record: SsdRecord): Promise<void> {
    await req((await this.store('readwrite')).put(record));
  }

  async remove(path: string): Promise<void> {
    await req((await this.store('readwrite')).delete(path));
  }
}

let shared: SsdStore | null = null;
export function ssdStore(): SsdStore {
  if (!shared) shared = new IndexedDbSsdStore();
  return shared;
}

/** Real total: virtual capacity capped by browser quota. */
export async function ssdTotalBytes(): Promise<number> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    return effectiveCapacity(estimate?.quota ?? 0);
  } catch {
    return effectiveCapacity(0);
  }
}

export async function ssdUsageNow(
  store: SsdStore = ssdStore(),
): Promise<{ usage: SsdUsage; files: SsdMeta[] }> {
  const [files, total] = await Promise.all([store.list(), ssdTotalBytes()]);
  return { usage: ssdUsage(files, total), files };
}

/** Seed the README once so ~/ssd exists with an explanation. */
export async function ensureSsdSeed(store: SsdStore = ssdStore()): Promise<void> {
  const files = await store.list();
  if (files.length) return;
  const data = new TextEncoder().encode(SSD_SEED_README.text);
  await store.put({
    path: SSD_SEED_README.path,
    size: data.byteLength,
    updatedAt: Date.now(),
    data: data.buffer as ArrayBuffer,
  });
}

export async function putSsdFile(
  relPath: string,
  data: ArrayBuffer,
  store: SsdStore = ssdStore(),
): Promise<SsdMeta> {
  const [files, total] = await Promise.all([store.list(), ssdTotalBytes()]);
  const check = validateSsdFile(relPath, data.byteLength, files, total);
  if (!check.ok) throw new Error(check.error);
  const record: SsdRecord = {
    path: check.path, size: data.byteLength,
    updatedAt: Date.now(), data,
  };
  await store.put(record);
  return { path: record.path, size: record.size, updatedAt: record.updatedAt };
}

// ---- Guest sync (v86 9p create_file/read_file + serial) ----

export interface SsdEmulator {
  create_file?: (path: string, data: Uint8Array) => Promise<void>;
  read_file?: (path: string) => Promise<Uint8Array>;
  serial0_send: (text: string) => void;
}

export interface SsdSyncResult {
  ok: boolean;
  files: number;
  bytes: number;
  errors: string[];
  note: string;
}

/** Run one serial command, collect output until marker/timeout. */
function serialCollect(
  emu: SsdEmulator,
  command: string,
  doneMarker: string,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve) => {
    let buffer = '';
    const timer = setTimeout(() => { unsub(); resolve(buffer); }, timeoutMs);
    const unsub = subscribeLinuxSerial((chunk) => {
      buffer += chunk;
      if (buffer.split(/\r?\n/).some((l) => l.trim() === doneMarker)) {
        clearTimeout(timer);
        unsub();
        resolve(buffer);
      }
    });
    try { emu.serial0_send(`${command}\n`); }
    catch { clearTimeout(timer); unsub(); resolve(buffer); }
  });
}

/** Inject every SSD file into the guest ~/ssd. */
export async function injectSsdToGuest(
  emu: SsdEmulator,
  store: SsdStore = ssdStore(),
): Promise<SsdSyncResult> {
  const files = await store.list();
  if (!emu.create_file) {
    return { ok: false, files: 0, bytes: 0, errors: [],
      note: 'Guest filesystem API unavailable in this v86 build.' };
  }
  // Parent dirs must exist for create_file; root serial mkdir.
  await serialCollect(emu, ssdMkdirCommand(files), 'SSD_MKDIR_DONE', 4000);
  let count = 0;
  let bytes = 0;
  const errors: string[] = [];
  for (const meta of files) {
    const record = await store.get(meta.path);
    const guestPath = guestPathFor(meta.path);
    if (!record || !guestPath) continue;
    try {
      await emu.create_file(guestPath, new Uint8Array(record.data));
      count += 1;
      bytes += record.size;
    } catch (e) {
      errors.push(`${meta.path}: ${e instanceof Error ? e.message : 'inject failed'}`);
    }
  }
  return {
    ok: errors.length === 0, files: count, bytes, errors,
    note: errors.length
      ? `Injected ${count}/${files.length} SSD files into ~/ssd.`
      : `SSD ready in guest ~/ssd (${count} files).`,
  };
}

/** Extract guest ~/ssd back to IndexedDB. Only prunes stored
 * files deleted in the guest when the find listing completed. */
export async function extractSsdFromGuest(
  emu: SsdEmulator,
  store: SsdStore = ssdStore(),
  timeoutMs = 6000,
): Promise<SsdSyncResult> {
  if (!emu.read_file) {
    return { ok: false, files: 0, bytes: 0, errors: [],
      note: 'Guest filesystem API unavailable in this v86 build.' };
  }
  const output = await serialCollect(
    emu, ssdFindCommand(), 'SSD_FIND_END', timeoutMs);
  const guestPaths = parseSsdFindOutput(output);
  if (!guestPaths) {
    return { ok: false, files: 0, bytes: 0, errors: [],
      note: 'Guest shell did not answer the SSD listing — nothing synced, stored SSD untouched.' };
  }
  const stored = await store.list();
  const total = await ssdTotalBytes();
  const plan = ssdSyncPlan(stored, guestPaths);
  let count = 0;
  let bytes = 0;
  const errors: string[] = [];
  // Read everything first; write only if the whole set fits, so a
  // too-big guest folder never half-overwrites the stored SSD.
  const incoming: SsdRecord[] = [];
  for (const rel of plan.extract) {
    const guestPath = guestPathFor(rel);
    if (!guestPath) continue;
    try {
      const data = await emu.read_file(guestPath);
      incoming.push({
        path: rel, size: data.byteLength, updatedAt: Date.now(),
        data: data.buffer.slice(
          data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
      });
    } catch (e) {
      errors.push(`${rel}: ${e instanceof Error ? e.message : 'read failed'}`);
    }
  }
  const incomingBytes = incoming.reduce((n, r) => n + r.size, 0);
  if (incomingBytes > total) {
    return { ok: false, files: 0, bytes: 0, errors,
      note: `Guest ~/ssd is larger than the virtual SSD total — stored SSD untouched. Delete guest files and sync again.` };
  }
  for (const record of incoming) {
    await store.put(record);
    count += 1;
    bytes += record.size;
  }
  for (const missing of plan.missing) await store.remove(missing);
  return {
    ok: errors.length === 0, files: count, bytes, errors,
    note: `Synced ${count} files from guest ~/ssd to the virtual SSD`
      + (plan.missing.length ? ` (${plan.missing.length} deleted in guest removed).` : '.'),
  };
}

/** Tiny AstraOS: inject IndexedDB SSD into guest 9p (/root/ssd). */
export async function injectTinySsdToGuest(
  emu: SsdEmulator, store: SsdStore = ssdStore(),
): Promise<SsdSyncResult> {
  const files = await store.list();
  if (!emu.create_file) return { ok: false, files: 0, bytes: 0, errors: [],
    note: 'Guest 9p filesystem unavailable in this v86 build.' };
  // v86 create_file cannot create parent dirs: ask guest (via
  // .astra-dirs, mkdir in its 5s SSD tick) then inject.
  const dirs = [...new Set(files.flatMap((f) => {
    const parts = f.path.split('/').slice(0, -1);
    return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
  }))];
  if (dirs.length) {
    try {
      await emu.create_file('/.astra-dirs', new TextEncoder().encode(dirs.join('\n')));
      await new Promise((r) => setTimeout(r, 6500));
    } catch { /* nested inject errors labelled below */ }
  }
  let count = 0; let bytes = 0; const errors: string[] = [];
  for (const meta of files) {
    const record = await store.get(meta.path);
    const guestPath = tinyGuestPathFor(meta.path);
    if (!record || !guestPath) continue;
    try { await emu.create_file(guestPath, new Uint8Array(record.data)); count += 1; bytes += record.size; }
    catch (e) { errors.push(`${meta.path}: ${e instanceof Error ? e.message : 'inject failed'}`); }
  }
  return { ok: errors.length === 0, files: count, bytes, errors,
    note: `Virtual SSD ready at /root/ssd (${count} files, survives power off).` };
}

/** Tiny: extract via guest manifest -> IndexedDB. Prunes only
 * when manifest read succeeds (guest wrote it within ~5s). */
export async function extractTinySsdFromGuest(
  emu: SsdEmulator, store: SsdStore = ssdStore(),
): Promise<SsdSyncResult> {
  if (!emu.read_file) return { ok: false, files: 0, bytes: 0, errors: [],
    note: 'Guest 9p filesystem unavailable in this v86 build.' };
  let manifest: string;
  try {
    const raw = await emu.read_file(`/${SSD_MANIFEST}`);
    manifest = new TextDecoder().decode(raw);
  } catch {
    return { ok: false, files: 0, bytes: 0, errors: [],
      note: 'SSD manifest not ready yet — stored SSD untouched.' };
  }
  const guestPaths = parseSsdManifest(manifest);
  const stored = await store.list();
  const total = await ssdTotalBytes();
  const plan = ssdSyncPlan(stored, guestPaths);
  const incoming: SsdRecord[] = []; const errors: string[] = [];
  for (const rel of plan.extract) {
    const guestPath = tinyGuestPathFor(rel);
    if (!guestPath) continue;
    try {
      const data = await emu.read_file(guestPath);
      incoming.push({ path: rel, size: data.byteLength, updatedAt: Date.now(),
        data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer });
    } catch (e) { errors.push(`${rel}: ${e instanceof Error ? e.message : 'read failed'}`); }
  }
  if (incoming.reduce((n, r) => n + r.size, 0) > total) {
    return { ok: false, files: 0, bytes: 0, errors,
      note: 'Guest SSD larger than virtual SSD total — stored SSD untouched.' };
  }
  // Only prune when every listed file read OK (manifest may be
  // mid-write); a partial read must never delete stored files.
  if (errors.length) return { ok: false, files: 0, bytes: 0, errors,
    note: `SSD sync incomplete (${errors[0]}) — stored SSD untouched.` };
  for (const record of incoming) await store.put(record);
  for (const missing of plan.missing) await store.remove(missing);
  return { ok: true, files: incoming.length,
    bytes: incoming.reduce((n, r) => n + r.size, 0), errors,
    note: `SSD synced: ${incoming.length} files saved on this device`
      + (plan.missing.length ? ` (${plan.missing.length} deleted in guest removed).` : '.') };
}
