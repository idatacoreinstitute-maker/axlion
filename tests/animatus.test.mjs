// Animatus logic tests: scene-spec validation/sanitization, timeline,
// tweening (AI self-animation in-betweens), cursor path, HTML export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEasing,
  cursorPathForFrame,
  deleteFrame,
  exportStandaloneHtml,
  extractSceneSpec,
  flipFrameShapes,
  frameAtTime,
  interpolateColor,
  interpolateShape,
  makeFrame,
  makeProject,
  makeShape,
  moveFrame,
  rotateFrameShapes,
  sanitizeColor,
  spriteLayout,
  starterProject,
  totalDurationMs,
  tweenProject,
  validateSceneSpec,
} from '../src/animatus.ts';

const spec = {
  title: 'Cat chase',
  fps: 12,
  frames: [
    { durationMs: 200, background: '#ffffff', shapes: [
      { kind: 'ellipse', x: 100, y: 400, w: 120, h: 90, fill: '#2f7d6b' },
      { kind: 'text', x: 80, y: 60, text: 'Go!', fill: '#1f2321', fontSize: 48 },
    ] },
    { durationMs: 200, background: '#f7f7f5', shapes: [
      { kind: 'ellipse', x: 900, y: 300, w: 120, h: 90, fill: '#e07a5f' },
      { kind: 'text', x: 80, y: 60, text: 'Go!', fill: '#1f2321', fontSize: 48 },
    ] },
  ],
};

test('valid scene spec becomes a project', () => {
  const r = validateSceneSpec(spec);
  assert.ok('project' in r);
  assert.equal(r.project.title, 'Cat chase');
  assert.equal(r.project.frames.length, 2);
  assert.equal(r.project.width, 1280);
  assert.equal(r.project.height, 720);
});

test('invalid specs error exactly, nothing executed', () => {
  assert.match(validateSceneSpec(null).error, /JSON object/);
  assert.match(validateSceneSpec({ frames: [] }).error, /non-empty/);
  assert.match(extractSceneSpec('no json here').error, /no Animatus scene JSON/);
  assert.match(extractSceneSpec('{"a":}').error, /did not parse/);
});

test('sanitization drops scripts, bad kinds, clamps numbers', () => {
  const r = validateSceneSpec({
    title: '<script>alert(1)</script>',
    frames: [{ durationMs: 999999, background: 'url(javascript:evil)', shapes: [
      { kind: 'script', x: 0, y: 0 },
      { kind: 'rect', x: 99999, y: -99999, w: 50, h: 50, fill: 'expression(evil)' },
      { kind: 'text', x: 10, y: 10, text: '<img onerror=x>Hi' },
    ] }],
  });
  assert.ok('project' in r);
  assert.ok(!r.project.title.includes('<'));
  const f = r.project.frames[0];
  assert.equal(f.durationMs, 10000);
  assert.equal(f.background, '#ffffff');
  assert.equal(f.shapes.length, 2);
  assert.ok(f.shapes[0].x <= 2560 && f.shapes[0].y >= -720);
  assert.equal(f.shapes[0].fill, '#2f7d6b');
  assert.ok(!f.shapes[1].text.includes('<'));
  assert.equal(sanitizeColor('#abc', '#fff'), '#abc');
  assert.equal(sanitizeColor('red;evil', '#fff'), '#fff');
});

test('paint image only accepts png/jpeg data URLs', () => {
  const ok = validateSceneSpec({ frames: [{ image: 'data:image/png;base64,iVBORw0=', shapes: [] }] });
  assert.ok('project' in ok && ok.project.frames[0].image.startsWith('data:image/png'));
  const bad = validateSceneSpec({ frames: [{ image: 'https://evil.example/x.png', shapes: [] }] });
  assert.ok('project' in bad && bad.project.frames[0].image === null);
});

test('extractSceneSpec pulls JSON out of model prose', () => {
  const r = extractSceneSpec(`Here you go:\n${JSON.stringify(spec)}\nDone!`);
  assert.ok('project' in r);
  assert.equal(r.project.frames.length, 2);
});

