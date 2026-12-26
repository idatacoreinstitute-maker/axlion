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
      'Astra 1.0', 'Kobi 1.0', 'Kobi 1.1', 'Kobi 1.2',
      'Minto 1.0', 'Winsk 1.0', 'Axlion Dextram 3.2',
      'Grolo Macher 1.0', 'Grolo Formian 2.0', 'Grolo Stillmin 1.0', 'Grolo Vono 0.2',
      'Animatus 2.1', 'Sonaris 0.1', 'Audion 1.0', 'Sculptor 1.5', 'Mendex 1.0', 'Veyra 1.0',
      'Vexeno I 1.0', 'Vexeno II 1.0', 'Vexeno III 1.0', 'Vexeno IV 1.0',
      'Dextram Forge 3.2', 'Dextram Ship 3.2', 'Dextram Deep 3.2',
    ],
  );
  // Every model carries a version; Afraz-chosen ones kept exactly,
  // Sonaris 0.1 pre-release; Vono 0.2 Phase E approved.
  assert.deepEqual(BRANDED_MODELS.map((m) => m.version),
    ['1.0','1.0','1.1','1.2','1.0','1.0','3.2','1.0','2.0','1.0','0.2','2.1','0.1','1.0','1.5','1.0','1.0',
     '1.0','1.0','1.0','1.0','3.2','3.2','3.2']);
  for (const m of BRANDED_MODELS) assert.ok(m.label.endsWith(m.version), m.id);
  assert.deepEqual(
    BRANDED_MODELS.map((m) => m.role),
    [
      'Everyday chat', 'Research', 'Research · deep variant',
      'Research · fast variant', 'Memory · personal context',
      'Speed · instant short answers', 'Coder',
      'Video · default · 240p grain then inject', 'Video · legacy', 'Images', 'Own voice · Phase E approved', 'Animation', 'Music', 'Hearing',
      'MiniCAD', 'Self-Heal', 'Alta',
      'Decides · careful',
      'Decides · verification',
      'Decides · Ironits debate',
      'Decides · full orchestration',
      'Codes · self-check + fix', 'Codes · forge + deploy plan', 'Codes · Ironits review',
    ],
  );
  // Retired wrong names never come back as display labels.
  for (const gone of ['Dextram', 'Spark', 'Nemo', 'Grolo', 'Formian',
    'Stillmin', 'Vono', 'Animatus2.1', 'Chordex', 'Auricle']) {
    assert.ok(!BRANDED_MODELS.some((m) => m.label === gone), gone);
  }
});

