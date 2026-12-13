// Real Linux in AstraOS (Afraz 2026-12-13): "lighter Linux. Xubuntu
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
// terminal-only. Phase 2 is building/hosting a modern 32-bit
// Alpine/Debian + Xfce image (v86 ships Docker recipes for both);
// no public CORS-hosted ready image was verified, and i.copy.sh
// images send no CORS header, so they cannot load cross-origin.
// Everything loads from jsDelivr (CORS *) only when Afraz taps Boot.

export const LINUX_TRANSLATOR_LABEL =
  'x86 → WebAssembly translator driver (v86)';
export const LINUX_DISTRO_LABEL = 'Buildroot Linux (32-bit, terminal)';
export const LINUX_XUBUNTU_NOTE =
  'Not Xubuntu: current Xubuntu is 64-bit only, and browser x86 ' +
  'translators (v86, CheerpX) run 32-bit guests only, so Xubuntu ' +
  'cannot boot in a tab yet. This is real 32-bit Linux instead.';
export const LINUX_NETWORK_NOTE =
  'No network inside Linux yet: browser guests need a WebSocket/' +
  'Wisp relay for internet, so package installs wait for that ' +
  'relay phase. Inside Alpine the store is apk (Flathub has no ' +
  '32-bit builds); flatpak commands are for real Fedora. ' +
  'Nothing is faked.';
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
export const ALPINE_DISTRO_LABEL = 'Alpine Linux 3.25 (32-bit) + Xfce';
export const ALPINE_PLANNED_ASSET_BASE_URL =
  'https://rkltuinjsjfhrkdcxtrh.supabase.co/storage/v1/object/public/axlion-linux';
export const ALPINE_ASSET_BASE_URL = ALPINE_PLANNED_ASSET_BASE_URL;
export const ALPINE_HOSTING_NOTE =
  'Alpine + Xfce image is hosted on Supabase Storage and boots ' +
  'from this page. Buildroot below is the small terminal fallback.';
export const ALPINE_IMAGE = {
  label: ALPINE_DISTRO_LABEL,
  assetBaseUrl: ALPINE_ASSET_BASE_URL,
  memoryMb: 1024,
  vgaMemoryMb: 8,
  // Real measured sizes from the local build (2026-12-13).
  rootfsBytes: 204286454,
  fsJsonBytes: 440635,
  kernelBytes: 8700416,
  initramfsBytes: 1103612,
  loginHint: 'Desktop auto-logs in as axlion; serial terminal is root (no password)',
};

export type LinuxImageId = 'buildroot' | 'alpine-xfce';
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
// never claim the command ran. Note the current Buildroot guest has
// no network/flatpak, so a flatpak command sent today fails inside
// the guest with "not found" until the relay phase; the App Store
// UI says so before sending.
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

export const LINUX_SERIAL_LOG_CAP = 20000;
export function appendSerialLog(log: string, chunk: string): string {
  const next = log + cleanSerialChunk(chunk);
  return next.length > LINUX_SERIAL_LOG_CAP
    ? next.slice(next.length - LINUX_SERIAL_LOG_CAP)
    : next;
}
