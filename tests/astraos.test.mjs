// AstraOS desktop: one sidebar button, every feature app inside the
// OS, window manager, and AstraOS's own cursor. Pure logic from
// src/astraos.ts plus wiring checks on App/AstraOS/styles/chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASTRAOS_APPS,
  ASTRAOS_APP_LABELS,
  EMPTY_OS_STATE,
  closeWindow,
  cursorKindForTarget,
  defaultWindowRect,
  focusWindow,
  isAstraApp,
  minimizeWindow,
  moveWindow,
  openApps,
  openWindow,
  resizeWindow,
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
    'terminal', 'files', 'settings',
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
  // Dock click / reopen un-minimizes and focuses.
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
  assert.ok(s.windows.browser.y <= DESKTOP.height - 64 - 44);
  s = moveWindow(s, 'browser', -99999, -50, DESKTOP);
  assert.ok(s.windows.browser.x >= -(s.windows.browser.width - 120));
  assert.equal(s.windows.browser.y, 0);

  s = resizeWindow(s, 'browser', 10, 10, DESKTOP);
  assert.equal(s.windows.browser.width, 300);
  assert.equal(s.windows.browser.height, 240);
  s = resizeWindow(s, 'browser', 99999, 99999, DESKTOP);
  assert.ok(s.windows.browser.width <= DESKTOP.width - 8);
});

test('mobile windows open near-full-screen above the dock, no overflow', () => {
  const rect = defaultWindowRect(0, PHONE);
  assert.equal(rect.x, 8);
  assert.equal(rect.width, PHONE.width - 16);
  assert.ok(rect.y + rect.height <= PHONE.height - 64);
  const desk = defaultWindowRect(0, DESKTOP);
  assert.ok(desk.width >= 560 && desk.x + desk.width <= DESKTOP.width);
  // Cascade: later windows offset, still on-screen.
  const cascaded = defaultWindowRect(3, DESKTOP);
  assert.ok(cascaded.x > desk.x);
  assert.ok(cascaded.x + cascaded.width <= DESKTOP.width);
});

test('own cursor kinds: text, pointer, grab, crosshair, grabbing', () => {
  assert.equal(cursorKindForTarget({ tagName: 'INPUT' }), 'text');
  assert.equal(cursorKindForTarget({ tagName: 'TEXTAREA' }), 'text');
  assert.equal(cursorKindForTarget({ tagName: 'BUTTON' }), 'pointer');
  assert.equal(cursorKindForTarget({ tagName: 'DIV', isClickable: true }), 'pointer');
  assert.equal(cursorKindForTarget({ tagName: 'HEADER', isTitleBar: true }), 'grab');
  assert.equal(cursorKindForTarget({ tagName: 'DIV', isBrowserHead: true }), 'crosshair');
  assert.equal(cursorKindForTarget({ tagName: 'CANVAS', isAnimatusStage: true }), 'crosshair');
  assert.equal(cursorKindForTarget({ tagName: 'DIV', dragging: true }), 'grabbing');
  assert.equal(cursorKindForTarget({ tagName: 'P' }), 'default');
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
  assert.match(app, /<Neois/);
  assert.match(app, /<Animatus/);
  assert.match(app, /<SelfHeal/);
});

test('wiring: desktop icons, dock, clock, window controls, own cursor', () => {
  const os = readFileSync(new URL('../src/AstraOS.tsx', import.meta.url), 'utf8');
  assert.match(os, /ASTRAOS_APPS\.map/);
  assert.match(os, /os-desktop-icons/);
  assert.match(os, /os-dock/);
  assert.match(os, /os-clock/);
  assert.match(os, /os-running-dot/);
  assert.match(os, /Minimize \$\{label\}/);
  assert.match(os, /Maximize \$\{label\}/);
  assert.match(os, /Close \$\{label\}/);
  assert.match(os, /os-titlebar/);
  assert.match(os, /os-resize-handle/);
  // Minimized windows stay mounted.
  assert.match(os, /display: win\.minimized \? 'none' : undefined/);
  // Own cursor: element, kinds, ripple, reduced motion, touch ripple.
  assert.match(os, /os-cursor os-cursor-\$\{cursorKind\}/);
  assert.match(os, /os-cursor-ripple/);
  assert.match(os, /prefers-reduced-motion/);
  assert.match(os, /pointerType === 'touch'/);
  assert.match(os, /cursorRef\.current/);
  // No fake desktop / VM claims.
  assert.match(os, /not a bootable OS\/VM/);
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
