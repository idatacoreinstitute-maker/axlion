// Animatus digital hand — a pen that actually moves like a human hand.
//
// Afraz 2026-12-19: "a dedicated model needs to have a digital hand and
// move the pen around like an actual human" + "imperfect human
// vibrations, lo-fi hand animation better."
//
// So Animatus no longer just teleports shapes in. The hand model:
//  1. plans a scene as ordered pen strokes (background wash first,
//     details last — the order a person paints),
//  2. predicts per-point SPEED + PRESSURE with a tiny trained MLP
//     (Animatus Hand Model 0.1, scripts/train-animatus-hand.py:
//     minimum-jerk envelope, 1/3 power-law curve slowing, pressure
//     press-in / release; held-out R² ≈ 0.98 speed, 0.97 pressure on
//     synthetic motor demos — not real human recordings yet),
//  3. adds the imperfections that make it read human, lo-fi:
//     8–12 Hz tremor (worse when pressure is light), slow drift,
//     overshoot past stroke ends, sketchy double-line correction
//     passes, ink pooling where the hand slows, dry-brush gaps,
//     uneven pauses, pen lifts with hover arcs between strokes,
//  4. and after drawing, line-boil: every animated frame's lines
//     vibrate a pixel or so, like real hand-drawn animation.

import {
  ANIMATUS_LAYERS,
  ANIMATUS_STAGE,
  starryNightProject,
  type AnimBrush,
  type AnimFrame,
  type AnimLayer,
  type AnimProject,
  type AnimShape,
} from './animatus.ts';
import { HAND_WEIGHTS } from './animatusHandWeights.ts';

export const ANIMATUS_HAND_MODEL = 'Animatus Hand Model 0.1';

export interface HandPoint {
  x: number;
  y: number;
  /** ms from plan start (hover + pause + stroke time, pre speed-slider). */
  tMs: number;
  /** 0..1 pen pressure; 0 while hovering. */
  pressure: number;
  /** px/s along the path. */
  speed: number;
  penDown: boolean;
  /** Direction of travel, radians. */
  angle: number;
  /** Pen tilt, degrees from vertical (leans into motion). */
  tilt: number;
}

export interface HandStroke {
  id: string;
  label: string;
  color: string;
  brush: AnimBrush;
  baseWidth: number;
  opacity: number;
  blend: AnimShape['blend'];
  layer: AnimLayer;
  /** Hover travel (pen up) from the previous stroke end to this start. */
  hover: HandPoint[];
  points: HandPoint[];
  /** Sketchy correction pass: a second, lighter, offset retrace. */
  correction: boolean;
}

export interface HandPlan {
  strokes: HandStroke[];
  totalMs: number;
  pointCount: number;
  stats: {
    strokeCount: number;
    avgPressure: number;
    maxPressure: number;
    avgSpeed: number;
    maxSpeed: number;
    hoverMs: number;
    correctionStrokes: number;
  };
}

export interface HandPose {
  x: number;
  y: number;
  pressure: number;
  speed: number;
  penDown: boolean;
  angle: number;
  tilt: number;
  label: string;
  strokeIndex: number;
  progress: number;
}

// ---------- trained dynamics MLP (inference) ----------

const tanh = (v: number) => Math.tanh(v);

