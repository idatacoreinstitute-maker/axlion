import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DIRECTOR_ROLES, FICTIONAL_ONLY_NOTE,
  createContinuityLedger, planDirectorClips, buildClipPrompt,
  estimateDirectorBatch, validateDirectorBatchConfirm, checkDailyCap,
  updateLedgerAfterClip, resolveDrift, resumeFromLastGood,
  directorShipCheck, serializeDirectorCheckpoint, resumeDirectorCheckpoint,
} from '../shared/groloDirector.mjs';

const NOW = '2026-12-24T23:59:00.000Z';
const makeLedger = () => createContinuityLedger({
  id: 'lighthouse-cat', title: 'The Lighthouse Cat', now: NOW,
  bible: {
    premise: 'A brave orange cat guards a lighthouse through one stormy night.',
    tone: 'cozy, brave, a little spooky',
    ending: 'Dawn breaks and the ships are safe.',
    neverChange: ['the cat stays orange with a white chest', 'the lighthouse lamp stays lit'],
  },
  characters: [{
    name: 'Miso', face: 'round face, green eyes', hair: 'orange tabby fur, white chest',
    clothes: 'tiny red scarf', voice: 'Vono: Miso (consent recorded)',
    referenceImageIds: ['stillmin-miso-1', 'stillmin-miso-2'],
  }],
  world: { location: 'lighthouse lamp room', timeOfDay: 'night', mood: 'stormy but cozy',
    props: [{ name: 'brass key', heldBy: 'Miso' }] },
  openThreads: ['who knocked at the lighthouse door?'],
});

test('ledger create: bible, character locks, world, fictional-only note', () => {
  const ledger = makeLedger();
  assert.equal(ledger.error, undefined);
  assert.equal(ledger.bible.premise.match(/orange cat/)?.[0], 'orange cat');
  assert.deepEqual(ledger.bible.neverChange.length, 2);
  assert.equal(ledger.characters[0].id, 'miso');
  assert.equal(ledger.characters[0].referenceImageIds.length, 2);
  assert.equal(ledger.world.props[0].heldBy, 'Miso');
  assert.equal(ledger.lastFrame, null);
  assert.deepEqual(ledger.timeline, []);
  assert.match(ledger.fictionalOnlyNote, /Fictional characters and stories only/);
  assert.equal(ledger.createdAt, NOW);
  assert.match(createContinuityLedger({}).error, /premise/);
  assert.match(createContinuityLedger({
    bible: { premise: 'x' },
    characters: [{ name: 'A', referenceImageIds: ['1', '2', '3', '4', '5', '6'] }],
  }).error, /at most 5 per clip/);
  assert.match(createContinuityLedger({
    bible: { premise: 'x' },
    characters: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }],
  }).error, /unique id/);
});

test('scene plan splitting: 600s = 50x12, no stub clips, modes per scene', () => {
  const ten = planDirectorClips({ targetSeconds: 600 });
  assert.equal(ten.clipCount, 50);
  assert.ok(ten.clips.every((c) => c.durationSeconds === 12));
  assert.equal(ten.clips[49].endSecond, 600);
  assert.equal(ten.clips[0].mode, 'text');
  assert.equal(ten.clips[1].mode, 'keyframe');

  assert.deepEqual(planDirectorClips({ targetSeconds: 25 }).clips.map((c) => c.durationSeconds), [9, 8, 8]);
  assert.deepEqual(planDirectorClips({ targetSeconds: 13 }).clips.map((c) => c.durationSeconds), [7, 6]);
  assert.deepEqual(planDirectorClips({ targetSeconds: 4 }).clips.map((c) => c.durationSeconds), [4]);
  assert.match(planDirectorClips({ targetSeconds: 3 }).error, /at least 4s/);
  assert.match(planDirectorClips({ targetSeconds: 60, clipSeconds: 20 }).error, /4-12s/);

  const scenes = planDirectorClips({ scenes: [
    { title: 'Storm', targetSeconds: 24 },
    { title: 'Door', targetSeconds: 10, characterLocked: true },
    { title: 'Dawn', targetSeconds: 12, referenceImageIds: ['plate-1'] },
  ] });
  assert.equal(scenes.clipCount, 4);
  assert.deepEqual(scenes.clips.map((c) => [c.scene, c.mode]),
    [[1, 'text'], [1, 'keyframe'], [2, 'reference'], [3, 'reference']]);
  assert.equal(scenes.targetSeconds, 46);
  assert.deepEqual(scenes.scenes[1].clipIndexes, [2]);
});