test('timeline: total, frameAtTime loops, move/delete guards', () => {
  const p = makeProject({ frames: [
    makeFrame({ durationMs: 100 }), makeFrame({ durationMs: 200 }), makeFrame({ durationMs: 100 }),
  ] });
  assert.equal(totalDurationMs(p), 400);
  assert.equal(frameAtTime(p, 0), 0);
  assert.equal(frameAtTime(p, 150), 1);
  assert.equal(frameAtTime(p, 399), 2);
  assert.equal(frameAtTime(p, 400), 0);
  assert.equal(frameAtTime(p, -50), 2);
  const moved = moveFrame(p.frames, 0, 2);
  assert.equal(moved[2].id, p.frames[0].id);
  assert.equal(deleteFrame([p.frames[0]], 0).length, 1);
  assert.equal(deleteFrame(p.frames, 1).length, 2);
});

test('flip and rotate transform shapes', () => {
  const frame = makeFrame({ shapes: [makeShape({ kind: 'rect', x: 100, y: 100, w: 200, h: 100 })] });
  const flipped = flipFrameShapes(frame);
  assert.equal(flipped.shapes[0].x, 1280 - 100 - 200);
  const rotated = rotateFrameShapes(frame);
  assert.equal(rotated.shapes[0].w, 100);
  assert.equal(rotated.shapes[0].h, 200);
  assert.equal(rotated.shapes[0].rotation, 90);
});

test('easing curves are bounded and shaped', () => {
  for (const e of ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'bounce']) {
    assert.equal(applyEasing(0, e), 0);
    assert.ok(Math.abs(applyEasing(1, e) - 1) < 0.001);
    assert.ok(applyEasing(0.5, e) >= 0 && applyEasing(0.5, e) <= 1);
  }
  assert.ok(applyEasing(0.5, 'ease-in') < 0.5);
  assert.ok(applyEasing(0.5, 'ease-out') > 0.5);
});

test('tweening inserts in-betweens, interpolates pos/color, preserves duration', () => {
  const { project } = validateSceneSpec(spec);
  const tweened = tweenProject(project, 3, 'ease-in-out', true);
  assert.equal(tweened.frames.length, 2 + 3);
  const mid = tweened.frames[2];
  const ball = mid.shapes[0];
  assert.ok(ball.x > 100 && ball.x < 900, `mid x ${ball.x}`);
  assert.notEqual(ball.fill, '#2f7d6b');
  assert.notEqual(ball.fill, '#e07a5f');
  // Keyframe duration split across slices, total preserved.
  assert.ok(Math.abs(totalDurationMs(tweened) - totalDurationMs(project)) <= 8);
  // Squash & stretch changes size mid-flight.
  assert.notEqual(Math.round(ball.w), 120);
  assert.equal(tweenProject(project, 0).frames.length, 2);
});

