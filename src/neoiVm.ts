// Personal Arkon VM runtime: ONE headless v86 emulator instance
// per Arkon, powered on demand, only one Arkon VM at a time.
// No screen_container is ever attached — display invisible, no
// graphics, keyboard/mouse/speaker disabled, serial text only.
// Guest: light Buildroot Linux ISO (BusyBox). Per-Arkon state
// snapshot in IndexedDB, versioned + RAM-keyed (v86 state only
// restores into identical options). 4GB profile with honest
// device cap + RAM fallback ladder and visible warnings.
import {
  LINUX_IMAGE,
  cleanSerialChunk,
  linuxNetDevice,
  loadV86Driver,
  type V86Emulator,
} from './linux.ts';
import {
  NEOI_VM_SNAPSHOT_VERSION,
  NEOI_VM_VGA_MEMORY_MB,
  neoiVmPowerOnDecision,
  neoiVmRamFallbacks,
  neoiVmSnapshotKey,
  type NeoiComputer,
  type NeoiVmPowerState,
  type NeoiVmRamMb,
} from './neoiComputer.ts';
import { IndexedDbPrecomputeStore } from './precompute.ts';

export interface NeoiVmRuntimeState {
  activeNeoiId: string | null;
  power: NeoiVmPowerState;
  /** Actual RAM of the running/booting VM (after cap/fallback). */
  ramMb: NeoiVmRamMb | null;
  requestedRamMb: NeoiVmRamMb | null;
  restoredSnapshot: boolean;
  warning: string | null;
  error: string | null;
  serialTail: string;
  bootMs: number | null;
}

const OFF_STATE: NeoiVmRuntimeState = {
  activeNeoiId: null,
  power: 'off',
  ramMb: null,
  requestedRamMb: null,
  restoredSnapshot: false,
  warning: null,
  error: null,
  serialTail: '',
  bootMs: null,
};

/**
 * Honest device cap: 4GB guest RAM in a browser tab is often
 * impossible (wasm32 + tab limits; phones far less). Cap before
 * attempting allocation on clearly-low-memory devices.
 */
export function capNeoiVmRamForDevice(
  requested: NeoiVmRamMb,
  device: { deviceMemoryGb?: number; mobile?: boolean } = {},
): { ramMb: NeoiVmRamMb; warning: string | null } {
  if (requested <= 1024) return { ramMb: requested, warning: null };
  if (device.mobile || (device.deviceMemoryGb !== undefined && device.deviceMemoryGb <= 4)) {
    return {
      ramMb: 1024,
      warning:
        '4GB RAM profile capped to 1024MB on this device: browser tabs ' +
        'and phones cannot allocate a 4GB guest. The VM shows its real RAM.',
    };
  }
  return { ramMb: requested, warning: null };
}

export function detectVmDevice(): { deviceMemoryGb?: number; mobile: boolean } {
  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number })
    : undefined;
  return {
    deviceMemoryGb: nav?.deviceMemory,
    mobile: /Android|iPhone|iPad|iPod|Mobile/i.test(nav?.userAgent ?? ''),
  };
}

interface VmSnapshotRecord {
  key: string;
  kind: 'neoi-vm-state';
  version: string;
  savedAt: number;
  ramMb: NeoiVmRamMb;
  gz: boolean;
  value: ArrayBuffer;
}

const snapshotStore = new IndexedDbPrecomputeStore(undefined, 'axlion-neoi-vm-state');

