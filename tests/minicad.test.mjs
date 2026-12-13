// MiniCAD 3D + Biology presets: preset integrity, geometry
// projection, model validation/sanitization, save/load roundtrip,
// and AstraOS/chat wiring (12th app). Pure logic from src/minicad.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ALL_PRESETS,
  BIOLOGY_PRESETS,
  CAD_PRESETS,
  DEFAULT_CAMERA,
  MINICAD_HONESTY,
  MINICAD_MAX_PARTS,
  MINICAD_SHAPES,
  clampCamera,
  minicadStorageKey,
  modelToJson,
  newPart,
  parseModelJson,
  pickPart,
  presetById,
  projectModel,
  shadeColor,
  shapeMesh,
  validateMiniCadModel,
} from '../src/minicad.ts';
import {
  ASTRAOS_APPS,
  ASTRAOS_APP_LABELS,
  filterApps,
  isAstraApp,
} from '../src/astraos.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../src/App.tsx');
const os = read('../src/AstraOS.tsx');
const chat = read('../netlify/functions/chat.mjs');
const component = read('../src/MiniCad.tsx');
const css = read('../src/styles.css');
const readme = read('../README.md');

test('minicad is the 12th AstraOS app, labelled, searchable', () => {
  assert.equal(ASTRAOS_APPS.length, 12);
  assert.equal(isAstraApp('minicad'), true);
  assert.equal(ASTRAOS_APP_LABELS.minicad, 'MiniCAD 3D');
  assert.deepEqual(filterApps('minicad'), ['minicad']);
  assert.deepEqual(filterApps('cad'), ['minicad']);
  assert.match(app, /case 'minicad':/);
  assert.match(app, /<MiniCad/);
  assert.match(os, /minicad: '⬢'/);
  assert.match(chat, /'linux', 'appstore', 'minicad', 'settings'/);
});

test('biology presets: 10 labelled stylized models, all parts valid', () => {
  assert.equal(BIOLOGY_PRESETS.length, 10);
  const ids = BIOLOGY_PRESETS.map((p) => p.id);
  for (const id of [
    'bio-animal-cell', 'bio-plant-cell', 'bio-dna', 'bio-heart', 'bio-brain',
    'bio-bacteria', 'bio-virus', 'bio-neuron', 'bio-skull', 'bio-leaf',
  ]) assert.ok(ids.includes(id), id);
  for (const preset of BIOLOGY_PRESETS) {
    assert.equal(preset.category, 'biology', preset.id);
    assert.ok(preset.description.length > 10, preset.id);
    assert.ok(preset.parts.length >= 8, preset.id);
    const labels = new Set(preset.parts.map((p) => p.label));
    assert.ok(labels.size >= 4, `${preset.id} needs distinct part labels`);
    const checked = validateMiniCadModel(preset);
    assert.ok('model' in checked, preset.id);
    assert.equal(checked.model.parts.length, preset.parts.length, preset.id);
    for (const part of preset.parts) {
      assert.ok(MINICAD_SHAPES.includes(part.shape), `${preset.id}:${part.label}`);
      assert.match(part.color, /^#[0-9a-f]{6}$/);
      assert.ok(part.opacity > 0 && part.opacity <= 1);
    }
  }
  // Signature parts exist.
  const cell = presetById('bio-animal-cell');
  for (const label of ['Cell membrane', 'Nucleus', 'Mitochondrion', 'Ribosome']) {
    assert.ok(cell.parts.some((p) => p.label === label), label);
  }
  const dna = presetById('bio-dna');
  assert.ok(dna.parts.some((p) => p.label === 'Adenine (A)'));
  assert.ok(dna.parts.some((p) => p.label === 'Sugar-phosphate backbone'));
  assert.ok(presetById('bio-virus').parts.some((p) => p.label === 'Spike protein'));
  assert.match(MINICAD_HONESTY, /not medical accuracy/);
  assert.match(MINICAD_HONESTY, /press and sculpt/);
});

test('cad presets: shapes plus house/rocket/car composites', () => {
  assert.equal(CAD_PRESETS.length, 10);
  for (const id of [
    'cad-cube', 'cad-sphere', 'cad-cylinder', 'cad-cone', 'cad-torus',
    'cad-pyramid', 'cad-gear', 'cad-house', 'cad-rocket', 'cad-car',
  ]) assert.ok(presetById(id), id);
  assert.equal(ALL_PRESETS.length, 20);
  assert.equal(presetById('nope'), null);
  // Cloned presets do not mutate the catalog.
  const a = presetById('cad-car');
  a.parts[0].label = 'mutated';
  assert.notEqual(presetById('cad-car').parts[0].label, 'mutated');
});

test('geometry: every shape mesh is finite with valid face indices', () => {
  for (const shape of MINICAD_SHAPES) {
    const mesh = shapeMesh(shape);
    assert.ok(mesh.vertices.length >= 5, shape);
    assert.ok(mesh.faces.length >= 4, shape);
    for (const v of mesh.vertices) assert.ok(v.every(Number.isFinite), shape);
    for (const face of mesh.faces) {
      assert.ok(face.length >= 3, shape);
      for (const i of face) assert.ok(i >= 0 && i < mesh.vertices.length, shape);
    }
  }
});

test('projection: painter-sorted shaded faces, labels, grid, picking', () => {
  const model = presetById('bio-animal-cell');
  const proj = projectModel(model, DEFAULT_CAMERA, 800, 600);
  assert.ok(proj.faces.length > 500);
  assert.equal(proj.labels.length, model.parts.length);
  assert.equal(proj.grid.length, 14);
  for (let i = 1; i < proj.faces.length; i++) {
    assert.ok(proj.faces[i].depth >= proj.faces[i - 1].depth, 'painter order');
  }
  for (const face of proj.faces) {
    assert.ok(face.shade >= 0.45 && face.shade <= 1);
    assert.ok(face.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)));
  }
  assert.equal(projectModel(model, DEFAULT_CAMERA, 800, 600, false).grid.length, 0);
  // Picking the center hits some part; far corner hits nothing.
  assert.ok(pickPart(proj, 400, 300));
  assert.equal(pickPart(proj, -50, -50), null);
  // Camera clamps.
  const cam = clampCamera({ yaw: 400, pitch: 200, zoom: 99, panX: 9999, panY: -9999 });
  assert.deepEqual(cam, { yaw: 40, pitch: 85, zoom: 4, panX: 600, panY: -600 });
  assert.match(shadeColor('#5b8dd9', 0.8), /^rgb\(\d+,\d+,\d+\)$/);
});