export function predictHandDynamics(input: {
  phase: number;
  curvature: number;
  turn: number;
  length: number;
  width: number;
  prevPressure: number;
  prevSpeedFactor: number;
}): { speedFactor: number; pressure: number } {
  const raw = [
    input.phase,
    Math.sin(Math.PI * input.phase),
    Math.min(1.5, Math.log1p(input.curvature * 100) / 3),
    Math.min(1, Math.abs(input.turn) / Math.PI),
    Math.max(-1.5, Math.min(1.5, Math.log(Math.max(input.length, 1) / 300))),
    Math.min(1.5, input.width / 30),
    input.prevPressure,
    input.prevSpeedFactor,
  ];
  const x = raw.map((v, i) => (v - HAND_WEIGHTS.xMean[i]) / HAND_WEIGHTS.xStd[i]);
  const layer = (inp: number[], w: readonly (readonly number[])[], b: readonly number[]) =>
    b.map((bias, j) => tanh(bias + inp.reduce((s, v, i) => s + v * w[i][j], 0)));
  const h1 = layer(x, HAND_WEIGHTS.w0, HAND_WEIGHTS.b0);
  const h2 = layer(h1, HAND_WEIGHTS.w1, HAND_WEIGHTS.b1);
  const out = HAND_WEIGHTS.b2.map(
    (bias, j) => bias + h2.reduce((s, v, i) => s + v * HAND_WEIGHTS.w2[i][j], 0),
  );
  const logSpeed = out[0] * HAND_WEIGHTS.yStd[0] + HAND_WEIGHTS.yMean[0];
  const pressure = out[1] * HAND_WEIGHTS.yStd[1] + HAND_WEIGHTS.yMean[1];
  return {
    speedFactor: Math.max(0.05, Math.min(2.2, Math.exp(logSpeed))),
    pressure: Math.max(0.03, Math.min(1, pressure)),
  };
}

// ---------- deterministic imperfect-human noise ----------

