import { useEffect, useRef, useState } from 'react';
import {
  ALPINE_HOSTING_NOTE,
  ALPINE_IMAGE,
  LINUX_IMAGE,
  LINUX_LOGIN_HINT,
  LINUX_NETWORK_NOTE,
  LINUX_NET_MODE_LABELS,
  LINUX_NET_MODE_NOTES,
  LINUX_TRANSLATOR_LABEL,
  LINUX_XUBUNTU_NOTE,
  alpineHostingReady,
  appendSerialLog,
  formatMb,
  linuxDownloadBytes,
  linuxNetDevice,
  linuxStatusLine,
  registerLinuxCommandSender,
  validateLinuxConfig,
  type LinuxBootState,
  type LinuxImageId,
  type LinuxNetMode,
} from './linux';

// Real Linux window in AstraOS. The v86 x86-to-WebAssembly
// translator driver + guest image load only when Afraz taps Boot
// (battery/data). AstraOS Linux (Alpine 3.25 + themed Xfce, with
// Epiphany Browser + graphical apk App Store inside) gets guest
// internet via the selected net mode (public relay / fetch proxy /
// off); Buildroot is the small offline terminal fallback and never
// gets a net_device. Serial console is the terminal; the VGA
// screen shows the guest display. Native cursor is used inside
// the guest screen area (the OS cursor still renders above).

interface V86Emulator {
  add_listener: (event: string, fn: (...args: never[]) => void) => void;
  serial0_send: (text: string) => void;
  stop: () => void;
  destroy?: () => void;
  restart?: () => void;
}

declare global {
  interface Window {
    V86?: new (options: Record<string, unknown>) => V86Emulator;
  }
}

let driverPromise: Promise<void> | null = null;
function loadDriver(): Promise<void> {
  if (window.V86) return Promise.resolve();
  if (!driverPromise) {
    driverPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = LINUX_IMAGE.libUrl;
      script.onload = () => (window.V86 ? resolve() : reject(new Error('v86 driver loaded but V86 is missing')));
      script.onerror = () => {
        driverPromise = null;
        reject(new Error(`Could not load the translator driver from ${LINUX_IMAGE.libUrl}`));
      };
      document.head.appendChild(script);
    });
  }
  return driverPromise;
}

