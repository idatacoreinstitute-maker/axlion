// AstraOS desktop: one sidebar button, every feature app inside the
// OS, Windows 11 feel (centered taskbar + Start, snap, tray clock),
// window manager, and AstraOS's own Windows-style cursor. Pure logic
// from src/astraos.ts plus wiring checks on App/AstraOS/styles/chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASTRAOS_APPS,
  ASTRAOS_APP_LABELS,
  EMPTY_OS_STATE,
  OS_TASKBAR_HEIGHT,
  WINDOW_CONTROL_ORDER,
  applySnap,
  closeWindow,
  cursorKindForTarget,
  cycleFocus,
  defaultWindowRect,
  filterApps,
  focusWindow,
  isAstraApp,
  minimizeWindow,
  moveWindow,
  openApps,
  openWindow,
  recentApps,
  resizeWindow,
  snapRect,
  snapZoneForPointer,
  toggleMaximizeWindow,
  windowsByZ,
} from '../src/astraos.ts';
import { SIDEBAR_VIEWS } from '../src/lib.ts';

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

test('sidebar has exactly one AstraOS button; all apps live inside the OS', () => {
  assert.deepEqual([...SIDEBAR_VIEWS], ['astraos']);
  assert.deepEqual([...ASTRAOS_APPS], [
    'cluster', 'animatus', 'selfheal', 'neois', 'maker', 'browser',
    'terminal', 'linux', 'appstore', 'minicad', 'files', 'settings',
  ]);
  for (const app of ASTRAOS_APPS) assert.ok(ASTRAOS_APP_LABELS[app], app);
  assert.equal(isAstraApp('neois'), true);
  assert.equal(isAstraApp('alta'), false);
  assert.equal(isAstraApp('comms'), false);
});

test('window manager: open, focus z-order, minimize keeps, close removes', () => {
  let s = openWindow(EMPTY_OS_STATE, 'cluster', DESKTOP);
  s = openWindow(s, 'neois', DESKTOP);
  assert.equal(s.focused, 'neois');
  assert.deepEqual(openApps(s), ['cluster', 'neois']);
  assert.deepEqual(windowsByZ(s).map((w) => w.app), ['cluster', 'neois']);

  // Reopening an open app focuses it instead of duplicating.
  s = openWindow(s, 'cluster', DESKTOP);
  assert.equal(Object.keys(s.windows).length, 2);
  assert.equal(s.focused, 'cluster');
  assert.deepEqual(windowsByZ(s).map((w) => w.app), ['neois', 'cluster']);

  // Minimize: window stays (mounted, hidden), focus falls to the next.
  s = minimizeWindow(s, 'cluster');
  assert.equal(s.windows.cluster.minimized, true);
  assert.equal(s.focused, 'neois');
  // Taskbar click / reopen un-minimizes and focuses.
  s = focusWindow(s, 'cluster');
  assert.equal(s.windows.cluster.minimized, false);
  assert.equal(s.focused, 'cluster');

  s = closeWindow(s, 'cluster');
  assert.equal(s.windows.cluster, undefined);
  assert.equal(s.focused, 'neois');
  s = closeWindow(s, 'neois');
  assert.equal(s.focused, null);
  assert.deepEqual(openApps(s), []);
});

test('window manager: maximize/restore, move and resize are clamped', () => {
  let s = openWindow(EMPTY_OS_STATE, 'browser', DESKTOP);
  const before = { ...s.windows.browser };
  s = toggleMaximizeWindow(s, 'browser');
  assert.equal(s.windows.browser.maximized, true);
  // Maximized windows do not drag.
  assert.equal(moveWindow(s, 'browser', 500, 500, DESKTOP), s);
  s = toggleMaximizeWindow(s, 'browser');
  assert.equal(s.windows.browser.maximized, false);
  assert.equal(s.windows.browser.x, before.x);
  assert.equal(s.windows.browser.width, before.width);

  // Dragging far off-screen keeps the title bar reachable.
  s = moveWindow(s, 'browser', 99999, 99999, DESKTOP);
  assert.ok(s.windows.browser.x <= DESKTOP.width - 120);
  assert.ok(s.windows.browser.y <= DESKTOP.height - OS_TASKBAR_HEIGHT - 44);
  s = moveWindow(s, 'browser', -99999, -50, DESKTOP);
  assert.ok(s.windows.browser.x >= -(s.windows.browser.width - 120));
  assert.equal(s.windows.browser.y, 0);

  s = resizeWindow(s, 'browser', 10, 10, DESKTOP);
  assert.equal(s.windows.browser.width, 300);
  assert.equal(s.windows.browser.height, 240);
  s = resizeWindow(s, 'browser', 99999, 99999, DESKTOP);
  assert.ok(s.windows.browser.width <= DESKTOP.width - 8);
});

