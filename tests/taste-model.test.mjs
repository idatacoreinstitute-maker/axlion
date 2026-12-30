import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TASTE_FEATURES, newTasteProfile, predictDopamine, trainOnRating,
  predictionMae, tasteSummary, estimateReactionDopamine,
  trainReactionCalib, blendProfiles, inventFromBlend,
  exportProfile, importProfile, trackFeatures,
} from '../shared/tasteModel.mjs';

const feats = (over = {}) => Object.fromEntries(
  TASTE_FEATURES.map((f) => [f, over[f] ?? 0.5]));

test('taste model learns: prediction error shrinks on synthetic taste', () => {
  // Synthetic person: loves bass+tempo, cools on quiet.
  const truth = (f) => Math.max(0, Math.min(10,
    5 + (f.bass - 0.5) * 7 + (f.tempo - 0.5) * 5 - (f.quiet - 0.5) * 4));
  let profile = newTasteProfile('Test');
  let seed = 42;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const errors = [];
  for (let i = 0; i < 60; i++) {
    const f = feats({ bass: rand(), tempo: rand(), quiet: rand(), energy: rand() });
    const before = predictDopamine(profile, f);
    errors.push(Math.abs(truth(f) - before));
    profile = trainOnRating(profile, { features: f, dopamine: truth(f) }).profile;
  }
  const early = errors.slice(0, 10).reduce((a, b) => a + b) / 10;
  const late = errors.slice(-10).reduce((a, b) => a + b) / 10;
  assert.ok(late < early * 0.6, `error should shrink: early ${early} late ${late}`);
  assert.ok(profile.weights.bass > 1, 'bass weight learned positive');
  assert.ok(profile.weights.quiet < -0.5, 'quiet weight learned negative');
  assert.ok(predictionMae(profile) < 1.5);
  assert.match(tasteSummary(profile), /60 rated tracks/);
});

test('blend average + variance: agreement vs split', () => {
  const a = newTasteProfile('A'); const b = newTasteProfile('B');
  const pa = trainOnRating(a, { features: feats({ bass: 0.9, tempo: 0.8 }), dopamine: 9 }).profile;
  const pb = trainOnRating(b, { features: feats({ bass: 0.85, tempo: 0.2 }), dopamine: 9 }).profile;
  const blend = blendProfiles([pa, pb]);
  assert.ok(blend.features.bass.mean > 0.7);
  assert.equal(blend.features.bass.agree, true);
  assert.equal(blend.features.tempo.agree, false);
  assert.ok(blend.features.tempo.variance > blend.features.bass.variance);
});

test('invent stays in bounds, varies from the average, labelled invented', () => {
  const a = trainOnRating(newTasteProfile('A'),
    { features: feats({ bass: 0.9 }), dopamine: 9 }).profile;
  const b = trainOnRating(newTasteProfile('B'),
    { features: feats({ bass: 0.2 }), dopamine: 8 }).profile;
  const { recipe, profile } = inventFromBlend([a, b], 1234);
  assert.equal(profile.invented, true);
  assert.match(profile.name, /Invented/);
  for (const v of [recipe.bass, recipe.mid, recipe.high, recipe.energy, ...recipe.energyCurve]) {
    assert.ok(v >= 0 && v <= 1, `in bounds: ${v}`);
  }
  assert.ok(recipe.bpmRange[0] >= 50 && recipe.bpmRange[1] <= 190);
  assert.equal(recipe.energyCurve.length, 8);
  const again = inventFromBlend([a, b], 9999);
  assert.notDeepEqual(again.recipe.energyCurve, recipe.energyCurve);
});

test('export/import round-trip preserves taste, rejects junk', () => {
  const p = trainOnRating(newTasteProfile('Afraz'),
    { features: feats({ bass: 0.9 }), dopamine: 9, goosebumps: true, raw: { bpm: 128 } }).profile;
  const back = importProfile(exportProfile(p));
  assert.equal(back.name, 'Afraz');
  assert.equal(back.ratings.length, 1);
  assert.equal(back.ratings[0].goosebumps, true);
  assert.ok(Math.abs(back.weights.bass - p.weights.bass) < 0.001);
  assert.throws(() => importProfile('not json'), /not valid JSON/);
  assert.throws(() => importProfile('{"kind":"other"}'), /not an Audion taste code/);
});

test('reaction estimate is bounded, labelled, and calibration learns', () => {
  const still = estimateReactionDopamine({ motionScore: 0.02, motionPeak: 0.05, loudnessDb: -40, frames: 90 });
  const wild = estimateReactionDopamine({ motionScore: 0.9, motionPeak: 1, loudnessDb: -8, frames: 90 });
  assert.ok(wild.estimate > still.estimate + 3);
  assert.match(wild.label, /not mind-reading/);
  let calib = { offset: 0, count: 0, mae: null };
  for (let i = 0; i < 8; i++) {
    const est = estimateReactionDopamine(
      { motionScore: 0.5, motionPeak: 0.6, loudnessDb: -20, frames: 90 }, calib).estimate;
    calib = trainReactionCalib(calib, est, 9); // person always feels 9
  }
  const after = estimateReactionDopamine(
    { motionScore: 0.5, motionPeak: 0.6, loudnessDb: -20, frames: 90 }, calib).estimate;
  assert.ok(after > 7.5, `calibration moved estimate up: ${after}`);
});

test('trackFeatures normalizes an analysis into 0..1', () => {
  const analysis = {
    durationSeconds: 210, tempo: { bpm: 128 }, loudness: { rmsDb: -14 },
    pitch: { medianHz: 440 },
  };
  const sections = [
    { bass: 0.9, mid: 0.5, high: 0.4, energy: 0.6, label: 'drop' },
    { bass: 0.3, mid: 0.4, high: 0.3, energy: 0.3, label: 'quiet' },
  ];
  const f = trackFeatures(analysis, sections);
  for (const k of TASTE_FEATURES) assert.ok(f[k] >= 0 && f[k] <= 1, k);
  assert.ok(f.tempo > 0.5 && f.bass > 0.5);
});
