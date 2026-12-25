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

// --- 2026-12-24 overnight audit: gaps the suite above did not pin ---
import {
  ASTRAOS_REMOTE_HEIGHT,
  ASTRAOS_REMOTE_WIDTH,
  dirtyTiles,
  restartPlan,
  sanitizeInput,
} from '../shared/astraosRemote.mjs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const harness = readFileSync(new URL('../scripts/astraos-click-regression.mjs', import.meta.url), 'utf8');

test('clicks: cancel/blur/unmount always un-stick the guest button', () => {
  // pointercancel (browser steals gesture) + window blur (alt-tab
  // mid-press) must release all buttons, or the next click is a drag.
  assert.match(app, /window\.addEventListener\('pointercancel', cancel, \{ passive: true, capture: true \}\)/);
  assert.match(app, /window\.addEventListener\('blur', blur\)/);
  const cancel = app.slice(app.indexOf('const cancel ='), app.indexOf('const blur ='));
  assert.match(cancel, /buttons\[0\]=buttons\[1\]=buttons\[2\]=false/);
  assert.match(cancel, /activePointer=null/);
  assert.match(cancel, /'mouse-click',\[false,false,false\]/);
  // Cleanup removes every listener it added (hidden toggle re-runs
  // the effect; a leaked down listener would double-click) and
  // releases the button on the way out.
  for (const [target, ev] of [['stage', 'pointermove'], ['window', 'pointerdown'],
    ['window', 'pointerup'], ['window', 'pointercancel'], ['window', 'blur'],
    ['window', 'keydown'], ['window', 'paste'], ['stage', 'contextmenu'],
    ['stage', 'pointerenter'], ['stage', 'pointerleave'],
    ['window', 'resize'], ['window', 'scroll'], ['document', 'fullscreenchange']]) {
    assert.match(app, new RegExp(`${target}\\.removeEventListener\\('${ev}'`), `${target} ${ev} cleanup`);
  }
});

test('clicks: host controls, extra buttons, second finger cannot hijack', () => {
  // Toolbar/buttons/selects stay host clicks, never guest clicks.
  assert.match(app, /closest\?\.\('button,select,input,textarea,a,\[role="toolbar"\]'\)/);
  assert.match(app, /if \(!insideGuest\(e\) \|\| hostControl\(e\)\) return;/);
  // Mouse back/forward (button > 2) must not fake a guest click.
  assert.match(app, /e\.pointerType === 'mouse' && e\.button > 2/);
  // One finger draws: second touch down/up is ignored, not a release.
  assert.match(app, /activePointer !== null && activePointer !== e\.pointerId\) return;/);
  assert.match(app, /e\.pointerType !== 'mouse' && activePointer !== null && e\.pointerId !== activePointer\) return;/);
  // Up order mirrors down: fresh absolute first, then release, and a
  // pending coalesced move can never land after down/up and drag
  // the guest pointer away from the click point.
  const up = app.slice(app.indexOf('const up ='), app.indexOf('const cancel ='));
  assert.ok(up.indexOf('sendAbsolute(e)') < up.indexOf("mouse-click', [...buttons]"), 'up: absolute -> release');
  for (const slice of [app.slice(app.indexOf('const down ='), app.indexOf('const up =')), up]) {
    assert.match(slice, /if \(absTimer\) \{ clearTimeout\(absTimer\); absTimer = null; \}/);
    assert.match(slice, /pendingAbs = null;/);
  }
  // Inside-guest is a fresh rect with exclusive far edges: a click
  // in the letterbox margin is not a guest click.
  assert.match(app, /e\.clientX < r\.left \+ r\.width/);
  assert.match(app, /e\.clientY < r\.top \+ r\.height/);
});

