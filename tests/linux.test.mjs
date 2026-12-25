// Real Linux in AstraOS: v86 x86-to-WebAssembly translator driver
// booting AstraOS Linux (Alpine 3.25 + Xfce) and 32-bit Buildroot
// Linux. Xubuntu verdict, config pinning, boot-state machine,
// guest internet modes (relay/fetch/off), honesty labels, and
// wiring. No emulator runs in tests; boot was verified headless
// in Node (see README).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ALPINE_ASSET_BASE_URL,
  ALPINE_HOSTING_NOTE,
  ALPINE_IMAGE,
  LINUX_IMAGE,
  LINUX_LOGIN_HINT,
  LINUX_NETWORK_NOTE,
  LINUX_NET_FETCH_CORS_PROXY,
  LINUX_NET_FETCH_RELAY_URL,
  LINUX_NET_MODE_LABELS,
  LINUX_NET_MODE_NOTES,
  LINUX_NET_RELAY_URL,
  LINUX_TRANSLATOR_LABEL,
  LINUX_XUBUNTU_NOTE,
  alpineHostingReady,
  appendSerialLog,
  canTransitionLinux,
  cleanSerialChunk,
  containFit,
  formatMb,
  guestPointerFraction,
  guestScreenPixels,
  linuxDownloadBytes,
  linuxNetDevice,
  linuxStatusLine,
  validateLinuxConfig,
} from '../src/linux.ts';
import { viewFromSearch } from '../src/deeplink.ts';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const linuxApp = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('AstraOS is Linux: ?app=linux/astraos boots fullscreen', () => {
  assert.equal(viewFromSearch('?app=linux'), 'astraos');
  assert.equal(viewFromSearch('?app=astraos'), 'astraos');
  assert.match(app, /<LinuxApp onExit=/);
  assert.match(app + readFileSync(new URL('../shared/axlionApps.mjs', import.meta.url), 'utf8'), /label: '(?:Ironits|Arkons|AstraOS|Animatus 2\.1|n4m 1\.1)'/);
});

test('image config is pinned https CDN, phone-sized, 64MB guest', () => {
  assert.deepEqual(validateLinuxConfig(LINUX_IMAGE), []);
  assert.equal(LINUX_IMAGE.memoryMb, 64);
  const bytes = linuxDownloadBytes();
  assert.ok(bytes > 7 * 1024 * 1024 && bytes < 9 * 1024 * 1024, formatMb(bytes));
  assert.match(LINUX_IMAGE.libUrl, /v86@0\.5\.494/);
  assert.match(LINUX_IMAGE.cdromUrl, /linux\.iso$/);
  // Tampered configs are rejected exactly.
  assert.ok(validateLinuxConfig({ ...LINUX_IMAGE, cdromUrl: 'http://evil.example/x.iso' }).length >= 2);
  assert.ok(validateLinuxConfig({ ...LINUX_IMAGE, memoryMb: 4096 }).length >= 1);
});

test('boot state machine: off only boots via loading-driver', () => {
  assert.equal(canTransitionLinux('off', 'loading-driver'), true);
  assert.equal(canTransitionLinux('off', 'running'), false);
  assert.equal(canTransitionLinux('loading-driver', 'booting'), true);
  assert.equal(canTransitionLinux('booting', 'running'), true);
  assert.equal(canTransitionLinux('running', 'stopped'), true);
  assert.equal(canTransitionLinux('stopped', 'loading-driver'), true);
  assert.equal(canTransitionLinux('error', 'loading-driver'), true);
  assert.match(linuxStatusLine('off'), /Nothing downloads until you tap Boot/);
});

