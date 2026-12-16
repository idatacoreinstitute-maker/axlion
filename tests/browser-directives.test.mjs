import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const browseFn = readFileSync(
  new URL('../netlify/functions/browse.mjs', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const webgpu = readFileSync(
  new URL('../src/minicadWebgpu.ts', import.meta.url), 'utf8');
const minicad = readFileSync(new URL('../src/MiniCad.tsx', import.meta.url), 'utf8');

test('warm Chromium reuse: same process, isolated context per request', () => {
  assert.match(browseFn, /warmBrowserPromise/);
  assert.match(browseFn, /createBrowserContext\(\)/);
  assert.match(browseFn, /context\.close\(\)/);
  assert.doesNotMatch(browseFn, /browser\.close\(\)/);
});

test('trimmed full Chromium flags, YouTube autoplay + settle', () => {
  assert.match(browseFn, /--disable-extensions/);
  assert.match(browseFn, /--disable-sync/);
  assert.match(browseFn, /--autoplay-policy=no-user-gesture-required/);
  assert.match(browseFn, /isYouTube/);
  assert.match(browseFn, /waitForSelector\('video'/);
  assert.match(browseFn, /Math\.max\(request\.waitMs, 2_500\)/);
});

test('no-refresh click: previous screenshot stays under new one', () => {
  assert.match(app, /screenshotSwap\(prevScreenshotSrc/);
  assert.match(browseFn, /waitAfterAction/);
});

test('MiniCAD iGPU WebGL, no WebGPU dependency', () => {
  // minicadWebgpu.ts stays on disk for later, unbundled.
  assert.match(webgpu, /browsers do not expose Vulkan/);
  assert.doesNotMatch(minicad, /MiniCadWebgpu|minicadWebgpu/);
  assert.match(minicad, /detectWebglInfo\(canvas\)/);
  assert.match(minicad, /iGPU .*WebGL2/);
});
