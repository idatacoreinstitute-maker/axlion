import test from 'node:test'; import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lightningRestartPlan, formatCountdown, resumePollCountdown, LIGHTNING_STUDIOS_URL } from '../shared/lightningRestart.mjs';
import { createSharedComputer, registerNeois, proposeJob, approveJob, claimHeavyJob, checkpointHeavyJob, requestHeavyCheckpoint, stateToRows, rowsToState, NEOI_HEAVY_SESSION_MS } from '../shared/neoiCloud.mjs';

const heavy = (patch = {}) => ({ lane: 'heavy', status: 'running', sessionDeadlineAt: 1000 + NEOI_HEAVY_SESSION_MS, checkpoint: null, checkpointRequestedAt: 0, ...patch });

test('countdown phases, manual click only, no auto-click', () => {
  assert.equal(formatCountdown(3_661_000), '1:01:01');
  assert.equal(formatCountdown(61_000), '01:01');
  const p = lightningRestartPlan(heavy(), 1000);
  assert.equal(p.phase, 'running'); assert.equal(p.countdown, '4:00:00');
  assert.equal(p.autoClick, false); assert.equal(p.manualClickOnly, true);
  assert.equal(p.url, LIGHTNING_STUDIOS_URL); assert.match(p.url, /platform\.lightning\.ai/);
  assert.equal(lightningRestartPlan(heavy(), 1000 + NEOI_HEAVY_SESSION_MS - 10 * 60_000).phase, 'due-soon');
  assert.equal(lightningRestartPlan(heavy(), 1000 + NEOI_HEAVY_SESSION_MS + 1).phase, 'overdue');
  assert.equal(lightningRestartPlan(heavy({ status: 'approved', sessionDeadlineAt: 0 }), 1000).phase, 'queued-resume');
  assert.equal(lightningRestartPlan({ lane: 'route1', status: 'running' }, 1000).canCheckpoint, false);
  assert.equal(lightningRestartPlan(heavy({ status: 'done' }), 1000).phase, 'finished');
});

test('checkpoint requested vs saved is honest', () => {
  const req = lightningRestartPlan(heavy({ checkpointRequestedAt: 5000 }), 6000);
  assert.equal(req.checkpointSaved, false); assert.match(req.note, /not saved yet/);
  const saved = lightningRestartPlan(heavy({ checkpointRequestedAt: 5000, checkpoint: { seq: 1, updatedAt: 5500 } }), 6000);
  assert.equal(saved.checkpointSaved, true); assert.match(saved.note, /Safe to click Restart/);
  assert.equal(resumePollCountdown(0, 0).countdown, '00:15');
  assert.equal(resumePollCountdown(1000, 6000).countdown, '00:10');
});

test('requestHeavyCheckpoint records, worker checkpoint clears, rows roundtrip', () => {
  let s = registerNeois(createSharedComputer('o'), [{ id: 'webi', name: 'Webi' }]).state;
  const p = proposeJob(s, { neoiId: 'webi', tool: 'heavy.task', lane: 'heavy', args: { title: 'T', prompt: 'P' } });
  assert.match(requestHeavyCheckpoint(p.state, p.job.id, 1500).error, /cannot move/); // pending-approval
  s = approveJob(p.state, p.job.id, 1000).state;
  s = claimHeavyJob(s, 'render-heavy', 2000).state;
  const r = requestHeavyCheckpoint(s, p.job.id, 3000);
  assert.equal(r.job.checkpointRequestedAt, 3000);
  assert.ok(r.state.audit.some((e) => e.action === 'job.checkpoint-requested'));
  const back = rowsToState(stateToRows(r.state, 'o'), 'o');
  assert.equal(back.jobs[0].checkpointRequestedAt, 3000);
  s = checkpointHeavyJob(r.state, p.job.id, 'render-heavy', { seq: 1, step: 's', summary: 'cp' }, 4000).state;
  assert.equal(s.jobs[0].checkpointRequestedAt, 0);
  assert.equal(s.jobs[0].checkpoint.summary, 'cp');
});

test('UI wiring: 1-click opens Lightning, polls resume, never auto-clicks', () => {
  const ui = readFileSync(new URL('../src/LightningRestart.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Checkpoint \+ open Lightning \(you click Restart\)/);
  assert.match(ui, /never auto-clicks Lightning/);
  assert.match(ui, /LIGHTNING_RESUME_POLL_MS/);
  assert.doesNotMatch(ui, /\.click\(\)/);
  const panel = readFileSync(new URL('../src/NeoiCloud.tsx', import.meta.url), 'utf8');
  assert.match(panel, /LightningRestart/);
  const server = readFileSync(new URL('../netlify/lib/neoiCloud.mjs', import.meta.url), 'utf8');
  assert.match(server, /heavy-checkpoint-request/);
});