test('interpolateColor and shape opacity', () => {
  assert.equal(interpolateColor('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(interpolateColor('red', '#ffffff', 0.25), 'red');
  const s = interpolateShape(
    makeShape({ opacity: 0 }), makeShape({ opacity: 1, x: 500 }), 0.5, false,
  );
  assert.equal(s.opacity, 0.5);
});

test('cursor path covers strokes, lines, shapes for AI self-animation', () => {
  const frame = makeFrame({ shapes: [
    makeShape({ kind: 'stroke', points: [[0, 0], [100, 100], [200, 50]] }),
    makeShape({ kind: 'line', x: 10, y: 10, x2: 300, y2: 90 }),
    makeShape({ kind: 'ellipse', x: 400, y: 200, w: 100, h: 80 }),
  ] });
  const path = cursorPathForFrame(frame);
  assert.ok(path.some((p) => p.label === 'painting stroke'));
  assert.ok(path.some((p) => p.label === 'drawing line'));
  assert.ok(path.some((p) => p.label === 'placing ellipse' && p.x === 450 && p.y === 240));
});

test('effects survive validation and export includes them', () => {
  const r = validateSceneSpec({
    title: 'Glow',
    frames: [{ blur: 6, glow: 30, shadow: 20, shapes: [
      { kind: 'ellipse', x: 10, y: 10, w: 50, h: 50, fill: '#2f7d6b' },
    ] }],
  });
  assert.ok('project' in r);
  assert.equal(r.project.frames[0].blur, 6);
  const html = exportStandaloneHtml(r.project);
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /drop-shadow/);
  assert.match(html, /shadowBlur/);
  assert.ok(!html.includes('</script>\n<script>alert'));
});

test('HTML export escapes embedded JSON script breakouts', () => {
  const p = starterProject('local:test');
  p.title = '</script><script>alert(1)</script>';
  const html = exportStandaloneHtml(p);
  assert.ok(!html.includes('</script><script>alert'));
});

test('sprite layout and starter project', () => {
  assert.deepEqual(spriteLayout(9, 1280, 720), {
    cols: 3, rows: 3, sheetWidth: 3840, sheetHeight: 2160,
  });
  const starter = starterProject('local:test');
  assert.equal(starter.frames.length, 12);
  assert.equal(starter.ownerId, 'local:test');
  assert.ok(starter.frames[0].shapes.some((s) => s.text === 'Animatus'));
});

test('editing center and frames hidden by default, duration field replaces frame field', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(source, /useState\(false\).*editingCenterOpen|editingCenterOpen.*useState\(false\)/s);
  assert.match(source, /Duration \(seconds\)/);
  assert.match(source, /Editing center/);
  assert.match(source, /\{editingCenterOpen && \(/);
  assert.ok(!source.includes('{project.frames.length} frames ·'));
});

test('high-quality detailed rendering: supersample, HD export, rich starter', async () => {
  const mod = await import('../src/animatus.ts');
  assert.equal(mod.ANIMATUS_RENDER_SCALE, 2);
  assert.equal(mod.ANIMATUS_EXPORT_WIDTH, 1920);
  assert.equal(mod.ANIMATUS_EXPORT_HEIGHT, 1080);
  const starter = starterProject('local:test');
  assert.equal(starter.frames.length, 12);
  assert.ok(starter.frames[0].shapes.length > 150,
    `starter detail shapes ${starter.frames[0].shapes.length}`);
  const html = exportStandaloneHtml(starter);
  assert.match(html, /width="2560" height="1440"/);
  assert.match(html, /createRadialGradient|createLinearGradient/);
  assert.match(html, /imageSmoothingQuality = 'high'/);
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(ui, /ANIMATUS_STAGE\.width \* ANIMATUS_RENDER_SCALE/);
  assert.match(ui, /videoBitsPerSecond: 16_000_000/);
  assert.match(ui, /canvasToWebpBytes\(c, 0\.95\)/);
  assert.match(ui, /buildAnimatusPrompt/);
});

test('creative lane: hot temp, big budget, layered detail prompt + detail layers', async () => {
  const prompt = await import('../shared/animatusPrompt.mjs');
  assert.equal(prompt.ANIMATUS_TEMPERATURE, 0.95);
  assert.equal(prompt.ANIMATUS_MAX_TOKENS, 9000);
  assert.equal(prompt.ANIMATUS_MODEL, 'openai/gpt-oss-120b');
  const built = prompt.buildAnimatusPrompt('a cat chases a ball');
  assert.match(built, /45-75 shapes in EVERY frame/);
  assert.match(built, /background 12\+ shapes/);
  assert.match(built, /NEVER one ellipse as a character/);
  assert.match(built, /COMPACT JSON/);
  assert.match(built, /a cat chases a ball/);
  const chat = await import('../netlify/functions/chat.mjs');
  assert.deepEqual(chat.NEOIS_CALL_TYPES.animatus,
    { maxTokens: 9000, maxPromptChars: 6000, temperature: 0.95 });
  const req = chat.buildNeoisRequest({ model: 'm', prompt: 'x', callType: 'animatus' });
  assert.equal(req.temperature, 0.95);
  assert.equal(req.max_tokens, 9000);
  assert.match(req.messages[0].content, /Animatus/);
  // Procedural detail layers rescue a sparse spec, same count per frame.
  const mod = await import('../src/animatus.ts');
  const sparse = mod.makeProject({ frames: [
    mod.makeFrame({ background: '#bfe3f2', shapes: [mod.makeShape({ kind: 'ellipse' })] }),
    mod.makeFrame({ background: '#bfe3f2', shapes: [mod.makeShape({ kind: 'ellipse', x: 300 })] }),
  ] });
  const detailed = mod.addDetailLayers(sparse);
  assert.ok(detailed.frames[0].shapes.length > 100,
    `detail shapes ${detailed.frames[0].shapes.length}`);
  assert.equal(detailed.frames[0].shapes.length, detailed.frames[1].shapes.length);
  assert.ok(detailed.frames.every((f) => f.shapes.length <= mod.ANIMATUS_MAX_SHAPES_PER_FRAME));
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(ui, /callType: 'animatus'/);
  assert.match(ui, /buildAnimatusPrompt\(description\)/);
  assert.match(ui, /addDetailLayers\(result\.project\)/);
});

test('painting studio: brushes, layers, blend, star/heart, color grade', async () => {
  const mod = await import('../src/animatus.ts');
  assert.deepEqual(mod.ANIMATUS_BRUSHES,
    ['round', 'pencil', 'marker', 'airbrush', 'watercolor', 'crayon', 'neon']);
  assert.deepEqual(mod.ANIMATUS_LAYERS,
    ['background', 'midground', 'character', 'foreground', 'effects']);
  const r = validateSceneSpec({ title: 'Paint', frames: [{
    saturation: 180, contrast: 120, hue: 30, hiddenLayers: ['effects', 'bogus'],
    shapes: [
      { kind: 'stroke', points: [[0, 0], [100, 100]], brush: 'neon', layer: 'effects', blend: 'lighter' },
      { kind: 'star', x: 10, y: 10, w: 80, h: 80, layer: 'foreground' },
      { kind: 'heart', x: 200, y: 10, w: 80, h: 80, brush: 'bogus', layer: 'nope', blend: 'evil' },
      { kind: 'ellipse', x: 0, y: 0, w: 50, h: 50, layer: 'background' },
    ],
  }] });
  assert.ok('project' in r);
  const f = r.project.frames[0];
  assert.equal(f.saturation, 180);
  assert.deepEqual(f.hiddenLayers, ['effects']);
  assert.equal(f.shapes[0].brush, 'neon');
  assert.equal(f.shapes[2].brush, 'round');
  assert.equal(f.shapes[2].layer, 'midground');
  assert.equal(f.shapes[2].blend, 'source-over');
  // Layer order back-to-front, hidden effects skipped.
  assert.deepEqual(mod.layeredShapes(f).map((s) => s.kind), ['ellipse', 'heart', 'star']);
  const html = exportStandaloneHtml(r.project);
  assert.match(html, /saturate\(/);
  assert.match(html, /globalCompositeOperation/);
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(ui, /ANIMATUS_BRUSHES\.map/);
  assert.match(ui, /Painting layers/);
  assert.match(ui, /Blend mode/);
  assert.match(ui, /Saturation:/);
  const prompt = await import('../shared/animatusPrompt.mjs');
  assert.match(prompt.buildAnimatusPrompt('x'), /PAINTING TOOLS/);
  assert.match(prompt.buildAnimatusPrompt('x'), /airbrush/);
});

test('dedicated motion model: Starry Night swirls actually move, no text LLM', async () => {
  const mod = await import('../src/animatus.ts');
  const p = mod.generateMotionScene('Starry Night animated swirling stars');
  assert.ok(p);
  assert.match(p.title, /Starry Night/);
  assert.equal(p.frames.length, 24);
  assert.ok(p.frames[0].shapes.length > 150 && p.frames[0].shapes.length <= 200,
    `shapes ${p.frames[0].shapes.length}`);
  // Motion proof: spiral stroke points + star positions differ across frames.
  const spiral = (f) => JSON.stringify(f.shapes.find((s) => s.kind === 'stroke').points);
  assert.notEqual(spiral(p.frames[0]), spiral(p.frames[6]));
  const starPos = (f) => f.shapes.filter((s) => s.kind === 'star').map((s) => [s.x, s.y]);
  assert.notDeepEqual(starPos(p.frames[0]), starPos(p.frames[6]));
  assert.ok(p.frames[0].shapes.some((s) => s.brush === 'watercolor' && s.blend === 'screen'));
  assert.ok(mod.generateMotionScene('ocean waves with a sailboat'));
  assert.ok(mod.generateMotionScene('fireworks over the city'));
  assert.equal(mod.generateMotionScene('a robot drinking tea'), null);
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(ui, /generateMotionScene\(description, ownerId\)/);
  assert.match(ui, /ANIMATUS_MOTION_STYLES\.map/);
  assert.match(ui, /no Qwen\/text model used/);
});