test('chat brands map to the real allowlisted models', () => {
  assert.deepEqual(brandedSelectionAction('axlion-dextram-3-2'), {
    type: 'chat', id: 'axlion-dextram-3-2', model: 'qwen/qwen3.8-27b',
    note: BRANDED_MODELS[6].note, availability: 'ready',
    afrazStep: BRANDED_MODELS[6].afrazStep, oneLiner: null,
  });
  assert.equal(brandedSelectionAction('axlion-astra-1-0').model, 'openai/gpt-oss-20b');
  assert.equal(brandedSelectionAction('axlion-kobi-1-0').model, 'openai/gpt-oss-120b');
  // Kobi variants: exact Gemini ids internally, branded in UI.
  assert.equal(brandedSelectionAction('axlion-kobi-1-2').model, 'gemini-helium');
  assert.equal(brandedSelectionAction('axlion-kobi-1-1').model, 'gemini-4-hydrogen');
  assert.match(brandedModelById('axlion-kobi-1-2').underlyingLabel, /gemini-helium.*free tier/);
  assert.match(brandedModelById('axlion-kobi-1-1').underlyingLabel, /gemini-4-hydrogen.*free tier/);
  assert.equal(brandForChatModel('gemini-helium'), 'axlion-kobi-1-2');
  assert.equal(normalizeBrandedModel('helium', undefined), 'axlion-kobi-1-2');
  assert.equal(normalizeBrandedModel('hydrogen', undefined), 'axlion-kobi-1-1');
  assert.match(brandedModelById('axlion-kobi-1-0').role, /Research/);
  assert.match(brandedModelById('axlion-kobi-1-0').note, /evidence first/);
  assert.match(brandedModelById('axlion-minto-1-0').note, /not in memory/);
  assert.match(brandedModelById('axlion-winsk-1-0').note, /instant short answers/);
  // Booted names never render; old ids alias to same engines.
  assert.ok(!BRANDED_MODELS.some((m) => /Spark|Nemo/.test(m.label + m.role + m.note)));
  assert.equal(normalizeBrandedModel('axlion-spark-3-1', undefined), 'axlion-astra-1-0');
  assert.equal(normalizeBrandedModel('axlion-nemo-3-4', undefined), 'axlion-kobi-1-1');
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
  // Vono honesty: Phase E approved awaiting runner; external not Vono.
  assert.match(brandedModelById('grolo-vono').underlyingLabel, /Own-voice LoRA Phase E approved.*awaiting GPU runner/);
  assert.doesNotMatch(brandedModelById('grolo-vono').underlying, /ElevenLabs/);
  assert.equal(brandedModelById('grolo-vono').availability, 'ready');
  assert.match(brandedModelById('grolo-vono').note, /external voice is not Vono/);
  assert.match(brandedModelById('grolo-vono').afrazStep, /GPU runner/);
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
  // Ironits on Full, never a fake chat model.
  for (const id of ['vexeno-i', 'vexeno-ii', 'vexeno-iii']) {
    assert.equal(brandedSelectionAction(id).type, 'chat', id);
    assert.equal(brandedSelectionAction(id).model, 'openai/gpt-oss-120b', id);
  }
  assert.equal(brandedSelectionAction('vexeno-iv').type, 'app');
  assert.equal(brandedSelectionAction('vexeno-iv').view, 'cluster');
  assert.equal(brandedSelectionAction('vexeno-iv').model, undefined);
  // Picker one-liners: label + how it decides + call count, one line.
  assert.equal(brandedOptionLabel(brandedModelById('vexeno-i')),
    'Vexeno I 1.0 — Decides careful · one Kobi call');
  assert.match(brandedOptionLabel(brandedModelById('vexeno-ii')), /verification.*3 calls/);
  assert.match(brandedOptionLabel(brandedModelById('vexeno-iii')), /Ironits debate.*4 calls/);
  assert.match(brandedOptionLabel(brandedModelById('vexeno-iv')), /Full orchestration.*15 calls/);
  for (const id of ['vexeno-i', 'vexeno-ii', 'vexeno-iii', 'vexeno-iv']) {
    assert.ok(!brandedOptionLabel(brandedModelById(id)).includes('\n'), id);
    assert.equal(brandedModelById(id).availability, 'ready', id);
    assert.match(brandedModelById(id).afrazStep, /GROQ_API_KEY/, id);
  }
  assert.match(brandedModelById('vexeno-i').note, /one Kobi 1\.0 call/);
  assert.match(brandedModelById('vexeno-ii').underlyingLabel, /Qwen3\.8-27B verifies/);
  assert.match(brandedModelById('vexeno-iii').note, /argue their own decision in parallel/);
  assert.match(brandedModelById('vexeno-iv').note, /not a single bigger model/);
  assert.match(brandedModelById('vexeno-iv').underlyingLabel, /Ironits 3 rows/);
  // Numeric aliases resolve; raw-model fallback still lands on the
  // original brands, not a Vexeno tier sharing the engine.
  assert.equal(normalizeBrandedModel('vexeno-1', undefined), 'vexeno-i');
  assert.equal(normalizeBrandedModel('vexeno4', undefined), 'vexeno-iv');
  assert.equal(brandForChatModel('openai/gpt-oss-120b'), 'axlion-kobi-1-0');
  // Picker shows the tiers in their own group.
  const picker = readFileSync(new URL('../src/ModelPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /Vexeno decides/);
  assert.match(picker, /vexeno-/);
});

test('every option label is branded-only, no underlying engine names', () => {
  for (const m of BRANDED_MODELS) {
    assert.ok(brandedOptionLabel(m).includes(m.label));
    if (m.oneLiner) assert.ok(brandedOptionLabel(m).includes(m.oneLiner), m.id);
    else assert.ok(brandedOptionLabel(m).includes(m.role), m.id);
    assert.doesNotMatch(brandedOptionLabel(m), /GPT-OSS|Qwen|Gemini|Groq|Wan2|Z-Image|ElevenLabs|ChatGPT/, m.id);
    assert.doesNotMatch(m.note, /GPT-OSS|Qwen|Gemini|Groq|Wan2|Z-Image|ElevenLabs|ChatGPT/, m.id);
    assert.ok(m.note.length > 20);
  }
});

test('legacy picker ids alias to the exact-name roster', () => {
  assert.equal(normalizeBrandedModel('spark', undefined), 'axlion-astra-1-0');
  assert.equal(normalizeBrandedModel('spark-3-1', undefined), 'axlion-astra-1-0');
  assert.equal(normalizeBrandedModel('nemo', undefined), 'axlion-kobi-1-0');
  assert.equal(normalizeBrandedModel('gpt', undefined), 'axlion-kobi-1-0');
  assert.equal(normalizeBrandedModel('gravon', undefined), 'axlion-kobi-1-0');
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
  assert.equal(normalizeBrandedModel(undefined, 'openai/gpt-oss-120b'), 'axlion-kobi-1-0');
  assert.equal(normalizeBrandedModel('nope', 'openai/gpt-oss-20b'), 'axlion-astra-1-0');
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
  assert.match(app + readFileSync(new URL('../shared/axlionApps.mjs', import.meta.url), 'utf8'), /label: '(?:Ironits|Arkons|AstraOS|Animatus 2\.1|n4m 1\.1)'/);
  assert.match(readFileSync(new URL('../shared/axlionApps.mjs', import.meta.url), 'utf8'), /label: 'Mendex 1\.0'/);
  assert.match(readFileSync(new URL('../shared/axlionApps.mjs', import.meta.url), 'utf8'), /label: 'Sculptor 1\.5'/);
  assert.match(readFileSync(new URL('../shared/axlionApps.mjs', import.meta.url), 'utf8'), /label: 'Audion 1\.0'/);
  assert.match(app, /<h2>Grolo Macher 1\.0<\/h2>/);
  assert.match(app, /<h2>Grolo Stillmin 1\.0<\/h2>/);
  assert.match(app, /Queue Stillmin image/);
  assert.match(app, /<h2>Grolo Vono 0\.2<\/h2>/);
  assert.match(app, /Phase E adapter approved/);
  assert.match(app, /playVonoSample\(sampleUrl/);
  assert.match(app, /external voice — not Vono/);
  assert.doesNotMatch(app, /GPT-OSS|Qwen3|Wan2\.1|Z-Image|ElevenLabs|ChatGPT/);
  assert.match(app, /<h2>Sonaris 0\.1<\/h2>/);
  assert.match(app, /UNAVAILABLE — music generation is not wired/);
  assert.match(app, /playVonoSample\(sampleUrl/);
  assert.match(app, /brandedConfig=\{status\?\.brandedModels\}/);
  assert.match(app, /Missing config — Afraz steps/);
  assert.doesNotMatch(app, /Formian 3D|Animatus2\.1|Chordex|Auricle/);
  const picker = readFileSync(new URL('../src/ModelPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /Create \(opens the app\)/);
  assert.match(picker, /Astra 1\.0/);
  assert.doesNotMatch(app + picker, /Axlion Spark|Axlion Nemo/);
  assert.match(picker, /Grolo Macher 1\.0|Grolo Formian 2\.0/);
  const deeplink = readFileSync(new URL('../src/deeplink.ts', import.meta.url), 'utf8');
  assert.match(deeplink, /minicad: 'Sculptor 1\.5'/);
  assert.match(deeplink, /hearing: 'Audion 1\.0'/);
});
