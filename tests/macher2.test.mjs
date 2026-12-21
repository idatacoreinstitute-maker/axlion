// Macher 2.0 planner: measured constants, honest extrapolation,
// quota/approval gates, submit provenance guard. Pure, no burn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MACHER2_MEASURED, estimateMacher2, planMacher2, macher2Confirm81Plan,
} from '../shared/macher2.mjs';
import { validateGroloRequest } from '../shared/groloValidation.mjs';

test('measured constants match the 2026-12-20 watched benchmark', () => {
  assert.equal(MACHER2_MEASURED.segmentSeconds, 203.7);
  assert.equal(MACHER2_MEASURED.exactSegmentSeconds, 371.0);
  assert.equal(MACHER2_MEASURED.speedup, 1.821);
  assert.equal(MACHER2_MEASURED.grain.width, 192);
  assert.equal(MACHER2_MEASURED.grain.height, 112);
  assert.equal(MACHER2_MEASURED.injectSigma, 0.75037);
  assert.match(MACHER2_MEASURED.ssimVsExactGate, /eyeball motion/);
});

test('estimate: segments, waves, extrapolation labelled, 20s cap', () => {
  const e15 = estimateMacher2({ durationSeconds: 15 });
  assert.equal(e15.segments, 3);
  assert.equal(e15.waves, 2);
  assert.match(e15.estimateBasis, /EXTRAPOLATION/);
  assert.ok(e15.macher2WallMinutes < e15.exactWallMinutes);
  assert.ok(e15.quotaBurnHours > 0);
  assert.equal(estimateMacher2({ durationSeconds: 25 }).error,
    'Grolo clips are limited to 20 seconds for now.');
  assert.equal(estimateMacher2({ durationSeconds: 0 }).error,
    'Grolo clips are limited to 20 seconds for now.');
});

test('plan: grain approval gate, finite checks, not wired to submit', () => {
  const plan = planMacher2({ durationSeconds: 10 });
  assert.equal(plan.wiredToSubmit, false);
  assert.deepEqual(plan.stages.map((s) => s.stage), ['grain', 'approval', 'refine', 'ab']);
  assert.equal(plan.stages[0].approvalRequired, true);
  assert.match(plan.stages[0].note, /actual grain VIDEO/);
  assert.ok(plan.finiteChecks.length >= 6);
  assert.match(plan.honestLimits.join(' '), /extrapolation/);
});

test('quota guard refuses a burn quota cannot finish', () => {
  const low = planMacher2({ durationSeconds: 15, quotaHoursLeft: 0.1 });
  assert.match(low.error, /Quota guard/);
  assert.ok(low.estimate.quotaBurnHours > 0.1);
  const ok = planMacher2({ durationSeconds: 15, quotaHoursLeft: 15.12 });
  assert.equal(ok.error, undefined);
  assert.match(planMacher2({ quotaHoursLeft: -1 }).error, /never guess/);
});

test('81f confirm plan: arms ordered grain->warm->exact, burn stated', () => {
  const c = macher2Confirm81Plan({ quotaHoursLeft: 15.12 });
  assert.equal(c.confirm.frames, 81);
  assert.equal(c.confirm.watched, true);
  assert.match(c.confirm.order, /aborts before the exact burn/);
  assert.match(c.confirm.burnStatement, /Estimated session burn/);
  assert.match(c.confirm.burnStatement, /read live quota first/);
});

test('submit guard: macher2 refused honestly, macher1 default unchanged', () => {
  assert.equal(validateGroloRequest({ prompt: 'cat' }).value.strategy, 'macher1');
  const m2 = validateGroloRequest({ prompt: 'cat', durationSeconds: 10, strategy: 'macher2' });
  assert.match(m2.error, /not wired into submit yet/);
  assert.match(m2.error, /1\.821x/);
  assert.match(validateGroloRequest({ prompt: 'cat', strategy: 'turbo' }).error,
    /strategy must be/);
});