test('batch estimate: $0 trial vs $15 list hard-stop math (600s)', () => {
  const est = estimateDirectorBatch({ targetSeconds: 600, explicitRaise: true, raisedCap: 50 });
  assert.equal(est.clipCount, 50);
  assert.equal(est.totalSeconds, 600);
  assert.equal(est.usd, 0);
  assert.equal(est.hardStop, false);
  assert.equal(est.listUsd, 15);
  assert.equal(est.label, '$0 (limited-time free trial) — 50 clips, 600s total');
  assert.match(est.note, /hard-stops instead of billing/);

  const stopped = estimateDirectorBatch({ targetSeconds: 600, trialActive: false });
  assert.equal(stopped.hardStop, true);
  assert.equal(stopped.usd, 0);
  assert.equal(stopped.label, null);
  assert.match(stopped.error, /trial has ended.*\$15\.00.*nothing was submitted or charged.*no paid fallback/);
  // A hard stop is never confirmable, even with a perfect confirmation.
  assert.equal(validateDirectorBatchConfirm(stopped, { confirmSpend: true, confirmedLabel: stopped.label }).hardStop, true);

  assert.match(estimateDirectorBatch({ clips: [{ durationSeconds: 20 }] }).error, /4-12s/);
  assert.equal(estimateDirectorBatch({ clipCount: 3, secondsPerClip: 10 }).listUsd, 0.75);
});

test('batch confirm: exact label or nothing runs', () => {
  const est = estimateDirectorBatch({ targetSeconds: 120 }); // 10 clips, under cap
  assert.equal(est.capBlocked, false);
  assert.equal(validateDirectorBatchConfirm(est, {}).needsConfirmation, true);
  assert.match(validateDirectorBatchConfirm(est, { confirmSpend: true, confirmedLabel: '$0 (limited-time free trial)' }).error,
    /Confirm the exact batch cost/); // small-batch label cannot authorize this batch
  assert.equal(validateDirectorBatchConfirm(est, { confirmSpend: true, confirmedLabel: est.label }).ok, true);
});

test('daily cap: default 20, raise must be explicit per job', () => {
  assert.equal(checkDailyCap({ plannedClips: 20 }).ok, true);
  const over = checkDailyCap({ plannedClips: 50 });
  assert.equal(over.ok, false);
  assert.equal(over.needsExplicitRaise, true);
  assert.equal(over.overBy, 30);
  assert.match(over.error, /Raise the cap explicitly/);
  // A bigger number alone is NOT a raise.
  assert.equal(checkDailyCap({ plannedClips: 50, raisedCap: 50 }).ok, false);
  assert.equal(checkDailyCap({ plannedClips: 50, raisedCap: 50, explicitRaise: true }).ok, true);
  assert.match(checkDailyCap({ plannedClips: 5, raisedCap: 20, explicitRaise: true }).error, /above the default cap/);
  const used = checkDailyCap({ plannedClips: 10, usedToday: 15 });
  assert.equal(used.ok, false);
  assert.equal(used.remainingToday, 5);
  // Estimate surfaces the cap block and confirm refuses it.
  const est = estimateDirectorBatch({ targetSeconds: 600 });
  assert.equal(est.capBlocked, true);
  assert.equal(validateDirectorBatchConfirm(est, { confirmSpend: true, confirmedLabel: est.label }).capBlocked, true);
});

test('per-clip prompt from ledger: previously/now/camera/dialogue + locks', () => {
  const ledger = makeLedger();
  const first = buildClipPrompt({
    ledger, clip: { index: 0, scene: 1, durationSeconds: 12 },
    action: 'Miso climbs the lighthouse stairs as thunder rolls.',
    dialogue: 'Miso: I will keep the light on. Narrator: The storm grew.',
  });
  assert.equal(first.error, undefined);
  assert.equal(first.mode, 'reference'); // Stillmin refs exist, no last frame yet
  assert.deepEqual(first.referenceImageIds, ['stillmin-miso-1', 'stillmin-miso-2']);
  assert.match(first.prompt, /^Previously: Opening of the story\./);
  assert.match(first.prompt, /Now: Miso climbs the lighthouse stairs/);
  assert.match(first.prompt, /Location: lighthouse lamp room\./);
  assert.match(first.prompt, /Miso \(round face, green eyes, orange tabby fur, white chest, tiny red scarf\)/);
  assert.match(first.prompt, /Never change: the cat stays orange/);
  assert.match(first.prompt, /Camera: Steady cinematic camera/);
  assert.match(first.prompt, /Dialogue \(Vono character voice, synchronized, no narrator\): "I will keep the light on\."/);
  assert.doesNotMatch(first.prompt, /storm grew/); // narrator turn stripped
  assert.match(first.prompt, /Fictional characters and stories only/);
  assert.match(buildClipPrompt({ ledger, clip: { durationSeconds: 12 } }).error, /action/);
  assert.match(buildClipPrompt({ ledger, clip: { durationSeconds: 20 }, action: 'x' }).error, /4-12s/);
  assert.match(buildClipPrompt({ ledger, clip: { durationSeconds: 12, mode: 'keyframe' }, action: 'x' }).error, /last good frame/);
});

