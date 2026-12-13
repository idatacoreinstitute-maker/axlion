// App Store: real Flathub catalog via gated proxy, honest install
// paths (AstraOS launcher vs real Flatpak command for Linux).
// No network in tests: upstream fetch is mocked with fixtures shaped
// like the verified Flathub API v2 responses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  APPSTORE_CATEGORIES,
  APPSTORE_LAUNCHER_LABEL,
  APPSTORE_LINUX_LABEL,
  flatpakInstallCommand,
  formatStoreBytes,
  isValidAppId,
  normalizeStoreDetail,
  normalizeStoreHits,
  validLauncherUrl,
  validateStoreQuery,
  validateStoreRequest,
} from '../shared/appstore.mjs';
import { appStoreHandler } from '../netlify/lib/appstore.mjs';
import {
  installStoreApp,
  isStoreAppInstalled,
  parseInstalledStoreApps,
  uninstallStoreApp,
} from '../src/appstore.ts';
import {
  isLinuxTerminalRunning,
  registerLinuxCommandSender,
  sendLinuxCommand,
} from '../src/linux.ts';
import { ASTRAOS_APPS, ASTRAOS_APP_LABELS, filterApps, isAstraApp } from '../src/astraos.ts';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const store = readFileSync(new URL('../src/AppStore.tsx', import.meta.url), 'utf8');
const os = readFileSync(new URL('../src/AstraOS.tsx', import.meta.url), 'utf8');
const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const api = readFileSync(new URL('../api/[name].mjs', import.meta.url), 'utf8');
const fn = readFileSync(new URL('../netlify/functions/appstore.mjs', import.meta.url), 'utf8');

const FIREFOX_HIT = {
  app_id: 'org.mozilla.firefox',
  name: 'Firefox',
  summary: 'Fast, Private & Safe Web Browser',
  icon: 'https://dl.flathub.org/media/icons/128x128/org.mozilla.firefox.png',
  developer_name: 'Mozilla',
  project_license: 'MPL-2.0',
  installs_last_month: 205475,
};
const FIREFOX_DETAIL = {
  id: 'org.mozilla.firefox',
  name: 'Firefox',
  summary: 'Fast, Private & Safe Web Browser',
  description: '<p>Put your <b>privacy</b> first.</p><p>Second para.</p>',
  developer_name: 'Mozilla',
  project_license: 'MPL-2.0',
  icon: 'https://dl.flathub.org/media/icons/128x128/org.mozilla.firefox.png',
  screenshots: [{
    sizes: [
      { width: '624', src: 'https://dl.flathub.org/media/org.mozilla.firefox-stable/624x351/shot.png' },
      { width: '1248', src: 'https://dl.flathub.org/media/org.mozilla.firefox-stable/1248x702/shot.png' },
      { width: '9999', src: 'https://evil.example/shot.png' },
    ],
  }],
  urls: { homepage: 'https://www.mozilla.org/firefox/' },
  releases: [{ version: '162.0', type: 'stable' }],
  categories: ['Network', 'WebBrowser'],
};
const FIREFOX_SUMMARY = { download_size: 132491374, installed_size: 352071680 };

test('appstore is the 11th AstraOS app, labelled, searchable', () => {
  assert.equal(ASTRAOS_APPS.length, 12);
  assert.equal(isAstraApp('appstore'), true);
  assert.equal(ASTRAOS_APP_LABELS.appstore, 'App Store');
  assert.deepEqual(filterApps('app store'), ['appstore']);
  assert.match(app, /case 'appstore':/);
  assert.match(app, /<AppStore/);
  assert.match(os, /appstore: '▦'/);
  assert.match(chat, /'linux', 'appstore', 'minicad', 'settings'/);
  assert.match(api, /appstore,/);
});

test('proxy request validation: allowlisted actions, fixed upstream paths', () => {
  assert.equal(validateStoreRequest({ action: 'popular' }).value.path,
    '/collection/popular?page=1&per_page=24');
  assert.equal(validateStoreRequest({ action: 'trending' }).value.path,
    '/collection/trending?page=1&per_page=24');
  assert.equal(validateStoreRequest({ action: 'category', category: 'Game' }).value.path,
    '/collection/category/Game?page=1&per_page=24');
  assert.ok(validateStoreRequest({ action: 'category', category: '../etc' }).error);
  assert.ok(validateStoreRequest({ action: 'category', category: 'Nope' }).error);
  const search = validateStoreRequest({ action: 'search', query: '  gimp  editor ' });
  assert.equal(search.value.path, '/search');
  assert.deepEqual(search.value.upstreamBody, { query: 'gimp editor', hitsPerPage: 24, page: 1 });
  assert.equal(validateStoreRequest({ action: 'detail', appId: 'org.mozilla.firefox' }).value.path,
    '/appstream/org.mozilla.firefox');
  assert.ok(validateStoreRequest({ action: 'detail', appId: '../../etc/passwd' }).error);
  assert.ok(validateStoreRequest({ action: 'fetch', url: 'https://evil.example' }).error);
  assert.ok(validateStoreRequest(null).error);
  for (const category of APPSTORE_CATEGORIES) {
    assert.ok(validateStoreRequest({ action: 'category', category }).value, category);
  }
});

