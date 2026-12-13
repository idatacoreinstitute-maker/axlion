import { useEffect, useRef, useState } from 'react';
import SnakeGame from './SnakeGame';
import {
  ALPINE_IMAGE,
  ASTRAOS_BOOT_PROGRESS_HINT,
  ASTRAOS_BOOT_STAGES,
  LINUX_IMAGE,
  LINUX_LOGIN_HINT,
  LINUX_NET_MODE_LABELS,
  LINUX_NET_MODE_NOTES,
  LINUX_XUBUNTU_NOTE,
  GUEST_SCREEN_DEFAULT,
  alpineHostingReady,
  appendSerialLog,
  bootStageIndex,
  bootStageLabel,
  containFit,
  guestScreenPixels,
  isGuiReady,
  isTerminalReady,
  formatMb,
  linuxDownloadBytes,
  linuxNetDevice,
  linuxStatusLine,
  registerLinuxCommandSender,
  validateLinuxConfig,
  type GuestScreenSize,
  type LinuxBootState,
  type LinuxImageId,
  type LinuxNetMode,
} from './linux';
import { ASTRAOS_IS_LINUX_LABEL } from './deeplink';

// AstraOS IS the real Linux desktop (Afraz 2026-12-13: "MAKE LINUX
// THE REAL OS NOT THE OS IN THE APP" + "Linux with win11 shell").
// The AstraOS sidebar button boots Alpine Linux fullscreen — no
// web OS shell, no window chrome. The Win11-feel taskbar/Start
// live INSIDE the guest (themed Xfce). Minimal overlay only:
// exit to chat, power, internet mode, serial keyboard toggle,
// status. Tapping AstraOS is the boot intent, so boot auto-starts;
// the boot screen states the download size / first-boot cost
// honestly. Axlion apps are desktop icons inside the guest that
// open ?app=<name> deep links in Epiphany (code gate applies).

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