test('ledger update: clean clip advances timeline/world/last frame, immutable', () => {
  const ledger = makeLedger();
  const r = updateLedgerAfterClip(ledger, {
    clipIndex: 0, scene: 1, durationSeconds: 12, mode: 'reference',
    summary: 'Miso climbs to the lamp room and lights the lamp.',
    lastFrameId: 'frame-0', now: NOW,
    world: { timeOfDay: 'midnight', injuries: ['singed whisker'] },
    openThreadsAdd: ['the lamp flickers twice'],
    openThreadsResolve: ['who knocked at the lighthouse door?'],
  });
  assert.equal(r.drifted, false);
  assert.equal(ledger.timeline.length, 0); // input untouched
  assert.equal(r.ledger.timeline[0].summary, 'Miso climbs to the lamp room and lights the lamp.');
  assert.deepEqual(r.ledger.lastFrame, { clipIndex: 0, frameId: 'frame-0', scene: 1 });
  assert.equal(r.ledger.world.timeOfDay, 'midnight');
  assert.deepEqual(r.ledger.world.injuries, ['singed whisker']);
  assert.deepEqual(r.ledger.openThreads, ['the lamp flickers twice']);

  // Next clip in the same scene continues from that frame (keyframe).
  const next = buildClipPrompt({
    ledger: r.ledger, clip: { index: 1, scene: 1, durationSeconds: 12 },
    action: 'Miso watches a ship turn away from the rocks.',
  });
  assert.equal(next.mode, 'keyframe');
  assert.equal(next.firstFrameId, 'frame-0');
  assert.match(next.prompt, /Previously: Miso climbs to the lamp room/);
  assert.match(next.prompt, /Injuries that must stay visible: singed whisker/);
  // New scene = hard cut, no keyframe carry-over.
  const cut = buildClipPrompt({
    ledger: r.ledger, clip: { index: 2, scene: 2, durationSeconds: 12 },
    action: 'Dawn over the harbor.',
  });
  assert.notEqual(cut.mode, 'keyframe');
  assert.equal(cut.firstFrameId, null);
  assert.match(updateLedgerAfterClip(ledger, { clipIndex: 0 }).error, /one-line summary/);
});

test('drift: never advances story, regenerate or cut only, never silent ship', () => {
  let ledger = makeLedger();
  ledger = updateLedgerAfterClip(ledger, {
    clipIndex: 0, scene: 1, summary: 'Miso lights the lamp.', lastFrameId: 'frame-0',
  }).ledger;
  const drifted = updateLedgerAfterClip(ledger, {
    clipIndex: 1, scene: 1, summary: 'Miso opens the door.',
    lastFrameId: 'frame-bad', drift: [{ kind: 'clothes', note: 'scarf turned blue' }, 'face'],
  });
  assert.equal(drifted.drifted, true);
  assert.equal(drifted.actionRequired, 'regenerate-or-cut');
  assert.equal(drifted.ledger.timeline.length, 1); // story did not advance
  assert.equal(drifted.ledger.lastFrame.frameId, 'frame-0'); // last GOOD frame kept
  assert.equal(directorShipCheck(drifted.ledger).ok, false);
  assert.match(directorShipCheck(drifted.ledger).error, /never silently shipped/);
  for (const decision of ['ship', 'keep', 'ignore', '']) {
    assert.match(resolveDrift(drifted.ledger, { clipIndex: 1, decision }).error, /regenerated or cut/);
  }
  // Regenerate: same index, attempt counted, drift kept in history.
  const regen = resolveDrift(drifted.ledger, { clipIndex: 1, decision: 'regenerate' });
  assert.equal(regen.nextClipIndex, 1);
  assert.equal(regen.clip.status, 'planned');
  assert.equal(regen.clip.attempts, 2);
  assert.equal(regen.clip.driftHistory.length, 2);
  const fixed = updateLedgerAfterClip(regen.ledger, {
    clipIndex: 1, scene: 1, summary: 'Miso opens the door, red scarf intact.', lastFrameId: 'frame-1',
  });
  assert.equal(fixed.drifted, false);
  assert.equal(fixed.ledger.lastFrame.frameId, 'frame-1');
  assert.equal(directorShipCheck(fixed.ledger).ok, true);

  // Cut path: timeline records the cut, story continues past it.
  const cut = resolveDrift(drifted.ledger, { clipIndex: 1, decision: 'cut' });
  assert.equal(cut.clip.status, 'cut');
  assert.equal(cut.nextClipIndex, 2);
  assert.match(cut.ledger.timeline.at(-1).summary, /Cut around drifted clip 2/);
  assert.equal(directorShipCheck(cut.ledger).ok, true);
  assert.match(resolveDrift(cut.ledger, { clipIndex: 1, decision: 'cut' }).error, /not drifted/);
});

