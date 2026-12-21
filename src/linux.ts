// AstraOS IS real Linux (fullscreen; Win11 shell inside guest) (Afraz 2026-12-13): "lighter Linux. Xubuntu
// add a driver that translates the binaries for browser".
//
// Verdict with evidence: current Xubuntu is amd64-only (64-bit PC
// desktop/minimal ISOs, 3-5GB, >=1GB RAM) and both browser binary
// translators are 32-bit only — v86 ("64-bit kernels are not
// supported") and CheerpX ("only 32-bit x86 binaries are supported").
// So Xubuntu cannot boot in a browser tab today. The closest real
// thing that boots now: a 32-bit Linux image executed by v86, the
// x86-to-WebAssembly translator driver (BSD-2-Clause, machine code
// translated to wasm modules at runtime). CheerpX is faster but
// proprietary: free for personal/open-source use, licence required
// for commercial/business use and for self-hosting a build.
//
// Prototype image: the v86 project's Buildroot Linux ISO, verified
// headless in Node 2026-12-13: boots to "Welcome to Buildroot",
// root login (no password), kernel 2.6.34.14 i686, Buildroot
// 2013.08.1, BusyBox userland. Real Linux, honestly ancient and
// terminal-only. Phase 2 shipped: AstraOS Linux — a modern 32-bit
// Alpine 3.25 + AstraOS-themed Xfce image (built locally, hosted on
// Supabase Storage; see ALPINE_IMAGE below) with Epiphany browser
// and a graphical apk App Store inside the guest, plus guest
// internet via v86 net_device (public relay / fetch proxy / off).
// Buildroot stays the small offline terminal fallback. Tapping AstraOS
// boots it fullscreen.

export const LINUX_TRANSLATOR_LABEL =
  'x86 → WebAssembly translator driver (v86)';
export const LINUX_DISTRO_LABEL = 'Buildroot Linux (32-bit, terminal)';
export const LINUX_XUBUNTU_NOTE =
  'Not Xubuntu: current Xubuntu is 64-bit only, and browser x86 ' +
  'translators (v86, CheerpX) run 32-bit guests only, so Xubuntu ' +
  'cannot boot in a tab yet. This is real 32-bit Linux instead.';
// Guest internet (internet phase): v86 net_device, Alpine only —
// Buildroot stays offline. Two honest routes, neither is a speed
// promise:
//  - 'relay': public wsproxy relay over WebSocket. Full TCP inside
//    the guest, including HTTPS (Epiphany browsing, apk), but it is
//    a shared public demo relay: throttled, can be slow or down.
//  - 'fetch': v86's fetch backend through Axlion's own same-origin
//    /api/netproxy endpoint. HTTP only — apk over http works,
//    HTTPS sites do not via fetch. The endpoint is allowlist-only
//    (Alpine CDNs + example/neverssl test hosts), never an open
//    proxy; see netlify/functions/netproxy.mjs.
//  - 'off': no net_device at all; the guest has no network.
export type LinuxNetMode = 'relay' | 'fetch' | 'off';
export const LINUX_NET_RELAY_URL = 'wss://relay.widgetry.org/';
export const LINUX_NET_FETCH_RELAY_URL = 'fetch';
export const LINUX_NET_FETCH_CORS_PROXY = '/api/netproxy?url=';
export const LINUX_NET_MODE_LABELS: Record<LinuxNetMode, string> = {
  relay: 'Public relay (slow)',
  fetch: 'Fetch proxy (fast)',
  off: 'Off',
};
export const LINUX_NET_MODE_NOTES: Record<LinuxNetMode, string> = {
  relay:
    'Public relay: full guest internet including HTTPS through a ' +
    'shared public demo relay (relay.widgetry.org), throttled — ' +
    'expect slow, and it can be down. No speed is promised.',
  fetch:
    'Fetch proxy (fast, default): v86 internal DHCP/DNS + Axlion ' +
    '/api/netproxy allowlist (search, Example, Wikipedia, HN, apk). ' +
    'Guest speaks http; proxy fetches allowlisted https upstream. ' +
    'Arbitrary sites need Public relay, which can fail DHCP.',
  off: 'Off: no guest network. Browser and guest App Store installs cannot download.',
};

export interface LinuxNetDevice {
  type: 'virtio';
  relay_url: string;
  cors_proxy?: string;
  mtu?: number;
}

