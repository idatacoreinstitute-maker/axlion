import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { n4mLabel, n4mTools, n4mHonestNote, createMemory, searchMemories, forgetMemory, createApproval, decideApproval, pendingApprovals } from '../shared/n4m.mjs';
import { SIDEBAR_VIEWS } from '../src/lib.ts';
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/n4m.tsx', import.meta.url), 'utf8');

test('n4m lowercase everywhere + sidebar entry', () => {
  assert.equal(n4mLabel, 'n4m');
  assert.ok(SIDEBAR_VIEWS.includes('n4m'));
  assert.match(app, /n4m: 'n4m 1\.0'/);
  assert.doesNotMatch(app + panel, /N4M|N4m/);
});
test('memory: save/search/forget, empty rejected', () => {
  const a = createMemory({ id: '1', text: 'likes phonk', tag: 'music' }).memory;
  const b = createMemory({ id: '2', text: 'builds axlion' }).memory;
  assert.ok(createMemory({ text: '  ' }).error);
  assert.deepEqual(searchMemories([a, b], 'PHONK').map((m) => m.id), ['1']);
  assert.deepEqual(forgetMemory([a, b], '1').map((m) => m.id), ['2']);
});
test('approvals: pending -> decided, never executed', () => {
  const a = createApproval({ id: 'a1', title: 'post somewhere' }).approval;
  assert.equal(pendingApprovals([a]).length, 1);
  const r = decideApproval([a], 'a1', 'approved');
  assert.equal(r.approvals[0].status, 'approved');
  assert.equal(r.executed, false);
  assert.match(r.note, /Nothing ran/);
  assert.ok(decideApproval([a], 'nope', 'approved').error);
});
test('honest labels: local memory, external needs approval', () => {
  assert.match(n4mHonestNote, /this device only/);
  assert.match(n4mHonestNote, /does not sync/);
  const ext = n4mTools.find((t) => t.id === 'external.action');
  assert.equal(ext.approval, 'required');
});
