// AstraOS boot speed (Afraz 2026-12-14: "make the load faster"
// = Linux guest boot, not bundle). Serial batching, parallel
// prefetch, non-blocking cache writes, faster pixel gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASTRAOS_PIXEL_GATE_MS,
  ASTRAOS_SERIAL_FLUSH_CHARS,
  ASTRAOS_SERIAL_FLUSH_MS,
  shouldFlushSerial,
} from '../src/linux.ts';
import { cacheManifest, prefetchManifestIdle } from '../src/precompute.ts';

const linuxApp = readFileSync(new URL('../src/LinuxApp.tsx', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/astraos-sw.js', import.meta.url), 'utf8');

test('serial batching: flush on marker, size, or interval only', () => {
  assert.equal(shouldFlushSerial('', 9999), false);
  assert.equal(shouldFlushSerial('booting', 0), false);
  assert.equal(shouldFlushSerial('booting', ASTRAOS_SERIAL_FLUSH_MS), true);
  assert.equal(shouldFlushSerial('x'.repeat(ASTRAOS_SERIAL_FLUSH_CHARS), 0), true);
  // Ready markers never wait on the batch timer.
  assert.equal(shouldFlushSerial('...GUI_READY', 0), true);
  assert.equal(shouldFlushSerial('astraos login:', 0), true);
  assert.ok(ASTRAOS_SERIAL_FLUSH_MS <= 150);
});

test('pixel gate polls faster than the old 400ms, still pixel-based', () => {
  assert.ok(ASTRAOS_PIXEL_GATE_MS <= 150);
  assert.match(linuxApp, /frameHasPaint\(data\)/);
});

test('prefetch: parallel within priority, priorities in order', async () => {
  const m = cacheManifest();
  let inFlight = 0;
  let maxInFlight = 0;
  const startedPriorities = [];
  const byUrl = new Map(m.map((e) => [e.url, e.priority]));
  const result = await prefetchManifestIdle(m, {
    fetchFn: async (url) => {
      startedPriorities.push(byUrl.get(url));
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight -= 1;
    },
    idle: (cb) => cb(),
  });
  assert.equal(result.percent, 100);
  assert.ok(maxInFlight > 1, `expected parallel fetch, max in flight ${maxInFlight}`);
  // No warm blob (priority 3) starts before snapshot (2) group:
  // started priorities are non-decreasing.
  const sorted = [...startedPriorities].sort((a, b) => a - b);
  assert.deepEqual(startedPriorities, sorted);
});

test('cache writes never block serving guest bytes', () => {
  // Service worker: waitUntil, not await cache.put before return.
  assert.match(sw, /event\.waitUntil\(cache\.put/);
  assert.doesNotMatch(sw, /await cache\.put/);
  // Snapshot parts: same non-blocking rule in LinuxApp.
  assert.doesNotMatch(linuxApp, /await cache\.put/);
  // Decompressed snapshot IDB write deferred to idle, not boot.
  assert.match(linuxApp, /requestIdleCallback/);
  // wasm/BIOS warmed in the same parallel wave as snapshot.
  assert.match(linuxApp, /warm\(LINUX_IMAGE\.wasmUrl\)/);
  assert.match(linuxApp, /warm\(LINUX_IMAGE\.biosUrl\)/);
  // Serial listener batches instead of setLog per byte.
  assert.match(linuxApp, /shouldFlushSerial\(serialBuffer/);
});
