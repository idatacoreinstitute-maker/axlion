import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source-assertion tests for the Grolo Director planning panel.
// The panel is MOCKED/planning only: these tests pin that it can
// never quietly grow a network call, a generation start, or a
// spend path, and that the confirm gate + checkpoint wiring stay.

const ui = readFileSync(new URL('../src/GroloDirector.tsx', import.meta.url), 'utf8');

test('director UI: planning only — no network, no generation start', () => {
  assert.doesNotMatch(ui, /\bfetch\s*\(/);
  assert.doesNotMatch(ui, /XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon/);
  assert.doesNotMatch(ui, /\/api\//);
  // No clip submission / generation entry points, by name.
  assert.doesNotMatch(ui, /generateClip|submitClip|startGeneration|createVideo|runGrolo/);
  // It says so out loud, in the panel itself.
  assert.match(ui, /Planning only: this panel makes no clips, calls nothing, spends nothing/);
  assert.match(ui, /Generation is NOT started/);
});

test('director UI: wired to the shared foundations, branded names only', () => {
  assert.match(ui, /from '\.\.\/shared\/groloDirector\.mjs'/);
  for (const fn of [
    'createContinuityLedger', 'planDirectorClips', 'estimateDirectorBatch',
    'validateDirectorBatchConfirm', 'serializeDirectorCheckpoint',
    'resumeDirectorCheckpoint', 'resumeFromLastGood', 'directorShipCheck',
  ]) {
    assert.match(ui, new RegExp(`\\b${fn}\\b`), `uses ${fn}`);
  }
  // Branded roster only — underlying provider names never appear.
  assert.match(ui, /DIRECTOR_ROLES/);
  assert.doesNotMatch(
    ui,
    /agnes|pollinations|hugging\s?face|replicate|fal\.ai|runway|pika|luma|kling|elevenlabs|openai|gemini|groq/i,
  );
});

test('director UI: story/characters/world/target inputs and Plan button', () => {
  for (const label of [
    'Story title', 'Story premise', 'Story tone', 'Story ending',
    'Characters, one per line', 'World location', 'World time of day',
    'World mood', 'Target length in seconds',
  ]) {
    assert.match(ui, new RegExp(`aria-label="${label}"`), `input: ${label}`);
  }
  assert.match(ui, />\s*Plan clips\s*</);
  assert.match(ui, /planDirectorClips\(\{/);
  assert.match(ui, /characterLocked: nextLedger\.characters\.length > 0/);
});

test('director UI: clip list shows mode and shared status language', () => {
  for (const status of ['Ready', 'Waiting', 'Working', 'Needs input', 'Needs attention', 'Done']) {
    assert.match(ui, new RegExp(`'${status}'`), `status language: ${status}`);
  }
  // Every director clip status maps into the shared language.
  for (const clipStatus of ['planned', 'queued', 'working', 'done', 'cut', 'drifted', 'failed']) {
    assert.match(ui, new RegExp(`${clipStatus}: '(Ready|Waiting|Working|Needs input|Needs attention|Done)'`));
  }
  for (const mode of ['keyframe', 'reference', 'text']) {
    assert.match(ui, new RegExp(`${mode}: '`));
  }
  assert.match(ui, /MODE_LABEL\[clip\.mode\]/);
  assert.match(ui, /CLIP_STATUS_LABEL\[clip\.status\]/);
});

test('director UI: batch estimate displayed with cap and hard-stop honesty', () => {
  assert.match(ui, /Batch estimate/);
  assert.match(ui, /estimate\.label/);
  assert.match(ui, /estimate\.listLabel/);
  assert.match(ui, /never charged on this lane/);
  assert.match(ui, /estimate\.capBlocked/);
  assert.match(ui, /explicitly raise the daily cap/i);
  assert.match(ui, /it never raises itself/);
});

test('director UI: confirm gate only validates, needs Afraz tap to generate', () => {
  assert.match(ui, /Confirm gate/);
  assert.match(ui, /I confirm this exact batch:/);
  assert.match(ui, /Validate confirm \(does not start generation\)/);
  // The one and only confirm action is the validator, fed the
  // checkbox state and the exact estimate label.
  const validateCalls = ui.match(/validateDirectorBatchConfirm\(/g) ?? [];
  assert.equal(validateCalls.length, 1);
  assert.match(ui, /confirmSpend: confirmChecked/);
  assert.match(ui, /confirmedLabel: estimate\.label/);
  assert.match(ui, /nothing was submitted or charged and no GPU was burned/);
  assert.match(ui, /needs Afraz to tap start/);
  assert.match(ui, /Grolo Macher|DIRECTOR_ROLES\.altEngine/);
  assert.match(ui, /explicit-tap only/);
});

test('director UI: checkpoint export/import via textarea and localStorage', () => {
  assert.match(ui, /serializeDirectorCheckpoint\(\{ ledger, plan \}\)/);
  assert.match(ui, /resumeDirectorCheckpoint\(source\)/);
  assert.match(ui, /aria-label="Grolo Director checkpoint text"/);
  assert.match(ui, />\s*Export checkpoint\s*</);
  assert.match(ui, />\s*Import checkpoint\s*</);
  assert.match(ui, /localStorage\.setItem\(CHECKPOINT_STORAGE_KEY/);
  assert.match(ui, /localStorage\.getItem\(CHECKPOINT_STORAGE_KEY\)/);
  assert.match(ui, /Importing only restores the plan — generation is not started/);
});

test('director UI: existing CSS classes only, default export for integration', () => {
  const allowed = new Set([
    'panel-scroll', 'panel', 'muted', 'field-row', 'grow', 'mono',
    'primary-button', 'honest-note',
  ]);
  const used = new Set();
  for (const match of ui.matchAll(/className="([^"]+)"/g)) {
    for (const cls of match[1].split(/\s+/)) used.add(cls);
  }
  assert.ok(used.size > 0);
  for (const cls of used) assert.ok(allowed.has(cls), `class not in allowed set: ${cls}`);
  assert.match(ui, /export default function GroloDirector\(\)/);
});