export default function LinuxApp({
  onExit,
  hidden = false,
}: {
  onExit: () => void;
  hidden?: boolean;
}) {
  const [imageId, setImageId] = useState<LinuxImageId>('alpine-xfce');
  const [netMode, setNetMode] = useState<LinuxNetMode>('relay');
  const [state, setState] = useState<LinuxBootState>('off');
  const [error, setError] = useState('');
  const [log, setLog] = useState('');
  const [input, setInput] = useState('');
  const [showSerial, setShowSerial] = useState(false);
  // Boot logs hidden by default behind boot screen + Snake
  // (Afraz 2026-12-13). Desktop shows on GUI_READY serial marker
  // (Alpine) / login prompt (Buildroot), or manual Show desktop.
  const [desktopReady, setDesktopReady] = useState(false);
  const [manualShow, setManualShow] = useState(false);
  const [bootCount, setBootCount] = useState(0);
  // VGA scaling: guest resolution from v86 screen-set-size, stage
  // size from ResizeObserver; the screen container is sized to
  // the contain-fit box so it fills the viewport (letterboxed on
  // black) and v86 mouse-absolute mapping stays edge-exact.
  const [guestScreen, setGuestScreen] = useState<GuestScreenSize>(GUEST_SCREEN_DEFAULT);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const logRef = useRef<HTMLPreElement | null>(null);
  const emuRef = useRef<V86Emulator | null>(null);
  const bootedOnceRef = useRef(false);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setStageSize({ width: rect.width, height: rect.height });
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (imageId === 'alpine-xfce' ? isGuiReady(log) : isTerminalReady(log)) {
      setDesktopReady(true);
    }
  }, [log, imageId]);

  useEffect(() => () => {
    registerLinuxCommandSender(null);
    try { emuRef.current?.stop(); emuRef.current?.destroy?.(); } catch { /* already gone */ }
    emuRef.current = null;
  }, []);

  // Auto-boot on open: tapping AstraOS IS the boot intent.
  useEffect(() => {
    if (bootedOnceRef.current) return;
    bootedOnceRef.current = true;
    void boot('alpine-xfce', 'relay');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  async function boot(image: LinuxImageId = imageId, mode: LinuxNetMode = netMode) {
    const problems = validateLinuxConfig(LINUX_IMAGE);
    if (problems.length) {
      setState('error');
      setError(problems.join('; '));
      return;
    }
    setError('');
    setLog('');
    setDesktopReady(false);
    setManualShow(false);
    setShowSerial(false);
    setGuestScreen(GUEST_SCREEN_DEFAULT);
    setBootCount((c) => c + 1);
    setState('loading-driver');
    try {
      await loadDriver();
      setState('booting');
      const alpine = image === 'alpine-xfce';
      const netDevice = alpine ? linuxNetDevice(mode) : undefined;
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
                basefs: `${ALPINE_IMAGE.assetBaseUrl.replace(/\/$/, '')}/fs-astraos2.json`,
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
      // [width, height, bpp]; bpp 0 = text cols/rows. Drives the
      // contain-fit scaling of the screen container.
      emu.add_listener('screen-set-size', ((size: [number, number, number]) => {
        if (Array.isArray(size)) {
          setGuestScreen(guestScreenPixels(size[0], size[1], size[2]));
        }
      }) as never);
    } catch (err) {
      setState('error');
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function stop() {
    try { emuRef.current?.stop(); emuRef.current?.destroy?.(); } catch { /* already gone */ }
    emuRef.current = null;
    setDesktopReady(false);
    setManualShow(false);
    setShowSerial(false);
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
  const bootOverlay = running && !desktopReady && !manualShow;
  const stage = bootStageIndex(log);
  const fit = containFit(
    stageSize.width,
    stageSize.height,
    guestScreen.width,
    guestScreen.height,
  );

  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void rootRef.current?.requestFullscreen();
    } catch { /* fullscreen unsupported (e.g. iPhone Safari) */ }
  }

  return (
    <div
      ref={rootRef}
      className={`astraos-linux-fullscreen${hidden ? ' astraos-hidden' : ''}`}
      aria-label="AstraOS — real Linux desktop"
    >
      <div className="astraos-overlay" role="toolbar" aria-label="AstraOS controls">
        <button type="button" className="astraos-overlay-btn" onClick={onExit}>
          ← Chat
        </button>
        <span className="astraos-overlay-title">✦ AstraOS</span>
        <span className="astraos-overlay-status" role="status">
          {bootOverlay ? bootStageLabel(log) : linuxStatusLine(state)}
        </span>
        <label className="astraos-overlay-net">
          Internet
          <select
            value={netMode}
            disabled={running || !alpine}
            aria-label="AstraOS internet mode"
            onChange={(e) => setNetMode(e.target.value as LinuxNetMode)}
          >
            {(Object.keys(LINUX_NET_MODE_LABELS) as LinuxNetMode[]).map((mode) => (
              <option key={mode} value={mode}>{LINUX_NET_MODE_LABELS[mode]}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="astraos-overlay-btn"
          aria-pressed={showSerial}
          onClick={() => setShowSerial((s) => !s)}
        >
          ⌨ Terminal
        </button>
        <button
          type="button"
          className="astraos-overlay-btn"
          onClick={toggleFullscreen}
        >
          ⛶ Fullscreen
        </button>
        {running ? (
          <button type="button" className="astraos-overlay-btn" onClick={stop}>
            ⏻ Power off
          </button>
        ) : (
          <button
            type="button"
            className="astraos-overlay-btn"
            disabled={alpine && !alpineHostingReady()}
            onClick={() => void boot()}
          >
            ⏻ Boot
          </button>
        )}
      </div>

      <div ref={stageRef} className="astraos-linux-stage">
        <div
          ref={screenRef}
          className={`linux-screen astraos-linux-screen${guestScreen.graphical ? ' guest-graphical' : ' guest-text'}`}
          aria-label="AstraOS Linux guest screen"
          style={
            fit.width > 0
              ? {
                  width: `${fit.width}px`,
                  height: `${fit.height}px`,
                  ['--guest-w' as string]: `${fit.width}px`,
                  ['--guest-h' as string]: `${fit.height}px`,
                }
              : undefined
          }
        >
          <div />
          <canvas />
        </div>
      </div>

      {bootOverlay && (
        <div className="astraos-loading-screen" role="status" aria-label="AstraOS loading">
          <div className="astraos-loading-card">
            <h2>✦ AstraOS</h2>
            <div className="astraos-boot-spinner" aria-hidden="true" />
            <p className="astraos-boot-stage">{bootStageLabel(log)}</p>
            <div
              className="astraos-boot-progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={ASTRAOS_BOOT_STAGES.length - 1}
              aria-valuenow={stage}
              aria-label="Boot stage"
            >
              <div style={{ width: `${(stage / (ASTRAOS_BOOT_STAGES.length - 1)) * 100}%` }} />
            </div>
            <p className="muted small">
              {alpine
                ? `First boot is slow (lazy ${formatMb(ALPINE_IMAGE.rootfsBytes)} rootfs). Play Snake while it loads.`
                : 'Play Snake while it loads.'}
            </p>
            <SnakeGame key={bootCount} active={bootOverlay && !hidden} />
            <p className="astraos-boot-hint">{ASTRAOS_BOOT_PROGRESS_HINT}</p>
            <div className="field-row">
              <button
                type="button"
                className="primary-button"
                aria-pressed={showSerial}
                onClick={() => setShowSerial((v) => !v)}
              >
                ⌨ Terminal
              </button>
              <button type="button" className="ghost-button" onClick={() => setManualShow(true)}>
                Show desktop
              </button>
            </div>
          </div>
        </div>
      )}

      {!running && (
        <div className="astraos-boot-screen" role="status">
          <div className="astraos-boot-card">
            <h2>✦ AstraOS</h2>
            <p>{ASTRAOS_IS_LINUX_LABEL}</p>
            <p className="muted">
              {alpine
                ? `First boot lazily downloads touched files from a ` +
                  `${formatMb(ALPINE_IMAGE.rootfsBytes)} rootfs and uses about ` +
                  `${ALPINE_IMAGE.memoryMb} MB guest RAM, so first boot is slow. ` +
                  `Browser first launch reassembles WebKit. ${ALPINE_IMAGE.loginHint}.`
                : `Buildroot fallback downloads ${formatMb(linuxDownloadBytes())}, ` +
                  `${LINUX_IMAGE.memoryMb} MB guest RAM. ${LINUX_LOGIN_HINT}.`}
            </p>
            <p className="honest-note">{LINUX_NET_MODE_NOTES[netMode]}</p>
            <p className="honest-note">{LINUX_XUBUNTU_NOTE}</p>
            {error && <p className="error-note">{error}</p>}
            <div className="field-row">
              <button
                type="button"
                className="primary-button"
                disabled={alpine && !alpineHostingReady()}
                onClick={() => void boot()}
              >
                {state === 'error' ? 'Boot again' : 'Boot AstraOS'}
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => setImageId(alpine ? 'buildroot' : 'alpine-xfce')}
              >
                {alpine ? 'Use Buildroot terminal fallback' : 'Use AstraOS (Alpine desktop)'}
              </button>
              <button type="button" className="ghost-button" onClick={onExit}>
                Back to chat
              </button>
            </div>
            <p className="muted small">
              Nothing is saved between boots yet. Installed apps live
              in the guest until power off.
            </p>
          </div>
        </div>
      )}
      {running && error && <p className="error-note astraos-linux-error">{error}</p>}

      {showSerial && (
        <div className="astraos-serial-drawer">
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
              placeholder={state === 'running' ? 'root, then: uname -a' : 'Boot first'}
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
        </div>
      )}
    </div>
  );
}
