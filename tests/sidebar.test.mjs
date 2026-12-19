// Sidebar/settings rebuild 2026-12-19 + AstraOS one-button/cache fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIDEBAR_VIEWS } from '../src/lib.ts';
import { TINY_ASSET_VERSION, TINY_IMAGE } from '../src/linux.ts';
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const linuxApp = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/astraos-sw.js', import.meta.url), 'utf8');
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

test('sidebar: pinned apps, apps, pinned/recent chats, search, profile', () => {
  for (const label of ['Pinned apps', 'Pinned chats', 'Recent chats',
    'Search chats and apps', 'profile-card', 'pinnedApps', 'togglePinnedApp'])
    assert.match(app, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(css, /\.pinned-apps/); assert.match(css, /\.profile-card/);
  assert.ok(!SIDEBAR_VIEWS.includes('alta') && !SIDEBAR_VIEWS.includes('email'));
});

test('exactly one AstraOS button: pinned only, excluded from apps list', () => {
  assert.match(app, /a\.view !== 'astraos'/);
  assert.match(app, /a\.view === 'astraos' \|\| pinnedApps\.includes/);
  assert.equal([...SIDEBAR_VIEWS].filter((v) => v === 'astraos').length, 1);
});

test('settings: profile hero, stats, grouped cards', () => {
  for (const c of ['settings-hero', 'settings-stats', 'settings-card'])
    assert.match(app, new RegExp(c));
  assert.match(css, /\.settings-card/);
});

test('cache fix: versioned tiny assets, SW network-first, no-cache index', () => {
  assert.ok(TINY_ASSET_VERSION.length > 3);
  assert.match(TINY_IMAGE.kernelB64Url, /\?v=/);
  assert.match(TINY_IMAGE.initrdB64Url, /\?v=/);
  assert.match(sw, /astraos-blobs-v6/);
  assert.match(sw, /NETWORK-FIRST/);
  assert.match(linuxApp, /cache: 'no-cache'/);
  const hdr = Object.fromEntries(vercel.headers.map((h) => [h.source, h.headers[0].value]));
  assert.match(hdr['/index.html'], /no-cache/);
  assert.match(hdr['/assets/(.*)'], /immutable/);
});

test('overlay never eats clicks: marker + 6s shows desktop', () => {
  assert.match(linuxApp, /markerAtRef\.current > 6000/);
});
