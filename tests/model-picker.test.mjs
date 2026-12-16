import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BRANDED_MODELS,
  brandForChatModel,
  brandedModelById,
  brandedOptionLabel,
  brandedSelectionAction,
  normalizeBrandedModel,
} from '../shared/modelPicker.mjs';

test('picker lists the exact display names in order', () => {
  assert.deepEqual(
    BRANDED_MODELS.map((m) => m.label),
    [
      'Axlion Spark 3.1', 'Axlion Nemo', 'Axlion Dextram 3.2',
      'Grolo Formian 2.0', 'Grolo Stillmin', 'Grolo Vono',
      'Animatus 2.1', 'Sonaris', 'Audion', 'Sculptor', 'Mendex', 'Veyra',
    ],
  );
  assert.deepEqual(
    BRANDED_MODELS.map((m) => m.role),
    [
      'GPT everyday', 'GPT strongest · tier above Axlion Spark 3.1', 'Qwen coder',
      'Video', 'Images', 'Voice', 'Animation', 'Music', 'Hearing',
      'MiniCAD', 'Self-Heal', 'Alta',
    ],
  );
  // Retired wrong names never come back as display labels.
  for (const gone of ['Dextram', 'Spark', 'Nemo', 'Grolo', 'Formian',
    'Stillmin', 'Vono', 'Animatus2.1', 'Chordex', 'Auricle']) {
    assert.ok(!BRANDED_MODELS.some((m) => m.label === gone), gone);
  }
});

test('chat brands map to the real allowlisted Groq models', () => {
  assert.deepEqual(brandedSelectionAction('axlion-dextram-3-2'), {
    type: 'chat', id: 'axlion-dextram-3-2', model: 'qwen/qwen3.8-27b',
    note: BRANDED_MODELS[2].note, availability: 'ready',
    afrazStep: BRANDED_MODELS[2].afrazStep,
  });
  assert.equal(brandedSelectionAction('axlion-spark-3-1').model, 'openai/gpt-oss-20b');
  assert.equal(brandedSelectionAction('axlion-nemo').model, 'openai/gpt-oss-120b');
  // GPT brands are honest: GPT-OSS, not ChatGPT / OpenAI API.
  assert.match(brandedModelById('axlion-spark-3-1').note, /not ChatGPT/);
  assert.match(brandedModelById('axlion-nemo').note, /not ChatGPT/);
  assert.match(brandedModelById('axlion-nemo').role, /tier above Axlion Spark 3\.1/);
  assert.match(brandedModelById('axlion-nemo').note, /strongest GPT route/);
  assert.match(brandedModelById('axlion-nemo').note, /not a new foundation model/);
});

test('create brands open real apps, never fake a chat model', () => {
  const ids = [
    'grolo-formian-2-0', 'grolo-stillmin', 'grolo-vono', 'animatus-2-1',
    'sonaris', 'audion', 'sculptor', 'mendex', 'veyra',
  ];
  assert.deepEqual(
    ids.map((id) => brandedSelectionAction(id).view),
    ['cluster', 'cluster', 'comms', 'animatus', 'cluster', 'hearing',
      'minicad', 'selfheal', 'browser'],
  );
  for (const id of ids) {
    assert.equal(brandedSelectionAction(id).type, 'app');
    assert.equal(brandedSelectionAction(id).model, undefined);
  }
  // Grolo Formian 2.0 is video, NOT MiniCAD; Sculptor is MiniCAD.
  assert.match(brandedModelById('grolo-formian-2-0').underlyingLabel, /Wan2\.1-T2V-14B/);
  assert.match(brandedModelById('grolo-formian-2-0').note, /video, not MiniCAD/);
  assert.equal(brandedSelectionAction('grolo-formian-2-0').view, 'cluster');
  assert.match(brandedModelById('sculptor').note, /Sculptor is MiniCAD/);
  assert.match(brandedModelById('grolo-stillmin').underlyingLabel, /Z-Image/);
  assert.match(brandedModelById('grolo-stillmin').note, /Stillmin composer/);
  assert.equal(brandedModelById('grolo-stillmin').availability, 'ready');
  assert.match(brandedModelById('grolo-vono').underlyingLabel, /ElevenLabs/);
  // Sonaris honesty: music generation not wired yet, no fake song.
  assert.match(brandedModelById('sonaris').note, /UNAVAILABLE/);
  assert.match(brandedModelById('sonaris').note, /does not fake/);
  assert.equal(brandedModelById('sonaris').availability, 'unavailable');
  assert.match(brandedModelById('sonaris').afrazStep, /approve downloading/);
  for (const m of BRANDED_MODELS) assert.ok(m.afrazStep.length > 10, m.id);
  // Veyra/Alta honesty: no standalone Alta entry.
  assert.match(brandedModelById('veyra').note, /no standalone entry/);
  assert.match(brandedModelById('mendex').note, /no patch is ever auto-applied/);
});

