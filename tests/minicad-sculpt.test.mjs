// MiniCAD WebGL + press-and-sculpt: brush falloff, vertex
// displacement, smooth/inflate, normal recompute, raycast picking,
// WebGL fallback detection, wiring. No GLB/model-viewer/export.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { presetById } from '../src/minicad.ts';
import {
  SCULPT_MODES,
  brushFalloff,
  computeNormals,
  inverseRotateVec,
  partWorldVertices,
  raycastModel,
  rotateVec,
  sanitizeSculptOffsets,
  screenRay,
  sculptDab,
  sculptMesh,
  webglAvailable,
} from '../src/minicadMesh.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const component = read('../src/MiniCad.tsx');
const webgl = read('../src/minicadWebgl.ts');
const chat = read('../netlify/functions/chat.mjs');
const readme = read('../README.md');

test('sculpt meshes are dense and valid for every shape', () => {
  for (const shape of ['cube', 'sphere', 'cylinder', 'cone', 'torus', 'capsule']) {
    const mesh = sculptMesh(shape);
    assert.ok(mesh.vertices.length >= 100, `${shape} vertices ${mesh.vertices.length}`);
    assert.ok(mesh.faces.length >= 100, `${shape} faces`);
    assert.equal(mesh.neighbors.length, mesh.vertices.length);
    for (const face of mesh.faces) {
      for (const i of face) assert.ok(i >= 0 && i < mesh.vertices.length);
    }
  }
});

test('brush falloff: 1 at center, 0 at radius, monotonic', () => {
  assert.equal(brushFalloff(0, 1), 1);
  assert.equal(brushFalloff(1, 1), 0);
  assert.equal(brushFalloff(2, 1), 0);
  assert.ok(brushFalloff(0.25, 1) > brushFalloff(0.5, 1));
  assert.ok(brushFalloff(0.5, 1) > brushFalloff(0.75, 1));
  assert.equal(brushFalloff(0.5, 0), 0);
});

test('push dab dents vertices inward, pull raises them, input untouched', () => {
  const model = presetById('cad-sphere');
  const part = model.parts[0];
  const hit = [0, 0, 1.3];
  const normal = [0, 0, 1];
  const pushed = sculptDab(part, undefined, hit, normal, 'push', 0.9, 0.2);
  assert.ok(pushed.some((v) => v !== 0));
  const worldBefore = partWorldVertices(part, undefined);
  const worldAfter = partWorldVertices(part, pushed);
  const front = worldBefore.findIndex((v) => v[2] > 1.2);
  assert.ok(front >= 0);
  assert.ok(worldAfter[front][2] < worldBefore[front][2], 'push moves front vertex inward');
  const pulled = sculptDab(part, undefined, hit, normal, 'pull', 0.9, 0.2);
  const worldPulled = partWorldVertices(part, pulled);
  assert.ok(worldPulled[front][2] > worldBefore[front][2], 'pull moves front vertex outward');
  // far side untouched
  const back = worldBefore.findIndex((v) => v[2] < -1.2);
  assert.equal(worldAfter[back][2], worldBefore[back][2]);
});

test('inflate expands along normals; smooth relaxes a spike', () => {
  const model = presetById('cad-sphere');
  const part = model.parts[0];
  const inflated = sculptDab(part, undefined, [0, 0, 1.3], [0, 0, 1], 'inflate', 1.1, 0.15);
  const before = partWorldVertices(part, undefined);
  const after = partWorldVertices(part, inflated);
  const front = before.findIndex((v) => v[2] > 1.2);
  assert.ok(after[front][2] > before[front][2]);
  // spike one vertex, then smooth at it: offset magnitude shrinks
  const mesh = sculptMesh(part.shape);
  const spiked = new Array(mesh.vertices.length * 3).fill(0);
  spiked[front * 3 + 2] = 0.5;
  const spikedWorld = partWorldVertices(part, spiked);
  const smoothed = sculptDab(part, spiked, spikedWorld[front], [0, 0, 1], 'smooth', 0.9, 0.3);
  assert.ok(Math.abs(smoothed[front * 3 + 2]) < 0.5);
  assert.equal(spiked[front * 3 + 2], 0.5, 'input offsets untouched');
});

