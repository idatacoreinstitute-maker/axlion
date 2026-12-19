// AstraOS clicks + App Store honesty — PERMANENT regression suite.
// Clicks broke on Afraz's device four times (2026-12-19): overlay
// eating clicks, move-flood dropping BTN_LEFT, stuck-button missed
// up, cached old guest paired with new bundle. Every invariant
// below is one of those corpses; do not delete without a device
// proof. Behavioral proof: scripts/astraos-click-regression.mjs
// (real v86 + real guest, run after any pointer/guest change).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const app = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
const linux = readFileSync(new URL('../src/linux.ts', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/astraos-sw.js', import.meta.url), 'utf8');
const guest = readFileSync('/home/hatch/workspace/tiny-os/src/astra.c', 'utf8');

test('clicks: ONE host pointer path, window-capture, fresh edge', () => {
  assert.match(app, /disable_mouse: true/);
  assert.doesNotMatch(app, /disable_mouse: false/);
  assert.match(app, /window\.addEventListener\('pointerdown', down, \{ passive: true, capture: true \}\)/);
  assert.match(app, /window\.addEventListener\('pointerup', up, \{ passive: true, capture: true \}\)/);
  // Down sequence order: absolute, all-up (fresh edge), then down.
  const down = app.slice(app.indexOf('const down ='), app.indexOf('const up ='));
  const iAbs = down.indexOf('sendAbsolute(e)');
  const iUp = down.indexOf("mouse-click', [false, false, false]");
  const iDown = down.indexOf("mouse-click', [...buttons]");
  assert.ok(iAbs >= 0 && iAbs < iUp && iUp < iDown, 'down must be absolute -> all-up -> down');
  // Move throttle coalesces absolute; click chip stays visible proof.
  assert.match(app, /buttons\.some\(Boolean\) \? 16 : 33/);
  assert.match(app, /click → guest/);
  // Stray ups must not teleport the guest pointer.
  assert.match(app, /if \(!buttons\.some\(Boolean\) && !insideGuest\(e\)\) return;/);
  // Overlay can never eat clicks forever.
  assert.match(app, /setTimeout\(\(\) => setDesktopReady\(true\), 12000\)/);
});

test('clicks: guest never drops BTN_LEFT, every down clicks', () => {
  // BTN_LEFT has its own list; the 256-key cap cannot eat it.
  assert.match(guest, /btns\[64\]/);
  assert.match(guest, /ev\.code==BTN_LEFT\)\{ if\(nbtn<64\)btns\[nbtn\+\+\]=ev; \}/);
  assert.match(guest, /if\(ev\.value==1\)handle_click\(mouse_x,mouse_y\)/);
  assert.doesNotMatch(guest, /ev\.value && !mouse_btn|ev\.value&&!mouse_btn/);
  // Position applied before buttons; REL ignored after ABS.
  assert.match(guest, /TWO-PASS/);
  assert.match(guest, /if\(!abs_seen\)\{ mouse_x\+=relx/);
  // Terminal output capped per frame so floods can't starve input.
  assert.match(guest, /budget=65536/);
  assert.match(guest, /ASTRA_CLICK/);
});

test('clicks: cache pairing can never resurrect an old guest', () => {
  // Versioned tiny assets + network-first SW + EXACT-match fallback.
  assert.match(linux, /TINY_ASSET_VERSION = '20261219-msstore-ssd-browser-1gb'/);
  assert.match(linux, /kernelB64Url: `\/astraos-tiny-bzimage\.b64\.txt\?v=\$\{TINY_ASSET_VERSION\}`/);
  assert.match(linux, /initrdB64Url: `\/astraos-tiny-initrd\.b64\.txt\?v=\$\{TINY_ASSET_VERSION\}`/);
  assert.match(sw, /astraos-blobs-v7/);
  assert.match(sw, /NETWORK-FIRST/);
  assert.doesNotMatch(sw, /ignoreSearch\s*:/);
  assert.match(sw, /cache\.match\(req\)/);
});

test('clicks: behavioral harness exists and covers the killers', () => {
  const script = new URL('../scripts/astraos-click-regression.mjs', import.meta.url);
  assert.ok(existsSync(script));
  const src = readFileSync(script, 'utf8');
  assert.match(src, /300-move flood/);
  assert.match(src, /missed-up/);
  assert.match(src, /ASTRA_CLICK/);
  assert.match(src, /process\.exit\(1\)/);
});

test('store: Firefox/Steam/Chromium honest, real apps installable', () => {
  // Real measured sizes (Alpine v3.21 x86 closure), can't-run verdicts.
  assert.match(guest, /"Firefox","firefox"[^}]*657 MiB installed/);
  assert.match(guest, /657 MiB installed/);
  assert.match(guest, /"Firefox ESR","firefox-esr"[^}]*351 MiB installed/);
  assert.match(guest, /"Steam","steam"[^}]*no x86 package/);
  assert.match(guest, /"Chromium","chromium"[^}]*no x86 package/);
  assert.match(guest, /Can't run/);
  // Typed names are blocked too, not just card buttons.
  assert.match(guest, /store_blocked_why\(pkg\)/);
  // RAM guard refuses installs that would OOM the desktop.
  assert.match(guest, /MemAvailable:/);
  assert.match(guest, /install refused \(1GB cap/);
  // Real fitting apps are installable via real apk.
  for (const pkg of ['links', 'lynx', 'mc', 'htop', 'nano', 'vim', 'curl', 'git', 'python3', 'jq', 'sl']) {
    assert.match(guest, new RegExp(`"${pkg}"`), pkg);
  }
  assert.match(guest, /execl\("\/sbin\/apk\.static","apk","add"/);
  // cowsay was never in Alpine x86 repos; it must not come back.
  assert.doesNotMatch(guest, /"cowsay"/);
});

test('store: MS Store wide catalog, categories, search, pager', () => {
  assert.match(guest, /new_win\(W_STORE,"App Store",50,32,1180,620\)/);
  assert.match(guest, /STORE_CATS\[\]=\{"All apps","Browsers","Games","Dev","Media","Productivity","Tools","Security"\}/);
  assert.match(guest, /#define NSTORE 96/);
  assert.match(guest, /Search apps \(click, type\/Ctrl\+V\)/);
  assert.match(guest, /store_match\(Win\*w,int i\)/);
  assert.match(guest, /Page %d \/ %d/);
  assert.match(guest, /AstraOS App Store/);
});

test('ssd: tiny 9p persistence, installed apps survive, 1GB RAM', () => {
  assert.match(guest, /\.astra-installed\.txt/);
  assert.match(guest, /ASTRA_SSD_REINSTALL/);
  assert.match(guest, /\.astra-manifest/);
  assert.match(guest, /\/root\/ssd\/art\.ppm/);
  assert.match(app, /filesystem: \{\}/);
  assert.match(app, /injectTinySsdToGuest/);
  assert.match(app, /extractTinySsdFromGuest/);
  assert.match(linux, /memoryMb: 1024/);
});

test('browser: host-rendered hybrid over Astra window', () => {
  assert.match(guest, /ASTRA_BROWSER_OPEN/);
  assert.match(app, /AstraBrowserHybrid/);
  const hybrid = readFileSync(new URL('../src/AstraBrowserHybrid.tsx', import.meta.url), 'utf8');
  assert.match(hybrid, /callFunction<BrowseData>\('browse'/);
  assert.match(hybrid, /assessLink/);
  assert.match(hybrid, /host Chromium/);
});
