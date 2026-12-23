import { useEffect, useRef, useState } from 'react';
import SnakeGame from './SnakeGame';
import PrecomputedDesktop from './PrecomputedDesktop';
import VirtualSsdPanel from './VirtualSsdPanel';
import AstraBrowserHybrid from './AstraBrowserHybrid';
import {
  ensureSsdSeed,
  extractSsdFromGuest,
  extractTinySsdFromGuest,
  injectSsdToGuest,
  injectTinySsdToGuest,
  type SsdEmulator,
} from './virtualSsd';
import { writeQuotaToVirtualSsd } from './quotaWriter';
import { QUOTA_COPY_COMMAND } from '../shared/quotaWriter.mjs';
import {
  cacheManifest,
  decodePrecomputedAssets,
  prefetchManifest,
  prefetchManifestIdle,
  readPrecomputed,
  reportPrefetchProgress,
  shouldShowPrecomputedFrame,
  subscribePrefetchProgress,
  writePrecomputed,
  type PrefetchProgress,
} from './precompute';
import {
  ALPINE_IMAGE,
  ASTRAOS_BLACK_WATCHDOG_MS,
  ASTRAOS_BLACK_WATCHDOG_NOTE,
  ASTRAOS_FAST_BOOT_NOTE,
  ASTRAOS_DISPLAY_MODES,
  ASTRAOS_FS_JSON_FILE,
  ASTRAOS_PIXEL_GATE_MS,
  ASTRAOS_SERIAL_FLUSH_MS,
  shouldFlushSerial,
  ASTRAOS_SNAPSHOT_CACHE,
  ASTRAOS_SNAPSHOT_PART_URLS,
  astraosCmdline,
  astraosWarmBlobUrls,
  type AstraOSDisplayMode,
  ASTRAOS_SW_URL,
  ASTRAOS_BOOT_PROGRESS_HINT,
  ASTRAOS_BOOT_STAGES,
  LINUX_IMAGE,
  TINY_IMAGE,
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
  frameHasPaint,
  guestScreenPixels,
  isGuiReady,
  isTerminalReady,
  formatMb,
  linuxDownloadBytes,
  linuxNetDevice,
  loadV86Driver,
  type V86Emulator,
  linuxStatusLine,
  emitLinuxSerial,
  registerLinuxCommandSender,
  validateLinuxConfig,
  type GuestScreenSize,
  type LinuxBootState,
  type LinuxImageId,
  type LinuxNetMode,
} from './linux';
import { callFunction } from './lib';
import { TERMINAL_FIXER_MODEL, TERMINAL_FIXER_MAX_STEPS, blockedFixerCommand, parseFixerReply, fixerPrompt } from './terminalFixer';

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

let swPromise: Promise<void> | null = null;
export function registerAstraOSServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return Promise.resolve();
  if (!swPromise) {
    swPromise = navigator.serviceWorker
      .register(ASTRAOS_SW_URL)
      .then(() => undefined)
      .catch(() => undefined); // cache is a speedup, never a blocker
  }
  return swPromise;
}

let preloadDone = false;
/** Intent preload (hover/focus/touch on AstraOS button): register
 * the blob-cache service worker and warm driver + fs json +
 * snapshot into cache. Chat-only users download nothing. */
export function preloadAstraOS(): void {
  if (preloadDone) return;
  preloadDone = true;
  void registerAstraOSServiceWorker();
  // Preconnect to the asset hosts so boot skips DNS/TLS setup.
  for (const href of [
    'https://rkltuinjsjfhrkdcxtrh.supabase.co',
    'https://cdn.jsdelivr.net',
  ]) {
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = href;
    document.head.appendChild(link);
  }
  void writePrecomputed('prefetch-manifest', prefetchManifest());
  const manifest = cacheManifest();
  void writePrecomputed('cache-manifest', manifest);
  void decodePrecomputedAssets();
  // Precompute everything: idle priority prefetch of the full
  // manifest (driver/wasm -> bios/fs -> snapshot -> warm blobs)
  // with real cache-completeness progress for the overlay.
  void prefetchManifestIdle(manifest, {
    isCached: async (url) => {
      if (!('caches' in window)) return false;
      return !!(await caches.match(url).catch(() => undefined));
    },
    onProgress: reportPrefetchProgress,
  });
  // WASM load (Afraz: "SUPER fast even on WASM"): v86 0.5.494
  // fetches v86.wasm (1,994,187 B; ~266 KB brotli on the wire
  // from jsDelivr) as a buffer and WebAssembly.instantiate()s it
  // — no streaming API / no precompiled-module option. Warming
  // compileStreaming on intent fills HTTP + browser code caches
  // so boot's instantiate skips download and most compile.
  try {
    void WebAssembly.compileStreaming(
      fetch(LINUX_IMAGE.wasmUrl, { credentials: 'omit' }),
    ).catch(() => undefined);
  } catch { /* older browser: cache warm above still helps */ }
}

/** Fetch + gunzip the desktop snapshot, Cache Storage first.
 * Returns null on any failure (caller cold-boots). */
