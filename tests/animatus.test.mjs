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
  assert.match(ui, /no text model used/);
});

test('digital hand: trained dynamics, pen strokes, pressure/speed, tremor, boil', async () => {
  const hand = await import('../src/animatusHand.ts');
  const weights = await import('../src/animatusHandWeights.ts');
  // Trained prototype really trained (held-out metrics exported).
  assert.ok(weights.HAND_WEIGHTS.trainSamples > 50000);
  assert.ok(weights.HAND_WEIGHTS.heldOut.logSpeedFactor.r2 > 0.9);
  assert.ok(weights.HAND_WEIGHTS.heldOut.pressure.r2 > 0.9);
  // Human dynamics: slow+light touchdown, fast mid-stroke, slow in
  // tight curves with more pressure, light lift-off.
  const dyn = (phase, curvature, turn) => hand.predictHandDynamics({
    phase, curvature, turn, length: 600, width: 10,
    prevPressure: 0.5, prevSpeedFactor: 0.8,
  });
  assert.ok(dyn(0.5, 0.001, 0).speedFactor > dyn(0.02, 0.001, 0).speedFactor * 1.8);
  assert.ok(dyn(0.5, 0.08, 1.2).speedFactor < dyn(0.5, 0.001, 0).speedFactor);
  assert.ok(dyn(0.5, 0.08, 1.2).pressure > dyn(0.5, 0.001, 0).pressure);
  assert.ok(dyn(0.98, 0.001, 0).pressure < dyn(0.5, 0.001, 0).pressure);
  // Starry Night planned as ordered pen work with hover lifts.
  const { project, plan } = hand.starryNightHandPlan();
  assert.ok(plan.stats.strokeCount > 150, `strokes ${plan.stats.strokeCount}`);
  assert.ok(plan.pointCount > 5000);
  assert.ok(plan.totalMs >= 20000 && plan.totalMs <= 40000);
  assert.ok(plan.strokes[0].label === 'background wash');
  assert.ok(plan.strokes.some((s) => s.hover.length > 2 && !s.hover[0].penDown));
  assert.ok(plan.strokes.every((s) => s.points.every((p) => p.penDown
    && p.pressure > 0 && p.pressure <= 1 && p.speed > 0)));
  assert.ok(plan.stats.avgPressure > 0.35 && plan.stats.avgPressure < 0.85);
  assert.ok(plan.stats.correctionStrokes > 0, 'sketchy corrections exist');
  // Pose: hovering at start, done (pen up) at end, progress bounded.
  const start = hand.handPoseAt(plan, 0);
  assert.equal(start.penDown, false);
  assert.equal(start.progress, 0);
  const end = hand.handPoseAt(plan, plan.totalMs);
  assert.equal(end.penDown, false);
  assert.equal(end.label, 'done');
  // Imperfection slider really changes vibration/corrections.
  const jitter = (pl) => {
    let s = 0; let n = 0;
    for (const st of pl.strokes) {
      const p = st.points;
      for (let i = 2; i < p.length; i++) {
        s += Math.abs(p[i].x - 2 * p[i - 1].x + p[i - 2].x)
          + Math.abs(p[i].y - 2 * p[i - 1].y + p[i - 2].y);
        n += 1;
      }
    }
    return s / n;
  };
  const steady = hand.planHandDrawing(project.frames[0], { imperfection: 0 });
  const shaky = hand.planHandDrawing(project.frames[0], { imperfection: 2 });
  assert.ok(jitter(shaky) > jitter(steady) * 1.25,
    `jitter ${jitter(steady)} vs ${jitter(shaky)}`);
  assert.equal(steady.stats.correctionStrokes, 0);
  assert.ok(shaky.stats.correctionStrokes > 0);
  // Tremor: light pressure vibrates more than hard pressure.
  const vib = (pressure) => {
    let s = 0;
    for (let t = 0; t < 2000; t += 16) {
      const v = hand.handVibration(t, pressure, 3);
      s += Math.hypot(v.dx, v.dy);
    }
    return s;
  };
  assert.ok(vib(0.1) > vib(0.95));
  // Line boil: frames vibrate, bounded, deterministic.
  const boiled = hand.applyLineBoil(project, 1.1);
  const pts = (p, f) => JSON.stringify(p.frames[f].shapes[10].points);
  assert.notEqual(pts(boiled, 3), pts(project, 3));
  assert.notEqual(pts(boiled, 3), pts(boiled, 4));
  assert.equal(pts(hand.applyLineBoil(project, 1.1), 3), pts(boiled, 3));
  // UI wiring: visible pen, hand button, imperfection slider.
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Hand draws Starry Night/);
  assert.match(ui, /animatus-pen/);
  assert.match(ui, /Lo-fi imperfection/);
  assert.match(ui, /applyLineBoil\(finished/);
  assert.match(ui, /pressure \$\{Math\.round\(pose\.pressure/);
});

test('free video hand tracking: tremor/pressure/speed measured, training rows', async () => {
  const track = await import('../src/animatusHandTracking.ts');
  // Synthetic camera track: fingertip sweeps + 10 Hz micro-vibration,
  // pinch tight (pen down) in bursts. 60 fps like Osmo Pocket 3.
  const frames = [];
  for (let i = 0; i < 360; i++) {
    const t = i / 60;
    const down = (t % 2) < 1.4;
    const tipX = 0.3 + 0.25 * Math.sin(t * 1.4) + Math.sin(t * 2 * Math.PI * 10) * 0.004;
    const tipY = 0.45 + 0.15 * Math.cos(t * 1.1) + Math.cos(t * 2 * Math.PI * 10) * 0.003;
    const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8, z: 0 }));
    landmarks[0] = { x: 0.5, y: 0.85, z: 0 }; // wrist
    landmarks[9] = { x: 0.5, y: 0.65, z: 0 }; // middle MCP (hand size 0.2)
    landmarks[8] = { x: tipX, y: tipY, z: 0 }; // index tip
    landmarks[4] = { x: tipX + (down ? 0.03 : 0.16), y: tipY + 0.02, z: 0 }; // thumb
    frames.push({ tMs: i * (1000 / 60), landmarks });
  }
  const a = track.analyzeHandTrack(frames);
  assert.ok(a);
  assert.ok(Math.abs(a.sampleHz - 60) < 2, `hz ${a.sampleHz}`);
  assert.ok(Math.abs(a.tremorHz - 10) <= 1.5, `tremor ${a.tremorHz} Hz`);
  assert.ok(a.tremorAmpPx > 1 && a.tremorAmpPx < 30, `amp ${a.tremorAmpPx}`);
  assert.ok(a.avgPressure > 0.4, `pressure ${a.avgPressure}`);
  assert.ok(a.avgSpeed > 50 && a.maxSpeed >= a.avgSpeed);
  assert.ok(a.strokeCount >= 2, `strokes ${a.strokeCount}`);
  assert.ok(a.penDownRatio > 0.4 && a.penDownRatio < 0.9);
  const profile = track.profileFromAnalysis(a);
  assert.ok(profile.tremorScale >= 0.3 && profile.tremorScale <= 2.5);
  assert.ok(profile.pressureScale >= 0.6 && profile.pressureScale <= 1.5);
  const samples = track.handTrackToTrainingSamples(frames);
  assert.ok(samples.features.length > 100);
  assert.equal(samples.features[0].length, 8);
  assert.equal(samples.targets[0].length, 2);
  assert.equal(track.analyzeHandTrack([]), null);
  // UI: free tracking + Osmo import, no EMG purchase path.
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Measure my hand \(free video tracking\)/);
  assert.match(ui, /Import Osmo Pocket 3 video/);
  assert.match(ui, /tasks-vision/);
  assert.match(ui, /no EMG hardware/);
  assert.match(ui, /animatusHandProfile/);
});