export default function LinuxApp() {
  const [imageId, setImageId] = useState<LinuxImageId>('buildroot');
  const [netMode, setNetMode] = useState<LinuxNetMode>('relay');
  const [state, setState] = useState<LinuxBootState>('off');
  const [error, setError] = useState('');
  const [log, setLog] = useState('');
  const [input, setInput] = useState('');
  const screenRef = useRef<HTMLDivElement | null>(null);
  const logRef = useRef<HTMLPreElement | null>(null);
  const emuRef = useRef<V86Emulator | null>(null);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  useEffect(() => () => {
    registerLinuxCommandSender(null);
    try { emuRef.current?.stop(); emuRef.current?.destroy?.(); } catch { /* already gone */ }
    emuRef.current = null;
  }, []);

  // App Store "Install in Linux" sends through this bus only while
  // the guest is actually running; otherwise it reports not running.
  useEffect(() => {
    if (state !== 'running') {
      registerLinuxCommandSender(null);
      return;
    }
    registerLinuxCommandSender((command) => {
      try { emuRef.current?.serial0_send(command); } catch { /* guest gone */ }
    });
    return () => registerLinuxCommandSender(null);
  }, [state]);

  async function boot() {
    const problems = validateLinuxConfig(LINUX_IMAGE);
    if (problems.length) {
      setState('error');
      setError(problems.join('; '));
      return;
    }
    setError('');
    setLog('');
    setState('loading-driver');
    try {
      await loadDriver();
      setState('booting');
      const alpine = imageId === 'alpine-xfce';
      // Guest internet is Alpine-only; Buildroot never gets a
      // net_device, and 'off' means no network hardware at all.
      const netDevice = alpine ? linuxNetDevice(netMode) : undefined;
      const emu = new window.V86!({
        wasm_path: LINUX_IMAGE.wasmUrl,
        memory_size: (alpine ? ALPINE_IMAGE.memoryMb : LINUX_IMAGE.memoryMb) * 1024 * 1024,
        vga_memory_size: LINUX_IMAGE.vgaMemoryMb * 1024 * 1024,
        screen_container: screenRef.current,
        bios: { url: LINUX_IMAGE.biosUrl },
        vga_bios: { url: LINUX_IMAGE.vgaBiosUrl },
        ...(alpine
          ? {
              bzimage_initrd_from_filesystem: true,
              cmdline:
                'rw root=host9p rootfstype=9p ' +
                'rootflags=trans=virtio,version=9p2000.L,cache=loose ' +
                'console=tty0 console=ttyS0,115200 modules=virtio_pci tsc=reliable',
              filesystem: {
                baseurl: `${ALPINE_IMAGE.assetBaseUrl.replace(/\/$/, '')}/rootfs-flat`,
                basefs: `${ALPINE_IMAGE.assetBaseUrl.replace(/\/$/, '')}/fs-astraos.json`,
              },
            }
          : { cdrom: { url: LINUX_IMAGE.cdromUrl } }),
        ...(netDevice ? { net_device: netDevice } : {}),
        autostart: true,
      });
      emuRef.current = emu;
      emu.add_listener('serial0-output-byte', ((byte: number) => {
        setLog((prev) => appendSerialLog(prev, String.fromCharCode(byte)));
      }) as never);
      emu.add_listener('emulator-ready', (() => setState('running')) as never);
    } catch (err) {
      setState('error');
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function stop() {
    try { emuRef.current?.stop(); emuRef.current?.destroy?.(); } catch { /* already gone */ }
    emuRef.current = null;
    setState('stopped');
  }

  function send(text: string) {
    try {
      emuRef.current?.serial0_send(text);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const running = state === 'running' || state === 'booting' || state === 'loading-driver';
  const alpine = imageId === 'alpine-xfce';

  return (
    <div className="panel-scroll">
      <section className="panel linux-panel">
        <h2>AstraOS Linux <span className="sim-tag">real</span></h2>
        <p className="muted">
          {alpine ? ALPINE_IMAGE.label : LINUX_IMAGE.label} · {LINUX_TRANSLATOR_LABEL} ·
          guest RAM {alpine ? ALPINE_IMAGE.memoryMb : LINUX_IMAGE.memoryMb} MB
        </p>
        <p className="honest-note">{LINUX_XUBUNTU_NOTE}</p>
        <div className="field-row" role="radiogroup" aria-label="Linux image">
          <button
            className={imageId === 'buildroot' ? 'primary-button' : 'ghost-button'}
            type="button"
            disabled={running}
            onClick={() => setImageId('buildroot')}
          >
            Buildroot terminal (boots now)
          </button>
          <button
            className={imageId === 'alpine-xfce' ? 'primary-button' : 'ghost-button'}
            type="button"
            disabled={running}
            onClick={() => setImageId('alpine-xfce')}
          >
            {ALPINE_IMAGE.label}
          </button>
        </div>
        {alpine && (
          <>
            <p className="honest-note">
              {alpineHostingReady()
                ? `AstraOS-themed Xfce desktop with Browser (Epiphany, multi-tab) ` +
                  `and a graphical App Store (apk) inside the guest. First boot ` +
                  `lazily downloads the kernel, initramfs and touched files from ` +
                  `a ${formatMb(ALPINE_IMAGE.rootfsBytes)} rootfs; guest RAM ` +
                  `${ALPINE_IMAGE.memoryMb} MB. Mouse: click the guest screen ` +
                  `for pointer lock on desktop; touch drag on a phone is ` +
                  `clumsy. ` +
                  ALPINE_IMAGE.loginHint
                : ALPINE_HOSTING_NOTE}
            </p>
            <div className="field-row" role="radiogroup" aria-label="AstraOS Linux internet mode">
              <span className="muted">Internet:</span>
              {(Object.keys(LINUX_NET_MODE_LABELS) as LinuxNetMode[]).map((mode) => (
                <button
                  key={mode}
                  className={netMode === mode ? 'primary-button' : 'ghost-button'}
                  type="button"
                  disabled={running}
                  aria-checked={netMode === mode}
                  role="radio"
                  onClick={() => setNetMode(mode)}
                >
                  {LINUX_NET_MODE_LABELS[mode]}
                </button>
              ))}
            </div>
            <p className="honest-note">{LINUX_NET_MODE_NOTES[netMode]}</p>
          </>
        )}
        <p className="muted" role="status">{linuxStatusLine(state)}</p>
        {error && <p className="error-note">{error}</p>}
        <div className="field-row">
          {!running ? (
            <button
              className="primary-button"
              type="button"
              disabled={alpine && !alpineHostingReady()}
              onClick={() => void boot()}
            >
              {alpine
                ? alpineHostingReady()
                  ? 'Boot AstraOS Linux desktop'
                  : 'AstraOS Linux — hosting pending'
                : `Boot Linux (downloads ${formatMb(linuxDownloadBytes())})`}
            </button>
          ) : (
            <button className="ghost-button" type="button" onClick={stop}>
              Stop Linux
            </button>
          )}
          <span className="muted">{alpine ? ALPINE_IMAGE.loginHint : LINUX_LOGIN_HINT}</span>
        </div>
        <div ref={screenRef} className="linux-screen" aria-label="Linux guest screen">
          <div />
          <canvas />
        </div>
        <pre ref={logRef} className="linux-serial" aria-label="Linux serial terminal output">
          {log || 'Serial terminal output appears here after boot.'}
        </pre>
        <form
          className="field-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (state !== 'running') return;
            send(`${input}\n`);
            setInput('');
          }}
        >
          <input
            className="grow mono"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={state === 'running' ? 'root, then: uname -a' : 'Boot Linux first'}
            aria-label="Linux terminal input"
            disabled={state !== 'running'}
            autoCapitalize="none"
            autoCorrect="off"
          />
          <button className="primary-button" type="submit" disabled={state !== 'running'}>
            Send
          </button>
          <button
            className="ghost-button"
            type="button"
            disabled={state !== 'running'}
            onClick={() => send('\x03')}
          >
            Ctrl-C
          </button>
        </form>
        <p className="honest-note">{LINUX_NETWORK_NOTE}</p>
        <p className="muted">
          {alpine
            ? `On a phone: AstraOS Linux lazily downloads touched files from a ` +
              `${formatMb(ALPINE_IMAGE.rootfsBytes)} rootfs and uses about ` +
              `${ALPINE_IMAGE.memoryMb} MB guest RAM plus the translator, so ` +
              `first boot is slow. `
            : `On a phone: boot downloads ${formatMb(linuxDownloadBytes())} and ` +
              `uses about ${LINUX_IMAGE.memoryMb} MB guest RAM plus the ` +
              `translator. `}
          It runs until you stop it or close this window, and nothing is saved
          between boots yet.
        </p>
      </section>
    </div>
  );
}