async function fetchSnapshot(): Promise<ArrayBuffer | null> {
  // Precomputed answer first: decompressed snapshot in IndexedDB
  // (version-keyed) skips download AND gunzip on repeat boots.
  const cachedState = await readPrecomputed<ArrayBuffer>('snapshot-state');
  if (cachedState && cachedState.byteLength > 1024 * 1024) return cachedState;
  try {
    if (typeof DecompressionStream === 'undefined') return null;
    // Two snapshot parts in parallel (host 50MB file limit),
    // Cache Storage first per part.
    const cache = 'caches' in window
      ? await caches.open(ASTRAOS_SNAPSHOT_CACHE).catch(() => null)
      : null;
    const parts = await Promise.all(ASTRAOS_SNAPSHOT_PART_URLS.map(async (url) => {
      const hit = cache ? await cache.match(url).catch(() => undefined) : undefined;
      if (hit) return hit.arrayBuffer();
      const fetched = await fetch(url, { credentials: 'omit' });
      if (!fetched.ok) throw new Error(`snapshot part ${fetched.status}`);
      // Non-blocking: awaiting cache.put of a 27MB part delayed
      // handing the bytes to gunzip. Cache write races behind.
      if (cache) void cache.put(url, fetched.clone()).catch(() => undefined);
      return fetched.arrayBuffer();
    }));
    const gz = new Blob(parts);
    const stream = gz.stream().pipeThrough(new DecompressionStream('gzip'));
    const state = await new Response(stream).arrayBuffer();
    // Store the decompressed answer for next boot, but AFTER
    // boot: structured-cloning ~153MB into IndexedDB during
    // emulator start steals CPU/IO from first paint. Idle-time
    // write; quota-safe (never throws, failure just re-gunzips).
    const storeSnapshot = () => { void writePrecomputed('snapshot-state', state); };
    const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
      .requestIdleCallback;
    if (ric) ric(storeSnapshot, { timeout: 15000 });
    else setTimeout(storeSnapshot, 5000);
    return state;
  } catch {
    return null;
  }
}

/** fs metadata from IndexedDB as a blob URL v86 can fetch, so
 * repeat boots skip the fs json network fetch too. Falls back to
 * the hosted URL on any failure. */
async function resolveBaseFsUrl(hostedUrl: string): Promise<string> {
  try {
    let text = await readPrecomputed<string>('fs-json');
    if (!text) {
      const res = await fetch(hostedUrl, { credentials: 'omit' });
      if (!res.ok) return hostedUrl;
      text = await res.text();
      void writePrecomputed('fs-json', text);
    }
    JSON.parse(text); // never hand v86 a corrupt fs
    return URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  } catch {
    return hostedUrl;
  }
}