function seeded(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/** Lo-fi hand vibration: 8–12 Hz tremor + slow drift. Light pressure
 * shakes more; pressing hard steadies the hand (like a real pen). */
export function handVibration(
  tMs: number,
  pressure: number,
  seed: number,
): { dx: number; dy: number } {
  const t = tMs / 1000;
  const amp = 0.35 + (1 - pressure) * 1.15;
  const tremorHz = 8.5 + (seed % 5) * 0.8;
  return {
    dx:
      Math.sin(t * Math.PI * 2 * tremorHz + seed) * amp +
      Math.sin(t * Math.PI * 2 * 0.7 + seed * 1.7) * 0.9,
    dy:
      Math.cos(t * Math.PI * 2 * (tremorHz * 0.92) + seed * 2.3) * amp * 0.8 +
      Math.cos(t * Math.PI * 2 * 0.55 + seed) * 0.8,
  };
}

// ---------- scene -> pen strokes (human painting order) ----------

interface RawStroke {
  label: string;
  color: string;
  brush: AnimBrush;
  baseWidth: number;
  opacity: number;
  blend: AnimShape['blend'];
  layer: AnimLayer;
  pts: [number, number][];
}

function ellipsePath(s: AnimShape, fillSpiral = false): [number, number][] {
  const pts: [number, number][] = [];
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  const steps = Math.max(14, Math.min(72, Math.round((s.w + s.h) / 14)));
  // Coloring-in: pen spirals inward loop by loop, like a human filling
  // a moon/star/tree — never a hollow perfect ring.
  const turns = fillSpiral ? 3 : 1;
  for (let i = 0; i <= steps * turns; i++) {
    const t = i / (steps * turns);
    const a = t * turns * Math.PI * 2 - Math.PI / 2;
    const shrink = fillSpiral ? 1 - t * 0.78 : 1;
    // Imperfect loop: radius breathes, never a perfect ellipse.
    const wob = 1 + Math.sin(a * 3 + cx * 0.01) * 0.03;
    pts.push([
      cx + Math.cos(a) * (s.w / 2) * wob * shrink,
      cy + Math.sin(a) * (s.h / 2) * wob * shrink,
    ]);
  }
  return pts;
}

function shapeToRawStrokes(s: AnimShape): RawStroke[] {
  const color = s.fill !== 'transparent' ? s.fill : s.stroke;
  const base = {
    color,
    brush: s.brush,
    opacity: s.opacity,
    blend: s.blend,
    layer: s.layer,
  };
  switch (s.kind) {
    case 'stroke':
      return s.points.length > 1
        ? [{ ...base, label: 'painting stroke', baseWidth: Math.max(2, s.strokeWidth), pts: s.points }]
        : [];
    case 'line':
      return [{
        ...base, label: 'drawing line', baseWidth: Math.max(2, s.strokeWidth),
        pts: [[s.x, s.y], [s.x2, s.y2]],
      }];
    case 'rect': {
      const area = s.w * s.h;
      if (area > 90000) {
        // Big background: human wash — back-and-forth sweeps, uneven rows.
        const rows = Math.max(4, Math.min(14, Math.round(s.h / 64)));
        const pts: [number, number][] = [];
        for (let r = 0; r <= rows; r++) {
          const y = s.y + (r / rows) * s.h + Math.sin(r * 2.1) * 6;
          if (r % 2 === 0) pts.push([s.x - 10, y], [s.x + s.w + 10, y]);
          else pts.push([s.x + s.w + 10, y], [s.x - 10, y]);
        }
        return [{ ...base, label: 'background wash', brush: 'watercolor',
          baseWidth: Math.max(36, s.h / rows), pts }];
      }
      if (s.w <= 16 && s.h <= 20) {
        // Tiny window/light: one dab-flick.
        return [{ ...base, label: 'dabbing detail', baseWidth: Math.max(5, s.w),
          pts: [[s.x, s.y + s.h], [s.x + s.w / 2, s.y], [s.x + s.w, s.y + s.h * 0.7]] }];
      }
      // House/body: outline then a few fill sweeps.
      const outline: [number, number][] = [
        [s.x, s.y + s.h], [s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h],
      ];
      const fills: RawStroke[] = [];
      const rows = Math.max(1, Math.min(2, Math.round(s.h / 26)));
      for (let r = 1; r <= rows; r++) {
        const y = s.y + (r / (rows + 1)) * s.h;
        fills.push({ ...base, label: 'filling shape', brush: 'watercolor',
          baseWidth: Math.max(8, s.h / (rows + 1)),
          pts: r % 2 ? [[s.x + 2, y], [s.x + s.w - 2, y]] : [[s.x + s.w - 2, y], [s.x + 2, y]] });
      }
      return [
        { ...base, label: 'outlining shape', baseWidth: Math.max(3, s.strokeWidth || 5), pts: outline },
        ...fills,
      ];
    }
    case 'ellipse': {
      const r = Math.max(s.w, s.h) / 2;
      if (r <= 9) {
        return [{ ...base, label: 'dabbing dot', baseWidth: Math.max(4, r * 1.4),
          pts: [[s.x, s.y + s.h / 2], [s.x + s.w / 2, s.y], [s.x + s.w, s.y + s.h / 2]] }];
      }
      if (s.w > 420 || s.h > 300) {
        // Hill/sky mass: broad curved sweeps following the top edge.
        const sweeps: RawStroke[] = [];
        for (let i = 0; i < 3; i++) {
          const pts = ellipsePath({ ...s, y: s.y + i * s.h * 0.16, h: s.h * (1 - i * 0.1) })
            .filter((p) => p[1] < s.y + s.h * 0.72);
          if (pts.length > 3) {
            sweeps.push({ ...base, label: 'sweeping hills', brush: 'watercolor',
              baseWidth: 54 - i * 10, pts });
          }
        }
        return sweeps;
      }
      return [{ ...base, label: 'circling shape', baseWidth: Math.max(5, Math.min(34, r * 0.72)),
        pts: ellipsePath(s, !(s.layer === 'effects' && r > 40)) }];
    }
    case 'star': {
      const cx = s.x + s.w / 2;
      const cy = s.y + s.h / 2;
      const pts: [number, number][] = [];
      for (let i = 0; i <= 10; i++) {
        const rr = i % 2 === 0 ? 1 : 0.45;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        pts.push([cx + Math.cos(a) * (s.w / 2) * rr, cy + Math.sin(a) * (s.h / 2) * rr]);
      }
      return [{ ...base, label: 'drawing star', baseWidth: Math.max(3, s.w * 0.16), pts }];
    }
    case 'heart': {
      const pts: [number, number][] = [];
      for (let i = 0; i <= 36; i++) {
        const t = (i / 36) * Math.PI * 2;
        pts.push([
          s.x + s.w / 2 + (s.w / 2) * (Math.sin(t) ** 3),
          s.y + s.h / 2 - (s.h / 2) * (0.82 * Math.cos(t) - 0.32 * Math.cos(2 * t)
            - 0.16 * Math.cos(3 * t) - 0.08 * Math.cos(4 * t)),
        ]);
      }
      return [{ ...base, label: 'drawing heart', baseWidth: Math.max(4, s.w * 0.12), pts }];
    }
    case 'text':
      return [{
        ...base, label: `writing “${s.text.slice(0, 18)}”`,
        baseWidth: Math.max(3, s.fontSize * 0.12),
        pts: [[s.x, s.y + s.fontSize * 0.8], [s.x + s.text.length * s.fontSize * 0.55, s.y + s.fontSize * 0.8]],
      }];
    default:
      return [];
  }
}

function resample(pts: [number, number][], ds: number, cap: number): [number, number][] {
  if (pts.length < 2) return pts;
  const out: [number, number][] = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    let [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    let seg = Math.hypot(x1 - x0, y1 - y0);
    while (carry + seg >= ds && out.length < cap) {
      const t = (ds - carry) / Math.max(seg, 1e-9);
      x0 += (x1 - x0) * t;
      y0 += (y1 - y0) * t;
      out.push([x0, y0]);
      seg = Math.hypot(x1 - x0, y1 - y0);
      carry = 0;
    }
    carry += seg;
  }
  const last = pts[pts.length - 1];
  if (Math.hypot(last[0] - out[out.length - 1][0], last[1] - out[out.length - 1][1]) > 2) {
    out.push(last);
  }
  return out;
}

export interface HandPlanOptions {
  /** Timelapse target; relative human speed variation is preserved. */
  targetMs?: number;
  seed?: number;
  /** 0 = steady robot, 1 = default lo-fi, 2 = very shaky sketchbook. */
  imperfection?: number;
  /** From free video hand-tracking measurement (profileFromAnalysis). */
  tremorScale?: number;
  pressureScale?: number;
  /** From Afraz sample-drawing style (animatusHandStyle). */
  overshootScale?: number;
  correctionRate?: number;
}

/**
 * Plan a whole frame as human pen work: ordered strokes, hover travel,
 * trained speed/pressure per point, tremor, overshoot, corrections.
 */
export function planHandDrawing(frame: AnimFrame, opts: HandPlanOptions = {}): HandPlan {
  const targetMs = opts.targetMs ?? 30000;
  const imperfection = opts.imperfection ?? 1;
  const rand = seeded(opts.seed ?? 7);
  const ordered = [...frame.shapes]
    .filter((s) => !frame.hiddenLayers.includes(s.layer))
    .sort((a, b) => ANIMATUS_LAYERS.indexOf(a.layer) - ANIMATUS_LAYERS.indexOf(b.layer));
  const raw: RawStroke[] = [];
  for (const shape of ordered) raw.push(...shapeToRawStrokes(shape));

  const strokes: HandStroke[] = [];
  let clock = 0;
  let prevEnd: [number, number] = [ANIMATUS_STAGE.width / 2, ANIMATUS_STAGE.height / 2];
  let pressureSum = 0;
  let speedSum = 0;
  let samples = 0;
  let maxPressure = 0;
  let maxSpeed = 0;
  let hoverMs = 0;
  let corrections = 0;

  raw.forEach((r, si) => {
    const ds = r.baseWidth > 30 ? 14 : 7;
    let pts = resample(r.pts, ds, 240);
    if (pts.length < 2) return;
    // Overshoot: hand carries a few px past the end, then settles back.
    const [ex, ey] = pts[pts.length - 1];
    const [px, py] = pts[pts.length - 2];
    const el = Math.hypot(ex - px, ey - py) || 1;
    const over = (2 + rand() * 5) * imperfection * (opts.overshootScale ?? 1);
    pts = [...pts, [ex + ((ex - px) / el) * over, ey + ((ey - py) / el) * over], [ex, ey]];

    const length = pts.reduce(
      (sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0,
    );
    // Hover arc from previous end: pen lifts, travels in a curve, lands.
    const hover: HandPoint[] = [];
    const dist = Math.hypot(pts[0][0] - prevEnd[0], pts[0][1] - prevEnd[1]);
    const hoverDur = Math.min(260, 45 + dist * 0.34) * (0.8 + rand() * 0.5);
    const hoverSteps = Math.max(2, Math.round(hoverDur / 33));
    const lift = 26 + Math.min(70, dist * 0.16);
    for (let i = 0; i <= hoverSteps; i++) {
      const t = i / hoverSteps;
      const ease = t * t * (3 - 2 * t);
      const x = prevEnd[0] + (pts[0][0] - prevEnd[0]) * ease;
      const y = prevEnd[1] + (pts[0][1] - prevEnd[1]) * ease
        - Math.sin(t * Math.PI) * lift * 0.35;
      const vib = handVibration(clock + t * hoverDur, 0, si * 3 + 1);
      vib.dx *= opts.tremorScale ?? 1; vib.dy *= opts.tremorScale ?? 1;
      hover.push({
        x: x + vib.dx * imperfection, y: y + vib.dy * imperfection,
        tMs: clock + t * hoverDur, pressure: 0,
        speed: dist / Math.max(hoverDur / 1000, 0.01),
        penDown: false,
        angle: Math.atan2(pts[0][1] - prevEnd[1], pts[0][0] - prevEnd[0]),
        tilt: 18 + Math.sin(t * Math.PI) * 22,
      });
    }
    clock += hoverDur;
    hoverMs += hoverDur;
    // Uneven human pause before touchdown (thinking / color change).
    clock += (rand() < 0.12 ? 120 + rand() * 220 : 15 + rand() * 55);

    const points: HandPoint[] = [];
    let prevPressure = 0;
    let prevSpeedFactor = 0.2;
    // Broad brushes sweep faster than a fine pen tip.
    const baseSpeed = Math.min(1750, 620 + r.baseWidth * 22);
    for (let i = 0; i < pts.length; i++) {
      const phase = i / Math.max(1, pts.length - 1);
      const a0 = i > 0 ? Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]) : 0;
      const a1 = i < pts.length - 1
        ? Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]) : a0;
      let turn = a1 - a0;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      const stepLen = i < pts.length - 1
        ? Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) : ds;
      const curvature = Math.abs(turn) / Math.max(stepLen, 1);
      const dyn = predictHandDynamics({
        phase, curvature, turn, length, width: r.baseWidth,
        prevPressure, prevSpeedFactor,
      });
      // Speed bursts / hesitations the model doesn't know about.
      const burst = 1 + Math.sin(clock * 0.004 + si) * 0.12 * imperfection
        + (rand() - 0.5) * 0.14 * imperfection;
      const speed = Math.max(28, baseSpeed * dyn.speedFactor * burst);
      const pressure = Math.max(0.03, Math.min(1,
        dyn.pressure * (opts.pressureScale ?? 1)
        + (rand() - 0.5) * 0.07 * imperfection));
      const vib = handVibration(clock, pressure, si * 7 + 2);
      vib.dx *= opts.tremorScale ?? 1; vib.dy *= opts.tremorScale ?? 1;
      points.push({
        x: pts[i][0] + vib.dx * imperfection,
        y: pts[i][1] + vib.dy * imperfection,
        tMs: clock, pressure, speed, penDown: true,
        angle: a1, tilt: 24 + pressure * 20 + Math.sin(clock * 0.002 + si) * 6,
      });
      pressureSum += pressure;
      speedSum += speed;
      samples += 1;
      maxPressure = Math.max(maxPressure, pressure);
      maxSpeed = Math.max(maxSpeed, speed);
      prevPressure = pressure;
      prevSpeedFactor = dyn.speedFactor;
      clock += (stepLen / speed) * 1000;
    }
    prevEnd = pts[pts.length - 1];
    strokes.push({
      id: `hand-${si}`, label: r.label, color: r.color, brush: r.brush,
      baseWidth: r.baseWidth, opacity: r.opacity, blend: r.blend,
      layer: r.layer, hover, points, correction: false,
    });
    // Sketchy double-line: sometimes the hand retraces, offset + lighter.
    if (imperfection > 0 && rand() < (opts.correctionRate ?? 0.16) && length > 90 && r.baseWidth < 30) {
      corrections += 1;
      const off = (1.5 + rand() * 2.5) * imperfection;
      const retrace = points.map((p) => ({
        ...p,
        x: p.x + off, y: p.y - off * 0.6,
        pressure: p.pressure * 0.45, speed: p.speed * 1.25,
      }));
      const dur = retrace.length > 1
        ? (retrace[retrace.length - 1].tMs - retrace[0].tMs) * 0.8 : 120;
      retrace.forEach((p, i) => { p.tMs = clock + (i / Math.max(1, retrace.length - 1)) * dur; });
      clock += dur + 40;
      strokes.push({
        id: `hand-${si}-fix`, label: 'sketchy correction', color: r.color,
        brush: r.brush, baseWidth: r.baseWidth * 0.7, opacity: r.opacity * 0.5,
        blend: r.blend, layer: r.layer, hover: [], points: retrace, correction: true,
      });
      prevEnd = [retrace[retrace.length - 1].x, retrace[retrace.length - 1].y];
    }
  });

  // Timelapse scale: keep every relative speed/pressure wobble, fit total.
  const scale = clock > 0 ? targetMs / clock : 1;
  for (const stroke of strokes) {
    for (const p of [...stroke.hover, ...stroke.points]) {
      p.tMs *= scale;
      p.speed /= scale;
    }
  }
  const pointCount = strokes.reduce((n, s) => n + s.hover.length + s.points.length, 0);
  return {
    strokes,
    totalMs: clock * scale,
    pointCount,
    stats: {
      strokeCount: strokes.length,
      avgPressure: samples ? pressureSum / samples : 0,
      maxPressure,
      avgSpeed: samples ? speedSum / samples / scale : 0,
      maxSpeed: maxSpeed / scale,
      hoverMs: hoverMs * scale,
      correctionStrokes: corrections,
    },
  };
}