/** v86 net_device for a mode, or undefined when internet is off. */
export function linuxNetDevice(mode: LinuxNetMode): LinuxNetDevice | undefined {
  switch (mode) {
    case 'relay':
      return { type: 'virtio', relay_url: LINUX_NET_RELAY_URL };
    case 'fetch':
      return {
        type: 'virtio',
        relay_url: LINUX_NET_FETCH_RELAY_URL,
        cors_proxy: LINUX_NET_FETCH_CORS_PROXY,
      };
    case 'off':
      return undefined;
  }
}

export const LINUX_NETWORK_NOTE =
  'Internet in AstraOS Linux (Alpine only; Buildroot stays ' +
  'offline): Public relay is a shared public demo relay — full ' +
  'TCP including HTTPS, but throttled and can be slow or down; ' +
  'no speed is promised. Fetch proxy is HTTP only — apk over ' +
  'http works, HTTPS sites do not via fetch. Off means no guest ' +
  'network. Inside Alpine the store is apk (Flathub has no ' +
  '32-bit builds); flatpak commands are for real Fedora. Guest ' +
  'installs need an internet mode on. Nothing is faked.';
export const LINUX_LOGIN_HINT = 'Login: root (no password)';

// Alpine 3.25 + Xfce image (Afraz: "32 BIT BUT NEW AND WITH HEAD").
// Built locally 2026-12-13 in ~/workspace/axlion-linux-image (outside
// this repo; no image binaries committed): Alpine 3.25.0 x86,
// kernel 7.3.8-virt, Xfce desktop, 9p lazy rootfs. Hosting plan
// Hosting (Afraz 2026-12-13): Supabase Storage public bucket
// axlion-linux — Cloudflare R2 skipped (email verification
// blocked) and GitHub Pages skipped (connector cannot create
// repos or push binary blobs). Uploaded + live-verified
// 2026-12-13: fs.json + 4,881 rootfs-flat blobs, CORS open.
export const ALPINE_DISTRO_LABEL = 'AstraOS Linux (Alpine 3.25 + Xfce)';
export const ALPINE_PLANNED_ASSET_BASE_URL =
  'https://rkltuinjsjfhrkdcxtrh.supabase.co/storage/v1/object/public/axlion-linux';
export const ALPINE_ASSET_BASE_URL = ALPINE_PLANNED_ASSET_BASE_URL;
export const ALPINE_HOSTING_NOTE =
  'AstraOS Linux (Alpine 3.25, 32-bit) is hosted on Supabase ' +
  'Storage and boots from this page: AstraOS-themed Xfce desktop ' +
  'with Lite Browser (multi-tab reader, no JS; slim image) and a graphical App Store ' +
  '(apk) inside the guest. Buildroot below is the small ' +
  'terminal fallback.';
export const ALPINE_IMAGE = {
  label: ALPINE_DISTRO_LABEL,
  assetBaseUrl: ALPINE_ASSET_BASE_URL,
  memoryMb: 1024,
  vgaMemoryMb: 8,
  // Real measured sizes from the local build (2026-12-13).
  rootfsBytes: 530716333,
  fsJsonBytes: 689915,
  kernelBytes: 8700416,
  initramfsBytes: 1103612,
  loginHint: 'Desktop auto-logs in as axlion; serial terminal is root (no password)',
};

export const TINY_ASSET_VERSION = '20261219-msstore-ssd-browser-1gb';

export const TINY_IMAGE = {
  label: 'Tiny AstraOS (2.6 MB graphics OS, 32-bit)',
  note: 'Tiny AstraOS is the tiny graphics edition (own desktop + BNG, ~2.7 MB, 1 GB RAM). ' +
    'AstraOS Alpine is the full Alpine+Xfce desktop with App Store. App Store + Virtual SSD: files/settings/installed apps survive.',
  // Versioned URLs (2026-12-19 click/cache fix): unversioned
  // kernel/initrd let a device pair a NEW bundle (glued host
  // cursor) with a CACHED old kernel (no vmmouse) — clicks then
  // land where the guest thinks the mouse is, i.e. broken.
  // Bump TINY_ASSET_VERSION on every kernel/initrd change.
  kernelB64Url: `/astraos-tiny-bzimage.b64.txt?v=${TINY_ASSET_VERSION}`,
  initrdB64Url: `/astraos-tiny-initrd.b64.txt?v=${TINY_ASSET_VERSION}`,
  memoryMb: 1024, // Afraz overrode 500MB cap 2026-12-19; 1GB safe on 8GB T490 + v86 overhead
  cmdline: 'console=ttyS0 quiet loglevel=3 video=Virtual-1:1280x720 astra_host_cursor=1', // true 16:9 guest (verified headless v86: screen 1280x720x32, desktop up)
};
export type LinuxImageId = 'buildroot' | 'alpine-xfce' | 'tiny-astraos';
export function alpineHostingReady(baseUrl: string = ALPINE_ASSET_BASE_URL): boolean {
  try {
    return new URL(baseUrl).protocol === 'https:';
  } catch {
    return false;
  }
}

