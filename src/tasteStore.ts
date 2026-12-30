// Taste profiles in IndexedDB, on-device only. Nothing uploads;
// trading a profile is manual JSON export/import in the UI.
import type { TasteProfile } from '../shared/tasteModel.mjs';

const DB = 'axlion-audion-taste';
const STORE = 'profiles';
const META = 'meta';

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable in this browser.'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      if (!req.result.objectStoreNames.contains(META)) req.result.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = run(t.objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
      t.onabort = () => reject(t.error ?? new Error('IndexedDB aborted'));
    });
  } finally {
    db.close();
  }
}

export async function loadProfiles(): Promise<TasteProfile[]> {
  const all = await tx<unknown[]>(STORE, 'readonly', (s) => s.getAll());
  return (all as TasteProfile[]).filter((p) => p && p.id && p.name);
}

export async function saveProfile(profile: TasteProfile): Promise<void> {
  await tx(STORE, 'readwrite', (s) => s.put(profile, profile.id));
}

export async function loadActiveProfileId(): Promise<string | null> {
  const v = await tx<unknown>(META, 'readonly', (s) => s.get('activeProfileId'));
  return typeof v === 'string' ? v : null;
}

export async function saveActiveProfileId(id: string): Promise<void> {
  await tx(META, 'readwrite', (s) => s.put(id, 'activeProfileId'));
}