/** Starry Night as hand work: plan frame 0, then the painting animates. */
export function starryNightHandPlan(opts: HandPlanOptions = {}): {
  project: AnimProject;
  plan: HandPlan;
} {
  const project = starryNightProject();
  return { project, plan: planHandDrawing(project.frames[0], opts) };
}

/** Where the pen is at a moment in the plan (hover or drawing). */
export function handPoseAt(plan: HandPlan, elapsedMs: number): HandPose | null {
  if (!plan.strokes.length) return null;
  if (elapsedMs >= plan.totalMs) {
    const last = plan.strokes[plan.strokes.length - 1];
    const p = last.points[last.points.length - 1];
    return {
      x: p.x, y: p.y, pressure: 0, speed: 0, penDown: false,
      angle: p.angle, tilt: 34, label: 'done',
      strokeIndex: plan.strokes.length - 1, progress: 1,
    };
  }
  const progress = Math.max(0, Math.min(1, elapsedMs / Math.max(plan.totalMs, 1)));
  for (let si = 0; si < plan.strokes.length; si++) {
    const stroke = plan.strokes[si];
    const all = [...stroke.hover, ...stroke.points];
    if (!all.length) continue;
    const end = all[all.length - 1].tMs;
    if (elapsedMs > end && si < plan.strokes.length - 1) continue;
    let i = all.findIndex((p) => p.tMs >= elapsedMs);
    if (i < 0) i = all.length - 1;
    const p = all[i];
    return {
      x: p.x, y: p.y, pressure: p.pressure, speed: p.speed,
      penDown: p.penDown, angle: p.angle, tilt: p.tilt,
      label: p.penDown ? stroke.label : `moving pen · ${stroke.label}`,
      strokeIndex: si, progress,
    };
  }
  const last = plan.strokes[plan.strokes.length - 1];
  const p = last.points[last.points.length - 1];
  return {
    x: p.x, y: p.y, pressure: 0, speed: 0, penDown: false,
    angle: p.angle, tilt: 30, label: 'done', strokeIndex: plan.strokes.length - 1,
    progress: 1,
  };
}

