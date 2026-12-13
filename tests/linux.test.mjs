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
  formatMb,
  linuxDownloadBytes,
  linuxNetDevice,
  linuxStatusLine,
  validateLinuxConfig,
} from '../src/linux.ts';
import { ASTRAOS_APPS, ASTRAOS_APP_LABELS, filterApps, isAstraApp } from '../src/astraos.ts';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const linuxApp = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('linux is the 10th AstraOS app, labelled Linux, searchable', () => {
  assert.equal(ASTRAOS_APPS.length, 12);
  assert.equal(isAstraApp('linux'), true);
  assert.equal(ASTRAOS_APP_LABELS.linux, 'Linux');
  assert.deepEqual(filterApps('linux'), ['linux']);
  assert.match(app, /case 'linux':/);
  assert.match(app, /<LinuxApp \/>/);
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
  assert.match(linuxApp, /Boot Linux \(downloads/);
  assert.match(linuxApp, /LINUX_XUBUNTU_NOTE/);
  assert.match(linuxApp, /LINUX_NETWORK_NOTE/);
  assert.match(linuxApp, /serial0_send/);
  // Driver loads only from the pinned config, on Boot tap.
  assert.match(linuxApp, /LINUX_IMAGE\.libUrl/);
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
  assert.match(chat, /AstraOS Linux \(Alpine 3\.25/);
  assert.match(chat, /Epiphany, multi-tab/);
  assert.match(chat, /graphical App Store \(apk\)/);
  assert.match(chat, /never promise a speed/);
  assert.match(chat, /HTTPS sites do not/);
});

test('README documents distro, translator, sizes, and limits', () => {
  assert.match(readme, /## Linux \(real, in the tab\)/);
  assert.match(readme, /Buildroot Linux/);
  assert.match(readme, /64-bit kernels/);
  assert.match(readme, /CheerpX/);
  assert.match(readme, /all 12 apps/);
  assert.match(readme, /Alpine Linux 3\.25/);
  assert.match(readme, /hosting/);
  assert.doesNotMatch(readme, /No network inside Linux yet/);
  assert.match(readme, /relay\.widgetry\.org/);
  assert.match(readme, /\/api\/netproxy/);
  assert.match(readme, /allowlist-only/);
  assert.match(readme, /Epiphany, multi-tab/);
});

test('alpine xfce image: built, selector present, hosted on Supabase', () => {
  assert.equal(ALPINE_IMAGE.label, 'AstraOS Linux (Alpine 3.25 + Xfce)');
  assert.match(ALPINE_HOSTING_NOTE, /AstraOS-themed Xfce/);
  assert.match(ALPINE_HOSTING_NOTE, /Epiphany, multi-tab/);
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
  assert.match(linuxApp, /Buildroot terminal \(boots now\)/);
  assert.match(linuxApp, /ALPINE_IMAGE\.label/);
  assert.match(linuxApp, /hosting pending/);
  assert.match(linuxApp, /bzimage_initrd_from_filesystem/);
  assert.match(linuxApp, /rootfs-flat/);
  assert.match(LINUX_NETWORK_NOTE, /apk/);
});

test('guest internet: net_device per mode, selector defaults to relay, alpine only', () => {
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
    relay: 'Public relay',
    fetch: 'Fetch proxy',
    off: 'Off',
  });
  assert.match(LINUX_NET_MODE_NOTES.relay, /throttled/);
  assert.match(LINUX_NET_MODE_NOTES.relay, /No speed is promised/);
  assert.match(LINUX_NET_MODE_NOTES.fetch, /HTTP only/);
  assert.match(LINUX_NET_MODE_NOTES.fetch, /HTTPS sites do not via fetch/);
  assert.match(LINUX_NET_MODE_NOTES.off, /no guest network/);
  // UI wiring: selector shown for Alpine, default relay, net_device
  // passed to V86 only for Alpine with a mode on; Buildroot gets none.
  assert.match(linuxApp, /useState<LinuxNetMode>\('relay'\)/);
  assert.match(linuxApp, /AstraOS Linux internet mode/);
  assert.match(linuxApp, /LINUX_NET_MODE_LABELS/);
  assert.match(linuxApp, /LINUX_NET_MODE_NOTES\[netMode\]/);
  assert.match(linuxApp, /const netDevice = alpine \? linuxNetDevice\(netMode\) : undefined;/);
  assert.match(linuxApp, /\.\.\.\(netDevice \? \{ net_device: netDevice \} : \{\}\)/);
  assert.match(linuxApp, /Boot AstraOS Linux desktop/);
  assert.match(linuxApp, /<h2>AstraOS Linux/);
});
