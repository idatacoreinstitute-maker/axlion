// Macher triple-arch lanes: CPU generation-adjacent, GPU diffusion,
// TPU blocked/unproven. Pure planner tests, no spend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MACHER_LANES, MACHER_LANE_INFO, routeMacherTask, macherLanePlan } from '../shared/macherLanes.mjs';
import { validateGroloRequest } from '../shared/groloValidation.mjs';

test('triple arch: cpu+gpu+tpu with honest status', () => {
  assert.deepEqual(MACHER_LANES, ['cpu', 'gpu', 'tpu']);
  assert.equal(MACHER_LANE_INFO.cpu.status, 'available');
  assert.equal(MACHER_LANE_INFO.gpu.status, 'live');
  assert.equal(MACHER_LANE_INFO.tpu.status, 'blocked-identity-verification');
  assert.match(MACHER_LANE_INFO.cpu.limits.join(' '), /No Wan diffusion/);
  assert.match(MACHER_LANE_INFO.cpu.limits.join(' '), /still burns GPU quota/);
});

test('CPU lane takes generation-adjacent tasks, refuses generation', () => {
  for (const id of ['prompt-check', 'dialogue-clean', 'segment-plan', 'audio-plan',
    'stitch', 'encode-mux', 'watermark', 'thumbnail', 'ab-frames', 'quality-metrics', 'package']) {
    assert.equal(routeMacherTask(id).lane, 'cpu', id);
  }
  for (const id of ['diffusion', 'vae-decode', 'neural-upscale', 'text-encode']) {
    assert.equal(routeMacherTask(id).lane, 'gpu', id);
    assert.match(routeMacherTask(id, { preferLane: 'cpu' }).error, /CPU lane|does not run/, id);
  }
  assert.match(routeMacherTask('diffusion', { preferLane: 'cpu' }).error, /hours-to-days/);
  assert.match(routeMacherTask('nope').error, /Unknown Macher task/);
  assert.match(routeMacherTask('stitch', { preferLane: 'quantum' }).error, /computeLane must be/);
});

test('TPU routes nothing until available AND parity-proven', () => {
  assert.match(routeMacherTask('diffusion', { preferLane: 'tpu' }).error, /identity verification/);
  assert.match(routeMacherTask('diffusion', { preferLane: 'tpu', tpuAvailable: true }).error, /unproven/);
  assert.equal(routeMacherTask('diffusion', { preferLane: 'tpu', tpuAvailable: true, tpuParityProven: true }).lane, 'tpu');
  // Default routing never picks TPU while blocked.
  assert.equal(macherLanePlan({ durationSeconds: 15 }).tpuTasks.length, 0);
});

test('lane plan: phases ordered, cpu/gpu split, segments, honest limits', () => {
  const plan = macherLanePlan({ durationSeconds: 15, watermark: true, dialogue: 'Hi.' });
  assert.equal(plan.arch, 'triple (cpu+gpu+tpu)');
  assert.equal(plan.segments, 3); // ceil(15*16/81)
  const phases = plan.tasks.map((t) => t.phase);
  assert.deepEqual(phases, [...phases].sort((a, b) =>
    ({ pre: 0, generate: 1, post: 2 })[a] - ({ pre: 0, generate: 1, post: 2 })[b]));
  assert.ok(plan.cpuTasks.includes('dialogue-clean'));
  assert.ok(plan.cpuTasks.includes('stitch'));
  assert.ok(plan.cpuTasks.includes('watermark'));
  assert.deepEqual(plan.gpuTasks, ['text-encode', 'diffusion', 'vae-decode']);
  assert.match(plan.honestLimits.join(' '), /generation-adjacent only/);
  assert.match(plan.honestLimits.join(' '), /2\.04x faster/);
  const noWm = macherLanePlan({ durationSeconds: 5, watermark: false });
  assert.equal(noWm.segments, 1);
  assert.ok(!noWm.cpuTasks.includes('watermark'));
  assert.ok(!noWm.cpuTasks.includes('stitch'));
  assert.ok(!noWm.cpuTasks.includes('dialogue-clean'));
});

test('validateGroloRequest computeLane: default gpu, cpu/tpu refused honestly', () => {
  assert.equal(validateGroloRequest({ prompt: 'cat' }).value.computeLane, 'gpu');
  assert.equal(validateGroloRequest({ prompt: 'cat', computeLane: 'gpu' }).value.computeLane, 'gpu');
  assert.match(validateGroloRequest({ prompt: 'cat', computeLane: 'cpu' }).error, /generation-adjacent/);
  assert.match(validateGroloRequest({ prompt: 'cat', computeLane: 'tpu' }).error, /identity verification/);
  assert.match(validateGroloRequest({ prompt: 'cat', computeLane: 'quantum' }).error, /computeLane must be/);
});