test('normal recompute: unit length, outward on sphere, changes after sculpt', () => {
  const model = presetById('cad-sphere');
  const part = model.parts[0];
  const world = partWorldVertices(part, undefined);
  const normals = computeNormals(world, sculptMesh(part.shape).faces);
  for (const n of normals) {
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 0.01);
  }
  const front = world.findIndex((v) => v[2] > 1.2);
  assert.ok(normals[front][2] > 0.5, 'front normal points outward');
  const dented = sculptDab(part, undefined, [0, 0, 1.3], [0, 0, 1], 'push', 0.9, 0.35);
  const normals2 = computeNormals(partWorldVertices(part, dented), sculptMesh(part.shape).faces);
  assert.notDeepEqual(normals2[front], normals[front]);
});

test('raycast picks the front part; screenRay round-trips camera', () => {
  const model = presetById('bio-animal-cell');
  const hit = raycastModel(model, {}, [0, 0, 12], [0, 0, -1]);
  assert.ok(hit);
  assert.ok(hit.distance > 8 && hit.distance < 12);
  assert.ok(hit.normal[2] > 0, 'normal faces camera');
  assert.equal(raycastModel(model, {}, [50, 50, 12], [0, 0, -1]), null);
  const cam = { yaw: -32, pitch: 22, zoom: 1, panX: 0, panY: 0 };
  const ray = screenRay(cam, 360, 230, 720, 460);
  const hit2 = raycastModel(model, {}, ray.origin, ray.direction);
  assert.ok(hit2, 'center screen ray hits model');
  // rotate/inverse roundtrip
  const v = [0.3, -0.7, 1.1];
  const back = inverseRotateVec(rotateVec(v, [20, -35, 10]), [20, -35, 10]);
  back.forEach((c, i) => assert.ok(Math.abs(c - v[i]) < 1e-9));
});

test('sanitize sculpt offsets caps length and clamps values', () => {
  const model = presetById('cad-cube');
  const part = model.parts[0];
  const clean = sanitizeSculptOffsets(
    { [part.id]: [0.5, 99, Number.NaN, 'x'], bogus: [1, 2, 3] }, model,
  );
  assert.deepEqual(clean[part.id], [0.5, 1.2, 0, 0]);
  assert.equal(clean.bogus, undefined);
  assert.deepEqual(sanitizeSculptOffsets(null, model), {});
  assert.deepEqual(sanitizeSculptOffsets({ [part.id]: [0, 0, 0] }, model), {});
});

test('webgl fallback detection is a pure honest gate', () => {
  assert.equal(webglAvailable({ hasCanvas: true, context: {} }), true);
  assert.equal(webglAvailable({ hasCanvas: true, context: null }), false);
  assert.equal(webglAvailable({ hasCanvas: false, context: {} }), false);
  assert.match(component, /WebGL unavailable — canvas fallback renderer/);
  assert.match(component, /detectWebgl/);
  assert.match(webgl, /getContext|WebGLRenderingContext|createShader/);
});

test('sculpt UI wiring: modes, brush, undo, reset, gyro, fullscreen; no export/AR viewer', () => {
  assert.deepEqual(SCULPT_MODES, ['push', 'pull', 'smooth', 'inflate']);
  assert.match(component, /Press &amp; sculpt|Press & sculpt/);
  assert.match(component, /Undo sculpt/);
  assert.match(component, /Reset mesh/);
  assert.match(component, /Brush radius/);
  assert.match(component, /requestFullscreen/);
  assert.match(component, /deviceorientation/);
  assert.match(component, /sculptAt/);
  assert.doesNotMatch(component, /model-viewer|Export GLB|View in AR|minicadGlb/);
  assert.doesNotMatch(chat, /model-viewer|USDZ/);
  assert.match(chat, /press-and-sculpt/);
  assert.match(readme, /Press & sculpt/);
  assert.match(readme, /WebGL/);
});