export interface LinuxImageConfig {
  label: string;
  libUrl: string;
  wasmUrl: string;
  biosUrl: string;
  vgaBiosUrl: string;
  cdromUrl: string;
  /** Verified byte sizes (HEAD/GitHub, 2026-12-13). */
  sizes: { lib: number; wasm: number; bios: number; vgaBios: number; cdrom: number };
  memoryMb: number;
  vgaMemoryMb: number;
}

export const LINUX_IMAGE: LinuxImageConfig = {
  label: LINUX_DISTRO_LABEL,
  libUrl: 'https://cdn.jsdelivr.net/npm/v86@0.5.494/build/libv86.js',
  wasmUrl: 'https://cdn.jsdelivr.net/npm/v86@0.5.494/build/v86.wasm',
  biosUrl: 'https://cdn.jsdelivr.net/gh/copy/v86@master/bios/seabios.bin',
  vgaBiosUrl: 'https://cdn.jsdelivr.net/gh/copy/v86@master/bios/vgabios.bin',
  cdromUrl: 'https://cdn.jsdelivr.net/gh/copy/images@master/linux.iso',
  sizes: { lib: 360207, wasm: 1994187, bios: 131072, vgaBios: 36352, cdrom: 5666816 },
  memoryMb: 64,
  vgaMemoryMb: 8,
};

/** Minimal v86 emulator surface Axlion uses (AstraOS + Arkon VMs). */
export interface V86Emulator {
  add_listener: (event: string, fn: (...args: never[]) => void) => void;
  serial0_send: (text: string) => void;
  stop: () => void;
  destroy?: () => void;
  restart?: () => void;
  save_state?: () => Promise<ArrayBuffer>;
}

declare global {
  interface Window {
    V86?: new (options: Record<string, unknown>) => V86Emulator;
  }
}

let v86DriverPromise: Promise<void> | null = null;
/** Load the pinned v86 driver script once (shared by all VMs). */
export function loadV86Driver(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('v86 driver needs a browser window'));
  }
  if (window.V86) return Promise.resolve();
  if (!v86DriverPromise) {
    v86DriverPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = LINUX_IMAGE.libUrl;
      script.onload = () =>
        window.V86 ? resolve() : reject(new Error('v86 driver loaded but V86 is missing'));
      script.onerror = () => {
        v86DriverPromise = null;
        reject(new Error(`Could not load the translator driver from ${LINUX_IMAGE.libUrl}`));
      };
      document.head.appendChild(script);
    });
  }
  return v86DriverPromise;
}

export function linuxDownloadBytes(config: LinuxImageConfig = LINUX_IMAGE): number {
  const s = config.sizes;
  return s.lib + s.wasm + s.bios + s.vgaBios + s.cdrom;
}

export function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Every runtime asset must be https on the pinned CDN host. */
export function validateLinuxConfig(config: LinuxImageConfig): string[] {
  const errors: string[] = [];
  const urls = [config.libUrl, config.wasmUrl, config.biosUrl, config.vgaBiosUrl, config.cdromUrl];
  for (const url of urls) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      errors.push(`Not a URL: ${url}`);
      continue;
    }
    if (parsed.protocol !== 'https:') errors.push(`Not https: ${url}`);
    if (parsed.hostname !== 'cdn.jsdelivr.net') errors.push(`Not the pinned CDN: ${url}`);
  }
  if (config.memoryMb < 32 || config.memoryMb > 512) {
    errors.push(`Guest RAM out of range: ${config.memoryMb} MB`);
  }
  if (linuxDownloadBytes(config) > 32 * 1024 * 1024) {
    errors.push('Download too large for a phone-friendly boot');
  }
  return errors;
}