test('mobile windows open near-full-screen above the taskbar, no overflow', () => {
  const rect = defaultWindowRect(0, PHONE);
  assert.equal(rect.x, 8);
  assert.equal(rect.width, PHONE.width - 16);
  assert.ok(rect.y + rect.height <= PHONE.height - OS_TASKBAR_HEIGHT);
  const desk = defaultWindowRect(0, DESKTOP);
  assert.ok(desk.width >= 560 && desk.x + desk.width <= DESKTOP.width);
  // Cascade: later windows offset, still on-screen.
  const cascaded = defaultWindowRect(3, DESKTOP);
  assert.ok(cascaded.x > desk.x);
  assert.ok(cascaded.x + cascaded.width <= DESKTOP.width);
});

test('own cursor kinds: arrow, hand, I-beam, resize, busy, crosshair', () => {
  assert.equal(cursorKindForTarget({ tagName: 'INPUT' }), 'text');
  assert.equal(cursorKindForTarget({ tagName: 'TEXTAREA' }), 'text');
  assert.equal(cursorKindForTarget({ tagName: 'BUTTON' }), 'pointer');
  assert.equal(cursorKindForTarget({ tagName: 'DIV', isClickable: true }), 'pointer');
  assert.equal(cursorKindForTarget({ tagName: 'HEADER', isTitleBar: true }), 'grab');
  assert.equal(cursorKindForTarget({ tagName: 'DIV', isBrowserHead: true }), 'crosshair');
  assert.equal(cursorKindForTarget({ tagName: 'CANVAS', isAnimatusStage: true }), 'crosshair');
  assert.equal(cursorKindForTarget({ tagName: 'DIV', dragging: true }), 'grabbing');
  assert.equal(cursorKindForTarget({ tagName: 'SPAN', isResizeHandle: true }), 'resize-nwse');
  assert.equal(cursorKindForTarget({ tagName: 'DIV', resizing: true }), 'resize-nwse');
  assert.equal(cursorKindForTarget({ tagName: 'DIV', busy: true }), 'busy');
  assert.equal(cursorKindForTarget({ tagName: 'P' }), 'default');
});

test('window controls are in Windows order: minimize, maximize, close', () => {
  assert.deepEqual([...WINDOW_CONTROL_ORDER], ['minimize', 'maximize', 'close']);
});

test('snap: edges maximize / half-snap, restore kept, drag un-snaps', () => {
  assert.equal(snapZoneForPointer(640, 4, DESKTOP), 'maximize');
  assert.equal(snapZoneForPointer(2, 400, DESKTOP), 'left');
  assert.equal(snapZoneForPointer(DESKTOP.width - 2, 400, DESKTOP), 'right');
  assert.equal(snapZoneForPointer(640, 400, DESKTOP), null);
  // Top edge wins in the corners.
  assert.equal(snapZoneForPointer(2, 2, DESKTOP), 'maximize');

  const usable = DESKTOP.height - OS_TASKBAR_HEIGHT;
  assert.deepEqual(snapRect('left', DESKTOP), { x: 0, y: 0, width: 640, height: usable });
  assert.deepEqual(snapRect('right', DESKTOP), { x: 640, y: 0, width: 640, height: usable });
  assert.deepEqual(snapRect('maximize', DESKTOP), { x: 0, y: 0, width: DESKTOP.width, height: usable });

  let s = openWindow(EMPTY_OS_STATE, 'neois', DESKTOP);
  const floating = { ...s.windows.neois };
  s = applySnap(s, 'neois', 'left', DESKTOP);
  assert.equal(s.windows.neois.snapped, 'left');
  assert.equal(s.windows.neois.width, 640);
  assert.equal(s.windows.neois.restore.width, floating.width);
  // Re-snap to the other side still restores to the floating rect.
  s = applySnap(s, 'neois', 'right', DESKTOP);
  assert.equal(s.windows.neois.x, 640);
  assert.equal(s.windows.neois.restore.x, floating.x);
  // Dragging away un-snaps.
  s = moveWindow(s, 'neois', 100, 60, DESKTOP);
  assert.equal(s.windows.neois.snapped, undefined);
  // Snap to top maximizes; restore returns the floating rect.
  s = applySnap(s, 'neois', 'maximize', DESKTOP);
  assert.equal(s.windows.neois.maximized, true);
  s = toggleMaximizeWindow(s, 'neois');
  assert.equal(s.windows.neois.maximized, false);
  assert.equal(s.windows.neois.width, floating.width);
});

