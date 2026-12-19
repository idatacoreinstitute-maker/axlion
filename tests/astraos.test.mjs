// AstraOS IS the real Linux desktop (Afraz 2026-12-13 correction:
// "MAKE LINUX THE REAL OS NOT THE OS IN THE APP" + "Linux with
// win11 shell"). No web OS shell: sidebar button boots Linux
// fullscreen, feature apps are ?app= deep links + guest icons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  DEEP_LINK_APPS,
  DEEP_LINK_LABELS,
  isDeepLinkApp,
  searchForView,
  viewFromSearch,
} from '../src/deeplink.ts';
import { SIDEBAR_VIEWS } from '../src/lib.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../src/App.tsx');
const linuxApp = read('../src/LinuxApp.tsx');
const css = read('../src/styles.css');
const chat = read('../netlify/functions/chat.mjs');
const readme = read('../README.md');

test('sidebar has exactly one AstraOS button; no Alta/Email', () => {
  assert.equal(SIDEBAR_VIEWS[0], 'astraos'); assert.ok(SIDEBAR_VIEWS.length > 1); assert.equal(new Set(SIDEBAR_VIEWS).size, SIDEBAR_VIEWS.length);
  assert.match(app, /astraos-button/);
  assert.match(app, /\(\) => go\('astraos'\)/); assert.match(app, /a\.view !== 'astraos'/);
  const sidebar = app.slice(app.indexOf('astraos-button'), app.indexOf('astraos-button') + 600);
  assert.match(sidebar, /selfHealPending/);
});

test('no web OS shell: AstraOS.tsx/astraos.ts gone, no shell CSS', () => {
  assert.equal(existsSync(new URL('../src/AstraOS.tsx', import.meta.url)), false);
  assert.equal(existsSync(new URL('../src/astraos.ts', import.meta.url)), false);
  assert.doesNotMatch(app, /from '\.\/AstraOS'|from '\.\/astraos'|openWindow|os-taskbar/);
  assert.doesNotMatch(css, /\.os-taskbar|\.astraos-desktop|\.os-start-menu/);
});

test('AstraOS boots Linux fullscreen with minimal overlay, auto-boot', () => {
  assert.match(app, /<LinuxApp onExit=\{\(\) => go\('comms'\)\} hidden=\{view !== 'astraos'\} \/>/);
  assert.match(app, /shell-astraos/);
  assert.match(css, /\.shell-astraos \.sidebar/);
  assert.match(linuxApp, /astraos-linux-fullscreen/);
  assert.match(linuxApp, /astraos-overlay/);
  assert.match(linuxApp, /← Chat/);
  assert.match(linuxApp, /Power off/);
  assert.match(linuxApp, /AstraOS internet mode/);
  assert.match(linuxApp, /⌨ Terminal/);
  // Auto-boot alpine on open; boot screen honest about size/slow.
  assert.match(linuxApp, /bootedOnceRef/);
  assert.match(linuxApp, /void boot\('tiny-astraos', 'relay', displayMode\)/);
  assert.match(linuxApp, /first boot is slow/);
  assert.match(linuxApp, /ASTRAOS_FS_JSON_FILE/);
  assert.doesNotMatch(linuxApp, /Linux app|window inside/);
});

test('deep links: ?app= parses, aliases, canonical search', () => {
  for (const name of ['animatus', 'minicad', 'neois', 'selfheal', 'appstore',
    'browser', 'terminal', 'files', 'settings', 'cluster']) {
    assert.equal(viewFromSearch(`?app=${name}`), name, name);
    assert.equal(isDeepLinkApp(name), true, name);
    assert.ok(DEEP_LINK_LABELS[name], name);
  }
  assert.equal(viewFromSearch('?app=livemaker'), 'maker');
  assert.equal(viewFromSearch('?app=astraos'), 'astraos');
  assert.equal(viewFromSearch('?app=linux'), 'astraos');
  assert.equal(viewFromSearch('?app=alta'), null);
  assert.equal(viewFromSearch(''), null);
  assert.equal(viewFromSearch('?app='), null);
  assert.equal(searchForView('comms'), null);
  assert.equal(searchForView('astraos'), '?app=astraos');
  assert.equal(searchForView('animatus'), '?app=animatus');
  assert.equal(DEEP_LINK_APPS.includes('alta'), false);
});

test('feature apps render fullscreen with back-to-chat; tools deep-link', () => {
  assert.match(app, /viewFromSearch\(window\.location\.search\)/);
  assert.match(app, /searchForView\(target\)/);
  assert.match(app, /renderAppContent\(view\)/);
  assert.match(app, /← Chat/);
  for (const appId of DEEP_LINK_APPS) {
    assert.match(app, new RegExp(`case '${appId}':`), appId);
  }
  assert.match(app, /case 'open_app'/);
  assert.match(app, /deepLink: `\?app=\$\{app\}`/);
  assert.match(app, /AstraOS is the real Linux desktop; booting it fullscreen/);
  for (const tool of ['animatus_create', 'self_heal_run', 'neois_run']) {
    assert.match(app, new RegExp(`case '${tool}'`));
  }
});

test('guest config: Axlion desktop icons + Win11 taskbar in configure2', () => {
  const cfg = readFileSync(
    '/home/hatch/workspace/axlion-linux-image/configure2.py', 'utf8');
  for (const name of ['animatus', 'minicad', 'neois', 'selfheal', 'livemaker', 'cluster']) {
    assert.match(cfg, new RegExp(`axlion-${name}\\.desktop`), name);
    assert.match(cfg, new RegExp(`axlion\\.vercel\\.app/\\?app=${name}`), name);
  }
  assert.match(cfg, /security code gate applies/);
  // Win11-feel shell inside guest: centered panel, whisker Start,
  // docklike, launchers, systray, clock.
  assert.match(cfg, /whiskermenu/);
  assert.match(cfg, /docklike/);
  assert.match(cfg, /axlion-files\.desktop/);
  assert.match(cfg, /axlion-terminal\.desktop/);
  assert.match(cfg, /systray/);
  assert.match(cfg, /AstraOS Start/);
  // Desktop icon files exist in the built rootfs.
  for (const name of ['animatus', 'minicad', 'neois', 'selfheal',
    'appstore', 'browser', 'terminal', 'files', 'settings']) {
    assert.ok(existsSync(
      `/home/hatch/workspace/axlion-linux-image/rootfs/home/axlion/Desktop/axlion-${name}.desktop`,
    ), name);
  }
});

test('chat prompt + README: Linux is the OS, deep links, real installs', () => {
  assert.match(chat, /AstraOS IS the real Linux desktop/);
  assert.match(chat, /no web OS shell/);
  assert.match(chat, /\?app=animatus/);
  assert.match(chat, /real installs happen inside AstraOS/);
  assert.doesNotMatch(chat, /apps open as windows|launcher icon opening/);
  assert.match(readme, /Linux IS the OS|real Linux desktop/);
  assert.match(readme, /\?app=animatus/);
  assert.doesNotMatch(readme, /Install in AstraOS\*\* adds a launcher/);
});