test('checkpoint serialize + resume from last good, no restart from zero', () => {
  const plan = planDirectorClips({ targetSeconds: 60 }); // 5 clips
  let ledger = makeLedger();
  for (const i of [0, 1]) {
    ledger = updateLedgerAfterClip(ledger, {
      clipIndex: i, scene: 1, summary: `Beat ${i + 1} done.`, lastFrameId: `frame-${i}`,
    }).ledger;
  }
  const failed = updateLedgerAfterClip(ledger, { clipIndex: 2, scene: 1, status: 'failed' });
  assert.equal(failed.actionRequired, 'retry-from-last-good');
  const json = serializeDirectorCheckpoint({ ledger: failed.ledger, plan, now: NOW });
  assert.equal(typeof json, 'string');
  const resumed = resumeDirectorCheckpoint(json);
  assert.equal(resumed.error, undefined);
  assert.equal(resumed.ledger.timeline.length, 2);
  assert.equal(resumed.resume.completedClips, 2);
  assert.equal(resumed.resume.lastGoodClipIndex, 1);
  assert.equal(resumed.resume.resumeClipIndex, 2);
  assert.match(resumed.resume.note, /no restarting from zero/);
  assert.equal(directorShipCheck(resumed.ledger, resumed.plan).ok, false);

  assert.match(resumeDirectorCheckpoint('not json').error, /not valid JSON/);
  assert.match(resumeDirectorCheckpoint('{"kind":"other"}').error, /not a Grolo Director checkpoint/);
  const wrongVersion = JSON.parse(json); wrongVersion.version = 99;
  assert.match(resumeDirectorCheckpoint(wrongVersion).error, /version 99 is not supported/);
  assert.match(serializeDirectorCheckpoint({}).error, /continuity ledger/);
});

test('resume blocks on drift even when later clips exist', () => {
  let ledger = makeLedger();
  ledger = updateLedgerAfterClip(ledger, { clipIndex: 0, summary: 'Beat 1.', lastFrameId: 'f0' }).ledger;
  ledger = updateLedgerAfterClip(ledger, {
    clipIndex: 1, summary: 'Beat 2.', drift: [{ kind: 'room', note: 'lamp room became a kitchen' }],
  }).ledger;
  const resume = resumeFromLastGood(ledger, planDirectorClips({ targetSeconds: 36 }));
  assert.equal(resume.resumeClipIndex, 1);
  assert.equal(resume.blockingStatus, 'drifted');
  assert.equal(resume.actionRequired, 'regenerate-or-cut');
  assert.match(resume.note, /blocks the job/);
});

test('branded names only: no underlying provider name in module or output', () => {
  const source = readFileSync(new URL('../shared/groloDirector.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /agnes/i);
  assert.deepEqual({ ...DIRECTOR_ROLES }, {
    director: 'Kobi', camera: 'Grolo Cloud', stills: 'Stillmin',
    voice: 'Vono', altEngine: 'Grolo Macher',
  });
  const outputs = JSON.stringify([
    makeLedger(),
    estimateDirectorBatch({ targetSeconds: 600, trialActive: false }),
    estimateDirectorBatch({ targetSeconds: 600 }),
    buildClipPrompt({ ledger: makeLedger(), clip: { durationSeconds: 12 }, action: 'Miso naps.' }),
    FICTIONAL_ONLY_NOTE,
  ]);
  assert.doesNotMatch(outputs, /agnes/i);
  assert.match(outputs, /Grolo Cloud/);
  assert.match(outputs, /Vono/);
});