test('Start search filters apps; Recommended lists recent first', () => {
  assert.deepEqual(filterApps(''), [...ASTRAOS_APPS]);
  assert.deepEqual(filterApps('  '), [...ASTRAOS_APPS]);
  assert.deepEqual(filterApps('anim'), ['animatus']);
  assert.deepEqual(filterApps('NEOI'), ['neois']);
  assert.deepEqual(filterApps('model'), ['cluster']);
  assert.deepEqual(filterApps('zzz'), []);
  assert.ok(!filterApps('a').includes('alta'));

  let s = openWindow(EMPTY_OS_STATE, 'files', DESKTOP);
  s = openWindow(s, 'neois', DESKTOP);
  s = openWindow(s, 'browser', DESKTOP);
  assert.deepEqual(recentApps(s), ['browser', 'neois', 'files']);
  assert.deepEqual(recentApps(s, 2), ['browser', 'neois']);
  s = focusWindow(s, 'files');
  assert.deepEqual(recentApps(s), ['files', 'browser', 'neois']);
  assert.deepEqual(recentApps(EMPTY_OS_STATE), []);
});

test('Alt+Tab cycleFocus wraps in most-recent order', () => {
  let s = openWindow(EMPTY_OS_STATE, 'files', DESKTOP);
  assert.equal(cycleFocus(s), s);
  s = openWindow(s, 'neois', DESKTOP);
  s = openWindow(s, 'browser', DESKTOP);
  assert.equal(s.focused, 'browser');
  // Alt+Tab tap: jumps to the previous window, tap again toggles
  // back (focus raises z, so the pair swaps like real Alt+Tab).
  s = cycleFocus(s);
  assert.equal(s.focused, 'neois');
  s = cycleFocus(s);
  assert.equal(s.focused, 'browser');
  // Shift+Alt+Tab goes the other way in most-recent order.
  s = cycleFocus(s, -1);
  assert.equal(s.focused, 'files');
});

test('wiring: one AstraOS sidebar button, badge moves onto it', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /astraos-button/);
  assert.match(app, /onClick=\{\(\) => go\('astraos'\)\}/);
  assert.doesNotMatch(app, /SIDEBAR_VIEWS\.map/);
  // Self-Heal pending badge renders on the AstraOS button.
  const sidebar = app.slice(app.indexOf('astraos-button'), app.indexOf('astraos-button') + 600);
  assert.match(sidebar, /selfHealPending/);
  // Deep links/tools open OS windows, not sidebar views.
  assert.match(app, /openWindow\(prev, next as AstraAppId/);
  assert.match(app, /case 'open_app'/);
  assert.match(app, /astraosWindow: true/);
  for (const tool of ['animatus_create', 'self_heal_run', 'neois_run']) {
    assert.match(app, new RegExp(`case '${tool}'`));
  }
  assert.match(app, /go\('browser'\)/);
  assert.match(app, /go\('cluster'\)/);
  assert.match(app, /Open in Animatus/);
  // Every app renders inside a window; desktop stays mounted hidden.
  for (const appId of ASTRAOS_APPS) {
    assert.match(app, new RegExp(`case '${appId}':`));
  }
  assert.match(app, /hidden=\{view !== 'astraos'\}/);
  assert.match(app, /ownerLabel=\{profile\.email \?\? profile\.label\}/);
  assert.match(app, /<Neois/);
  assert.match(app, /<Animatus/);
  assert.match(app, /<SelfHeal/);
});