test('honesty labels: translator driver, not Xubuntu, honest internet modes', () => {
  assert.match(LINUX_TRANSLATOR_LABEL, /x86 → WebAssembly translator driver \(v86\)/);
  assert.match(LINUX_XUBUNTU_NOTE, /Not Xubuntu/);
  assert.match(LINUX_XUBUNTU_NOTE, /64-bit only/);
  assert.doesNotMatch(LINUX_NETWORK_NOTE, /No network inside Linux yet/);
  assert.match(LINUX_NETWORK_NOTE, /Public relay is a shared public demo relay/);
  assert.match(LINUX_NETWORK_NOTE, /throttled/);
  assert.match(LINUX_NETWORK_NOTE, /no speed is promised/);
  assert.match(LINUX_NETWORK_NOTE, /Fetch proxy is HTTP only/);
  assert.match(LINUX_NETWORK_NOTE, /HTTPS sites do not via fetch/);
  assert.match(LINUX_NETWORK_NOTE, /Buildroot stays offline/);
  assert.match(LINUX_NETWORK_NOTE, /Guest installs need an internet mode on/);
  assert.match(LINUX_NETWORK_NOTE, /Nothing is faked/);
  assert.match(LINUX_LOGIN_HINT, /root/);
  // UI shows the labels and the download size before boot.
  assert.match(linuxApp, /first boot is slow/);
  assert.match(linuxApp, /LINUX_XUBUNTU_NOTE/);
  assert.match(linuxApp, /LINUX_NET_MODE_NOTES\[netMode\]/);
  assert.match(linuxApp, /serial0_send/);
  // Driver loads only from the pinned config, on Boot tap.
  assert.match(linuxApp, /loadV86Driver/);
  const linuxTs = readFileSync(new URL('../src/linux.ts', import.meta.url), 'utf8');
  assert.match(linuxTs, /script\.src = LINUX_IMAGE\.libUrl/);
  assert.doesNotMatch(linuxApp, /eval\(/);
});

test('serial log cleaning and cap', () => {
  assert.equal(cleanSerialChunk('\x1b[31mhi\r\n'), 'hi\n');
  const log = appendSerialLog('x'.repeat(19990), 'y'.repeat(100));
  assert.equal(log.length, 20000);
  assert.ok(log.endsWith('y'.repeat(100)));
});

test('chat tool can open linux; prompt carries the Xubuntu verdict', () => {
  assert.match(chat, /'terminal', 'linux', 'appstore', 'minicad', 'settings'/);
  assert.match(chat, /NOT Xubuntu/);
  assert.doesNotMatch(chat, /No network inside Linux yet/);
  assert.match(chat, /Alpine 3\.25/);
  assert.match(chat, /Lite Browser/);
  assert.match(chat, /graphical apk App Store/);
  assert.match(chat, /never promise a speed/);
  assert.match(chat, /HTTPS sites do not/);
});

test('README documents distro, translator, sizes, and limits', () => {
  assert.match(readme, /## Linux \(real, in the tab\)/);
  assert.match(readme, /Buildroot Linux/);
  assert.match(readme, /64-bit kernels/);
  assert.match(readme, /CheerpX/);
  assert.match(readme, /desktop icons inside AstraOS/);
  assert.match(readme, /Alpine Linux 3\.25/);
  assert.match(readme, /hosting/);
  assert.doesNotMatch(readme, /No network inside Linux yet/);
  assert.match(readme, /relay\.widgetry\.org/);
  assert.match(readme, /\/api\/netproxy/);
  assert.match(readme, /allowlist-only/);
  assert.match(readme, /Lite Browser/);
});

test('alpine xfce image: built, selector present, hosted on Supabase', () => {
  assert.equal(ALPINE_IMAGE.label, 'AstraOS Linux (Alpine 3.25 + Xfce)');
  assert.match(ALPINE_HOSTING_NOTE, /AstraOS-themed Xfce/);
  assert.match(ALPINE_HOSTING_NOTE, /Lite Browser/);
  assert.match(ALPINE_HOSTING_NOTE, /graphical App Store \(apk\)/);
  assert.equal(ALPINE_IMAGE.memoryMb, 1024);
  assert.ok(ALPINE_IMAGE.rootfsBytes > 150 * 1024 * 1024);
  assert.match(ALPINE_HOSTING_NOTE, /hosted on Supabase Storage/);
  assert.match(ALPINE_ASSET_BASE_URL, /supabase\.co\/storage\/v1\/object\/public\/axlion-linux/);
  // Hosting gate: only a real https base enables Alpine boot.
  assert.equal(alpineHostingReady(''), false);
  assert.equal(alpineHostingReady('http://example.com/img'), false);
  assert.equal(alpineHostingReady('https://example.com/img'), true);
  assert.equal(alpineHostingReady(ALPINE_ASSET_BASE_URL), ALPINE_ASSET_BASE_URL.startsWith('https://'));
  // Selector + disabled-until-hosted boot wiring.
  assert.doesNotMatch(linuxApp, /Buildroot terminal fallback|AstraOS Alpine (full desktop)/);
  assert.match(linuxApp, /ASTRAOS_FS_JSON_FILE/);
  assert.match(linuxApp, /Boot AstraOS/);
  assert.match(linuxApp, /bzimage_initrd_from_filesystem/);
  assert.match(linuxApp, /rootfs-flat/);
  assert.match(LINUX_NETWORK_NOTE, /apk/);
});

test('guest internet: net_device per mode, selector defaults to fetch, alpine + tiny', () => {
  assert.equal(LINUX_NET_RELAY_URL, 'wss://relay.widgetry.org/');
  assert.equal(LINUX_NET_FETCH_RELAY_URL, 'fetch');
  assert.equal(LINUX_NET_FETCH_CORS_PROXY, '/api/netproxy?url=');
  assert.deepEqual(linuxNetDevice('relay'), {
    type: 'virtio',
    relay_url: 'wss://relay.widgetry.org/',
  });
  assert.deepEqual(linuxNetDevice('fetch'), {
    type: 'virtio',
    relay_url: 'fetch',
    cors_proxy: '/api/netproxy?url=',
  });
  assert.equal(linuxNetDevice('off'), undefined);
  assert.deepEqual(LINUX_NET_MODE_LABELS, {
    relay: 'Public relay (slow)',
    fetch: 'Fetch proxy (fast)',
    off: 'Off',
  });
  assert.match(LINUX_NET_MODE_NOTES.relay, /throttled/);
  assert.match(LINUX_NET_MODE_NOTES.relay, /No speed is promised/);
  assert.match(LINUX_NET_MODE_NOTES.fetch, /fast, default/);
  assert.match(LINUX_NET_MODE_NOTES.fetch, /allowlisted https/);
  assert.match(LINUX_NET_MODE_NOTES.off, /no guest network/);
  // UI wiring: selector shown for Alpine, default relay, net_device
  // passed to V86 only for Alpine with a mode on; Buildroot gets none.
  assert.match(linuxApp, /useState<LinuxNetMode>\('fetch'\)/);
  assert.match(linuxApp, /AstraOS internet mode/);
  assert.match(linuxApp, /LINUX_NET_MODE_LABELS/);
  assert.match(linuxApp, /LINUX_NET_MODE_NOTES\[netMode\]/);
  assert.match(linuxApp, /const netDevice = \(alpine \|\| tiny\) \? linuxNetDevice\(mode\) : undefined;/);
  assert.match(linuxApp, /\.\.\.\(netDevice \? \{ net_device: netDevice \} : \{\}\)/);
  assert.match(linuxApp, /Boot AstraOS/);
  assert.match(linuxApp, /<h2><img className=\"astraos-logo-inline\" src=\"\/astraos-logo\.svg\"[^>]*\/>AstraOS<\/h2>/);
});

test('VGA scaling: contain-fit fills viewport, aspect preserved', () => {
  // Boot text 720x400 on a 1600x900 laptop stage: width-bound.
  const text = containFit(1600, 900, 720, 400);
  assert.equal(text.width, 1600);
  assert.equal(text.height, 888);
  assert.ok(Math.abs(text.width / text.height - 720 / 400) < 0.01);
  // Desktop 1280x720 in 800x600: letterboxed top/bottom.
  assert.deepEqual(containFit(800, 600, 1280, 720), {
    width: 800, height: 450, scale: 0.625,
  });
  // Portrait phone: width-bound, no overflow either axis.
  const phone = containFit(390, 700, 1280, 720);
  assert.equal(phone.width, 390);
  assert.ok(phone.height <= 700 && phone.height > 200);
  // Exact fit and degenerate inputs.
  assert.deepEqual(containFit(1280, 720, 1280, 720), {
    width: 1280, height: 720, scale: 1,
  });
  assert.deepEqual(containFit(0, 900, 720, 400), { width: 0, height: 0, scale: 0 });
  assert.deepEqual(containFit(1600, 900, 0, 0), { width: 0, height: 0, scale: 0 });
});

test('VGA scaling: screen-set-size text cols/rows vs graphical px', () => {
  assert.deepEqual(guestScreenPixels(80, 25, 0), {
    width: 720, height: 400, graphical: false,
  });
  assert.deepEqual(guestScreenPixels(1280, 720, 32), {
    width: 1280, height: 720, graphical: true,
  });
  // Wiring: listener + ResizeObserver + fitted container + fullscreen.
  assert.match(linuxApp, /screen-set-size/);
  assert.match(linuxApp, /ResizeObserver/);
  assert.match(linuxApp, /containFit\(/);
  assert.match(linuxApp, /requestFullscreen/);
  assert.match(linuxApp, /astraos-linux-stage/);
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.astraos-linux-stage \{[^}]*background: #000/);
  assert.match(styles, /guest-text canvas \{ image-rendering: pixelated; \}/);
  assert.match(styles, /guest-graphical canvas \{ image-rendering: auto; \}/);
  assert.doesNotMatch(styles, /\.astraos-linux-screen canvas \{ max-width: 100%; max-height: 100%; width: auto/);
});

test('VGA scaling: pointer fraction maps fitted box edges to guest edges', () => {
  // Fitted 1280x720 box centered in a 1600x900 stage at (160, 90):
  // v86 mouse-absolute uses this container rect, so fractions are
  // exactly what the guest tablet receives.
  const rect = { left: 160, top: 90, width: 1280, height: 720 };
  assert.deepEqual(guestPointerFraction(160, 90, rect), { x: 0, y: 0 });
  assert.deepEqual(guestPointerFraction(1440, 810, rect), { x: 1, y: 1 });
  assert.deepEqual(guestPointerFraction(800, 450, rect), { x: 0.5, y: 0.5 });
  // Letterbox clicks clamp to the edge instead of going negative.
  assert.deepEqual(guestPointerFraction(0, 0, rect), { x: 0, y: 0 });
  assert.deepEqual(guestPointerFraction(1600, 900, rect), { x: 1, y: 1 });
});

// Fast boot: snapshot restore + blob cache + intent preload.
test('snapshot config is versioned and hosted beside rootfs', async () => {
  const linux = await import('../src/linux.ts').catch(() => null);
  const src = readFileSync(new URL('../src/linux.ts', import.meta.url), 'utf8');
  assert.match(src, /astraos-state-\$\{ASTRAOS_SNAPSHOT_VERSION\}\.bin\.gz/);
  assert.match(src, /ASTRAOS_BLOB_CACHE/);
  assert.match(src, /no codes or keys inside/);
});

test('service worker caches only immutable AstraOS assets', () => {
  const sw = readFileSync(new URL('../public/astraos-sw.js', import.meta.url), 'utf8');
  assert.match(sw, /astraos-blobs-v7/); assert.match(sw, /NETWORK-FIRST/);
  assert.match(sw, /axlion-linux\//);
  assert.match(sw, /cache-first|Cache-first/);
  assert.match(sw, /clients\.claim/);
  // never intercepts APIs/pages: cacheable() gate present
  assert.match(sw, /if \(!cacheable\(url\)\) return;/);
});

test('LinuxApp fast boot falls back to cold boot', () => {
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  assert.match(app, /fetchSnapshot/);
  assert.match(app, /initial_state: \{ buffer: snapshot \}/);
  assert.match(app, /DecompressionStream\('gzip'\)/);
  assert.match(app, /Restoring desktop snapshot/);
  assert.match(app, /export function preloadAstraOS/);
});

test('black void: overlay needs painted pixels, not just GUI_READY', async () => {
  const { frameHasPaint } = await import('../src/linux.ts');
  assert.equal(frameHasPaint(new Uint8ClampedArray(160 * 90 * 4)), false);
  const painted = new Uint8ClampedArray(160 * 90 * 4);
  for (let i = 0; i < painted.length; i += 4) { painted[i] = 120; painted[i + 1] = 180; painted[i + 2] = 220; painted[i + 3] = 255; }
  assert.equal(frameHasPaint(painted), true);
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  assert.match(app, /frameHasPaint\(data\)/);
  assert.match(app, /Desktop painting/);
  assert.match(app, /ASTRAOS_BLACK_WATCHDOG/);
});

// Interactive speed: Speed/Quality display modes.
test('display modes: speed paints 22% fewer pixels than quality', async () => {
  const { ASTRAOS_DISPLAY_MODES, astraosDisplayPixels, astraosCmdline,
    ASTRAOS_SNAPSHOT_VERSION, ASTRAOS_FS_JSON_FILE, astraosWarmBlobUrls } =
    await import('../src/linux.ts');
  assert.deepEqual(
    [ASTRAOS_DISPLAY_MODES.speed.width, ASTRAOS_DISPLAY_MODES.speed.height],
    [1024, 600]);
  assert.deepEqual(
    [ASTRAOS_DISPLAY_MODES.quality.width, ASTRAOS_DISPLAY_MODES.quality.height],
    [1024, 768]);
  const ratio = astraosDisplayPixels('speed') / astraosDisplayPixels('quality');
  assert.ok(ratio > 0.77 && ratio < 0.79, String(ratio));
  assert.match(astraosCmdline('speed'), /astraos_res=1024x600/);
  assert.match(astraosCmdline('quality'), /astraos_res=1024x768/);
  assert.equal(ASTRAOS_SNAPSHOT_VERSION, 'v5');
  assert.equal(ASTRAOS_FS_JSON_FILE, 'fs-astraos5.json');
  const warm = astraosWarmBlobUrls();
  assert.ok(warm.length >= 5 && warm.every((u) => u.includes('/rootfs-flat/') && u.endsWith('.bin')));
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  assert.match(app, /display === 'speed'/);
  assert.match(app, /astraosWarmBlobUrls/);
});

test('wasm load: intent compile warm + parallel boot fetches', () => {
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  assert.match(app, /WebAssembly\.compileStreaming/);
  assert.match(app, /Promise\.all\(\[/);
  assert.match(app, /fetchSnapshot\(\)/);
});

test('tiny AstraOS labelled vs Alpine, reuses v86 bzimage/initrd', () => {
  const linux = readFileSync(new URL('../src/linux.ts', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  assert.match(linux, /Tiny AstraOS \(2\.6 MB graphics OS, 32-bit\)/);
  assert.match(linux, /AstraOS Alpine is the full Alpine\+Xfce/);
  assert.match(app, /bzimage: \{ url: tinyKernel \}, initrd: \{ url: tinyInitrd \}/);
  assert.match(app, /Tiny AstraOS \(2\.6 MB\)/);
  assert.match(linux, /ASTRA_DESKTOP_UP/);
});

test('tiny AstraOS: one cursor, canvas fills fitted box, no Alpine warm fetch', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  assert.match(css, /astraos-linux-stage \* \{ cursor: none !important; \}/);
  assert.match(css, /width: var\(--fit-w, 100%\) !important; height: var\(--fit-h, 100%\) !important; background: #000/);
  assert.match(css, /width: 100% !important; height: 100% !important/);
  assert.match(app, /desktopReady \|\| imageId !== 'alpine-xfce'/);
  assert.match(app, /prev\.width === canvas\.width/);
  assert.match(app, /state !== 'running' \|\| desktopReady/);
});

test('tiny AstraOS: glued small cursor, vmmouse clicks, event-driven guest', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  const linux = readFileSync(new URL('../src/linux.ts', import.meta.url), 'utf8');
  // Native-size host cursor (14x20, was 22x30), tip = hotspot,
  // native listener + cached rect, no layout read per move.
  assert.match(app, /<svg width="14" height="20"/);
  assert.match(app, /addEventListener\('pointermove', move/);
  assert.match(app, /stageRectRef/);
  assert.doesNotMatch(app, /onPointerMove=/);
  assert.match(css, /\.astraos-host-cursor \{[^}]*pointer-events:none/);
  // True 16:9 fitted box vars from containFit, not stage stretch.
  assert.match(app, /'--fit-w' as string\]: `\$\{fit\.width\}px`/);
  assert.match(linux, /video=Virtual-1:1280x720 astra_host_cursor=1/);
  // Guest: vmmouse ABS scaled by real absinfo max (0..65535),
  // poll() event loop instead of 8ms sleep polling.
  const guest = readFileSync('/home/hatch/workspace/tiny-os/src/astra.c', 'utf8');
  assert.match(guest, /EVIOCGABS\(ABS_X\)/);
  assert.match(guest, /ev\.value\*\(SW-1\)\/absmax\[e\]\[0\]/);
  assert.match(guest, /poll\(pf,np,busy\?50:1000\)/);
  assert.doesNotMatch(guest, /usleep\(8000\)/);
  assert.doesNotMatch(guest, /32768/);
});

test('astraos clicks + loop redesign: own pointer layer, dock, no sun', () => {
  const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
  const linux = readFileSync(new URL('../src/linux.ts', import.meta.url), 'utf8');
  const guest = readFileSync('/home/hatch/workspace/tiny-os/src/astra.c', 'utf8');
  // BOTH pointer paths: v86 adapter on + window-capture rescue
  // layer with visible click proof (device dock clicks dead).
  assert.match(app, /disable_mouse: true/);
  assert.match(app, /window\.addEventListener\('pointerdown', down, \{ passive: true, capture: true \}\)/);
  assert.match(app, /click → guest/);
  assert.match(app, /astraos-click-proof/);
  assert.match(app, /mouse-click/);
  assert.match(app, /setTimeout\(\(\) => setDesktopReady\(true\), 12000\)/);
  assert.match(linux, /20261219-msstore-ssd-browser-1gb/);
  // Guest two-pass input: position before buttons, REL ignored after ABS.
  assert.match(guest, /TWO-PASS/);
  assert.match(guest, /abs_seen/);
  assert.match(guest, /ASTRA_CLICK/);
  // Real loop logo everywhere, white minimal mac-like, no sun/face.
  assert.match(guest, /draw_loop_logo\(18,14,9/);
  assert.match(guest, /Loop Scribbles/);
  assert.match(guest, /static int WALL=5/);
  assert.doesNotMatch(guest, /glowing sun|porcupine face|sunny window/);
  assert.match(guest, /draw\.loop|what,"loop"/);
});
