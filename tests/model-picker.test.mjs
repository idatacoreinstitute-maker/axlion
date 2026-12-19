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
      'Axlion Spark 3.1', 'Axlion Nemo 3.3', 'Axlion Dextram 3.2',
      'Grolo Macher 1.0', 'Grolo Formian 2.0', 'Grolo Stillmin 1.0', 'Grolo Vono 0.1',
      'Animatus 2.1', 'Sonaris 0.1', 'Audion 1.0', 'Sculptor 1.5', 'Mendex 1.0', 'Veyra 1.0',
      'Vexeno I 1.0', 'Vexeno II 1.0', 'Vexeno III 1.0', 'Vexeno IV 1.0',
      'Dextram Forge 3.2', 'Dextram Ship 3.2', 'Dextram Deep 3.2',
    ],
  );
  // Every model carries a version; Afraz-chosen ones kept exactly,
  // unavailable Vono/Sonaris honestly 0.1 pre-release.
  assert.deepEqual(BRANDED_MODELS.map((m) => m.version),
    ['3.1','3.3','3.2','1.0','2.0','1.0','0.1','2.1','0.1','1.0','1.5','1.0','1.0',
     '1.0','1.0','1.0','1.0','3.2','3.2','3.2']);
  for (const m of BRANDED_MODELS) assert.ok(m.label.endsWith(m.version), m.id);
  assert.deepEqual(
    BRANDED_MODELS.map((m) => m.role),
    [
      'GPT everyday', 'GPT strongest · tier above Axlion Spark 3.1', 'Qwen coder',
      'Video · default · 240p grain then inject', 'Video · legacy', 'Images', 'Own voice · training', 'Animation', 'Music', 'Hearing',
      'MiniCAD', 'Self-Heal', 'Alta',
      'Decides · careful 120B',
      'Decides · verification',
      'Decides · cluster debate',
      'Decides · full orchestration',
      'Codes · self-check + fix', 'Codes · forge + deploy plan', 'Codes · cluster review',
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
    afrazStep: BRANDED_MODELS[2].afrazStep, oneLiner: null,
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
    'grolo-macher-1-0', 'grolo-formian-2-0', 'grolo-stillmin', 'grolo-vono', 'animatus-2-1',
    'sonaris', 'audion', 'sculptor', 'mendex', 'veyra',
  ];
  assert.deepEqual(
    ids.map((id) => brandedSelectionAction(id).view),
    ['cluster', 'cluster', 'cluster', 'cluster', 'animatus', 'cluster', 'hearing',
      'minicad', 'selfheal', 'browser'],
  );
  for (const id of ids) {
    assert.equal(brandedSelectionAction(id).type, 'app');
    assert.equal(brandedSelectionAction(id).model, undefined);
  }
  // Grolo Formian 2.0 is video, NOT MiniCAD; Sculptor is MiniCAD.
  assert.match(brandedModelById('grolo-formian-2-0').underlyingLabel, /Wan2\.1-T2V-14B/);
  assert.match(brandedModelById('grolo-formian-2-0').note, /legacy video/);
  assert.equal(brandedSelectionAction('grolo-formian-2-0').view, 'cluster');
  assert.match(brandedModelById('sculptor').note, /Sculptor 1\.5 is MiniCAD/);
  assert.match(brandedModelById('grolo-stillmin').underlyingLabel, /Z-Image/);
  assert.match(brandedModelById('grolo-stillmin').note, /Stillmin composer/);
  assert.equal(brandedModelById('grolo-stillmin').availability, 'ready');
  // Vono honesty: own-voice LoRA, unavailable; ElevenLabs external, not Vono.
  assert.match(brandedModelById('grolo-vono').underlyingLabel, /Own-voice LoRA.*UNAVAILABLE/);
  assert.doesNotMatch(brandedModelById('grolo-vono').underlying, /ElevenLabs/);
  assert.equal(brandedModelById('grolo-vono').availability, 'unavailable');
  assert.match(brandedModelById('grolo-vono').note, /ElevenLabs is not Vono/);
  assert.match(brandedModelById('grolo-vono').afrazStep, /open-license voice dataset/);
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

test('Vexeno decides I-IV: careful, verification, debate, orchestration', () => {
  // I-III decide in COMMS on the 120B-led sequences; IV opens
  // Model Cluster on Full, never a fake chat model.
  for (const id of ['vexeno-i', 'vexeno-ii', 'vexeno-iii']) {
    assert.equal(brandedSelectionAction(id).type, 'chat', id);
    assert.equal(brandedSelectionAction(id).model, 'openai/gpt-oss-120b', id);
  }
  assert.equal(brandedSelectionAction('vexeno-iv').type, 'app');
  assert.equal(brandedSelectionAction('vexeno-iv').view, 'cluster');
  assert.equal(brandedSelectionAction('vexeno-iv').model, undefined);
  // Picker one-liners: label + how it decides + call count, one line.
  assert.equal(brandedOptionLabel(brandedModelById('vexeno-i')),
    'Vexeno I 1.0 — Decides careful · one GPT-OSS-120B call');
  assert.match(brandedOptionLabel(brandedModelById('vexeno-ii')), /verification.*3 calls/);
  assert.match(brandedOptionLabel(brandedModelById('vexeno-iii')), /Cluster debate.*4 calls/);
  assert.match(brandedOptionLabel(brandedModelById('vexeno-iv')), /Full orchestration.*15 calls/);
  for (const id of ['vexeno-i', 'vexeno-ii', 'vexeno-iii', 'vexeno-iv']) {
    assert.ok(!brandedOptionLabel(brandedModelById(id)).includes('\n'), id);
    assert.equal(brandedModelById(id).availability, 'ready', id);
    assert.match(brandedModelById(id).afrazStep, /GROQ_API_KEY/, id);
  }
  // Honesty: real engines named, not new models, not ChatGPT.
  assert.match(brandedModelById('vexeno-i').note, /Same engine as Axlion Nemo 3\.3/);
  assert.match(brandedModelById('vexeno-i').note, /not ChatGPT/);
  assert.match(brandedModelById('vexeno-ii').underlyingLabel, /Qwen3\.8-27B verifies/);
  assert.match(brandedModelById('vexeno-iii').note, /argue their own decision in parallel/);
  assert.match(brandedModelById('vexeno-iv').note, /not a single bigger model/);
  assert.match(brandedModelById('vexeno-iv').underlyingLabel, /Model Cluster 3 rows/);
  // Numeric aliases resolve; raw-model fallback still lands on the
  // original brands, not a Vexeno tier sharing the engine.
  assert.equal(normalizeBrandedModel('vexeno-1', undefined), 'vexeno-i');
  assert.equal(normalizeBrandedModel('vexeno4', undefined), 'vexeno-iv');
  assert.equal(brandForChatModel('openai/gpt-oss-120b'), 'axlion-nemo');
  // Picker shows the tiers in their own group.
  const picker = readFileSync(new URL('../src/ModelPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /Vexeno decides/);
  assert.match(picker, /vexeno-/);
});

test('every option label names the real underlying engine', () => {
  for (const m of BRANDED_MODELS) {
    assert.ok(brandedOptionLabel(m).includes(m.label));
    if (m.oneLiner) assert.ok(brandedOptionLabel(m).includes(m.oneLiner), m.id);
    else assert.ok(brandedOptionLabel(m).includes(m.underlyingLabel), m.id);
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
  assert.equal(normalizeBrandedModel('grolo', undefined), 'grolo-macher-1-0');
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
  assert.equal(normalizeBrandedModel('grolo', 'qwen/qwen3.8-27b'), 'grolo-macher-1-0');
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
  assert.match(app, /selfheal: 'Mendex 1\.0'/);
  assert.match(app, /minicad: 'Sculptor 1\.5'/);
  assert.match(app, /hearing: 'Audion 1\.0'/);
  assert.match(app, /<h2>Grolo Macher 1\.0<\/h2>/);
  assert.match(app, /<h2>Grolo Stillmin 1\.0<\/h2>/);
  assert.match(app, /Queue Stillmin image/);
  assert.match(app, /<h2>Grolo Vono 0\.1<\/h2>/);
  assert.match(app, /UNAVAILABLE — own voice model is not trained yet/);
  assert.match(app, /external ElevenLabs, Daniel — not Vono/);
  assert.match(app, /<h2>Sonaris 0\.1<\/h2>/);
  assert.match(app, /UNAVAILABLE — music generation is not wired/);
  assert.match(app, /brandedConfig=\{status\?\.brandedModels\}/);
  assert.match(app, /Missing config — Afraz steps/);
  assert.doesNotMatch(app, /Formian 3D|Animatus2\.1|Chordex|Auricle/);
  const picker = readFileSync(new URL('../src/ModelPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /Create \(opens the app\)/);
  assert.match(picker, /Axlion Spark 3\.1/);
  assert.match(picker, /Grolo Macher 1\.0|Grolo Formian 2\.0/);
  const deeplink = readFileSync(new URL('../src/deeplink.ts', import.meta.url), 'utf8');
  assert.match(deeplink, /minicad: 'Sculptor 1\.5'/);
  assert.match(deeplink, /hearing: 'Audion 1\.0'/);
});