test('wiring: Win11 taskbar, Start menu, tray, snap, context menu, cursor', () => {
  const os = readFileSync(new URL('../src/AstraOS.tsx', import.meta.url), 'utf8');
  assert.match(os, /ASTRAOS_APPS\.map/);
  assert.match(os, /os-desktop-icons/);
  assert.match(os, /os-wallpaper/);
  // Centered taskbar: Start first, every app pinned, running dot,
  // system tray with COMMS + clock/date bottom-right.
  assert.match(os, /os-taskbar/);
  assert.match(os, /os-taskbar-center/);
  assert.match(os, /os-start-button/);
  assert.match(os, /aria-label="Start"/);
  assert.match(os, /os-tray/);
  assert.match(os, /os-clock/);
  assert.match(os, /os-clock-date/);
  assert.match(os, /os-running-dot/);
  assert.doesNotMatch(os, /os-dock/);
  // Start menu: search filtering, pinned grid, Recommended, owner
  // footer with Settings + COMMS; Esc / click-outside closes.
  assert.match(os, /os-start-menu/);
  assert.match(os, /Search apps/);
  assert.match(os, /filterApps\(startQuery\)/);
  assert.match(os, /Pinned/);
  assert.match(os, /Recommended/);
  assert.match(os, /recentApps\(state\)/);
  assert.match(os, /os-start-footer/);
  assert.match(os, /ownerLabel/);
  assert.match(os, /e\.key === 'Escape'/);
  assert.match(os, /closest\('\.os-start-menu, \.os-start-button'\)/);
  // Alt+Tab cycling.
  assert.match(os, /e\.altKey && e\.key === 'Tab'/);
  assert.match(os, /cycleFocus\(state/);
  // Desktop right-click menu with real actions only.
  assert.match(os, /onContextMenu/);
  assert.match(os, /os-context-menu/);
  assert.match(os, />\s*Refresh\s*</);
  assert.match(os, /Open Settings/);
  assert.match(os, /Back to COMMS/);
  // Window controls in Windows order, double-click title maximizes.
  assert.match(os, /WINDOW_CONTROL_ORDER\.map/);
  assert.match(os, /Minimize \$\{label\}/);
  assert.match(os, /Maximize \$\{label\}/);
  assert.match(os, /Close \$\{label\}/);
  assert.match(os, /os-titlebar/);
  assert.match(os, /onDoubleClick/);
  assert.match(os, /os-resize-handle/);
  // Snap: preview + drop, desktop pointer only (touch never snaps).
  assert.match(os, /os-snap-preview/);
  assert.match(os, /snapZoneForPointer/);
  assert.match(os, /applySnap\(state/);
  assert.match(os, /canSnap = e\.pointerType !== 'touch'/);
  // Minimized windows stay mounted.
  assert.match(os, /display: win\.minimized \? 'none' : undefined/);
  // Own cursor: element, kinds, ripple, reduced motion, touch ripple.
  assert.match(os, /os-cursor os-cursor-\$\{cursorKind\}/);
  assert.match(os, /os-cursor-ripple/);
  assert.match(os, /prefers-reduced-motion/);
  assert.match(os, /pointerType === 'touch'/);
  assert.match(os, /cursorRef\.current/);
  assert.match(os, /OsCursorGlyph/);
  // AstraOS branding, no Microsoft assets/trademarks, no VM claims.
  assert.doesNotMatch(os, /microsoft\.com|windows logo|ms-windows|Segoe MDL/i);
  assert.match(os, /not a bootable OS\/VM/);
});

test('wiring: Win11 CSS — acrylic taskbar/Start, bloom, close-red, mobile', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const osCss = css.slice(css.indexOf('AstraOS desktop'));
  assert.match(osCss, /\.os-wallpaper \{/);
  assert.match(osCss, /conic-gradient/);
  assert.match(osCss, /\.os-taskbar \{[^}]*backdrop-filter: blur/);
  assert.match(osCss, /\.os-taskbar \{[^}]*grid-template-columns: 1fr auto 1fr/);
  assert.match(osCss, /\.os-start-menu \{[^}]*left: 50%/);
  assert.match(osCss, /\.os-start-menu \{[^}]*backdrop-filter: blur/);
  assert.match(osCss, /\.os-desktop-icons \{[^}]*grid-auto-flow: column/);
  assert.match(osCss, /\.os-window \{[^}]*border-radius: 12px/);
  assert.match(osCss, /\.os-control-close:hover \{ background: #e81123/);
  assert.match(osCss, /\.os-snap-preview \{/);
  assert.match(osCss, /\.os-context-menu \{[^}]*backdrop-filter: blur/);
  assert.match(osCss, /\.os-taskbar-item\.active \.os-running-dot/);
  // Mobile: taskbar center scrolls, tray pinned, Start grid 4-wide.
  const mobile = osCss.slice(osCss.indexOf('@media (max-width: 820px)'));
  assert.match(mobile, /\.os-taskbar \{ grid-template-columns: minmax\(0, 1fr\) auto; \}/);
  assert.match(mobile, /\.os-start-grid \{ grid-template-columns: repeat\(4, 1fr\); \}/);
  assert.match(mobile, /grid-template-rows: repeat\(3, 100px\)/);
});

test('wiring: native cursor hidden only inside OS, cursor never blocks clicks', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.astraos-desktop, \.astraos-desktop \* \{ cursor: none !important; \}/);
  assert.match(css, /\.os-cursor \{[^}]*pointer-events: none/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(max-width: 820px\)/);
  // White minimal: desktop uses the calm palette, no dark console.
  assert.doesNotMatch(css.slice(css.indexOf('AstraOS desktop')), /#0[0-9a-f]{5}|background: #000/);
});

test('wiring: chat open_app knows astraos and the OS windows', () => {
  const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  assert.match(chat, /'comms', 'astraos', 'cluster'/);
  assert.match(chat, /one AstraOS button/);
  assert.match(chat, /'selfheal', 'neois', 'maker'/);
});