export type LinuxBootState =
  | 'off' | 'loading-driver' | 'booting' | 'running' | 'stopped' | 'error';

export const LINUX_BOOT_TRANSITIONS: Record<LinuxBootState, LinuxBootState[]> = {
  off: ['loading-driver'],
  'loading-driver': ['booting', 'error', 'stopped'],
  booting: ['running', 'error', 'stopped'],
  running: ['stopped', 'error'],
  stopped: ['loading-driver'],
  error: ['loading-driver'],
};

export function canTransitionLinux(from: LinuxBootState, to: LinuxBootState): boolean {
  return LINUX_BOOT_TRANSITIONS[from].includes(to);
}

export function linuxStatusLine(state: LinuxBootState): string {
  switch (state) {
    case 'off': return 'Linux is off. Nothing downloads until you tap Boot.';
    case 'loading-driver': return 'Loading the x86 → WebAssembly translator driver…';
    case 'booting': return 'Booting real Linux in this tab…';
    case 'running': return 'Linux is running. Type in the terminal below.';
    case 'stopped': return 'Linux stopped. Boot again any time.';
    case 'error': return 'Linux hit an error — exact message below.';
  }
}

/** Strip terminal control noise for the serial log view, keep text. */
export function cleanSerialChunk(chunk: string): string {
  return chunk.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '');
}

// Command bus: other AstraOS apps (the App Store's "Install in
// Linux") can send a command line to the guest serial terminal when
// Linux is actually booted. LinuxApp registers its sender while
// running and unregisters on stop/unmount. Sending returns false
// when Linux is not running — callers must label that exactly and
// never claim the command ran. Note flatpak still cannot succeed
// inside the guest: AstraOS Linux is 32-bit Alpine and Flathub has
// no 32-bit builds, so a flatpak command fails there even with an
// internet mode on — guest installs go through the in-guest
// graphical App Store (apk). The App Store UI says so before
// sending.
type LinuxCommandSender = (command: string) => void;
let linuxCommandSender: LinuxCommandSender | null = null;

export function registerLinuxCommandSender(sender: LinuxCommandSender | null): void {
  linuxCommandSender = sender;
}

export function isLinuxTerminalRunning(): boolean {
  return linuxCommandSender !== null;
}

/** Send one command line to the guest. True only if Linux is running. */
export function sendLinuxCommand(command: string): boolean {
  const line = String(command ?? '').trim();
  if (!linuxCommandSender || !line || /[\r\n]/.test(line)) return false;
  linuxCommandSender(`${line}\n`);
  return true;
}

// Serial output bus: LinuxApp emits every guest serial chunk;
// Arkon computers subscribe to capture their approved commands'
// output (marker-delimited, see src/neoiComputer.ts).
type LinuxSerialListener = (chunk: string) => void;
const linuxSerialListeners = new Set<LinuxSerialListener>();

export function subscribeLinuxSerial(listener: LinuxSerialListener): () => void {
  linuxSerialListeners.add(listener);
  return () => linuxSerialListeners.delete(listener);
}

export function emitLinuxSerial(chunk: string): void {
  for (const listener of linuxSerialListeners) {
    try { listener(chunk); } catch { /* listener gone */ }
  }
}

// Boot screen (Afraz 2026-12-13: "Hide allat and when loading let
// the user play a game of Snake that said if you wanna see the
// progress click Terminal and it shows"). Boot logs stay hidden
// behind a clean AstraOS boot screen + Snake; the Terminal button
// toggles the serial drawer. Stages come from real serial markers,
// never a fake percentage: kernel -> OpenRC services -> login ->
// GUI_READY (guest prints it once xfdesktop+panel are alive;
// older images printed it on a fixed 4s timer, which fired
// before/without paint in the browser — black void bug
// 2026-12-13). Overlay therefore ALSO requires graphical VGA
// mode with actual non-black canvas pixels before hiding. A manual
// "Show desktop" button always exists in case detection misses.
export const ASTRAOS_BOOT_STAGES = [
  'Starting AstraOS…',
  'Kernel booting…',
  'Starting services (OpenRC)…',
  'Logging in…',
  'Desktop ready',
] as const;