test('query and app-id validation reject injection shapes', () => {
  assert.ok(validateStoreQuery('').error);
  assert.ok(validateStoreQuery('x'.repeat(81)).error);
  assert.ok(validateStoreQuery('a; rm -rf /').error);
  assert.ok(validateStoreQuery('<script>').error);
  assert.equal(validateStoreQuery('Visual Studio Code').value, 'Visual Studio Code');
  assert.equal(isValidAppId('org.mozilla.firefox'), true);
  assert.equal(isValidAppId('com.valvesoftware.Steam'), true);
  assert.equal(isValidAppId('firefox'), false);
  assert.equal(isValidAppId('org.mozilla.firefox; rm -rf'), false);
  assert.equal(isValidAppId('org.mozilla.firefox$(id)'), false);
  assert.equal(isValidAppId(''), false);
  assert.equal(flatpakInstallCommand('org.mozilla.firefox'),
    'flatpak install flathub org.mozilla.firefox');
  assert.equal(flatpakInstallCommand('x; reboot'), null);
});

test('launcher URL validation: https public hosts only', () => {
  assert.equal(validLauncherUrl('https://www.mozilla.org/firefox/'),
    'https://www.mozilla.org/firefox/');
  assert.equal(validLauncherUrl('http://www.mozilla.org/'), null);
  assert.equal(validLauncherUrl('https://user:pass@www.mozilla.org/'), null);
  assert.equal(validLauncherUrl('https://localhost/admin'), null);
  assert.equal(validLauncherUrl('https://192.168.1.1/'), null);
  assert.equal(validLauncherUrl('javascript:alert(1)'), null);
  assert.equal(validLauncherUrl(null), null);
});

test('normalization: hits dedupe, detail strips HTML, images pinned to Flathub media', () => {
  const apps = normalizeStoreHits({ hits: [FIREFOX_HIT, FIREFOX_HIT, { app_id: 'bad id', name: 'X' }, null] });
  assert.equal(apps.length, 1);
  assert.equal(apps[0].developer, 'Mozilla');
  assert.equal(apps[0].installsLastMonth, 205475);
  const detail = normalizeStoreDetail(FIREFOX_DETAIL, FIREFOX_SUMMARY);
  assert.equal(detail.homepage, 'https://www.mozilla.org/firefox/');
  assert.equal(detail.version, '162.0');
  assert.equal(detail.description, 'Put your privacy first. Second para.');
  assert.deepEqual(detail.screenshots,
    ['https://dl.flathub.org/media/org.mozilla.firefox-stable/1248x702/shot.png']);
  assert.equal(detail.flatpakCommand, 'flatpak install flathub org.mozilla.firefox');
  assert.equal(formatStoreBytes(detail.downloadSize), '126 MB');
  assert.equal(normalizeStoreDetail({ id: 'nope' }), null);
  assert.equal(normalizeStoreDetail(FIREFOX_DETAIL, null).downloadSize, null);
});

function mockFetch(routes) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url, options });
    const route = routes.find((r) => url.includes(r.match));
    if (!route) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: route.status === undefined || route.status < 300, status: route.status ?? 200, json: async () => route.data };
  };
  impl.calls = calls;
  return impl;
}

test('proxy handler: popular/search/detail normalize, host fixed, no cookies forwarded', async () => {
  const fetchImpl = mockFetch([
    { match: '/collection/popular', data: { hits: [FIREFOX_HIT] } },
    { match: '/search', data: { hits: [FIREFOX_HIT] } },
    { match: '/appstream/org.mozilla.firefox', data: FIREFOX_DETAIL },
    { match: '/summary/org.mozilla.firefox', data: FIREFOX_SUMMARY },
  ]);
  const event = (body) => ({
    httpMethod: 'POST',
    headers: { cookie: 'secret=1', 'x-axlion-access-code': 'nope' },
    body: JSON.stringify(body),
  });
  const popular = JSON.parse((await appStoreHandler(event({ action: 'popular' }), fetchImpl)).body);
  assert.equal(popular.apps[0].name, 'Firefox');
  const detail = JSON.parse((await appStoreHandler(
    event({ action: 'detail', appId: 'org.mozilla.firefox' }), fetchImpl,
  )).body);
  assert.equal(detail.app.version, '162.0');
  assert.equal(detail.app.installedSize, FIREFOX_SUMMARY.installed_size);
  for (const call of fetchImpl.calls) {
    assert.ok(call.url.startsWith('https://flathub.org/api/v2/'), call.url);
    assert.equal(call.options.headers.Cookie, undefined);
    assert.equal(call.options.headers.cookie, undefined);
    assert.equal(call.options.redirect, 'error');
  }
  const bad = await appStoreHandler(event({ action: 'detail', appId: '../x' }), fetchImpl);
  assert.equal(bad.statusCode, 400);
  const wrongMethod = await appStoreHandler({ httpMethod: 'GET', headers: {}, body: null }, fetchImpl);
  assert.equal(wrongMethod.statusCode, 405);
});

