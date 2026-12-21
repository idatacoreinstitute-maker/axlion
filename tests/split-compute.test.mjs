import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_CALC_MODEL, scoreDevice, pickMode, validateCalcPlan, computeDesktop, computeBootPlan } from '../shared/splitCompute.mjs';
import { splitCompute } from '../netlify/lib/splitCompute.mjs';

test('model pinned to Qwen', () => assert.equal(AI_CALC_MODEL, 'qwen/qwen3.8-27b'));
test('strong device stays local', () => {
  assert.equal(pickMode({ cores: 8, memoryGb: 8, benchMs: 40, fps: 60 }).mode, 'local');
});
test('mid device splits: server calculates, device paints', () => {
  const r = pickMode({ cores: 4, memoryGb: 4, benchMs: 200, fps: 45 });
  assert.equal(r.mode, 'split');
});
test('below-grade hardware gets remote-render', () => {
  assert.equal(pickMode({ cores: 2, memoryGb: 2, benchMs: 400, fps: 20 }).mode, 'remote-render');
});
test('no server forces local', () => {
  assert.equal(pickMode({ cores: 2, memoryGb: 2, benchMs: 400, fps: 20 }, { serverReachable: false }).mode, 'local');
});
test('AI plan is clamped, geometry never trusted', () => {
  const p = validateCalcPlan({ iconSize: 9999, wallpaperHue: -50, density: 'wild', services: ['dbus', 'rm -rf /', 42], appOrder: ['Browser'] });
  assert.equal(p.iconSize, 72); assert.equal(p.wallpaperHue, 0);
  assert.equal(p.density, 'comfortable'); assert.deepEqual(p.services, ['dbus']);
});
test('draw list is tiny vs a frame', () => {
  const d = computeDesktop({ width: 1024, height: 768 });
  assert.ok(d.paintOps >= 15);
  assert.ok(d.approxBytes < 4000, `${d.approxBytes}B`);
  assert.ok(d.draw.some((o) => o.op === 'icon' && o.app === 'Browser'));
});
test('app order from AI calc respected', () => {
  const d = computeDesktop({ plan: { appOrder: ['Arkons', 'Browser'] } });
  const icons = d.draw.filter((o) => o.op === 'icon');
  assert.equal(icons[0].app, 'Arkons'); assert.equal(icons[1].app, 'Browser');
});
test('boot plan drops optional on weak score', () => {
  const weak = computeBootPlan({ score: 20 });
  assert.ok(!weak.services.includes('animations'));
  assert.ok(weak.services.includes('desktop'));
});
test('splitCompute uses Qwen lane, validates output', async () => {
  const runChain = async ({ requestedModel }) => {
    assert.equal(requestedModel, 'qwen/qwen3.8-27b');
    return { model: requestedModel, provider: 'groq', message: { content: '{"density":"compact","iconSize":40,"appOrder":["Terminal"]}' } };
  };
  const r = await splitCompute({ profile: { cores: 4, memoryGb: 4, benchMs: 200, fps: 45 }, runChain });
  assert.equal(r.mode, 'split'); assert.equal(r.aiUsed, true);
  assert.equal(r.draw.filter((o) => o.op === 'icon')[0].app, 'Terminal');
});
test('AI failure falls back deterministic, labelled', async () => {
  const runChain = async () => { throw new Error('no key'); };
  const r = await splitCompute({ profile: { cores: 4, memoryGb: 4, benchMs: 200, fps: 45 }, runChain });
  assert.equal(r.aiUsed, false); assert.ok(r.draw.length > 0);
});
test('score monotonic', () => {
  assert.ok(scoreDevice({ cores: 8, memoryGb: 8, benchMs: 40, fps: 60 }) > scoreDevice({ cores: 2, memoryGb: 2, benchMs: 400, fps: 20 }));
});