export function bootStageIndex(log: string): number {
  if (/GUI_READY/.test(log)) return 4;
  if (/login:|Welcome to Buildroot|autologin/i.test(log)) return 3;
  if (/OpenRC|Starting.*service|switch_root/i.test(log)) return 2;
  if (/Linux version|Booting Linux|initramfs|kernel/i.test(log)) return 1;
  return 0;
}

export function bootStageLabel(log: string): string {
  return ASTRAOS_BOOT_STAGES[bootStageIndex(log)];
}

/** Alpine desktop is up when the guest prints its GUI_READY marker. */
export function isGuiReady(log: string): boolean {
  return /GUI_READY|ASTRA_DESKTOP_UP/.test(log);
}

/** Buildroot has no GUI: its login prompt is the ready state. */
export function isTerminalReady(log: string): boolean {
  return /login:|Welcome to Buildroot/.test(log);
}

export const ASTRAOS_BOOT_PROGRESS_HINT =
  'Wanna see the progress? Click Terminal';

// VGA scaling (Afraz photo 2026-12-13: guest canvas tiny in the
// center of fullscreen — "outta ratio" bug). The v86 screen
// container is sized to the exact contain-fit box of the guest
// resolution inside the stage, centered on black. Sizing the
// CONTAINER (not just the canvas) is what keeps the mouse right:
// v86's mouse adapter sends mouse-absolute as
// [clientX-rect.left, clientY-rect.top, rect.width, rect.height]
// using the screen_container rect (verified in libv86 0.5.494),
// so a letterboxed canvas inside a full-size container would
// offset the guest cursor by the letterbox margin, while a
// container that IS the fitted guest box maps edges to edges.
export interface GuestScreenSize {
  width: number;
  height: number;
  graphical: boolean;
}

/** Boot text mode until v86 reports a real size. */
export const GUEST_SCREEN_DEFAULT: GuestScreenSize = {
  width: 720,
  height: 400,
  graphical: false,
};

/**
 * v86 'screen-set-size' args are [width, height, bpp]: bpp 0 is
 * text mode (width/height are columns/rows, 9x16 px cells),
 * bpp > 0 is graphical pixels (e.g. 1280x720 desktop).
 */
export function guestScreenPixels(
  width: number,
  height: number,
  bpp: number,
): GuestScreenSize {
  const w = Math.max(1, Math.floor(width) || 0);
  const h = Math.max(1, Math.floor(height) || 0);
  if (!bpp) return { width: w * 9, height: h * 16, graphical: false };
  return { width: w, height: h, graphical: true };
}

/** Largest box with the content aspect that fits the container. */
export function containFit(
  containerWidth: number,
  containerHeight: number,
  contentWidth: number,
  contentHeight: number,
): { width: number; height: number; scale: number } {
  if (
    !(containerWidth > 0) || !(containerHeight > 0) ||
    !(contentWidth > 0) || !(contentHeight > 0)
  ) {
    return { width: 0, height: 0, scale: 0 };
  }
  const scale = Math.min(
    containerWidth / contentWidth,
    containerHeight / contentHeight,
  );
  return {
    width: Math.floor(contentWidth * scale),
    height: Math.floor(contentHeight * scale),
    scale,
  };
}

/**
 * Pointer position as a 0..1 fraction of the fitted guest box —
 * the same fraction v86 derives from the container rect for
 * mouse-absolute, clamped so letterbox clicks pin to the edge.
 */
export function guestPointerFraction(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  return {
    x: rect.width > 0 ? clamp01((clientX - rect.left) / rect.width) : 0,
    y: rect.height > 0 ? clamp01((clientY - rect.top) / rect.height) : 0,
  };
}

export const LINUX_SERIAL_LOG_CAP = 20000;
export function appendSerialLog(log: string, chunk: string): string {
  const next = log + cleanSerialChunk(chunk);
  return next.length > LINUX_SERIAL_LOG_CAP
    ? next.slice(next.length - LINUX_SERIAL_LOG_CAP)
    : next;
}

