// Gate-always tests (Afraz 2026-12-14): the security-code gate prompts
// on every fresh load. No remembered unlock in cookies, localStorage,
// sessionStorage, IndexedDB, or device/hardware profile; code is
// memory-only for the page session. Fake codes only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  INITIAL_GATE_STATE,
  PERSISTED_UNLOCK_KEYS,
  createGateSession,
  purgePersistedUnlock,
} from '../src/gate.ts';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const lib = readFileSync(new URL('../src/lib.ts', import.meta.url), 'utf8');
const gate = readFileSync(new URL('../src/gate.ts', import.meta.url), 'utf8');

test('fresh load starts locked; reload (new session) requires the gate again', () => {
  assert.equal(INITIAL_GATE_STATE, 'locked');
  const first = createGateSession();
  assert.equal(first.state(), 'locked');
  assert.equal(first.code(), '');
  first.unlock('test-code');
  assert.equal(first.state(), 'unlocked');
  // Reload / tab close = a brand-new session: locked, no code carried.
  const reloaded = createGateSession();
  assert.equal(reloaded.state(), 'locked');
  assert.equal(reloaded.code(), '');
  first.lock();
  assert.equal(first.state(), 'locked');
  assert.equal(first.code(), '');
});

test('legacy persisted unlock keys are purged from both storages', () => {
  const removed = { local: [], session: [] };
  const fake = (bucket) => ({
    removeItem: (key) => removed[bucket].push(key),
  });
  purgePersistedUnlock([fake('local'), fake('session'), null, undefined]);
  assert.deepEqual(removed.local, [...PERSISTED_UNLOCK_KEYS]);
  assert.deepEqual(removed.session, [...PERSISTED_UNLOCK_KEYS]);
  assert.ok(PERSISTED_UNLOCK_KEYS.includes('axlion.accessCode'));
});

test('no persisted unlock is ever written: code is memory-only', () => {
  // The old remembered-unlock path is gone from lib + App.
  assert.doesNotMatch(lib, /save\('accessCode'/);
  assert.doesNotMatch(lib, /load<string>\('accessCode'/);
  assert.doesNotMatch(lib, /getStoredAccessCode/);
  assert.doesNotMatch(app, /getStoredAccessCode/);
  assert.doesNotMatch(app, /verifyAccessCode\(stored\)/);
  // Unlock writes only to the in-memory session, then purges legacy keys.
  assert.match(lib, /gateSession\.unlock\(code\)/);
  assert.match(lib, /purgeBrowserPersistedUnlock\(\)/);
  assert.match(lib, /const code = gateSession\.code\(\)/);
  // Gate module itself touches no storage/cookie/IndexedDB writes.
  assert.doesNotMatch(gate, /setItem|document\.cookie\s*=|indexedDB\.open/);
});

test('App locks every load and renders gate before chat/tools', () => {
  assert.match(app, /useState<'locked' \| 'unlocked'>\('locked'\)/);
  assert.doesNotMatch(app, /'checking'/);
  // Empty-code probe only surfaces the not-configured setup message;
  // it can never unlock (verify requires a non-empty correct code).
  assert.match(app, /verifyAccessCode\(''\)/);
  assert.match(lib, /res\.ok && data\.ok && code/);
  // Lock screen return happens before the shell/chat render.
  const gateRender = app.indexOf("if (gate !== 'unlocked')");
  const shellRender = app.indexOf('className={`shell');
  assert.ok(gateRender > -1 && shellRender > gateRender);
  assert.match(app, /Asked every time Axlion loads/);
});

test('Alta jar / identity / Supabase cannot bypass the gate', () => {
  // Those features still exist (not broken) but gate state never reads
  // them: initial state is a literal 'locked', unlock only via verify.
  assert.match(app, /browserSessionJar/);
  assert.match(app, /parseIdentityCookie/);
  assert.match(app, /supabaseConfigured/);
  const gateInit = app.match(/const \[gate, setGate\][^\n]*/)?.[0] ?? '';
  assert.match(gateInit, /'locked'/);
  assert.doesNotMatch(gateInit, /cookie|profile|supabase|sessionJar/i);
  const unlocks = [...app.matchAll(/setGate\('unlocked'\)/g)];
  assert.equal(unlocks.length, 1);
});
