import test from 'node:test';
import assert from 'node:assert/strict';
import { FLOW_CLIP_CREDITS, flowClipsPerDay, prepareFlowClip, approveFlowClip, flowImportReceipt } from '../shared/flowLane.mjs';
import { validaten4mTool, parsen4mToolProposal } from '../shared/n4mTools.mjs';

test('flow credit math: 10/clip, 50 last-known = 5 clips', () => {
  assert.equal(FLOW_CLIP_CREDITS, 10);
  assert.equal(flowClipsPerDay(50), 5);
  assert.equal(flowClipsPerDay(39), 3);
  assert.equal(flowClipsPerDay(0), 0);
});
test('approval gating: no checklist/open state without tap', () => {
  const prep = prepareFlowClip('a drawn porcupine dashes through a moonlit forest');
  assert.equal(prep.status, 'Waiting'); assert.equal(prep.credits, 10);
  assert.match(prep.note, /Nothing opens or spends without your tap/);
  assert.equal(prep.checklist, undefined);
  const denied = approveFlowClip(prep, false);
  assert.equal(denied.status, 'Waiting'); assert.equal(denied.checklist, undefined);
  const ok = approveFlowClip(prep, true);
  assert.equal(ok.status, 'Working'); assert.equal(ok.checklist.length, 5);
  assert.match(ok.checklist.join(' '), /tap Generate yourself/);
  assert.equal(prepareFlowClip('  ').status, 'Needs your input');
});
test('import receipt: prompt/credits/date/watermark, bad files rejected', () => {
  const r = flowImportReceipt({ prompt: 'cat dance', fileName: 'clip.mp4', fileSize: 1234,
    date: new Date('2026-12-30T12:00:00Z') });
  assert.equal(r.status, 'Done');
  assert.match(r.receipt, /Grolo Cloud Flow lane receipt.*cat dance.*10 Flow credits.*2026-12-30.*clip\.mp4/);
  assert.equal(flowImportReceipt({ prompt: 'x', fileName: 'notes.txt', fileSize: 9 }).status, 'Needs your input');
  assert.equal(flowImportReceipt({ prompt: 'x', fileName: 'clip.mp4', fileSize: 0 }).status, 'Needs attention');
});
test('n4m flow.clip proposal carries exact prompt + credit cost, executes nothing', () => {
  const v = validaten4mTool({ tool: 'flow.clip', prompt: 'a drawn cat surfing', why: 'fun' });
  assert.equal(v.proposal.tool, 'flow.clip');
  assert.match(v.proposal.action, /10 Flow credits.*a drawn cat surfing/);
  assert.match(v.proposal.willNotTouch, /No auto-generate.*no credentials/);
  const parsed = parsen4mToolProposal('ok [[n4m-tool]]{"tool":"flow.clip","prompt":"cat"}[[/n4m-tool]]');
  assert.equal(parsed.proposal.tool, 'flow.clip');
});