// Fast boot (Afraz 2026-12-13: "load WAYYYY faster"). Cold boot
// lazily fetches hundreds of MB of 9p blobs and emulates the whole
// kernel/OpenRC/Xfce startup (~148s headless local, 10+min first
// browser boot). Three stacked speedups, all honest:
//  1. Snapshot restore: a saved v86 state of the themed desktop at
//     GUI_READY (Epiphany/App Store closed), gzip-compressed and
//     hosted beside the rootfs. Boot downloads the snapshot
//     (tens of MB) instead of emulating startup; 9p filesystem
//     still attaches for files the snapshot hasn't touched.
//     Snapshot is guest RAM/device state only — no Axlion access
//     code or API keys exist inside the guest. Versioned filename:
//     bump when the guest image changes, stale snapshots are never
//     restored against a new rootfs. Any snapshot failure falls
//     back to a normal cold boot.
//  2. Blob caching: a service worker cache-first caches immutable
//     hash-named rootfs blobs + fs json + v86 driver assets, so
//     repeat boots fetch ~nothing. Versioned cache, old versions
//     deleted on activate.
//  3. Intent preload: hovering/focusing/touching the AstraOS
//     button registers the service worker and prefetches the
//     driver + fs json + snapshot into cache. Chat-only users
//     download nothing.
export const ASTRAOS_SNAPSHOT_VERSION = 'v5';
export const ASTRAOS_SNAPSHOT_FILE = `astraos-state-${ASTRAOS_SNAPSHOT_VERSION}.bin.gz`;
export const ASTRAOS_SNAPSHOT_URL =
  `${ALPINE_ASSET_BASE_URL}/${ASTRAOS_SNAPSHOT_FILE}`;
// Snapshot gz exceeds the 50MB host file limit, so it ships as
// two parts fetched in parallel and concatenated before gunzip.
export const ASTRAOS_SNAPSHOT_PART_URLS = [
  `${ASTRAOS_SNAPSHOT_URL}.part00`,
  `${ASTRAOS_SNAPSHOT_URL}.part01`,
];
export const ASTRAOS_FS_JSON_FILE = 'fs-astraos5.json';
export const ASTRAOS_BLOB_CACHE = `astraos-blobs-${ASTRAOS_SNAPSHOT_VERSION}`;
export const ASTRAOS_SNAPSHOT_CACHE = `astraos-snapshot-${ASTRAOS_SNAPSHOT_VERSION}`;
export const ASTRAOS_SW_URL = '/astraos-sw.js';
export const ASTRAOS_FAST_BOOT_NOTE =
  'Fast boot restores a saved desktop snapshot (guest RAM only, ' +
  'no codes or keys inside) instead of emulating the whole ' +
  'startup. Repeat boots reuse cached files on this device. ' +
  'If the snapshot cannot load, AstraOS cold-boots normally.';

/** URLs the service worker may cache-first (immutable assets). */
export function isCacheableAstraOSUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (
    url.hostname === 'rkltuinjsjfhrkdcxtrh.supabase.co' &&
    url.pathname.startsWith('/storage/v1/object/public/axlion-linux/')
  ) {
    return true;
  }
  if (
    url.hostname === 'cdn.jsdelivr.net' &&
    (url.pathname.startsWith('/npm/v86@0.5.494/') ||
      url.pathname.startsWith('/gh/copy/v86@master/bios/'))
  ) {
    return true;
  }
  return false;
}

/** Small critical assets prefetched on AstraOS intent (hover/tap). */
export function astraosPreloadUrls(): string[] {
  return [
    LINUX_IMAGE.libUrl,
    LINUX_IMAGE.wasmUrl,
    LINUX_IMAGE.biosUrl,
    LINUX_IMAGE.vgaBiosUrl,
    `${ALPINE_ASSET_BASE_URL}/${ASTRAOS_FS_JSON_FILE}`,
    ...ASTRAOS_SNAPSHOT_PART_URLS,
  ];
}

/** True when sampled RGBA pixels contain real painted content
 * (not an all-black / all-transparent frame). Pure + testable. */
export function frameHasPaint(data: ArrayLike<number>): boolean {
  let lit = 0;
  const pixels = Math.floor(data.length / 4);
  if (!pixels) return false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 24 || data[i + 1] > 24 || data[i + 2] > 24) lit += 1;
  }
  // >0.5% lit pixels = desktop/wallpaper, not a stray cursor dot.
  return lit > Math.max(4, pixels * 0.005);
}

export const ASTRAOS_BLACK_WATCHDOG_MS = 20000;
export const ASTRAOS_BLACK_WATCHDOG_NOTE =
  'Desktop marker received but the screen is still black. ' +
  'Xfce may still be painting (slow first fetch) — give it a ' +
  'minute, or click Terminal to see progress / startx errors. ' +
  'Show desktop forces the guest screen anyway.';