test('ActiveTrack compensation: camera pan removed, hand motion recovered', async () => {
  const track = await import('../src/animatusHandTracking.ts');
  // Camera pans right following the hand (ActiveTrack): in image
  // coords the fingertip looks almost still; a fixed paper corner
  // appears to move left. Compensation must recover true hand motion.
  const frames = [];
  const reference = [];
  for (let i = 0; i < 240; i++) {
    const t = i / 60;
    const camX = 0.2 * t; // gimbal pan, normalized units
    const tipWorldX = 0.3 + 0.2 * t + Math.sin(t * 2 * Math.PI * 10) * 0.004;
    const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8, z: 0 }));
    landmarks[0] = { x: 0.5, y: 0.85, z: 0 };
    landmarks[9] = { x: 0.5, y: 0.65, z: 0 };
    landmarks[8] = { x: tipWorldX - camX, y: 0.45, z: 0 };
    landmarks[4] = { x: tipWorldX - camX + 0.03, y: 0.47, z: 0 };
    frames.push({ tMs: i * (1000 / 60), landmarks });
    reference.push({ tMs: i * (1000 / 60), x: 0.1 - camX, y: 0.9 });
  }
  const raw = track.analyzeHandTrack(frames);
  const fixed = track.analyzeHandTrack(track.compensateCameraMotion(frames, reference));
  assert.ok(raw && fixed);
  // True hand speed ~0.2 normalized/s = 256 stage px/s. Raw ActiveTrack
  // image coords hide most of it; compensated recovers it.
  assert.ok(fixed.avgSpeed > raw.avgSpeed * 1.3,
    `raw ${raw.avgSpeed} vs compensated ${fixed.avgSpeed}`);
  assert.ok(Math.abs(fixed.avgSpeed - 256) < 90, `compensated ${fixed.avgSpeed}`);
  assert.ok(Math.abs(fixed.tremorHz - 10) <= 1.5, `tremor ${fixed.tremorHz}`);
});