export default function LinuxApp({
  onExit,
  hidden = false,
}: {
  onExit: () => void;
  hidden?: boolean;
}) {
  const [imageId, setImageId] = useState<LinuxImageId>('tiny-astraos');
  const [netMode, setNetMode] = useState<LinuxNetMode>('fetch');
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
  const [fastBoot, setFastBoot] = useState(true);
  const [displayMode, setDisplayMode] = useState<AstraOSDisplayMode>(() => {
    try {
      return localStorage.getItem('axlion-astraos-display') === 'quality'
        ? 'quality' : 'speed';
    } catch { return 'speed'; }
  });
  const [snapshotMode, setSnapshotMode] = useState(false);
  const [blackWatchdog, setBlackWatchdog] = useState(false);
  const [showSnake, setShowSnake] = useState(false);
  const [showSsd, setShowSsd] = useState(false);
  const [ssdNote, setSsdNote] = useState('');
  const ssdInjectedBootRef = useRef(0);
  const [hybridBrowser, setHybridBrowser] = useState(false);
  const browserMarkerRef = useRef(0);
  const [cacheProgress, setCacheProgress] = useState<PrefetchProgress | null>(null);
  useEffect(() => subscribePrefetchProgress(setCacheProgress), []);
  const [fixerBusy, setFixerBusy] = useState(false);
  const [fixerNote, setFixerNote] = useState('');
  const [fixerCmd, setFixerCmd] = useState<string | null>(null);
  const fixerHistoryRef = useRef<string[]>([]);
  const markerAtRef = useRef(0);
  // VGA scaling: guest resolution from v86 screen-set-size, stage
  // size from ResizeObserver; the screen container is sized to
  // the contain-fit box so it fills the viewport (letterboxed on
  // black) and v86 mouse-absolute mapping stays edge-exact.
  const [guestScreen, setGuestScreen] = useState<GuestScreenSize>(GUEST_SCREEN_DEFAULT);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const hostCursorRef = useRef<HTMLDivElement | null>(null);
  const clickProofRef = useRef<HTMLDivElement | null>(null);
  const stageRectRef = useRef<{ left: number; top: number } | null>(null);
  const logRef = useRef<HTMLPreElement | null>(null);
  const emuRef = useRef<V86Emulator | null>(null);
  const bootedOnceRef = useRef(false);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  // Glued host cursor: native pointermove, cached stage rect
  // (refreshed on enter/resize/scroll/fullscreen), transform only.
  // No React re-render, no getBoundingClientRect per move, tip =
  // hotspot. Guest draws no cursor (astra_host_cursor=1) and the
  // vmmouse absolute pointer lands clicks under this exact tip.
  useEffect(() => {
    const stage = stageRef.current;
    const el = hostCursorRef.current;
    if (!stage || !el) return;
    const refresh = () => {
      const r = stage.getBoundingClientRect();
      stageRectRef.current = { left: r.left, top: r.top };
    };
    const buttons = [false, false, false];
    let activePointer: number | null = null; // one finger only
    let lastAbsAt = 0;
    let pendingAbs: PointerEvent | null = null;
    let absTimer: ReturnType<typeof setTimeout> | null = null;
    const move = (e: PointerEvent) => {
      if (!stageRectRef.current) refresh();
      const r = stageRectRef.current!;
      el.style.transform =
        `translate3d(${e.clientX - r.left - 1}px,${e.clientY - r.top - 1}px,0)`;
      el.style.opacity = '1';
      // Throttle absolute to ~30Hz, coalescing to latest: unthrottled
      // pointermove (plus v86 adapter) flooded the guest evdev queue
      // and BTN_LEFT got dropped — chip showed coords, no app opened.
      const now = performance.now();
      // ~60Hz while drawing (button held) so one-finger strokes stay
      // smooth/continuous; ~30Hz hover. Guest coalesces position and
      // never drops BTN_LEFT, so this cannot flood clicks away.
      const gap = buttons.some(Boolean) ? 16 : 33;
      if (now - lastAbsAt >= gap) { lastAbsAt = now; sendAbsolute(e); }
      else {
        pendingAbs = e;
        if (!absTimer) absTimer = setTimeout(() => {
          absTimer = null; lastAbsAt = performance.now();
          if (pendingAbs) { sendAbsolute(pendingAbs); pendingAbs = null; }
        }, gap);
      }
    };
    // Own pointer layer (v86 mouse adapter DISABLED): its
    // target-ancestry check silently drops clicks when any
    // overlay/sibling is the event target, and its mousedown
    // sends NO position — clicks land at the last mousemove.
    // Here every down/up first sends mouse-absolute from a
    // FRESH screen rect, then mouse-click, so the guest click
    // is always under the glued host tip.
    // Click rescue (device dock clicks still dead 2026-12-19):
    // listeners live on WINDOW in capture phase, not the stage,
    // so no overlay/sibling/z-index layer can eat a dock click
    // before it reaches us. A click counts when the point is
    // inside the guest screen rect, whatever element is on top
    // (except real host controls: buttons/selects/inputs).
    // v86's own mouse adapter stays DISABLED (disable_mouse:true):
    // this host layer is the one proven pointer path. Do not
    // re-enable the second path.
    const screenRect = () => screenRef.current?.getBoundingClientRect() ?? null;
    const insideGuest = (e: PointerEvent) => {
      const r = screenRect();
      return !!r && r.width > 1 && r.height > 1 &&
        e.clientX >= r.left && e.clientX < r.left + r.width &&
        e.clientY >= r.top && e.clientY < r.top + r.height;
    };
    const hostControl = (e: PointerEvent) =>
      !!(e.target as Element | null)?.closest?.('button,select,input,textarea,a,[role="toolbar"]');
    const sendAbsolute = (e: PointerEvent) => {
      const emu = emuRef.current as { bus?: { send: (n: string, d: unknown) => void } } | null;
      const r = screenRect();
      if (!emu?.bus || !r || r.width < 1 || r.height < 1) return null;
      emu.bus.send('mouse-absolute', [
        e.clientX - r.left, e.clientY - r.top, r.width, r.height,
      ]);
      return r;
    };
    let proofTimer: ReturnType<typeof setTimeout> | null = null;
    const showProof = (e: PointerEvent, r: DOMRect) => {
      const proof = clickProofRef.current;
      const stageR = stage.getBoundingClientRect();
      if (!proof) return;
      const gx = Math.round(((e.clientX - r.left) / r.width) * 1280);
      const gy = Math.round(((e.clientY - r.top) / r.height) * 720);
      proof.textContent = `click → guest ${gx},${gy}`;
      proof.style.transform =
        `translate3d(${e.clientX - stageR.left + 14}px,${e.clientY - stageR.top + 16}px,0)`;
      proof.style.opacity = '1';
      if (proofTimer) clearTimeout(proofTimer);
      proofTimer = setTimeout(() => { proof.style.opacity = '0'; }, 1400);
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button > 2) return; // back/forward: no fake click
      if (!insideGuest(e) || hostControl(e)) return;
      // One finger draws: a second touch must not hijack the stroke
      // (its down/up would stamp dots and release the guest button).
      if (e.pointerType !== 'mouse') {
        if (activePointer !== null && activePointer !== e.pointerId) return;
        activePointer = e.pointerId;
      }
      if (absTimer) { clearTimeout(absTimer); absTimer = null; }
      pendingAbs = null; lastAbsAt = performance.now();
      const r = sendAbsolute(e);
      const emu = emuRef.current as { bus?: { send: (n: string, d: unknown) => void } } | null;
      if (e.pointerType === 'mouse' && inHostField()) (document.activeElement as HTMLElement)?.blur?.();
      // Force a fresh down-edge every time: if a previous up was
      // missed (blur/outside/cancel), guest+host button state can
      // stick held and every later click is silently ignored.
      emu?.bus?.send('mouse-click', [false, false, false]);
      buttons[0] = buttons[1] = buttons[2] = false;
      if (e.button >= 0 && e.button <= 2) buttons[e.button] = true;
      emu?.bus?.send('mouse-click', [...buttons]);
      if (r) showProof(e, r);
    };
    const up = (e: PointerEvent) => {
      // Ignore stray ups (host UI / hidden AstraOS): only an up that
      // ends a guest press, or lands inside the guest, may move the
      // guest pointer. Unconditional ups teleported it on chat clicks.
      if (!buttons.some(Boolean) && !insideGuest(e)) return;
      if (e.pointerType !== 'mouse' && activePointer !== null && e.pointerId !== activePointer) return;
      if (e.pointerId === activePointer) activePointer = null;
      if (absTimer) { clearTimeout(absTimer); absTimer = null; }
      pendingAbs = null;
      sendAbsolute(e); // always send up, even if host thinks none held: un-sticks guest
      const emu = emuRef.current as { bus?: { send: (n: string, d: unknown) => void } } | null;
      if (e.button >= 0 && e.button <= 2) buttons[e.button] = false;
      emu?.bus?.send('mouse-click', [...buttons]);
    };
    const cancel = (_e: PointerEvent) => { buttons[0]=buttons[1]=buttons[2]=false; activePointer=null; if(absTimer){clearTimeout(absTimer);absTimer=null;} pendingAbs=null; (emuRef.current as {bus?:{send:(n:string,d:unknown)=>void}}|null)?.bus?.send('mouse-click',[false,false,false]); };
    const blur = () => { buttons[0] = buttons[1] = buttons[2] = false; activePointer = null;
      (emuRef.current as { bus?: { send: (n: string, d: unknown) => void } } | null)?.bus?.send('mouse-click', [false, false, false]); };

    // Paste into guest text fields (URL / wallpaper / omnibox):
    // Ctrl/Cmd+V must paste, never type vvvvv. Read host clipboard
    // and replay as PS/2 scancodes in small chunks (guest key queue
    // is 256/batch). Guest also ignores Ctrl+letter typing.
    const SCAN: Record<string, [number, boolean]> = {};
    '1234567890'.split('').forEach((c, i) => { SCAN[c] = [0x02 + i, false]; });
    '!@#$%^&*()'.split('').forEach((c, i) => { SCAN[c] = [0x02 + i, true]; });
    'qwertyuiop'.split('').forEach((c, i) => { SCAN[c] = [0x10 + i, false]; SCAN[c.toUpperCase()] = [0x10 + i, true]; });
    'asdfghjkl'.split('').forEach((c, i) => { SCAN[c] = [0x1e + i, false]; SCAN[c.toUpperCase()] = [0x1e + i, true]; });
    'zxcvbnm'.split('').forEach((c, i) => { SCAN[c] = [0x2c + i, false]; SCAN[c.toUpperCase()] = [0x2c + i, true]; });
    Object.assign(SCAN, {
      '-': [0x0c, false], '_': [0x0c, true], '=': [0x0d, false], '+': [0x0d, true],
      '[': [0x1a, false], '{': [0x1a, true], ']': [0x1b, false], '}': [0x1b, true],
      ';': [0x27, false], ':': [0x27, true], "'": [0x28, false], '"': [0x28, true],
      '`': [0x29, false], '~': [0x29, true], '\\': [0x2b, false], '|': [0x2b, true],
      ',': [0x33, false], '<': [0x33, true], '.': [0x34, false], '>': [0x34, true],
      '/': [0x35, false], '?': [0x35, true], ' ': [0x39, false],
      '\n': [0x1c, false], '\t': [0x0f, false],
    } as Record<string, [number, boolean]>);
    let pasteTimers: ReturnType<typeof setTimeout>[] = [];
    const sendPaste = (text: string) => {
      const emu = emuRef.current as { bus?: { send: (n: string, d: unknown) => void } } | null;
      if (!emu?.bus || !text) return;
      const codes: number[] = [];
      for (const ch of text.slice(0, 500)) {
        const m = SCAN[ch]; if (!m) continue;
        if (m[1]) codes.push(0x2a);
        codes.push(m[0], m[0] | 0x80);
        if (m[1]) codes.push(0xaa);
      }
      // 24 scancodes per 30ms: fast, never floods guest key queue
      for (let i = 0; i < codes.length; i += 24) {
        const chunk = codes.slice(i, i + 24);
        pasteTimers.push(setTimeout(() => {
          for (const code of chunk) emu.bus?.send('keyboard-code', code);
        }, (i / 24) * 30));
      }
    };
    const inHostField = () => {
      const a = document.activeElement as HTMLElement | null;
      return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
    };
    const onPasteKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'v') return;
      if (inHostField()) return; // chat composer etc keeps its paste
      e.preventDefault(); e.stopPropagation();
      navigator.clipboard?.readText?.().then(sendPaste).catch(() => undefined);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (inHostField()) return;
      const text = e.clipboardData?.getData('text');
      if (text) { e.preventDefault(); sendPaste(text); }
    };
    const noContext = (e: Event) => e.preventDefault();
    const leave = () => { el.style.opacity = '0'; };
    refresh();
    stage.addEventListener('pointermove', move, { passive: true });
    // Capture on window: fires before any overlay can swallow it.
    window.addEventListener('pointerdown', down, { passive: true, capture: true });
    window.addEventListener('pointerup', up, { passive: true, capture: true });
    window.addEventListener('pointercancel', cancel, { passive: true, capture: true });
    window.addEventListener('blur', blur);
    window.addEventListener('keydown', onPasteKey, { capture: true });
    window.addEventListener('paste', onPaste, { capture: true });
    stage.addEventListener('contextmenu', noContext);
    stage.addEventListener('pointerenter', refresh, { passive: true });
    stage.addEventListener('pointerleave', leave, { passive: true });
    window.addEventListener('resize', refresh);
    window.addEventListener('scroll', refresh, true);
    document.addEventListener('fullscreenchange', refresh);
    return () => {
      if (absTimer) clearTimeout(absTimer);
      if (proofTimer) clearTimeout(proofTimer);
      pendingAbs = null;
      (emuRef.current as {bus?:{send:(n:string,d:unknown)=>void}}|null)?.bus?.send('mouse-click',[false,false,false]);
      stage.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', down, { capture: true });
      window.removeEventListener('pointerup', up, { capture: true });
      window.removeEventListener('pointercancel', cancel, { capture: true });
      window.removeEventListener('blur', blur);
      window.removeEventListener('keydown', onPasteKey, { capture: true });
      window.removeEventListener('paste', onPaste, { capture: true });
      pasteTimers.forEach(clearTimeout); pasteTimers = [];
      stage.removeEventListener('contextmenu', noContext);
      stage.removeEventListener('pointerenter', refresh);
      stage.removeEventListener('pointerleave', leave);
      window.removeEventListener('resize', refresh);
      window.removeEventListener('scroll', refresh, true);
      document.removeEventListener('fullscreenchange', refresh);
    };
  }, [hidden]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const r = stage.getBoundingClientRect();
      setStageSize({ width: r.width, height: r.height });
    };
    measure();
    window.addEventListener('resize', measure);
    document.addEventListener('fullscreenchange', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null
      : new ResizeObserver(measure);
    observer?.observe(stage);
    return () => {
      window.removeEventListener('resize', measure);
      document.removeEventListener('fullscreenchange', measure);
      observer?.disconnect();
    };
  }, [hidden]);

  // Fit aspect from the real canvas pixels, not only the
  // screen-set-size event (missed/mismatched event = wrong box,
  // small guest + black bars). 1s check, no-op when unchanged.
  useEffect(() => {
    if (state !== 'running' || desktopReady) return; // no polling competing with guest once desktop is up
    const timer = setInterval(() => {
      const canvas = screenRef.current?.querySelector('canvas');
      if (canvas && canvas.width > 64 && canvas.height > 64) {
        setGuestScreen((prev) =>
          prev.width === canvas.width && prev.height === canvas.height && prev.graphical
            ? prev
            : { width: canvas.width, height: canvas.height, graphical: true });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [state, desktopReady]);

  // Black-void fix: GUI_READY marker alone must NOT hide the
  // overlay (old guest printed it on a 4s timer before paint).
  // Alpine desktop shows only when VGA is graphical AND canvas
  // pixels are actually painted. Buildroot: login prompt.
  useEffect(() => {
    if (imageId === 'buildroot' && isTerminalReady(log)) {
      setDesktopReady(true);
    }
    if (imageId !== 'buildroot' && isGuiReady(log) && !markerAtRef.current) {
      markerAtRef.current = Date.now();
    }
  }, [log, imageId]);

  useEffect(() => {
    if (desktopReady || state !== 'running') return;
    const timer = setInterval(() => {
      const marker = markerAtRef.current > 0 || snapshotMode;
      if (marker && guestScreen.graphical) {
        const canvas = screenRef.current?.querySelector('canvas');
        try {
          // No willReadFrequently: that forces CPU-backed canvas and
          // kills GPU-accelerated presentation/scaling of the guest
          // screen. The 96x54 readback below is brief and stops
          // once the desktop paints.
          const ctx = canvas?.getContext('2d');
          if (canvas && ctx && canvas.width > 0 && canvas.height > 0) {
            const w = Math.min(canvas.width, 96);
            const h = Math.min(canvas.height, 54);
            const data = ctx.getImageData(0, 0, w, h).data;
            if (frameHasPaint(data)) {
              setDesktopReady(true);
              setBlackWatchdog(false);
              return;
            }
          }
        } catch { /* canvas not readable yet */ }
      }
      // Overlay must never eat clicks forever: Tiny prints its
      // marker only after painting, so 6s after the marker the
      // desktop is shown even if canvas readback fails on-device.
      if (markerAtRef.current && Date.now() - markerAtRef.current > 6000) {
        setDesktopReady(true);
        setBlackWatchdog(false);
        return;
      }
      if (
        markerAtRef.current &&
        Date.now() - markerAtRef.current > ASTRAOS_BLACK_WATCHDOG_MS
      ) {
        setBlackWatchdog(true);
      }
    }, ASTRAOS_PIXEL_GATE_MS);
    return () => clearInterval(timer);
  }, [desktopReady, state, guestScreen.graphical, snapshotMode]);

  // Overlay hard-lift: if desktop detection ever misses on a
  // device, the loading screen must not eat clicks forever.
  useEffect(() => {
    if (state !== 'running' || desktopReady) return;
    const timer = setTimeout(() => setDesktopReady(true), 12000);
    return () => clearTimeout(timer);
  }, [state, desktopReady]);

  // Warm critical app blobs into SW cache once desktop paints,
  // idle + sequential so it never competes with interaction.
  useEffect(() => {
    if (!desktopReady || imageId !== 'alpine-xfce') return; // Tiny: no Alpine warm downloads competing with guest
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        for (const url of astraosWarmBlobUrls()) {
          if (cancelled) return;
          try { await fetch(url, { credentials: 'omit' }); } catch { /* warm only */ }
        }
      })();
    }, 3000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [desktopReady, imageId]);

  // Virtual SSD: inject IndexedDB files into guest ~/ssd once
  // per boot when the desktop paints, so AstraOS pickers/save
  // dialogs work on the SSD. Failure is labelled, never faked.
  useEffect(() => {
    if (!desktopReady) return;
    if (ssdInjectedBootRef.current === bootCount) return;
    ssdInjectedBootRef.current = bootCount;
    void (async () => {
      try {
        // Fresh quota.txt before inject (shares the after-unlock
        // fetch; best-effort, stale file still injects on failure).
        await writeQuotaToVirtualSsd();
        await ensureSsdSeed();
        const emu = emuRef.current as SsdEmulator | null;
        if (!emu) return;
        const result = imageId === 'tiny-astraos'
          ? await injectTinySsdToGuest(emu)
          : await injectSsdToGuest(emu);
        if (imageId !== 'tiny-astraos') {
          try { emu.serial0_send(`${QUOTA_COPY_COMMAND}\n`); } catch { /* labelled by missing file */ }
        }
        setSsdNote(result.errors.length
          ? `${result.note} ${result.errors[0]}`
          : result.note);
      } catch (e) {
        setSsdNote(`SSD inject failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    })();
  }, [desktopReady, imageId, bootCount]);

  // SSD auto-sync every 30s + guest Browser opens host-rendered
  // hybrid overlay (serial marker from guest open_browser).
  useEffect(() => {
    if (!desktopReady || state !== 'running') return;
    const timer = setInterval(() => {
      const emu = emuRef.current as SsdEmulator | null;
      if (!emu) return;
      void extractTinySsdFromGuest(emu)
        .then((r) => { if (r.ok) setSsdNote(r.note); })
        .catch(() => { /* next tick retries; stored SSD untouched */ });
    }, 30000);
    return () => clearInterval(timer);
  }, [desktopReady, state, bootCount]);

  useEffect(() => {
    const count = (log.match(/ASTRA_BROWSER_OPEN/g) || []).length;
    if (count > browserMarkerRef.current) {
      browserMarkerRef.current = count;
      setHybridBrowser(true);
    }
  }, [log]);

  useEffect(() => () => {
    registerLinuxCommandSender(null);
    try { emuRef.current?.stop(); emuRef.current?.destroy?.(); } catch { /* already gone */ }
    emuRef.current = null;
  }, []);

  // Auto-boot on open: tapping AstraOS IS the boot intent.
  useEffect(() => {
    if (bootedOnceRef.current) return;
    bootedOnceRef.current = true;
    void boot('tiny-astraos', 'fetch', displayMode);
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

  async function askFixer() {
    if (fixerBusy || fixerHistoryRef.current.length >= TERMINAL_FIXER_MAX_STEPS) return;
    setFixerBusy(true); setFixerCmd(null);
    try {
      const data = await callFunction<{ message?: { content?: string }; text?: string; error?: string }>('chat', {
        body: { mode: 'neois', callType: 'worker', model: TERMINAL_FIXER_MODEL,
          prompt: fixerPrompt('', log, fixerHistoryRef.current) },
      });
      const reply = parseFixerReply(data.message?.content ?? data.text ?? '');
      setFixerNote(reply.diagnosis || data.error || 'No diagnosis returned.');
      if (reply.command && !reply.done) {
        const blocked = blockedFixerCommand(reply.command);
        if (blocked) setFixerNote(`Blocked (${blocked}): ${reply.command}`);
        else setFixerCmd(reply.command);
      }
    } catch (e) {
      setFixerNote(e instanceof Error ? e.message : 'Fixer failed.');
    } finally { setFixerBusy(false); }
  }

  async function boot(image: LinuxImageId = imageId, mode: LinuxNetMode = netMode, display: AstraOSDisplayMode = displayMode) {
    const problems = validateLinuxConfig(LINUX_IMAGE);
    if (problems.length) {
      setState('error');
      setError(problems.join('; '));
      return;
    }
    setError('');
    setLog('');
    setDesktopReady(false);
    setHybridBrowser(false);
    setManualShow(false);
    setShowSerial(false);
    setGuestScreen(GUEST_SCREEN_DEFAULT);
    setBootCount((c) => c + 1);
    setState('loading-driver');
    setSnapshotMode(false);
    setBlackWatchdog(false);
    setShowSnake(false);
    markerAtRef.current = 0;
    try {
      void registerAstraOSServiceWorker();
      const alpine = false;
      const tiny = true; void image;
      const tinyBlob = async (url: string) => {
        const t = await (await fetch(url, { cache: 'no-cache' })).text();
        const bin = atob(t.replace(/\s/g, ''));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return URL.createObjectURL(new Blob([bytes]));
      };
      const [tinyKernel, tinyInitrd] = tiny
        ? await Promise.all([tinyBlob(TINY_IMAGE.kernelB64Url), tinyBlob(TINY_IMAGE.initrdB64Url)])
        : [null, null];
      const netDevice = (alpine || tiny) ? linuxNetDevice(mode) : undefined; // tiny Browser/App Store need guest net too
      const hostedFs = `${ALPINE_IMAGE.assetBaseUrl.replace(/\/$/, '')}/${ASTRAOS_FS_JSON_FILE}`;
      // Parallel: driver script, snapshot, and fs metadata fetch
      // at once instead of waterfalling (WASM load speed).
      // Fast boot snapshot only in Speed display; any snapshot
      // failure falls through to a normal cold boot below.
      // Warm wasm + BIOS in the same parallel wave: v86 fetches
      // them itself after construction, so without this they
      // waterfall AFTER the snapshot download. Consuming the
      // bodies populates SW/HTTP cache for v86's own fetch.
      const warm = (url: string) =>
        fetch(url, { credentials: 'omit' })
          .then((r) => r.arrayBuffer())
          .catch(() => undefined);
      const [snapshot, basefs] = await Promise.all([
        alpine && fastBoot && display === 'speed'
          ? fetchSnapshot()
          : Promise.resolve(null),
        alpine ? resolveBaseFsUrl(hostedFs) : Promise.resolve(hostedFs),
        loadV86Driver(),
        warm(LINUX_IMAGE.wasmUrl),
        warm(LINUX_IMAGE.biosUrl),
        warm(LINUX_IMAGE.vgaBiosUrl),
      ]).then(([snap, fs]) => [snap, fs] as const);
      if (snapshot) setSnapshotMode(true);
      setState('booting');
      const emu = new window.V86!({
        wasm_path: LINUX_IMAGE.wasmUrl,
        memory_size: (alpine ? ALPINE_IMAGE.memoryMb : tiny ? TINY_IMAGE.memoryMb : LINUX_IMAGE.memoryMb) * 1024 * 1024,
        vga_memory_size: LINUX_IMAGE.vgaMemoryMb * 1024 * 1024,
        screen_container: screenRef.current,
        bios: { url: LINUX_IMAGE.biosUrl },
        vga_bios: { url: LINUX_IMAGE.vgaBiosUrl },
        ...(alpine && snapshot
          ? {
              // Snapshot restore: guest already booted to desktop.
              // 9p filesystem still attaches for untouched files.
              initial_state: { buffer: snapshot },
              filesystem: {
                baseurl: `${ALPINE_IMAGE.assetBaseUrl.replace(/\/$/, '')}/rootfs-flat`,
                basefs,
              },
            }
          : alpine
          ? {
              bzimage_initrd_from_filesystem: true,
              cmdline: astraosCmdline(display),
              filesystem: {
                baseurl: `${ALPINE_IMAGE.assetBaseUrl.replace(/\/$/, '')}/rootfs-flat`,
                basefs,
              },
            }
          : tiny
          ? { bzimage: { url: tinyKernel }, initrd: { url: tinyInitrd }, cmdline: TINY_IMAGE.cmdline, filesystem: {} } // empty 9p = Virtual SSD at guest /root/ssd
          : { cdrom: { url: LINUX_IMAGE.cdromUrl } }),
        ...(netDevice ? { net_device: netDevice } : {}),
        autostart: true,
        // ONE pointer path only: our window-capture layer.
        // v86 adapter + own layer both sending absolute/click
        // flooded guest evdev and dropped BTN_LEFT on device.
        disable_mouse: true,
      });
      emuRef.current = emu;
      // Batched serial: v86 emits one byte at a time; React
      // state per byte re-rendered thousands of times during
      // boot, stealing main-thread CPU from the emulator.
      // Buffer + flush <= every 120ms (immediate on ready
      // markers). Arkon serial listeners get the same text,
      // chunked; marker parsing is chunk-safe.
      let serialBuffer = '';
      let lastFlush = Date.now();
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const flushSerial = () => {
        if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
        if (!serialBuffer) return;
        const chunk = serialBuffer;
        serialBuffer = '';
        lastFlush = Date.now();
        setLog((prev) => appendSerialLog(prev, chunk));
        emitLinuxSerial(chunk);
      };
      emu.add_listener('serial0-output-byte', ((byte: number) => {
        serialBuffer += String.fromCharCode(byte);
        if (shouldFlushSerial(serialBuffer, Date.now() - lastFlush)) {
          flushSerial();
        } else if (!flushTimer) {
          flushTimer = setTimeout(flushSerial, ASTRAOS_SERIAL_FLUSH_MS);
        }
      }) as never);
      emu.add_listener('emulator-ready', (() => {
        setState('running');
        if (snapshot) markerAtRef.current = Date.now(); // pixel gate hides overlay
      }) as never);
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

  async function stop() {
    // Sync guest ~/ssd back to IndexedDB before power off so
    // saved files persist. Bounded: a silent shell never hangs
    // power off, and the note says exactly what happened.
    const emu = emuRef.current as SsdEmulator | null;
    if (emu && state === 'running') {
      try {
        const result = imageId === 'tiny-astraos'
          ? await extractTinySsdFromGuest(emu)
          : await extractSsdFromGuest(emu, undefined, 5000);
        setSsdNote(result.note);
      } catch (e) {
        setSsdNote(`SSD sync before power off failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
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
        <span className="astraos-overlay-title"><img className="astraos-logo-inline" src="/astraos-logo.svg" alt="" aria-hidden="true" />AstraOS in Axlion (in your browser)</span>
        <span className="astraos-overlay-status" role="status">
          {bootOverlay ? bootStageLabel(log) : linuxStatusLine(state)}
        </span>
        <label className="astraos-overlay-net">
          Internet
          <select
            value={netMode}
            disabled={running}
            aria-label="AstraOS internet mode"
            onChange={(e) => setNetMode(e.target.value as LinuxNetMode)}
          >
            {(Object.keys(LINUX_NET_MODE_LABELS) as LinuxNetMode[]).map((mode) => (
              <option key={mode} value={mode}>{LINUX_NET_MODE_LABELS[mode]}</option>
            ))}
          </select>
        </label>
        <label className="astraos-overlay-net" title={ASTRAOS_DISPLAY_MODES[displayMode].note}>
          Display
          <select
            value={displayMode}
            disabled={running || !alpine}
            aria-label="AstraOS display mode (applies on next boot)"
            onChange={(e) => {
              const next = e.target.value as AstraOSDisplayMode;
              setDisplayMode(next);
              try { localStorage.setItem('axlion-astraos-display', next); } catch { /* private mode */ }
            }}
          >
            {(Object.keys(ASTRAOS_DISPLAY_MODES) as AstraOSDisplayMode[]).map((mode) => (
              <option key={mode} value={mode}>{ASTRAOS_DISPLAY_MODES[mode].label}</option>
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
          aria-pressed={showSsd}
          onClick={() => setShowSsd((s) => !s)}
        >
          💾 SSD
        </button>
        <button
          type="button"
          className="astraos-overlay-btn"
          onClick={toggleFullscreen}
        >
          ⛶ Fullscreen (Esc exits)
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
                  ['--guest-w' as string]: `${fit.width}px`,
                  ['--guest-h' as string]: `${fit.height}px`,
                  ['--fit-w' as string]: `${fit.width}px`,
                  ['--fit-h' as string]: `${fit.height}px`,
                }
              : undefined
          }
        >
          <div />
          <canvas />
        </div>
        <div ref={hostCursorRef} className="astraos-host-cursor" aria-hidden="true">
          <svg width="14" height="20" viewBox="0 0 22 30"><path d="M2 1 L2 24 L8 18.5 L11.5 27 L15 25.5 L11.5 17 L19 17 Z" fill="#fff" stroke="#111" strokeWidth="1.6" strokeLinejoin="round"/></svg>
        </div>
        <div ref={clickProofRef} className="astraos-click-proof" aria-hidden="true" />
        {hybridBrowser && fit.width > 0 && (
          <AstraBrowserHybrid
            rect={{
              left: (stageSize.width - fit.width) / 2 + (120 / 1280) * fit.width,
              top: (stageSize.height - fit.height) / 2 + (24 / 720) * fit.height,
              width: (1020 / 1280) * fit.width,
              height: (640 / 720) * fit.height,
            }}
            onClose={() => setHybridBrowser(false)}
          />
        )}
      </div>

      {bootOverlay && shouldShowPrecomputedFrame({ running, desktopReady, manualShow, alpine }) && (
        <>
          <PrecomputedDesktop
            stageLabel={blackWatchdog ? 'Desktop painting…' : snapshotMode ? 'Restoring desktop snapshot…' : bootStageLabel(log)}
            snakeOpen={showSnake}
            onToggleSnake={() => setShowSnake((v) => !v)}
            onTerminal={() => setShowSerial((v) => !v)}
            onShowDesktop={() => setManualShow(true)}
            cacheProgress={cacheProgress}
          />
          {showSnake && (
            <div className="astraos-snake-panel" role="status" aria-label="Snake while AstraOS loads">
              <p className="astraos-boot-stage">{blackWatchdog ? 'Desktop painting…' : snapshotMode ? 'Restoring desktop snapshot…' : bootStageLabel(log)}</p>
              {blackWatchdog && <p className="honest-note">{ASTRAOS_BLACK_WATCHDOG_NOTE}</p>}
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
                {`First boot is slow (lazy ${formatMb(ALPINE_IMAGE.rootfsBytes)} rootfs). Play Snake while it loads.`}
              </p>
              <SnakeGame key={bootCount} active={bootOverlay && showSnake && !hidden} />
              <p className="astraos-boot-hint">{ASTRAOS_BOOT_PROGRESS_HINT}</p>
            </div>
          )}
        </>
      )}

      {bootOverlay && !alpine && (
        <div className="astraos-loading-screen" role="status" aria-label="AstraOS loading">
          <div className="astraos-loading-card">
            <h2><img className="astraos-logo-inline" src="/astraos-logo.svg" alt="" aria-hidden="true" />AstraOS</h2>
            <div className="astraos-boot-spinner" aria-hidden="true" />
            <p className="astraos-boot-stage">{bootStageLabel(log)}</p>
            <SnakeGame key={bootCount} active={bootOverlay && !hidden} />
            <p className="astraos-boot-hint">{ASTRAOS_BOOT_PROGRESS_HINT}</p>
            <div className="field-row">
              <button type="button" className="primary-button" aria-pressed={showSerial} onClick={() => setShowSerial((v) => !v)}>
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
            <h2><img className="astraos-logo-inline" src="/astraos-logo.svg" alt="" aria-hidden="true" />AstraOS</h2>
            <p>Tiny AstraOS (2.6 MB) — the only AstraOS.</p>
            <p className="muted">
              {imageId === 'tiny-astraos'
                ? TINY_IMAGE.note
                : alpine
                ? `First boot lazily downloads touched files from a ` +
                  `${formatMb(ALPINE_IMAGE.rootfsBytes)} rootfs and uses about ` +
                  `${ALPINE_IMAGE.memoryMb} MB guest RAM, so first boot is slow. ` +
                  `Browser first launch reassembles WebKit. ${ALPINE_IMAGE.loginHint}.`
                : `Buildroot fallback downloads ${formatMb(linuxDownloadBytes())}, ` +
                  `${LINUX_IMAGE.memoryMb} MB guest RAM. ${LINUX_LOGIN_HINT}.`}
            </p>
            <p className="honest-note">{ASTRAOS_FAST_BOOT_NOTE}</p>
            <label className="field-row">
              <input
                type="checkbox"
                checked={fastBoot}
                onChange={(e) => setFastBoot(e.target.checked)}
              />
              Fast boot (desktop snapshot + cached files; Speed display only)
            </label>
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
              <button type="button" className="ghost-button" onClick={() => setImageId('tiny-astraos')}>
                Tiny AstraOS (2.6 MB)
              </button>
              <button type="button" className="ghost-button" onClick={onExit}>
                Back to chat
              </button>
            </div>
            <p className="muted small">
              Virtual SSD: files in /root/ssd, settings, art and
              installed-app list persist (IndexedDB, this device).
              Apps auto-reinstall next boot. RAM 1 GB.
            </p>
            {ssdNote && <p className="muted small" role="status">{ssdNote}</p>}
          </div>
        </div>
      )}
      {running && error && <p className="error-note astraos-linux-error">{error}</p>}

      {showSsd && (
        <VirtualSsdPanel
          guestRunning={state === 'running'}
          syncNote={ssdNote}
          onSyncFromGuest={async () => {
            const emu = emuRef.current as SsdEmulator | null;
            if (!emu) return;
            const result = await extractTinySsdFromGuest(emu);
            setSsdNote(result.errors.length
              ? `${result.note} ${result.errors[0]}` : result.note);
          }}
          onInjectToGuest={async () => {
            const emu = emuRef.current as SsdEmulator | null;
            if (!emu) return;
            await ensureSsdSeed();
            const result = await injectTinySsdToGuest(emu);
            setSsdNote(result.errors.length
              ? `${result.note} ${result.errors[0]}` : result.note);
          }}
        />
      )}

      {showSerial && (
        <div className="astraos-serial-drawer">
          <pre ref={logRef} className="linux-serial" aria-label="Linux serial terminal output">
            {log || 'Serial terminal output appears here after boot.'}
          </pre>
          <div className="field-row">
            <button type="button" className="ghost-button" disabled={fixerBusy || state !== 'running'} onClick={() => void askFixer()}>
              {fixerBusy ? 'Axlion Spark 3.1 thinking…' : '🤖 Fix with Axlion Spark 3.1'}
            </button>
            {fixerNote && <span className="muted small">{fixerNote}</span>}
          </div>
          {fixerCmd && (
            <div className="field-row">
              <code className="grow mono">{fixerCmd}</code>
              <button type="button" className="primary-button" onClick={() => {
                send(`${fixerCmd}\n`);
                fixerHistoryRef.current.push(fixerCmd);
                setFixerCmd(null);
                setTimeout(() => void askFixer(), 4000);
              }}>Run it</button>
              <button type="button" className="ghost-button" onClick={() => setFixerCmd(null)}>Skip</button>
            </div>
          )}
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