test('validation: sanitizes hostile specs, clamps, shapes only', () => {
  assert.match(validateMiniCadModel(null).error, /JSON object/);
  assert.match(validateMiniCadModel({ parts: [] }).error, /non-empty/);
  assert.match(
    validateMiniCadModel({ parts: [{ shape: 'eval' }, { shape: '<script>' }] }).error,
    /no valid parts/,
  );
  const checked = validateMiniCadModel({
    name: '<b>Rocket</b>',
    category: 'hacked',
    parts: [
      {
        label: '<img onerror=x>', shape: 'cone',
        position: [99, 'x', -99], rotation: [999, 0, 0],
        scale: [0, 99, 1], color: 'red;evil', opacity: 5,
      },
      { shape: 'cube', color: '#AABBCC' },
    ],
  });
  assert.ok('model' in checked);
  assert.equal(checked.model.name, 'bRocket/b');
  assert.equal(checked.model.category, 'custom');
  const [p] = checked.model.parts;
  assert.deepEqual(p.position, [8, 0, -8]);
  assert.deepEqual(p.rotation, [360, 0, 0]);
  assert.deepEqual(p.scale, [0.05, 6, 1]);
  assert.equal(p.color, '#7fb3d5');
  assert.equal(p.opacity, 1);
  assert.ok(!p.label.includes('<'));
  assert.equal(checked.model.parts[1].color, '#aabbcc');
  // Part cap.
  const many = validateMiniCadModel({
    parts: Array.from({ length: 300 }, () => ({ shape: 'cube' })),
  });
  assert.equal(many.model.parts.length, MINICAD_MAX_PARTS);
  // Duplicate ids are re-issued.
  const dup = validateMiniCadModel({
    parts: [{ id: 'x', shape: 'cube' }, { id: 'x', shape: 'sphere' }],
  });
  assert.notEqual(dup.model.parts[0].id, dup.model.parts[1].id);
});

test('save/load roundtrip: JSON export parses back identical parts', () => {
  const model = presetById('bio-neuron');
  const json = modelToJson(model);
  const back = parseModelJson(json);
  assert.ok('model' in back);
  assert.equal(back.model.name, model.name);
  assert.deepEqual(
    back.model.parts.map((p) => [p.label, p.shape, p.position, p.color]),
    model.parts.map((p) => [p.label, p.shape, p.position, p.color]),
  );
  assert.match(parseModelJson('{nope').error, /did not parse/);
  assert.match(parseModelJson('x'.repeat(600_000)).error, /512000/);
  assert.equal(minicadStorageKey('owner1'), 'minicadModel:owner1');
  const part = newPart('gear', 3);
  assert.equal(part.shape, 'gear');
  assert.match(part.color, /^#[0-9a-f]{6}$/);
});

test('chat tool + component wiring: minicad_create, editor, export', () => {
  assert.match(chat, /name: 'minicad_create'/);
  assert.match(chat, /not camera AR/);
  assert.match(chat, /press-and-sculpt/);
  assert.match(chat, /STYLIZED teaching models/);
  assert.match(app, /case 'minicad_create':/);
  assert.match(app, /validateMiniCadModel\(args\.spec \?\? args\)/);
  assert.match(app, /go\('minicad'\)/);
  assert.match(component, /Biology presets/);
  assert.match(component, /CAD presets/);
  assert.match(component, /Add shape/);
  assert.match(component, /Wireframe/);
  assert.match(component, /Export PNG/);
  assert.match(component, /Export JSON/);
  assert.match(component, /Import JSON/);
  assert.match(component, /Save to Files/);
  assert.match(component, /minicadStorageKey\(ownerId\)/);
  assert.match(component, /pickPart\(projection/);
  assert.match(css, /\.minicad-canvas \{[^}]*touch-action: none/);
  assert.match(readme, /## MiniCAD 3D/);
  assert.match(readme, /all 12 apps/);
});