test('copy-then-invent: imperfection style from sample drawings + tracing', async () => {
  const style = await import('../src/animatusHandStyle.ts');
  const hand = await import('../src/animatusHand.ts');
  // Afraz-like samples: wobbly strokes, some retraced corrections,
  // pressure + timing recorded.
  const samples = [];
  for (let sIdx = 0; sIdx < 12; sIdx++) {
    const points = [];
    for (let i = 0; i < 60; i++) {
      const t = i / 59;
      points.push({
        x: 100 + t * 700 + Math.sin(t * 40 + sIdx) * 3.2,
        y: 120 + sIdx * 34 + Math.sin(t * 9 + sIdx) * 26 + Math.cos(t * 44) * 2.6,
        tMs: sIdx * 2000 + i * 22,
        pressure: 0.35 + 0.45 * Math.sin(Math.PI * t),
        width: 6 + Math.sin(t * 12) * 2,
      });
    }
    samples.push({ points });
    if (sIdx % 3 === 0) { // correction retrace, offset slightly
      samples.push({ points: points.map((p) => ({ ...p, x: p.x + 3, y: p.y - 2, tMs: p.tMs + 1500 })) });
    }
  }
  const profile = style.extractImperfectionStyle(samples);
  assert.ok(profile);
  assert.ok(profile.wobbleAmpPx > 0.8, `wobble ${profile.wobbleAmpPx}`);
  assert.ok(profile.avgPressure > 0.45 && profile.avgPressure < 0.8);
  assert.ok(profile.correctionRate > 0.1, `corrections ${profile.correctionRate}`);
  assert.ok(profile.avgSpeed > 100);
  assert.ok(profile.boilPx >= 0.3 && profile.boilPx <= 2.4);
  const opts = style.styleToHandOpts(profile);
  assert.ok(opts.imperfection > 0.4 && opts.tremorScale > 0.5);
  assert.ok(opts.correctionRate > 0.1);
  // Invent mode: Starry Night plan carries his correction signature.
  const { plan } = hand.starryNightHandPlan(opts);
  assert.ok(plan.stats.correctionStrokes > 0);
  // Copy mode: trace a sample drawing image (dark circle + line on
  // white) into stroke paths near the drawn shapes.
  const W = 400; const H = 300;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const ink = (x, y) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const px = Math.round(x + dx); const py = Math.round(y + dy);
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const i = (py * W + px) * 4;
      data[i] = 30; data[i + 1] = 30; data[i + 2] = 30; data[i + 3] = 255;
    }
  };
  for (let i = 0; i <= 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    ink(200 + Math.cos(a) * 90, 140 + Math.sin(a) * 80);
  }
  for (let i = 0; i <= 120; i++) ink(60 + i * 2.3, 265 - i * 0.4);
  const traced = style.traceImageToStrokes({ width: W, height: H, data });
  assert.ok(traced.length >= 2, `traced ${traced.length}`);
  const allPts = traced.flatMap((s) => s.points);
  assert.ok(allPts.length > 80);
  const nearCircle = allPts.filter((p) =>
    Math.abs(Math.hypot((p.x - 200) / 90, (p.y - 140) / 80) - 1) < 0.16);
  assert.ok(nearCircle.length > 40, `circle pts ${nearCircle.length}`);
  const tracedStyle = style.extractImperfectionStyle(traced);
  assert.ok(tracedStyle && tracedStyle.sampleStrokes >= 2);
  // UI wiring.
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Train hand on my sample strokes/);
  assert.match(ui, /Copy my sample drawing/);
  assert.match(ui, /traceImageToStrokes/);
  assert.match(ui, /animatusHandStyle/);
});

