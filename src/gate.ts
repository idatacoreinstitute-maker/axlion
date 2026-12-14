// Gate-always (Afraz 2026-12-14): "make the gate all the time and not
// just hardware profile check or cookies all that. Always need the gate."
//
// The security code lives in memory only, for this page session. It is
// never written to localStorage, sessionStorage, cookies, or IndexedDB,
// and no device/hardware profile, identity cookie, Alta session jar, or
// Supabase auth session can skip the lock screen. Reload / tab close /
// fresh load always starts locked and asks for the code again. Server
// verification stays fail-closed (netlify/lib/shared.mjs accessGate).

export type GateState = 'locked' | 'unlocked';

/** Every fresh load starts locked. No exceptions, no remembered unlock. */
export const INITIAL_GATE_STATE: GateState = 'locked';

/**
 * Legacy persisted-unlock keys from before gate-always. Purged on load
 * so an old saved code can never silently unlock Axlion again. The
 * identity cookie / Alta jar / Supabase session are separate features
 * and are NOT in this list — they just cannot bypass the gate.
 */
export const PERSISTED_UNLOCK_KEYS = [
  'axlion.accessCode',
  'axlion:accessCode',
  'axlion.unlocked',
  'axlion:unlocked',
] as const;

export interface GateSession {
  state(): GateState;
  code(): string;
  unlock(code: string): void;
  lock(): void;
}

/**
 * One page session's gate. A reload creates a new session, which is
 * locked with no code — that is the whole point.
 */
export function createGateSession(): GateSession {
  let memoryCode = '';
  return {
    state: () => (memoryCode ? 'unlocked' : 'locked'),
    code: () => memoryCode,
    unlock: (code: string) => {
      memoryCode = code;
    },
    lock: () => {
      memoryCode = '';
    },
  };
}

interface RemovableStorage {
  removeItem(key: string): void;
}

/** Remove every legacy persisted-unlock key from both web storages. */
export function purgePersistedUnlock(
  storages: Array<RemovableStorage | null | undefined>,
): void {
  for (const storage of storages) {
    if (!storage) continue;
    for (const key of PERSISTED_UNLOCK_KEYS) {
      try {
        storage.removeItem(key);
      } catch {
        // Storage blocked: nothing persisted there can unlock anyway.
      }
    }
  }
}

/** Browser purge: localStorage + sessionStorage, guarded for SSR/tests. */
export function purgeBrowserPersistedUnlock(): void {
  if (typeof window === 'undefined') return;
  let local: RemovableStorage | null = null;
  let session: RemovableStorage | null = null;
  try {
    local = window.localStorage;
  } catch {
    // ignore
  }
  try {
    session = window.sessionStorage;
  } catch {
    // ignore
  }
  purgePersistedUnlock([local, session]);
}