// ---------- rendering hand strokes (pressure = width + ink) ----------

const BRUSH_ALPHA: Record<AnimBrush, number> = {
  round: 0.92, pencil: 0.62, marker: 0.55, airbrush: 0.42,
  watercolor: 0.52, crayon: 0.6, neon: 0.95,
};
const BRUSH_WIDTH: Record<AnimBrush, number> = {
  round: 1, pencil: 0.5, marker: 1.7, airbrush: 2.6,
  watercolor: 2.1, crayon: 0.85, neon: 1,
};

/** Draw stroke segments whose time has come. Returns segments drawn.
 * Width/alpha follow pressure; slow points pool ink; dry brushes gap. */
export function drawHandStrokeUntil(
  ctx: CanvasRenderingContext2D,
  stroke: HandStroke,
  elapsedMs: number,
  fromSegment = 0,
): number {
  const pts = stroke.points;
  let drawn = fromSegment;
  ctx.save();
  ctx.globalCompositeOperation = stroke.blend;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  for (let i = Math.max(1, fromSegment); i < pts.length; i++) {
    if (pts[i].tMs > elapsedMs) break;
    const a = pts[i - 1];
    const b = pts[i];
    const dry = (stroke.brush === 'crayon' || stroke.brush === 'pencil')
      && Math.sin(i * 12.9898) * 43758.5453 % 1 > 0.82;
    const width = Math.max(0.8,
      stroke.baseWidth * BRUSH_WIDTH[stroke.brush] * (0.3 + 0.95 * b.pressure));
    ctx.globalAlpha = Math.min(1, stroke.opacity * BRUSH_ALPHA[stroke.brush]
      * (0.35 + 0.65 * b.pressure) * (dry ? 0.25 : 1)
      * (stroke.blend === 'screen' || stroke.blend === 'lighter' ? 1.25 : 1));
    ctx.lineWidth = width;
    if (stroke.brush === 'neon') {
      ctx.shadowColor = stroke.color;
      ctx.shadowBlur = width * 1.6;
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    // Ink pooling: where the hand slows/presses, a darker dab blooms.
    if (b.speed < 260 && b.pressure > 0.55 && i % 3 === 0) {
      ctx.globalAlpha = stroke.opacity * 0.22;
      ctx.beginPath();
      ctx.arc(b.x, b.y, width * (0.7 + b.pressure * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    drawn = i;
  }
  ctx.restore();
  return drawn;
}

// ---------- line boil: lo-fi hand-drawn vibration after drawing ----------

/**
 * Hand-drawn animation boils: lines never sit perfectly still between
 * frames. Deterministically jitter every shape a pixel or so per frame
 * (seeded by frame+shape, so loops stay stable, not random flicker).
 */
export function applyLineBoil(project: AnimProject, amountPx = 1.1): AnimProject {
  return {
    ...project,
    frames: project.frames.map((frame, fi) => ({
      ...frame,
      shapes: frame.shapes.map((s, si) => {
        const rand = seeded(fi * 131 + si * 17 + 5);
        const dx = (rand() - 0.5) * 2 * amountPx;
        const dy = (rand() - 0.5) * 2 * amountPx;
        return {
          ...s,
          x: s.x + dx, y: s.y + dy,
          x2: s.x2 + dx, y2: s.y2 + dy,
          points: s.points.map(([x, y], pi) => [
            x + dx + Math.sin(fi * 2.1 + pi * 0.7 + si) * amountPx * 0.55,
            y + dy + Math.cos(fi * 1.7 + pi * 0.6 + si) * amountPx * 0.55,
          ] as [number, number]),
        };
      }),
    })),
  };
}