// Interactive speed (Afraz 2026-12-13: instant frame works,
// interactive painting still slow). Measured guest graphical
// mode was 1024x768 = 786,432 pixels painted by emulated CPU on
// fbdev ShadowFB. Speed mode is 1024x600 = 614,400 pixels
// (-22% paint work, same width so taskbar/icons keep Win11
// layout, text renders larger). Quality keeps 1024x768.
// Resolution is set before X starts (kernel cmdline astraos_res
// -> guest fbset in .bash_profile), so switching needs a guest
// restart; the fast-boot snapshot is baked at Speed resolution,
// Quality therefore cold-boots honestly.
export type AstraOSDisplayMode = 'speed' | 'quality';
export const ASTRAOS_DISPLAY_MODES: Record<
  AstraOSDisplayMode,
  { label: string; width: number; height: number; note: string }
> = {
  speed: {
    label: 'Speed (snapshot)',
    width: 1024,
    height: 600,
    note: 'Speed: fast-boot snapshot + light desktop. Guest mode is 1024×768 (bochs VGA resets lower modes; fbset/modesetting/EDID tried 2026-12-13).',
  },
  quality: {
    label: 'Quality (cold boot)',
    width: 1024,
    height: 768,
    note: 'Quality: cold boot at 1024×768, no snapshot, slower start.',
  },
};
export function astraosDisplayPixels(mode: AstraOSDisplayMode): number {
  const d = ASTRAOS_DISPLAY_MODES[mode];
  return d.width * d.height;
}
export function astraosCmdline(mode: AstraOSDisplayMode): string {
  const d = ASTRAOS_DISPLAY_MODES[mode];
  return (
    'rw root=host9p rootfstype=9p ' +
    'rootflags=trans=virtio,version=9p2000.L,cache=loose ' +
    'console=tty0 console=ttyS0,115200 modules=virtio_pci tsc=reliable ' +
    `video=Virtual-1:${d.width}x${d.height} astraos_res=${d.width}x${d.height}` +
    (mode === 'speed' ? ' drm.edid_firmware=edid/astraos.bin' : '')
  );
}
// Pixel gate poll: 150ms (was 400) so a painted desktop swaps
// in ~125ms sooner on average; sample is small (96x54) so the
// readback stays cheap. Still requires real painted pixels.
export const ASTRAOS_PIXEL_GATE_MS = 150;

// Serial batching (boot speed): v86 emits serial output one byte
// at a time. React state per byte = thousands of re-renders
// stealing main-thread CPU from the emulator during boot.
// Buffer bytes and flush at most every 120ms / 512 chars, with
// an immediate flush when a ready marker lands so stage/desktop
// detection never waits on the batch timer.
export const ASTRAOS_SERIAL_FLUSH_MS = 120;
export const ASTRAOS_SERIAL_FLUSH_CHARS = 512;
export function shouldFlushSerial(
  buffered: string,
  msSinceFlush: number,
): boolean {
  if (!buffered) return false;
  if (/GUI_READY|login:|Welcome to Buildroot/.test(buffered)) return true;
  if (buffered.length >= ASTRAOS_SERIAL_FLUSH_CHARS) return true;
  return msSinceFlush >= ASTRAOS_SERIAL_FLUSH_MS;
}
// Critical app blobs warmed into the service-worker cache after
// the desktop paints (idle, sequential): Terminal/Files/Mousepad/
// App Store + their big libs, so first launch does not stall on
// 9p blob fetches. WebKit parts (~96MB) deliberately excluded.
// GENERATED from fs-astraos5 export (slim+Lite Browser, warm blobs unchanged); regenerate on guest change.
export const ASTRAOS_WARM_BLOB_FILES: string[] = [
  'ed9b8169d4.bin',
  '7dcc5155d5.bin',
  'e021f138d5.bin',
  '38792677e5.bin',
  '0f7c906423.bin',
  'e921364d45.bin',
  '9fa4b5d8c1.bin',
  '2ff58b6380.bin',
  '1906fa8a47.bin',
];
export function astraosWarmBlobUrls(): string[] {
  return ASTRAOS_WARM_BLOB_FILES.map(
    (f) => `${ALPINE_ASSET_BASE_URL}/rootfs-flat/${f}`,
  );
}