test('live hand measures on the fly: aspect-corrected, smoothed, honest status', async () => {
  const track = await import('../src/animatusHandTracking.ts');
  // Synthetic open hand, palm length 0.20 (wrist->middle knuckle).
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8, z: 0 }));
  lm[0] = { x: 0.5, y: 0.85, z: 0 }; // wrist
  lm[9] = { x: 0.5, y: 0.65, z: 0 }; // middle MCP
  lm[5] = { x: 0.42, y: 0.66, z: 0 }; // index MCP
  lm[17] = { x: 0.58, y: 0.66, z: 0 }; // pinky MCP
  lm[10] = { x: 0.5, y: 0.55, z: 0 };
  lm[11] = { x: 0.5, y: 0.48, z: 0 };
  lm[12] = { x: 0.5, y: 0.42, z: 0 }; // middle tip: chain 0.23 = 1.15x palm
  lm[6] = { x: 0.42, y: 0.56, z: 0 };
  lm[7] = { x: 0.46, y: 0.5, z: 0 };
  lm[8] = { x: 0.5, y: 0.47, z: -0.02 }; // index tip (bent finger)
  lm[1] = { x: 0.44, y: 0.78, z: 0 };
  lm[2] = { x: 0.4, y: 0.7, z: 0 };
  lm[3] = { x: 0.44, y: 0.58, z: 0 };
  lm[4] = { x: 0.495, y: 0.48, z: 0 }; // thumb tip pinching index tip
  lm[13] = { x: 0.545, y: 0.66, z: 0 };
  lm[14] = { x: 0.545, y: 0.57, z: 0 };
  lm[15] = { x: 0.545, y: 0.51, z: 0 };
  lm[16] = { x: 0.545, y: 0.46, z: 0 };
  lm[18] = { x: 0.58, y: 0.59, z: 0 };
  lm[19] = { x: 0.58, y: 0.54, z: 0 };
  lm[20] = { x: 0.58, y: 0.5, z: 0 };

  const m = track.measureHandLive(lm, 16 / 9);
  assert.ok(m);
  assert.ok(Math.abs(m.palmLengthImg - 0.2) < 1e-9);
  // Palm width is horizontal: dx 0.16 on a 16:9 camera is really
  // 0.16*16/9 = 0.284 frame-heights = 1.42x palm. The old raw
  // hypot(dx,dy) read 0.80x — the "doesn't measure properly" bug.
  assert.ok(Math.abs(m.palmWidthRel - 1.422) < 0.01, `palmWidthRel ${m.palmWidthRel}`);
  const square = track.measureHandLive(lm, 1);
  assert.ok(Math.abs(square.palmWidthRel - 0.8) < 0.01);
  assert.ok(Math.abs(m.fingerLengthsRel[2] - 1.15) < 0.01, `middle ${m.fingerLengthsRel[2]}`);
  assert.ok(Math.abs(m.fingerStraightness[2] - 1) < 0.01);
  assert.ok(m.fingerStraightness[1] < 0.95, 'bent index reads bent');
  assert.equal(m.fingerLengthsRel.length, 5);
  assert.ok(m.spanRel > 0.5);
  assert.ok(m.pinchRel < 0.1 && m.penDown && m.pressureProxy > 0.9,
    `pinch ${m.pinchRel} pressure ${m.pressureProxy}`);
  assert.equal(m.indexTip.z, -0.02);
  assert.equal(track.measureHandLive(lm.slice(0, 20), 1), null);
  assert.equal(track.measureHandLive(
    lm.map((p, i) => (i === 8 ? { x: NaN, y: 0, z: 0 } : p)), 1), null);

  // Smoothing: numbers move toward the new frame, never jump all
  // the way; pen state follows the smoothed pinch (no flicker).
  const open = track.measureHandLive(
    lm.map((p, i) => (i === 4 ? { x: 0.3, y: 0.6, z: 0 } : p)), 16 / 9);
  assert.ok(open && !open.penDown);
  const smoothed = track.smoothLiveMeasures(m, open, 0.35);
  assert.ok(smoothed.pinchRel > m.pinchRel && smoothed.pinchRel < open.pinchRel);
  assert.ok(Math.abs(smoothed.pinchRel - (m.pinchRel + (open.pinchRel - m.pinchRel) * 0.35)) < 1e-9);
  assert.equal(track.smoothLiveMeasures(null, m), m);

  // Honest status for every phase the old UI hid.
  const base = { cameraReady: true, modelReady: true, framesSeen: 5, msSinceHandSeen: 10, consecutiveErrors: 0 };
  assert.equal(track.deriveLiveStatus({ ...base, cameraReady: false }), 'starting-camera');
  assert.equal(track.deriveLiveStatus({ ...base, modelReady: false }), 'loading-model');
  assert.equal(track.deriveLiveStatus({ ...base, framesSeen: 0, msSinceHandSeen: null }), 'searching');
  assert.equal(track.deriveLiveStatus(base), 'hand-found');
  assert.equal(track.deriveLiveStatus({ ...base, msSinceHandSeen: 2000 }), 'hand-lost');
  assert.equal(track.deriveLiveStatus({ ...base, consecutiveErrors: 30 }), 'error');
  assert.match(track.LIVE_STATUS_LABEL['hand-lost'], /Hand lost/);
  assert.equal(track.HAND_CONNECTIONS.length, 21);

  // Post-stop analysis uses the same aspect correction: a purely
  // horizontal thumb-index gap of 0.08 on 16:9 is 0.71x palm (pen
  // UP); uncorrected it read 0.40x (false pen down + fake pressure).
  const frames = [];
  for (let i = 0; i < 60; i++) {
    const landmarks = lm.map((p) => ({ ...p }));
    landmarks[8] = { x: 0.5, y: 0.5, z: 0 };
    landmarks[4] = { x: 0.58, y: 0.5, z: 0 };
    frames.push({ tMs: i * (1000 / 30), landmarks, aspect: 16 / 9 });
  }
  const a = track.analyzeHandTrack(frames);
  assert.ok(a);
  assert.equal(a.penDownRatio, 0, `penDownRatio ${a.penDownRatio}`);
  assert.equal(a.avgPressure, 0);

  // UI wiring: measures computed + shown DURING tracking, not only
  // on Stop; skeleton overlay; detector errors surfaced, not eaten.
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../src/Animatus.tsx', import.meta.url), 'utf8');
  assert.match(ui, /measureHandLive\(landmarks, aspect\)/);
  assert.match(ui, /smoothLiveMeasures\(smoothed, live/);
  assert.match(ui, /setLiveMeasure\(smoothed\)/);
  assert.match(ui, /LIVE_STATUS_LABEL\[liveStatus\]/);
  assert.match(ui, /animatus-track-overlay/);
  assert.match(ui, /drawHandOverlay\(landmarks, video\)/);
  assert.match(ui, /consecutiveErrors >= 30/);
  assert.match(ui, /No fake cm/);
  assert.match(ui, /video\.currentTime !== lastVideoTime/);
  // Stop during camera/model load cancels the pending start.
  assert.match(ui, /trackGenRef/);
  assert.match(ui, /if \(cancelled\(\)\)/);
});