test('every option label names the real underlying engine', () => {
  for (const m of BRANDED_MODELS) {
    assert.ok(brandedOptionLabel(m).includes(m.label));
    assert.ok(brandedOptionLabel(m).includes(m.underlyingLabel));
    assert.ok(m.note.length > 20);
  }
});

test('legacy picker ids alias to the exact-name roster', () => {
  assert.equal(normalizeBrandedModel('spark', undefined), 'axlion-spark-3-1');
  assert.equal(normalizeBrandedModel('spark-3-1', undefined), 'axlion-spark-3-1');
  assert.equal(normalizeBrandedModel('nemo', undefined), 'axlion-nemo');
  assert.equal(normalizeBrandedModel('gpt', undefined), 'axlion-nemo');
  assert.equal(normalizeBrandedModel('gravon', undefined), 'axlion-nemo');
  assert.equal(normalizeBrandedModel('dextram', undefined), 'axlion-dextram-3-2');
  assert.equal(normalizeBrandedModel('dextram-3-2', undefined), 'axlion-dextram-3-2');
  assert.equal(normalizeBrandedModel('qwen', undefined), 'axlion-dextram-3-2');
  assert.equal(normalizeBrandedModel('grolo', undefined), 'grolo-formian-2-0');
  assert.equal(normalizeBrandedModel('formian', undefined), 'grolo-formian-2-0');
  assert.equal(normalizeBrandedModel('formian-2', undefined), 'grolo-formian-2-0');
  assert.equal(normalizeBrandedModel('stillmin', undefined), 'grolo-stillmin');
  assert.equal(normalizeBrandedModel('vono', undefined), 'grolo-vono');
  assert.equal(normalizeBrandedModel('auricle', undefined), 'audion');
  assert.equal(normalizeBrandedModel('chordex', undefined), 'axlion-dextram-3-2');
  assert.equal(brandedSelectionAction('qwen').model, 'qwen/qwen3.8-27b');
  assert.equal(brandedSelectionAction('gpt').model, 'openai/gpt-oss-120b');
  // Old Formian (was wrongly 3D) now lands on video, never MiniCAD.
  assert.equal(brandedSelectionAction('formian').view, 'cluster');
});

test('old/garbage prefs fall back to the brand matching the raw model', () => {
  assert.equal(normalizeBrandedModel(undefined, 'openai/gpt-oss-120b'), 'axlion-nemo');
  assert.equal(normalizeBrandedModel('nope', 'openai/gpt-oss-20b'), 'axlion-spark-3-1');
  assert.equal(normalizeBrandedModel('grolo', 'qwen/qwen3.8-27b'), 'grolo-formian-2-0');
  assert.equal(brandForChatModel('qwen/qwen3.8-27b'), 'axlion-dextram-3-2');
  assert.equal(brandForChatModel('unknown/model'), 'axlion-dextram-3-2');
  assert.equal(brandedSelectionAction('garbage').model, 'qwen/qwen3.8-27b');
});

test('picker is wired in topbar + settings, exact names on app surfaces', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.equal((app.match(/<ModelPicker /g) || []).length, 2);
  assert.match(app, /selectBrandedModel/);
  assert.match(app, /next\.brandedModel = brandForChatModel\(next\.model\)/);
  assert.match(app, /animatus: 'Animatus 2\.1'/);
  assert.match(app, /selfheal: 'Mendex'/);
  assert.match(app, /minicad: 'Sculptor'/);
  assert.match(app, /hearing: 'Audion'/);
  assert.match(app, /<h2>Grolo Formian 2\.0<\/h2>/);
  assert.match(app, /<h2>Grolo Stillmin<\/h2>/);
  assert.match(app, /Queue Stillmin image/);
  assert.match(app, /<h2>Sonaris<\/h2>/);
  assert.match(app, /UNAVAILABLE — music generation is not wired/);
  assert.match(app, /brandedConfig=\{status\?\.brandedModels\}/);
  assert.match(app, /Missing config — Afraz steps/);
  assert.doesNotMatch(app, /Formian 3D|Animatus2\.1|Chordex|Auricle/);
  const picker = readFileSync(new URL('../src/ModelPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /Create \(opens the app\)/);
  assert.match(picker, /Axlion Spark 3\.1/);
  assert.match(picker, /Grolo Formian 2\.0 \(video,\s*\n \* not MiniCAD\)/);
  const deeplink = readFileSync(new URL('../src/deeplink.ts', import.meta.url), 'utf8');
  assert.match(deeplink, /minicad: 'Sculptor'/);
  assert.match(deeplink, /hearing: 'Audion'/);
});