async function gzipBuffer(buf: ArrayBuffer): Promise<ArrayBuffer | null> {
  try {
    if (typeof CompressionStream === 'undefined') return null;
    const stream = new Blob([buf]).stream().pipeThrough(new CompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  } catch {
    return null;
  }
}

async function gunzipBuffer(buf: ArrayBuffer): Promise<ArrayBuffer | null> {
  try {
    if (typeof DecompressionStream === 'undefined') return null;
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  } catch {
    return null;
  }
}

async function readSnapshot(
  ownerId: string,
  neoiId: string,
  ramMb: NeoiVmRamMb,
): Promise<ArrayBuffer | null> {
  try {
    const key = neoiVmSnapshotKey(ownerId, neoiId, ramMb);
    const record = await snapshotStore.get<ArrayBuffer>(key) as unknown as VmSnapshotRecord | null;
    if (!record || record.version !== NEOI_VM_SNAPSHOT_VERSION) return null;
    if (record.ramMb !== ramMb || !(record.value instanceof ArrayBuffer)) return null;
    if (record.value.byteLength < 1024) return null;
    return record.gz ? gunzipBuffer(record.value) : record.value;
  } catch {
    return null;
  }
}

async function writeSnapshot(
  ownerId: string,
  neoiId: string,
  ramMb: NeoiVmRamMb,
  state: ArrayBuffer,
): Promise<boolean> {
  try {
    const gz = await gzipBuffer(state);
    const record: VmSnapshotRecord = {
      key: neoiVmSnapshotKey(ownerId, neoiId, ramMb),
      kind: 'neoi-vm-state',
      version: NEOI_VM_SNAPSHOT_VERSION,
      savedAt: Date.now(),
      ramMb,
      gz: Boolean(gz),
      value: gz ?? state,
    };
    await snapshotStore.put(record as never);
    return true;
  } catch {
    return false;
  }
}

export async function deleteNeoiVmSnapshot(
  ownerId: string,
  neoiId: string,
  ramMb: NeoiVmRamMb,
): Promise<void> {
  try {
    await snapshotStore.delete(neoiVmSnapshotKey(ownerId, neoiId, ramMb));
  } catch { /* nothing saved */ }
}

type Listener = (state: NeoiVmRuntimeState) => void;
type SerialListener = (chunk: string) => void;

class NeoiVmManager {
  private state: NeoiVmRuntimeState = { ...OFF_STATE };
  private emu: V86Emulator | null = null;
  private listeners = new Set<Listener>();
  private serialListeners = new Set<SerialListener>();
  private ownerId: string | null = null;

  getState(): NeoiVmRuntimeState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeSerial(listener: SerialListener): () => void {
    this.serialListeners.add(listener);
    return () => this.serialListeners.delete(listener);
  }

  private set(patch: Partial<NeoiVmRuntimeState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      try { listener(this.state); } catch { /* listener gone */ }
    }
  }

  isRunning(neoiId: string): boolean {
    return this.state.activeNeoiId === neoiId && this.state.power === 'running';
  }

  sendCommand(neoiId: string, command: string): boolean {
    if (!this.isRunning(neoiId) || !this.emu) return false;
    const line = String(command ?? '').trim();
    if (!line || /[\r\n]/.test(line)) return false;
    try {
      this.emu.serial0_send(`${line}\n`);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Power on this Arkon's personal VM. One-active rule enforced;
   * RAM cap + fallback ladder with warnings; snapshot restore
   * when a saved state matches RAM + guest version.
   */
  async powerOn(computer: NeoiComputer): Promise<NeoiVmRuntimeState> {
    const decision = neoiVmPowerOnDecision(
      this.state.power === 'off' || this.state.power === 'error'
        ? null
        : this.state.activeNeoiId,
      computer.neoiId,
    );
    if (!decision.ok) {
      this.set({ warning: decision.error });
      return this.state;
    }
    if (this.state.activeNeoiId === computer.neoiId &&
        (this.state.power === 'running' || this.state.power === 'booting')) {
      return this.state;
    }
    const requested = computer.vm.ramMb;
    const capped = capNeoiVmRamForDevice(requested, detectVmDevice());
    const ladder: NeoiVmRamMb[] = [capped.ramMb, ...neoiVmRamFallbacks(capped.ramMb)];
    const warnings: string[] = capped.warning ? [capped.warning] : [];
    this.ownerId = computer.ownerId;
    this.set({
      activeNeoiId: computer.neoiId,
      power: 'booting',
      ramMb: null,
      requestedRamMb: requested,
      restoredSnapshot: false,
      warning: warnings.join(' ') || null,
      error: null,
      serialTail: '',
      bootMs: null,
    });
    try {
      await loadV86Driver();
    } catch (err) {
      this.set({
        power: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
      return this.state;
    }
    let lastError = 'VM did not reach a shell.';
    for (const ramMb of ladder) {
      const started = Date.now();
      try {
        const snapshot = await readSnapshot(computer.ownerId, computer.neoiId, ramMb);
        const emu = await this.bootOnce(computer, ramMb, snapshot);
        this.emu = emu;
        if (ramMb !== requested) {
          warnings.push(
            `Running with ${ramMb}MB RAM instead of the ${requested}MB profile ` +
            '(browser allocation limit).',
          );
        }
        this.set({
          power: 'running',
          ramMb,
          restoredSnapshot: Boolean(snapshot),
          warning: warnings.join(' ') || null,
          bootMs: Date.now() - started,
        });
        return this.state;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        warnings.push(`${ramMb}MB boot failed: ${lastError}`);
        this.set({ warning: warnings.join(' ') });
      }
    }
    this.emu = null;
    this.set({ power: 'error', ramMb: null, error: lastError });
    return this.state;
  }

  private bootOnce(
    computer: NeoiComputer,
    ramMb: NeoiVmRamMb,
    snapshot: ArrayBuffer | null,
  ): Promise<V86Emulator> {
    return new Promise((resolve, reject) => {
      let emu: V86Emulator;
      try {
        const netDevice = linuxNetDevice(computer.vm.netMode);
        emu = new window.V86!({
          wasm_path: LINUX_IMAGE.wasmUrl,
          memory_size: ramMb * 1024 * 1024,
          vga_memory_size: NEOI_VM_VGA_MEMORY_MB * 1024 * 1024,
          // No screen_container: display invisible, no graphics.
          disable_keyboard: true,
          disable_mouse: true,
          disable_speaker: true,
          bios: { url: LINUX_IMAGE.biosUrl },
          vga_bios: { url: LINUX_IMAGE.vgaBiosUrl },
          cdrom: { url: LINUX_IMAGE.cdromUrl },
          ...(snapshot ? { initial_state: { buffer: snapshot } } : {}),
          ...(netDevice ? { net_device: netDevice } : {}),
          autostart: true,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      let serial = '';
      let stage: 'login' | 'shell' | 'ready' = snapshot ? 'shell' : 'login';
      let settled = false;
      const timeoutMs = snapshot ? 30000 : 60000;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { emu.stop(); emu.destroy?.(); } catch { /* gone */ }
        reject(new Error(
          `No shell within ${timeoutMs / 1000}s at ${ramMb}MB RAM` +
          (snapshot ? ' (snapshot restore)' : ' (cold boot)'),
        ));
      }, timeoutMs);
      const probe = setTimeout(() => {
        // Restored snapshot sits at a silent shell: probe it.
        if (!settled && stage === 'shell') {
          try { emu.serial0_send('\n'); } catch { /* gone */ }
        }
      }, 2500);
      emu.add_listener('serial0-output-byte', ((byte: number) => {
        const ch = String.fromCharCode(byte);
        serial = (serial + ch).slice(-40000);
        if (this.state.activeNeoiId === computer.neoiId) {
          this.set({
            serialTail: (this.state.serialTail + cleanSerialChunk(ch)).slice(-20000),
          });
          for (const listener of this.serialListeners) {
            try { listener(ch); } catch { /* listener gone */ }
          }
        }
        if (settled) return;
        if (stage === 'login' && /login:/.test(serial)) {
          stage = 'shell';
          try { emu.serial0_send('root\n'); } catch { /* gone */ }
        } else if (stage === 'shell' && /[%#]\s*$/.test(serial.slice(-60))) {
          stage = 'ready';
          try {
            emu.serial0_send(
              `mkdir -p '${computer.home}' && cd '${computer.home}' && echo __NEOI_VM_READY__\n`,
            );
          } catch { /* gone */ }
        } else if (stage === 'ready' && serial.includes('__NEOI_VM_READY__')) {
          settled = true;
          clearTimeout(timer);
          clearTimeout(probe);
          resolve(emu);
        }
      }) as never);
    });
  }

  /** Power off, saving this Arkon's state snapshot first. */
  async powerOff(saveState = true): Promise<NeoiVmRuntimeState> {
    const emu = this.emu;
    const { activeNeoiId, ramMb } = this.state;
    if (!emu || !activeNeoiId) {
      this.set({ ...OFF_STATE });
      return this.state;
    }
    this.set({ power: 'stopping' });
    let warning = this.state.warning;
    if (saveState && ramMb && this.ownerId && emu.save_state) {
      try {
        const state = await emu.save_state();
        const saved = await writeSnapshot(this.ownerId, activeNeoiId, ramMb, state);
        if (!saved) {
          warning = [warning, 'State snapshot could not be saved (browser storage quota); next power-on cold-boots.']
            .filter(Boolean).join(' ');
        }
      } catch (err) {
        warning = [warning, `State snapshot failed: ${err instanceof Error ? err.message : String(err)}; next power-on cold-boots.`]
          .filter(Boolean).join(' ');
      }
    }
    try { emu.stop(); emu.destroy?.(); } catch { /* already gone */ }
    this.emu = null;
    this.set({ ...OFF_STATE, warning });
    return this.state;
  }
}

export const neoiVmManager = new NeoiVmManager();