test('proxy handler: upstream failure and missing app are exact errors', async () => {
  const down = async () => { throw new Error('socket hang up'); };
  const res = await appStoreHandler(
    { httpMethod: 'POST', headers: {}, body: JSON.stringify({ action: 'popular' }) }, down,
  );
  assert.equal(res.statusCode, 502);
  assert.match(JSON.parse(res.body).error, /Flathub request failed: socket hang up/);
  const missing = mockFetch([]);
  const res2 = await appStoreHandler(
    { httpMethod: 'POST', headers: {}, body: JSON.stringify({ action: 'detail', appId: 'org.example.Nope' }) },
    missing,
  );
  assert.equal(res2.statusCode, 404);
  assert.match(JSON.parse(res2.body).error, /Flathub has no app/);
});

test('function is access-gated fail-closed like the others', () => {
  assert.match(fn, /accessGate/);
  assert.match(fn, /if \(blocked\) return blocked;/);
});

test('installed launchers: install/uninstall/parse round-trip, junk drops', () => {
  const detail = normalizeStoreDetail(FIREFOX_DETAIL, FIREFOX_SUMMARY);
  let installed = installStoreApp([], detail, 123);
  assert.equal(isStoreAppInstalled(installed, 'org.mozilla.firefox'), true);
  assert.equal(installed[0].homepage, 'https://www.mozilla.org/firefox/');
  installed = installStoreApp(installed, detail, 456); // refresh, no dupe
  assert.equal(installed.length, 1);
  assert.equal(installed[0].installedAt, 456);
  const parsed = parseInstalledStoreApps([
    ...installed,
    { id: 'bad id', name: 'Junk' },
    { id: 'org.example.App', name: 'Evil', homepage: 'javascript:alert(1)', icon: 'https://evil.example/i.png' },
    null,
  ]);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].homepage, null);
  assert.equal(parsed[1].icon, null);
  assert.deepEqual(uninstallStoreApp(installed, 'org.mozilla.firefox'), []);
  assert.deepEqual(parseInstalledStoreApps('junk'), []);
});

test('linux command bus: only sends while guest running, single line only', () => {
  registerLinuxCommandSender(null);
  assert.equal(isLinuxTerminalRunning(), false);
  assert.equal(sendLinuxCommand('flatpak install flathub org.mozilla.firefox'), false);
  const sent = [];
  registerLinuxCommandSender((cmd) => sent.push(cmd));
  assert.equal(isLinuxTerminalRunning(), true);
  assert.equal(sendLinuxCommand('flatpak install flathub org.mozilla.firefox'), true);
  assert.deepEqual(sent, ['flatpak install flathub org.mozilla.firefox\n']);
  assert.equal(sendLinuxCommand('echo hi\nrm -rf /'), false);
  registerLinuxCommandSender(null);
});

test('honesty labels and UI wiring: launcher vs Linux, credit, no fake install', () => {
  assert.match(APPSTORE_LAUNCHER_LABEL, /launcher, not the Linux binary/);
  assert.match(APPSTORE_LINUX_LABEL, /Flathub has no 32-bit builds/);
  assert.match(APPSTORE_LINUX_LABEL, /store is apk/);
  assert.match(APPSTORE_LINUX_LABEL, /Nothing is installed in Linux/);
  assert.match(APPSTORE_LINUX_LABEL, /flatpak stays Fedora\/real-Linux only/);
  assert.match(APPSTORE_LINUX_LABEL, /real graphical App Store/);
  assert.match(APPSTORE_LINUX_LABEL, /Browser \(Epiphany, multi-tab\)/);
  assert.match(APPSTORE_LINUX_LABEL, /Guest installs need an internet mode on/);
  assert.doesNotMatch(APPSTORE_LINUX_LABEL, /no network yet/);
  assert.match(store, /Install in AstraOS/);
  assert.match(store, /Install in Linux/);
  assert.match(store, /APPSTORE_LAUNCHER_LABEL/);
  assert.match(store, /APPSTORE_LINUX_LABEL/);
  assert.match(store, /sendLinuxCommand/);
  assert.match(store, /Installed \(\{installed\.length\}\)/);
  assert.match(os, /Installed from App Store/);
  assert.match(os, /data-installed-app/);
  assert.match(app, /installedLaunchers=\{installedStoreApps\}/);
  assert.match(app, /installedStoreKey\(profile\.ownerId\)/);
  assert.match(chat, /Never claim an app installed in Linux/);
  assert.match(readme, /## App Store \(real Flathub catalog\)/);
  assert.match(readme, /all 12 apps/);
});