test('clicks: touch cannot be stolen; cursor/proof never eat clicks', () => {
  // Without touch-action:none the browser takes the gesture for
  // scroll/zoom and the guest sees pointercancel instead of a tap.
  assert.match(css, /\.astraos-linux-stage[^{]*\{[^}]*touch-action: none; overscroll-behavior: none;/s);
  assert.match(css, /\.astraos-host-cursor \{[^}]*pointer-events:none/);
  assert.match(css, /\.astraos-click-proof \{[^}]*pointer-events:none/);
  // Hidden AstraOS takes no space, so its rect cannot claim clicks
  // meant for chat (insideGuest also requires width/height > 1).
  assert.match(css, /\.astraos-hidden \{ display: none; \}/);
  assert.match(app, /r\.width > 1 && r\.height > 1/);
});

test('geometry: true 1280x720 everywhere, Tiny is the only boot', () => {
  assert.match(linux, /video=Virtual-1:1280x720 astra_host_cursor=1/);
  assert.match(app, /\(e\.clientX - r\.left\) \/ r\.width\) \* 1280/);
  assert.match(app, /\(e\.clientY - r\.top\) \/ r\.height\) \* 720/);
  assert.match(harness, /mouse-absolute', \[gx, gy, 1280, 720\]/);
  assert.match(css, /width: var\(--fit-w, 100%\) !important; height: var\(--fit-h, 100%\) !important/);
  // Boot hardcodes Tiny; no Alpine boot path is reachable (dead
  // Alpine UI/config remains in tree, but boot() never selects it).
  assert.match(app, /const alpine = false;\s*\n\s*const tiny = true;/);
  assert.equal(ASTRAOS_REMOTE_WIDTH, 1280);
  assert.equal(ASTRAOS_REMOTE_HEIGHT, 720);
});

test('repaint: guest presents only the damage rect', () => {
  // First frame + 30s heal + open/close/wallpaper may be full; the
  // steady state presents exactly the accumulated damage rect.
  assert.match(guest, /dmg_all\(\); \/\* first frame full, then dirty-rect only \*\//);
  assert.match(guest, /now-last_heal>=30\)\{ last_heal=now; dmg_all\(\); \}/);
  assert.match(guest, /repaint ONLY the damage rect, clipped; rest untouched/);
  assert.match(guest, /present_rect\(D0X,D0Y,D1X,D1Y\); \/\* present only that rect \*\//);
  // Clock tick damages the clock pill only, never the desktop.
  assert.match(guest, /dmg\(SW-360,0,360,29\); \} \} \/\* clock pill only \*\//);
});

test('remote: input clamps to 1280x720, junk is dropped', () => {
  assert.deepEqual(sanitizeInput({ type: 'click', x: 99999, y: -5, button: 9 }),
    { type: 'click', x: 1279, y: 0, button: 1 });
  assert.deepEqual(sanitizeInput({ type: 'pointer', x: 640, y: 360, buttons: 99 }),
    { type: 'pointer', x: 640, y: 360, buttons: 7 });
  assert.deepEqual(sanitizeInput({ type: 'scroll', x: 0, y: 719, dy: 500 }),
    { type: 'scroll', x: 0, y: 719, dy: 10 });
  assert.equal(sanitizeInput({ type: 'key', key: 'F13' }), null);
  assert.equal(sanitizeInput({ type: 'nope' }), null);
  assert.equal(sanitizeInput(null), null);
  assert.deepEqual(restartPlan({ sessionStartedAt: NaN }),
    { deadline: null, msLeft: null, action: 'none' });
});

test('remote: dirty tiles repaint only what moved (incl. alpha)', () => {
  const W = 128, H = 128;
  const a = new Uint8Array(W * H * 4).fill(7);
  const same = dirtyTiles(a, new Uint8Array(a), W, H);
  assert.deepEqual(same.tiles, []);
  assert.equal(same.full, false);
  const b = new Uint8Array(a); b[(65 * W + 65) * 4] = 9; // one pixel, tile (1,1)
  assert.deepEqual(dirtyTiles(a, b, W, H).tiles, [3]);
  const c = new Uint8Array(a); c[3] = 8; // alpha-only change still repaints
  assert.deepEqual(dirtyTiles(a, c, W, H).tiles, [0]);
  // Geometry mismatch / missing frame: honest full repaint, no stale tiles.
  assert.equal(dirtyTiles(a, new Uint8Array(16), W, H).full, true);
  assert.equal(dirtyTiles(null, a, W, H).full, true);
  assert.equal(dirtyTiles(a, a, 0, H).full, true);
});
