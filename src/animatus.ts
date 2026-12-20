// Animatus — Grolo's animator sibling. Grolo is AI video on Kaggle
// (slow, photoreal); Animatus is animation made of code: HTML/TSX/CSS
// concepts rendered on canvas, instantly, in the browser. The AI
// outputs a structured scene spec (JSON shapes/text per frame) which is
// validated + sanitized here and rendered as shapes only — never eval,
// never arbitrary HTML injection. Afraz can also paint by hand in the
// paint studio and cut frames in the editing workstation.

export const ANIMATUS_STAGE = { width: 1280, height: 720 } as const;
/** Logical stage stays 1280x720 (all specs/coordinates), but every
 * surface renders supersampled so edges/text/paint stay crisp:
 * stage + HTML at 2x (2560x1440), video/WebP exports at 1.5x
 * (1920x1080 Full HD). This is the fix for the old flat 720p look. */
export const ANIMATUS_RENDER_SCALE = 2;
export const ANIMATUS_EXPORT_SCALE = 1.5;
export const ANIMATUS_EXPORT_WIDTH = 1920;
export const ANIMATUS_EXPORT_HEIGHT = 1080;
export const ANIMATUS_MAX_FRAMES = 60;
export const ANIMATUS_MAX_SHAPES_PER_FRAME = 200;
export const ANIMATUS_MAX_POINTS = 2000;

export type AnimShapeKind = 'rect' | 'ellipse' | 'line' | 'text' | 'stroke' | 'star' | 'heart';
/** Painting-app brushes the AI (and Afraz) can paint with. */
export type AnimBrush = 'round' | 'pencil' | 'marker' | 'airbrush' | 'watercolor' | 'crayon' | 'neon';
export const ANIMATUS_BRUSHES: AnimBrush[] = ['round', 'pencil', 'marker', 'airbrush', 'watercolor', 'crayon', 'neon'];
/** Painting layers, back to front. Shapes render in layer order. */
export type AnimLayer = 'background' | 'midground' | 'character' | 'foreground' | 'effects';
export const ANIMATUS_LAYERS: AnimLayer[] = ['background', 'midground', 'character', 'foreground', 'effects'];
export type AnimBlend = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'lighter';
export const ANIMATUS_BLENDS: AnimBlend[] = ['source-over', 'multiply', 'screen', 'overlay', 'soft-light', 'lighter'];

export interface AnimShape {
  id: string;
  kind: AnimShapeKind;
  x: number;
  y: number;
  /** rect/ellipse size; line/stroke ignore w/h. */
  w: number;
  h: number;
  /** line end point. */
  x2: number;
  y2: number;
  /** stroke polyline points in stage coordinates. */
  points: [number, number][];
  text: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
  fontSize: number;
  rotation: number; // degrees, around shape center
  opacity: number; // 0..1
  /** Painting-app fields: brush for strokes, layer for stacking, blend mode. */
  brush: AnimBrush;
  layer: AnimLayer;
  blend: AnimBlend;
}

export interface AnimFrame {
  id: string;
  durationMs: number;
  background: string;
  /** Paint-studio raster layer (PNG data URL), null when untouched. */
  image: string | null;
  shapes: AnimShape[];
  showBackground: boolean;
  showPaint: boolean;
  showShapes: boolean;
  /** Effects workstation: motion blur / glow / drop shadow (px). */
  blur: number;
  glow: number;
  shadow: number;
  /** Color-grade effects (percent / degrees) + hidden painting layers. */
  saturation: number;
  contrast: number;
  hue: number;
  hiddenLayers: AnimLayer[];
}

export interface AnimProject {
  id: string;
  ownerId?: string;
  title: string;
  fps: number;
  width: number;
  height: number;
  frames: AnimFrame[];
  createdAt: number;
  updatedAt: number;
}

let seq = 0;
export function animUid(): string {
  seq += 1;
  return `a${seq.toString(36)}${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36)}`;
}

const COLOR_RE =
  /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\)|transparent)$/;

export function sanitizeColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && COLOR_RE.test(value.trim())
    ? value.trim()
    : fallback;
}

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeText(value: unknown, max = 200): string {
  return typeof value === 'string'
    ? value.replace(/[<>\u0000-\u001f]/g, '').slice(0, max)
    : '';
}

export function makeShape(partial: Partial<AnimShape> = {}): AnimShape {
  return {
    id: partial.id || animUid(),
    kind: partial.kind ?? 'rect',
    x: partial.x ?? 100,
    y: partial.y ?? 100,
    w: partial.w ?? 160,
    h: partial.h ?? 120,
    x2: partial.x2 ?? 300,
    y2: partial.y2 ?? 220,
    points: partial.points ?? [],
    text: partial.text ?? '',
    fill: partial.fill ?? '#2f7d6b',
    stroke: partial.stroke ?? '#1f2321',
    strokeWidth: partial.strokeWidth ?? 4,
    fontSize: partial.fontSize ?? 48,
    rotation: partial.rotation ?? 0,
    opacity: partial.opacity ?? 1,
    brush: partial.brush ?? 'round',
    layer: partial.layer ?? 'midground',
    blend: partial.blend ?? 'source-over',
  };
}

export function makeFrame(partial: Partial<AnimFrame> = {}): AnimFrame {
  return {
    id: partial.id || animUid(),
    durationMs: partial.durationMs ?? 500,
    background: partial.background ?? '#ffffff',
    image: partial.image ?? null,
    shapes: partial.shapes ?? [],
    showBackground: partial.showBackground ?? true,
    showPaint: partial.showPaint ?? true,
    showShapes: partial.showShapes ?? true,
    blur: partial.blur ?? 0,
    glow: partial.glow ?? 0,
    shadow: partial.shadow ?? 0,
    saturation: partial.saturation ?? 100,
    contrast: partial.contrast ?? 100,
    hue: partial.hue ?? 0,
    hiddenLayers: partial.hiddenLayers ?? [],
  };
}

export function makeProject(partial: Partial<AnimProject> = {}): AnimProject {
  const now = Date.now();
  return {
    id: partial.id || animUid(),
    ownerId: partial.ownerId,
    title: partial.title ?? 'Untitled animation',
    fps: partial.fps ?? 12,
    width: ANIMATUS_STAGE.width,
    height: ANIMATUS_STAGE.height,
    frames: partial.frames?.length ? partial.frames : [makeFrame()],
    createdAt: partial.createdAt ?? now,
    updatedAt: partial.updatedAt ?? now,
  };
}

const SHAPE_KINDS: AnimShapeKind[] = ['rect', 'ellipse', 'line', 'text', 'stroke', 'star', 'heart'];

/** Validate + sanitize one shape from untrusted JSON (AI spec / file). */
export function sanitizeShape(raw: unknown): AnimShape | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = SHAPE_KINDS.includes(r.kind as AnimShapeKind)
    ? (r.kind as AnimShapeKind)
    : null;
  if (!kind) return null;
  const W = ANIMATUS_STAGE.width;
  const H = ANIMATUS_STAGE.height;
  const points: [number, number][] = Array.isArray(r.points)
    ? r.points
        .filter(
          (p): p is [number, number] =>
            Array.isArray(p) && p.length === 2 &&
            p.every((n) => typeof n === 'number' && Number.isFinite(n)),
        )
        .slice(0, ANIMATUS_MAX_POINTS)
        .map(([x, y]) => [clampNum(x, -W, 2 * W, 0), clampNum(y, -H, 2 * H, 0)])
    : [];
  if (kind === 'stroke' && points.length < 2) return null;
  const text = sanitizeText(r.text);
  if (kind === 'text' && !text) return null;
  return makeShape({
    kind,
    x: clampNum(r.x, -W, 2 * W, 100),
    y: clampNum(r.y, -H, 2 * H, 100),
    w: clampNum(r.w, 0, 2 * W, 160),
    h: clampNum(r.h, 0, 2 * H, 120),
    x2: clampNum(r.x2, -W, 2 * W, 300),
    y2: clampNum(r.y2, -H, 2 * H, 220),
    points,
    text,
    fill: sanitizeColor(r.fill, '#2f7d6b'),
    stroke: sanitizeColor(r.stroke, '#1f2321'),
    strokeWidth: clampNum(r.strokeWidth, 0, 80, 4),
    fontSize: clampNum(r.fontSize, 8, 240, 48),
    rotation: clampNum(r.rotation, -360, 360, 0),
    opacity: clampNum(r.opacity, 0, 1, 1),
    brush: ANIMATUS_BRUSHES.includes(r.brush as AnimBrush) ? (r.brush as AnimBrush) : 'round',
    layer: ANIMATUS_LAYERS.includes(r.layer as AnimLayer) ? (r.layer as AnimLayer) : 'midground',
    blend: ANIMATUS_BLENDS.includes(r.blend as AnimBlend) ? (r.blend as AnimBlend) : 'source-over',
  });
}

export function sanitizeFrame(raw: unknown): AnimFrame | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const shapes = Array.isArray(r.shapes)
    ? r.shapes
        .map(sanitizeShape)
        .filter((s): s is AnimShape => s !== null)
        .slice(0, ANIMATUS_MAX_SHAPES_PER_FRAME)
    : [];
  // Paint layer only ever a PNG/JPEG data URL we produced ourselves.
  const image =
    typeof r.image === 'string' &&
    /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(r.image) &&
    r.image.length < 8_000_000
      ? r.image
      : null;
  return makeFrame({
    durationMs: clampNum(r.durationMs, 40, 10_000, 500),
    background: sanitizeColor(r.background, '#ffffff'),
    image,
    shapes,
    showBackground: r.showBackground !== false,
    showPaint: r.showPaint !== false,
    showShapes: r.showShapes !== false,
    blur: clampNum(r.blur, 0, 40, 0),
    glow: clampNum(r.glow, 0, 80, 0),
    shadow: clampNum(r.shadow, 0, 80, 0),
    saturation: clampNum(r.saturation, 0, 300, 100),
    contrast: clampNum(r.contrast, 0, 300, 100),
    hue: clampNum(r.hue, -180, 180, 0),
    hiddenLayers: Array.isArray(r.hiddenLayers)
      ? r.hiddenLayers.filter((l): l is AnimLayer => ANIMATUS_LAYERS.includes(l as AnimLayer))
      : [],
  });
}

/**
 * Validate an AI scene spec / saved project. Returns a clean project or
 * an exact error. Unknown fields are dropped; nothing is executed.
 */
export function validateSceneSpec(
  raw: unknown,
): { project: AnimProject } | { error: string } {
  if (!raw || typeof raw !== 'object') {
    return { error: 'Animatus scene spec must be a JSON object.' };
  }
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.frames) || r.frames.length === 0) {
    return { error: 'Animatus scene spec needs a non-empty "frames" array.' };
  }
  const frames = r.frames
    .slice(0, ANIMATUS_MAX_FRAMES)
    .map(sanitizeFrame)
    .filter((f): f is AnimFrame => f !== null);
  if (!frames.length) return { error: 'Animatus scene spec had no valid frames.' };
  return {
    project: makeProject({
      title: sanitizeText(r.title, 80) || 'Animatus animation',
      fps: clampNum(r.fps, 1, 60, 12),
      frames,
    }),
  };
}

/** Pull the first JSON object out of a model reply, safely. */
export function extractSceneSpec(text: string): { project: AnimProject } | { error: string } {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) {
    return { error: 'The AI reply contained no Animatus scene JSON.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { error: 'The AI reply scene JSON did not parse.' };
  }
  return validateSceneSpec(parsed);
}

// ---------- Timeline logic (editing workstation) ----------

export function totalDurationMs(project: AnimProject): number {
  return project.frames.reduce((sum, f) => sum + f.durationMs, 0);
}

/** Frame index at a looping playback time. */
export function frameAtTime(project: AnimProject, timeMs: number): number {
  const total = totalDurationMs(project);
  if (!total || !project.frames.length) return 0;
  let t = ((timeMs % total) + total) % total;
  for (let i = 0; i < project.frames.length; i++) {
    if (t < project.frames[i].durationMs) return i;
    t -= project.frames[i].durationMs;
  }
  return project.frames.length - 1;
}

export function cloneFrame(frame: AnimFrame): AnimFrame {
  return {
    ...frame,
    id: animUid(),
    shapes: frame.shapes.map((s) => ({ ...s, id: animUid(), points: [...s.points] })),
  };
}

export function moveFrame(frames: AnimFrame[], from: number, to: number): AnimFrame[] {
  if (from < 0 || from >= frames.length) return frames;
  const target = Math.max(0, Math.min(frames.length - 1, to));
  const next = [...frames];
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  return next;
}

export function deleteFrame(frames: AnimFrame[], index: number): AnimFrame[] {
  if (frames.length <= 1 || index < 0 || index >= frames.length) return frames;
  return frames.filter((_, i) => i !== index);
}

/** Flip every shape/point in a frame horizontally (paint image handled by caller). */
export function flipFrameShapes(frame: AnimFrame, width = ANIMATUS_STAGE.width): AnimFrame {
  return {
    ...frame,
    shapes: frame.shapes.map((s) => ({
      ...s,
      x: s.kind === 'line' ? width - s.x : width - s.x - s.w,
      x2: width - s.x2,
      points: s.points.map(([x, y]) => [width - x, y] as [number, number]),
      rotation: -s.rotation,
    })),
  };
}

/** Rotate shapes 90° clockwise around stage center, swapping w/h. */
export function rotateFrameShapes(frame: AnimFrame): AnimFrame {
  const { width: W, height: H } = ANIMATUS_STAGE;
  const rot = (x: number, y: number): [number, number] => [
    W / 2 + (y - H / 2) * (W / H),
    H / 2 - (x - W / 2) * (H / W),
  ];
  return {
    ...frame,
    shapes: frame.shapes.map((s) => {
      const [cx, cy] = rot(s.x + s.w / 2, s.y + s.h / 2);
      const [x2, y2] = rot(s.x2, s.y2);
      const [lx, ly] = rot(s.x, s.y);
      return {
        ...s,
        x: s.kind === 'line' || s.kind === 'stroke' || s.kind === 'text' ? lx : cx - s.h / 2,
        y: s.kind === 'line' || s.kind === 'stroke' || s.kind === 'text' ? ly : cy - s.w / 2,
        w: s.h,
        h: s.w,
        x2,
        y2,
        points: s.points.map(([x, y]) => rot(x, y)),
        rotation: s.rotation + 90,
      };
    }),
  };
}

/** Sprite-sheet grid for PNG export. */
export function spriteLayout(frameCount: number, width: number, height: number) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(frameCount)));
  const rows = Math.max(1, Math.ceil(frameCount / cols));
  return { cols, rows, sheetWidth: cols * width, sheetHeight: rows * height };
}


// ---------- AI self-animation: tweening fixes flat/choppy code motion ----------
// When HTML/CSS/JS animation looks flat and choppy, Animatus animates
// ITSELF: keyframes are in-betweened (position/scale/opacity/color with
// easing + optional squash & stretch), then a visible cursor replays
// painting/editing frame by frame in the workstation (component side).

export type AnimEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bounce';

export function applyEasing(t: number, easing: AnimEasing): number {
  let x = Math.max(0, Math.min(1, t));
  switch (easing) {
    case 'ease-in': return x * x;
    case 'ease-out': return 1 - (1 - x) * (1 - x);
    case 'ease-in-out': return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    case 'bounce': {
      const n1 = 7.5625; const d1 = 2.75;
      if (x < 1 / d1) return n1 * x * x;
      if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
      if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
      return n1 * (x -= 2.625 / d1) * x + 0.984375;
    }
    default: return x;
  }
}

function parseHex(color: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function interpolateColor(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return t < 0.5 ? a : b;
  const mix = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `#${mix.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Interpolate two matched shapes. Squash & stretch scales by velocity. */
export function interpolateShape(
  a: AnimShape,
  b: AnimShape,
  t: number,
  squashStretch = false,
): AnimShape {
  const velocity = Math.hypot(b.x - a.x, b.y - a.y) / ANIMATUS_STAGE.width;
  const squash = squashStretch ? Math.min(0.35, velocity * 1.4) * Math.sin(t * Math.PI) : 0;
  const points = a.points.length && b.points.length
    ? a.points.map((p, i) => {
        const q = b.points[Math.min(i, b.points.length - 1)];
        return [lerp(p[0], q[0], t), lerp(p[1], q[1], t)] as [number, number];
      })
    : a.points;
  return {
    ...a,
    id: animUid(),
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    w: lerp(a.w, b.w, t) * (1 + squash),
    h: lerp(a.h, b.h, t) * (1 - squash * 0.7),
    x2: lerp(a.x2, b.x2, t),
    y2: lerp(a.y2, b.y2, t),
    points,
    text: t < 0.5 ? a.text : b.text,
    fill: interpolateColor(a.fill, b.fill, t),
    stroke: interpolateColor(a.stroke, b.stroke, t),
    strokeWidth: lerp(a.strokeWidth, b.strokeWidth, t),
    fontSize: lerp(a.fontSize, b.fontSize, t),
    rotation: lerp(a.rotation, b.rotation, t),
    opacity: lerp(a.opacity, b.opacity, t),
  };
}

/**
 * Insert `inbetweens` interpolated frames between every keyframe pair.
 * Shapes match by index+kind (AI specs keep consistent ordering).
 * Total loop duration is preserved: keyframe duration is split.
 */
export function tweenProject(
  project: AnimProject,
  inbetweens: number,
  easing: AnimEasing = 'ease-in-out',
  squashStretch = true,
): AnimProject {
  const n = Math.max(0, Math.min(8, Math.floor(inbetweens)));
  if (!n || project.frames.length < 2) return project;
  const frames: AnimFrame[] = [];
  for (let i = 0; i < project.frames.length; i++) {
    const a = project.frames[i];
    const b = project.frames[(i + 1) % project.frames.length];
    const slice = Math.max(40, Math.round(a.durationMs / (n + 1)));
    if (i === project.frames.length - 1) {
      frames.push(a); // last keyframe keeps its full duration
      break;
    }
    frames.push({ ...a, durationMs: slice });
    for (let k = 1; k <= n; k++) {
      const t = applyEasing(k / (n + 1), easing);
      const shapes = a.shapes.map((shape, si) => {
        const match = b.shapes[si];
        return match && match.kind === shape.kind
          ? interpolateShape(shape, match, t, squashStretch)
          : { ...shape, id: animUid() };
      });
      // Shapes only in the next keyframe fade in.
      for (let si = a.shapes.length; si < b.shapes.length; si++) {
        shapes.push({ ...b.shapes[si], id: animUid(), opacity: b.shapes[si].opacity * t });
      }
      frames.push(makeFrame({
        durationMs: slice,
        background: interpolateColor(a.background, b.background, t),
        image: t < 0.5 ? a.image : b.image,
        shapes,
        blur: lerp(a.blur, b.blur, t),
        glow: lerp(a.glow, b.glow, t),
        shadow: lerp(a.shadow, b.shadow, t),
        saturation: lerp(a.saturation, b.saturation, t),
        contrast: lerp(a.contrast, b.contrast, t),
        hue: lerp(a.hue, b.hue, t),
        hiddenLayers: a.hiddenLayers,
      }));
      if (frames.length >= ANIMATUS_MAX_FRAMES) break;
    }
    if (frames.length >= ANIMATUS_MAX_FRAMES) break;
  }
  return { ...project, frames: frames.slice(0, ANIMATUS_MAX_FRAMES) };
}

/** Cursor path for AI self-animation replay: shape anchor points per frame. */
export function cursorPathForFrame(frame: AnimFrame): { x: number; y: number; label: string }[] {
  const path: { x: number; y: number; label: string }[] = [];
  for (const s of frame.shapes) {
    if (s.kind === 'stroke' && s.points.length) {
      const step = Math.max(1, Math.floor(s.points.length / 12));
      for (let i = 0; i < s.points.length; i += step) {
        path.push({ x: s.points[i][0], y: s.points[i][1], label: 'painting stroke' });
      }
    } else if (s.kind === 'line') {
      path.push({ x: s.x, y: s.y, label: 'drawing line' });
      path.push({ x: s.x2, y: s.y2, label: 'drawing line' });
    } else {
      path.push({ x: s.x + s.w / 2, y: s.y + s.h / 2, label: `placing ${s.kind}` });
    }
  }
  if (frame.image && !path.length) {
    path.push({ x: ANIMATUS_STAGE.width / 2, y: ANIMATUS_STAGE.height / 2, label: 'paint layer' });
  }
  return path;
}

// ---------- Rendering (shared by stage, thumbnails, exports) ----------

function shadeColor(color: string, amount: number): string {
  const rgb = parseHex(color);
  if (!rgb) return color;
  const mix = amount >= 0 ? 255 : 0;
  const t = Math.min(1, Math.abs(amount));
  const out = rgb.map((v) => Math.round(v + (mix - v) * t));
  return `rgb(${out[0]},${out[1]},${out[2]})`;
}

/** Vertical light-to-dark gradient so flat fills read as shaded,
 * detailed surfaces instead of single-color cutouts. */
function detailedFill(
  ctx: CanvasRenderingContext2D, shape: AnimShape,
): string | CanvasGradient {
  if (shape.fill === 'transparent' || !parseHex(shape.fill)) return shape.fill;
  if (shape.kind === 'ellipse') {
    const r = Math.max(shape.w, shape.h) / 2 || 1;
    const g = ctx.createRadialGradient(
      shape.x + shape.w * 0.35, shape.y + shape.h * 0.3, r * 0.08,
      shape.x + shape.w / 2, shape.y + shape.h / 2, r,
    );
    g.addColorStop(0, shadeColor(shape.fill, 0.42));
    g.addColorStop(0.45, shape.fill);
    g.addColorStop(1, shadeColor(shape.fill, -0.28));
    return g;
  }
  const g = ctx.createLinearGradient(shape.x, shape.y, shape.x, shape.y + Math.max(1, shape.h));
  g.addColorStop(0, shadeColor(shape.fill, 0.3));
  g.addColorStop(0.5, shape.fill);
  g.addColorStop(1, shadeColor(shape.fill, -0.22));
  return g;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
): void {
  const r = Math.max(0, Math.min(18, Math.min(Math.abs(w), Math.abs(h)) / 4));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Smooth a polyline through midpoints (quadratic curves) so painted
 * strokes and AI stroke shapes curve instead of zig-zagging. */
function smoothStrokePath(ctx: CanvasRenderingContext2D, points: [number, number][]): void {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i][0] + points[i + 1][0]) / 2;
    const my = (points[i][1] + points[i + 1][1]) / 2;
    ctx.quadraticCurveTo(points[i][0], points[i][1], mx, my);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last[0], last[1]);
}


function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 1 : 0.45;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * rx * r;
    const y = cy + Math.sin(a) * ry * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function heartPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y + h * 0.92);
  ctx.bezierCurveTo(x - w * 0.12, y + h * 0.55, x + w * 0.08, y - h * 0.08, x + w / 2, y + h * 0.3);
  ctx.bezierCurveTo(x + w * 0.92, y - h * 0.08, x + w * 1.12, y + h * 0.55, x + w / 2, y + h * 0.92);
  ctx.closePath();
}

/** Paint one stroke with its brush personality. Deterministic jitter
 * (seeded by point index) so frames don't flicker randomly. */
function drawBrushStroke(ctx: CanvasRenderingContext2D, shape: AnimShape): void {
  const color = shape.stroke === 'transparent' ? shape.fill : shape.stroke;
  const pts = shape.points;
  const seedRand = (n: number) => {
    const v = Math.sin(n * 91.7 + pts.length) * 24634.6;
    return v - Math.floor(v);
  };
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  switch (shape.brush ?? 'round') {
    case 'pencil': {
      ctx.globalAlpha = shape.opacity * 0.75;
      ctx.lineWidth = Math.max(1, shape.strokeWidth * 0.45);
      for (const off of [-1.2, 0, 1.2]) {
        smoothStrokePath(ctx, pts.map(([x, y]) => [x + off, y + off * 0.6] as [number, number]));
        ctx.stroke();
      }
      break;
    }
    case 'marker': {
      ctx.globalAlpha = shape.opacity * 0.55;
      ctx.lineCap = 'square';
      ctx.lineWidth = shape.strokeWidth * 1.9;
      smoothStrokePath(ctx, pts);
      ctx.stroke();
      break;
    }
    case 'airbrush': {
      // Spray: deterministic dots scattered around the path.
      const radius = shape.strokeWidth * 2.4;
      for (let i = 0; i < pts.length; i++) {
        for (let k = 0; k < 14; k++) {
          const a = seedRand(i * 31 + k) * Math.PI * 2;
          const r = Math.sqrt(seedRand(i * 47 + k * 3)) * radius;
          ctx.globalAlpha = shape.opacity * 0.16;
          ctx.beginPath();
          ctx.arc(pts[i][0] + Math.cos(a) * r, pts[i][1] + Math.sin(a) * r, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
    case 'watercolor': {
      for (const [scale, alpha] of [[2.6, 0.14], [1.8, 0.2], [1.1, 0.3]] as const) {
        ctx.globalAlpha = shape.opacity * alpha;
        ctx.lineWidth = shape.strokeWidth * scale;
        smoothStrokePath(ctx, pts);
        ctx.stroke();
      }
      break;
    }
    case 'crayon': {
      ctx.lineWidth = Math.max(1.5, shape.strokeWidth * 0.8);
      for (let pass = 0; pass < 3; pass++) {
        ctx.globalAlpha = shape.opacity * 0.4;
        smoothStrokePath(ctx, pts.map(([x, y], i) => [
          x + (seedRand(i * 13 + pass) - 0.5) * 5,
          y + (seedRand(i * 17 + pass) - 0.5) * 5,
        ] as [number, number]));
        ctx.stroke();
      }
      break;
    }
    case 'neon': {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = Math.max(12, shape.strokeWidth * 2.5);
      ctx.lineWidth = shape.strokeWidth;
      smoothStrokePath(ctx, pts);
      ctx.stroke();
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = shape.opacity * 0.9;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1, shape.strokeWidth * 0.35);
      smoothStrokePath(ctx, pts);
      ctx.stroke();
      ctx.restore();
      break;
    }
    default:
      smoothStrokePath(ctx, pts);
      ctx.stroke();
  }
}

export function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: AnimShape,
): void {
  ctx.save();
  ctx.globalAlpha = shape.opacity;
  ctx.globalCompositeOperation = shape.blend ?? 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const cx = shape.x + shape.w / 2;
  const cy = shape.y + shape.h / 2;
  if (shape.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((shape.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  ctx.fillStyle = detailedFill(ctx, shape);
  ctx.strokeStyle = shape.stroke;
  ctx.lineWidth = shape.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (shape.kind) {
    case 'rect': {
      // Soft contact shadow + rounded, gradient-shaded body + top sheen.
      if (shape.fill !== 'transparent' && shape.w > 24 && shape.h > 16) {
        ctx.save();
        ctx.globalAlpha = shape.opacity * 0.16;
        ctx.fillStyle = '#1f2321';
        roundedRectPath(ctx, shape.x + 4, shape.y + 7, shape.w, shape.h);
        ctx.fill();
        ctx.restore();
      }
      roundedRectPath(ctx, shape.x, shape.y, shape.w, shape.h);
      if (shape.fill !== 'transparent') ctx.fill();
      if (shape.fill !== 'transparent' && shape.h > 20) {
        ctx.save();
        ctx.globalAlpha = shape.opacity * 0.2;
        ctx.fillStyle = '#ffffff';
        roundedRectPath(ctx, shape.x + 3, shape.y + 3, Math.max(0, shape.w - 6), shape.h * 0.32);
        ctx.fill();
        ctx.restore();
      }
      if (shape.strokeWidth > 0) {
        roundedRectPath(ctx, shape.x, shape.y, shape.w, shape.h);
        ctx.stroke();
      }
      break;
    }
    case 'ellipse': {
      if (shape.fill !== 'transparent' && shape.w > 24 && shape.h > 16) {
        ctx.save();
        ctx.globalAlpha = shape.opacity * 0.15;
        ctx.fillStyle = '#1f2321';
        ctx.beginPath();
        ctx.ellipse(cx + 4, cy + 7, Math.abs(shape.w) / 2, Math.abs(shape.h) / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.abs(shape.w) / 2, Math.abs(shape.h) / 2, 0, 0, Math.PI * 2);
      if (shape.fill !== 'transparent') ctx.fill();
      if (shape.fill !== 'transparent' && shape.w > 30 && shape.h > 30) {
        // Specular highlight: the detail that makes balls/eyes/planets read 3D.
        ctx.save();
        ctx.globalAlpha = shape.opacity * 0.55;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(
          shape.x + shape.w * 0.34, shape.y + shape.h * 0.28,
          Math.abs(shape.w) * 0.16, Math.abs(shape.h) * 0.1, -0.5, 0, Math.PI * 2,
        );
        ctx.fill();
        ctx.restore();
      }
      if (shape.strokeWidth > 0) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.abs(shape.w) / 2, Math.abs(shape.h) / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'line':
      ctx.beginPath();
      ctx.moveTo(shape.x, shape.y);
      ctx.lineTo(shape.x2, shape.y2);
      ctx.strokeStyle = shape.stroke === 'transparent' ? shape.fill : shape.stroke;
      ctx.stroke();
      break;
    case 'stroke':
      if (shape.points.length > 1) drawBrushStroke(ctx, shape);
      break;
    case 'star':
    case 'heart': {
      if (shape.kind === 'star') starPath(ctx, cx, cy, Math.abs(shape.w) / 2, Math.abs(shape.h) / 2);
      else heartPath(ctx, shape.x, shape.y, shape.w, shape.h);
      if (shape.fill !== 'transparent') ctx.fill();
      if (shape.strokeWidth > 0) ctx.stroke();
      break;
    }
    case 'text':
      ctx.font = `700 ${shape.fontSize}px Inter, system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.save();
      ctx.globalAlpha = shape.opacity * 0.18;
      ctx.fillStyle = '#1f2321';
      ctx.fillText(shape.text, shape.x + 2, shape.y + 3);
      ctx.restore();
      ctx.fillStyle = shape.fill;
      ctx.fillText(shape.text, shape.x, shape.y);
      break;
  }
  ctx.restore();
}

/** Shapes in painting-layer order (stable within a layer), hidden layers skipped. */
export function layeredShapes(frame: AnimFrame): AnimShape[] {
  const hidden = new Set(frame.hiddenLayers ?? []);
  return frame.shapes
    .map((shape, index) => ({ shape, index }))
    .filter(({ shape }) => !hidden.has(shape.layer ?? 'midground'))
    .sort((a, b) =>
      ANIMATUS_LAYERS.indexOf(a.shape.layer ?? 'midground') -
        ANIMATUS_LAYERS.indexOf(b.shape.layer ?? 'midground') || a.index - b.index)
    .map(({ shape }) => shape);
}

/**
 * Draw one frame. `paintImage` is the decoded paint layer when loaded;
 * pass null to skip it (thumbnails decode lazily).
 */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  project: AnimProject,
  frame: AnimFrame,
  paintImage: CanvasImageSource | null,
  onionFrame?: { frame: AnimFrame; image: CanvasImageSource | null } | null,
): void {
  const { width: W, height: H } = project;
  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (frame.showBackground) {
    // Layered backdrop: vertical light gradient + soft vignette, so
    // scenes have depth before a single shape is drawn.
    if (parseHex(frame.background)) {
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, shadeColor(frame.background, 0.16));
      bg.addColorStop(0.55, frame.background);
      bg.addColorStop(1, shadeColor(frame.background, -0.13));
      ctx.fillStyle = bg;
    } else {
      ctx.fillStyle = frame.background;
    }
    ctx.fillRect(0, 0, W, H);
    const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, W * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(31,35,33,0.13)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  }
  if (onionFrame) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    if (onionFrame.image && onionFrame.frame.showPaint) {
      ctx.drawImage(onionFrame.image, 0, 0, W, H);
    }
    if (onionFrame.frame.showShapes) {
      for (const s of layeredShapes(onionFrame.frame)) drawShape(ctx, s);
    }
    ctx.restore();
  }
  ctx.save();
  const filters: string[] = [];
  if (frame.blur > 0) filters.push(`blur(${frame.blur}px)`);
  if (frame.glow > 0) filters.push(`drop-shadow(0 0 ${frame.glow}px rgba(47,125,107,0.65))`);
  if (frame.saturation !== 100) filters.push(`saturate(${frame.saturation}%)`);
  if (frame.contrast !== 100) filters.push(`contrast(${frame.contrast}%)`);
  if (frame.hue !== 0) filters.push(`hue-rotate(${frame.hue}deg)`);
  if (filters.length) ctx.filter = filters.join(' ');
  if (frame.shadow > 0) {
    ctx.shadowColor = 'rgba(31,35,33,0.35)';
    ctx.shadowBlur = frame.shadow;
    ctx.shadowOffsetY = Math.round(frame.shadow / 2);
  }
  if (frame.showPaint && paintImage) ctx.drawImage(paintImage, 0, 0, W, H);
  if (frame.showShapes) for (const s of layeredShapes(frame)) drawShape(ctx, s);
  ctx.restore();
}

// ---------- Standalone HTML export ----------

/**
 * Export as one self-contained HTML file (HTML/CSS/JS, no network).
 * Project JSON is embedded with `</script>` escaped; the player renders
 * shapes + paint images on canvas and loops by frame durations.
 */
export function exportStandaloneHtml(project: AnimProject): string {
  const data = JSON.stringify(project).replace(/</g, '\\u003c');
  const title = sanitizeText(project.title, 80) || 'Animatus animation';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#f7f7f5;
    font-family:Inter,system-ui,sans-serif;color:#1f2321}
  figure{margin:0;padding:1rem;text-align:center}
  canvas{width:min(96vw,1280px);height:auto;background:#fff;border:1px solid #e6e6e1;
    border-radius:16px;box-shadow:0 8px 30px rgba(31,35,33,.08)}
  figcaption{margin-top:.6rem;color:#6b726d;font-size:.9rem}
</style></head><body>
<figure><canvas id="stage" width="${project.width * ANIMATUS_RENDER_SCALE}" height="${project.height * ANIMATUS_RENDER_SCALE}"></canvas>
<figcaption>${title} · Animatus (Axlion) · code/canvas animation</figcaption></figure>
<script>
const project = ${data};
const ctx = document.getElementById('stage').getContext('2d');
ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
const images = project.frames.map(f => {
  if (!f.image) return null;
  const img = new Image(); img.src = f.image; return img;
});
function shade(c,a){ const m=/^#([0-9a-f]{6})$/i.exec(c||''); if(!m) return c;
  const n=parseInt(m[1],16), rgb=[n>>16&255,n>>8&255,n&255], mix=a>=0?255:0, t=Math.min(1,Math.abs(a));
  return 'rgb('+rgb.map(v=>Math.round(v+(mix-v)*t)).join(',')+')'; }
function drawShape(s){
  ctx.save(); ctx.globalAlpha = s.opacity; ctx.globalCompositeOperation = s.blend || 'source-over';
  const cx = s.x + s.w/2, cy = s.y + s.h/2;
  if (s.rotation){ ctx.translate(cx,cy); ctx.rotate(s.rotation*Math.PI/180); ctx.translate(-cx,-cy); }
  if (s.fill !== 'transparent' && /^#[0-9a-f]{6}$/i.test(s.fill) && s.h > 0){
    const g = s.kind === 'ellipse'
      ? ctx.createRadialGradient(s.x+s.w*0.35,s.y+s.h*0.3,4,s.x+s.w/2,s.y+s.h/2,Math.max(s.w,s.h)/2||1)
      : ctx.createLinearGradient(s.x,s.y,s.x,s.y+Math.max(1,s.h));
    g.addColorStop(0, shade(s.fill,0.38)); g.addColorStop(0.5, s.fill); g.addColorStop(1, shade(s.fill,-0.24));
    ctx.fillStyle = g;
  } else ctx.fillStyle = s.fill;
  ctx.strokeStyle = s.stroke; ctx.lineWidth = s.strokeWidth;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (s.kind === 'rect'){
    if (s.fill !== 'transparent') ctx.fillRect(s.x,s.y,s.w,s.h);
    if (s.strokeWidth > 0) ctx.strokeRect(s.x,s.y,s.w,s.h);
  } else if (s.kind === 'ellipse'){
    ctx.beginPath(); ctx.ellipse(cx,cy,Math.abs(s.w)/2,Math.abs(s.h)/2,0,0,Math.PI*2);
    if (s.fill !== 'transparent') ctx.fill();
    if (s.strokeWidth > 0) ctx.stroke();
  } else if (s.kind === 'line'){
    ctx.beginPath(); ctx.moveTo(s.x,s.y); ctx.lineTo(s.x2,s.y2);
    ctx.strokeStyle = s.stroke === 'transparent' ? s.fill : s.stroke; ctx.stroke();
  } else if (s.kind === 'stroke' && s.points.length > 1){
    ctx.beginPath(); ctx.moveTo(s.points[0][0],s.points[0][1]);
    for (let i=1;i<s.points.length-1;i++){
      ctx.quadraticCurveTo(s.points[i][0],s.points[i][1],
        (s.points[i][0]+s.points[i+1][0])/2,(s.points[i][1]+s.points[i+1][1])/2);
    }
    ctx.lineTo(s.points[s.points.length-1][0],s.points[s.points.length-1][1]);
    ctx.strokeStyle = s.stroke === 'transparent' ? s.fill : s.stroke;
    if (s.brush === 'neon'){ ctx.shadowColor = ctx.strokeStyle; ctx.shadowBlur = Math.max(12, s.strokeWidth*2.5); }
    if (s.brush === 'watercolor' || s.brush === 'marker'){ ctx.globalAlpha = s.opacity*0.45; ctx.lineWidth = s.strokeWidth*2.2; }
    if (s.brush === 'pencil'){ ctx.globalAlpha = s.opacity*0.7; ctx.lineWidth = Math.max(1, s.strokeWidth*0.45); }
    if (s.brush === 'airbrush'){ ctx.globalAlpha = s.opacity*0.35; ctx.lineWidth = s.strokeWidth*3; ctx.shadowColor = ctx.strokeStyle; ctx.shadowBlur = s.strokeWidth*2; }
    ctx.stroke();
  } else if (s.kind === 'star' || s.kind === 'heart'){
    ctx.beginPath();
    if (s.kind === 'star'){
      for (let i=0;i<10;i++){
        const r=(i%2===0?1:0.45), a=-Math.PI/2+i*Math.PI/5;
        const px=cx+Math.cos(a)*Math.abs(s.w)/2*r, py=cy+Math.sin(a)*Math.abs(s.h)/2*r;
        if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
      }
      ctx.closePath();
    } else {
      ctx.moveTo(s.x+s.w/2,s.y+s.h*0.92);
      ctx.bezierCurveTo(s.x-s.w*0.12,s.y+s.h*0.55,s.x+s.w*0.08,s.y-s.h*0.08,s.x+s.w/2,s.y+s.h*0.3);
      ctx.bezierCurveTo(s.x+s.w*0.92,s.y-s.h*0.08,s.x+s.w*1.12,s.y+s.h*0.55,s.x+s.w/2,s.y+s.h*0.92);
      ctx.closePath();
    }
    if (s.fill !== 'transparent') ctx.fill();
    if (s.strokeWidth > 0) ctx.stroke();
  } else if (s.kind === 'text'){
    ctx.font = '700 ' + s.fontSize + 'px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'top'; ctx.fillText(s.text,s.x,s.y);
  }
  ctx.restore();
}
function draw(i){
  const f = project.frames[i];
  ctx.setTransform(${ANIMATUS_RENDER_SCALE},0,0,${ANIMATUS_RENDER_SCALE},0,0);
  ctx.clearRect(0,0,project.width,project.height);
  if (f.showBackground){
    if (/^#[0-9a-f]{6}$/i.test(f.background)){
      const bg = ctx.createLinearGradient(0,0,0,project.height);
      bg.addColorStop(0, shade(f.background,0.16)); bg.addColorStop(0.55, f.background);
      bg.addColorStop(1, shade(f.background,-0.13)); ctx.fillStyle = bg;
    } else ctx.fillStyle = f.background;
    ctx.fillRect(0,0,project.width,project.height);
  }
  ctx.save();
  const filters = [];
  if (f.blur > 0) filters.push('blur(' + f.blur + 'px)');
  if (f.glow > 0) filters.push('drop-shadow(0 0 ' + f.glow + 'px rgba(47,125,107,0.65))');
  if (f.saturation !== undefined && f.saturation !== 100) filters.push('saturate(' + f.saturation + '%)');
  if (f.contrast !== undefined && f.contrast !== 100) filters.push('contrast(' + f.contrast + '%)');
  if (f.hue) filters.push('hue-rotate(' + f.hue + 'deg)');
  if (filters.length) ctx.filter = filters.join(' ');
  if (f.shadow > 0){ ctx.shadowColor = 'rgba(31,35,33,0.35)'; ctx.shadowBlur = f.shadow; ctx.shadowOffsetY = Math.round(f.shadow/2); }
  if (f.showPaint && images[i] && images[i].complete) ctx.drawImage(images[i],0,0,project.width,project.height);
  if (f.showShapes){
    const order = ['background','midground','character','foreground','effects'];
    const hidden = f.hiddenLayers || [];
    const sorted = f.shapes.map((s,i)=>[s,i])
      .filter(([s]) => !hidden.includes(s.layer || 'midground'))
      .sort((a,b) => order.indexOf(a[0].layer||'midground') - order.indexOf(b[0].layer||'midground') || a[1]-b[1]);
    for (const [s] of sorted) drawShape(s);
  }
  ctx.restore();
}
let i = 0;
(function play(){
  draw(i);
  const d = project.frames[i].durationMs;
  i = (i + 1) % project.frames.length;
  setTimeout(play, d);
})();
</script></body></html>`;
}

/** A starter scene so Animatus opens alive and detailed, not blank:
 * layered sky/sun/clouds/birds, hills, trees, path, grass, flowers,
 * a shaded bouncing ball with contact shadow and motion trail. */
export function starterProject(ownerId?: string): AnimProject {
  const frames: AnimFrame[] = [];
  // Deterministic pseudo-random detail (same every frame = no flicker).
  const rand = (seed: number) => {
    const x = Math.sin(seed * 127.1) * 43758.5453;
    return x - Math.floor(x);
  };
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const ballX = 120 + t * 880;
    const ballY = 430 - Math.sin(t * Math.PI) * 170;
    const shapes: AnimShape[] = [];
    const add = (partial: Partial<AnimShape>) =>
      shapes.push(makeShape({ stroke: 'transparent', strokeWidth: 0, ...partial }));
    // Sky layers + sun with rays and halo.
    add({ kind: 'rect', x: 0, y: 0, w: 1280, h: 560, fill: '#bfe3f2' });
    add({ kind: 'ellipse', x: 1010, y: 20, w: 230, h: 230, fill: '#f7dc6f', opacity: 0.35 });
    for (let r = 0; r < 12; r++) {
      const a = (r / 12) * Math.PI * 2 + i * 0.03;
      add({
        kind: 'line', x: 1125 + Math.cos(a) * 78, y: 135 + Math.sin(a) * 78,
        x2: 1125 + Math.cos(a) * 112, y2: 135 + Math.sin(a) * 112,
        stroke: '#f2c94c', fill: '#f2c94c', strokeWidth: 7, opacity: 0.8,
      });
    }
    add({ kind: 'ellipse', x: 1060, y: 70, w: 130, h: 130, fill: '#f2c94c' });
    // Clouds (clustered ellipses) drifting slowly.
    for (let c = 0; c < 4; c++) {
      const cx = ((c * 340 + i * (3 + c)) % 1500) - 120;
      const cy = 70 + c * 46;
      for (const [dx, dy, w, h] of [[0, 18, 190, 58], [42, 0, 130, 72], [104, 16, 150, 56]] as const) {
        add({ kind: 'ellipse', x: cx + dx, y: cy + dy, w, h, fill: '#ffffff', opacity: 0.92 });
      }
    }
    // Birds: little curved strokes.
    for (let b = 0; b < 5; b++) {
      const bx = 180 + b * 170 + Math.sin(i * 0.7 + b) * 14;
      const by = 120 + (b % 3) * 42 + Math.cos(i * 0.9 + b) * 6;
      const flap = 10 + Math.sin(i * 1.4 + b * 2) * 6;
      add({
        kind: 'stroke', stroke: '#3d5a80', fill: '#3d5a80', strokeWidth: 4,
        points: [[bx - 24, by + flap], [bx - 8, by - 4], [bx, by + 2], [bx + 8, by - 4], [bx + 24, by + flap]],
      });
    }
    // Distant hills, near ground, winding path.
    add({ kind: 'ellipse', x: -260, y: 380, w: 900, h: 360, fill: '#9fd3ae' });
    add({ kind: 'ellipse', x: 620, y: 400, w: 920, h: 340, fill: '#8cc79b' });
    add({ kind: 'rect', x: 0, y: 560, w: 1280, h: 160, fill: '#57a773' });
    add({
      kind: 'stroke', stroke: '#e8dcc0', fill: '#e8dcc0', strokeWidth: 54, opacity: 0.9,
      points: [[-40, 700], [300, 640], [620, 676], [940, 628], [1320, 680]],
    });
    // Trees with trunks, layered canopies, fruit dots.
    for (const [tx, s2] of [[90, 1], [330, 0.72], [1010, 0.9], [1180, 0.62]] as const) {
      add({ kind: 'rect', x: tx, y: 560 - 120 * s2, w: 26 * s2, h: 130 * s2, fill: '#8a6642' });
      for (const [dx, dy, d] of [[-58, -218, 150], [8, -258, 170], [66, -206, 140]] as const) {
        add({ kind: 'ellipse', x: tx + dx * s2, y: 560 + dy * s2, w: d * s2, h: d * 0.86 * s2, fill: '#2f7d6b' });
      }
      for (let f = 0; f < 7; f++) {
        add({
          kind: 'ellipse', w: 13, h: 13, fill: '#e07a5f',
          x: tx + (rand(tx + f * 9) * 170 - 62) * s2,
          y: 560 - (150 + rand(tx + f * 13) * 105) * s2,
        });
      }
    }
    // Grass blades + flowers sprinkled deterministically.
    for (let g = 0; g < 35; g++) {
      const gx = rand(g * 3 + 1) * 1280;
      const gy = 585 + rand(g * 5 + 2) * 125;
      add({
        kind: 'line', x: gx, y: gy, x2: gx + (rand(g) * 10 - 5), y2: gy - 14 - rand(g * 7) * 16,
        stroke: '#2f7d6b', fill: '#2f7d6b', strokeWidth: 3, opacity: 0.75,
      });
    }
    const petalColors = ['#e8a2bf', '#f2c94c', '#ffffff', '#b3261e', '#7b5ea7'];
    for (let f = 0; f < 10; f++) {
      const fx = rand(f * 11 + 4) * 1260 + 10;
      const fy = 600 + rand(f * 17 + 6) * 105;
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2;
        add({ kind: 'ellipse', x: fx + Math.cos(a) * 7 - 6, y: fy + Math.sin(a) * 7 - 6, w: 12, h: 12, fill: petalColors[f % petalColors.length] });
      }
      add({ kind: 'ellipse', x: fx - 5, y: fy - 5, w: 10, h: 10, fill: '#f2c94c' });
    }
    // Ball motion trail, contact shadow, shaded ball with stripe.
    for (let k = 3; k >= 1; k--) {
      const tt = Math.max(0, t - k * 0.035);
      add({
        kind: 'ellipse', x: 120 + tt * 880 + k * 9, y: 430 - Math.sin(tt * Math.PI) * 170 + k * 9,
        w: 130 - k * 16, h: 130 - k * 16, fill: '#2f7d6b', opacity: 0.14,
      });
    }
    add({
      kind: 'ellipse', x: ballX + 12, y: 566, w: 108, h: 22, fill: '#1f2321',
      opacity: 0.22 - Math.sin(t * Math.PI) * 0.1,
    });
    add({ kind: 'ellipse', x: ballX, y: ballY, w: 130, h: 130, fill: '#2f7d6b' });
    add({
      kind: 'stroke', stroke: '#ffffff', fill: '#ffffff', strokeWidth: 10, opacity: 0.85,
      points: [[ballX + 18, ballY + 88], [ballX + 52, ballY + 52], [ballX + 88, ballY + 34], [ballX + 114, ballY + 44]],
    });
    add({ kind: 'text', x: 70, y: 54, text: 'Animatus', fill: '#1f2321', fontSize: 68 });
    add({ kind: 'text', x: 73, y: 134, text: 'detailed animation in code — instant, no Kaggle', fill: '#3d5a80', fontSize: 30 });
    frames.push(makeFrame({ durationMs: 130, background: '#dff2f7', shapes }));
  }
  return makeProject({ ownerId, title: 'Animatus starter — detailed park bounce', fps: 12, frames });
}

/**
 * Procedural detail layers: even a sparse AI spec gets atmosphere.
 * Deterministic per frame (same counts/order every frame so tweening
 * matches by index), with drift/twinkle/sway secondary motion:
 * background bokeh + sparkles/stars, foreground texture strokes and
 * petals/dust. Skips frames already rich (>=150 shapes) and never
 * exceeds the per-frame shape cap.
 */
export function addDetailLayers(project: AnimProject): AnimProject {
  const rand = (seed: number) => {
    const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const luminance = (color: string) => {
    const rgb = parseHex(color);
    return rgb ? (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 : 1;
  };
  return {
    ...project,
    frames: project.frames.map((frame, fi) => {
      if (frame.shapes.length >= 150) return frame;
      const dark = luminance(frame.background) < 0.45;
      const back: AnimShape[] = [];
      const front: AnimShape[] = [];
      const add = (list: AnimShape[], partial: Partial<AnimShape>) =>
        list.push(makeShape({ stroke: 'transparent', strokeWidth: 0, layer: list === back ? 'background' : 'foreground', ...partial }));
      // Background depth: soft bokeh orbs + twinkling sparkles/stars.
      for (let i = 0; i < 14; i++) {
        const d = 40 + rand(i * 3 + 1) * 130;
        add(back, {
          kind: 'ellipse', w: d, h: d,
          x: rand(i * 5 + 2) * 1280 - d / 2 + Math.sin(fi * 0.4 + i) * 12,
          y: rand(i * 7 + 3) * 520 - d / 2,
          fill: dark ? '#98c1d9' : '#ffffff', opacity: dark ? 0.07 : 0.13,
        });
      }
      for (let i = 0; i < 34; i++) {
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(fi * 0.9 + i * 1.7));
        const s = (dark ? 3.5 : 5) * tw + 1.5;
        add(back, {
          kind: 'ellipse', w: s, h: s,
          x: rand(i * 11 + 4) * 1270 + Math.sin(fi * 0.3 + i * 2) * 8,
          y: rand(i * 13 + 5) * 600,
          fill: dark ? '#ffffff' : '#f2c94c', opacity: (dark ? 0.85 : 0.4) * tw,
        });
      }
      // Foreground texture: swaying strokes along the bottom + drifting petals/dust.
      for (let i = 0; i < 46; i++) {
        const gx = rand(i * 17 + 6) * 1280;
        const gy = 640 + rand(i * 19 + 7) * 76;
        const sway = Math.sin(fi * 0.8 + i * 0.9) * 6;
        add(front, {
          kind: 'line', x: gx, y: gy, x2: gx + sway, y2: gy - 16 - rand(i * 23) * 22,
          stroke: dark ? '#3d5a80' : '#2f7d6b', fill: dark ? '#3d5a80' : '#2f7d6b',
          strokeWidth: 3, opacity: 0.5,
        });
      }
      const petalColors = ['#e8a2bf', '#f2c94c', '#ffffff', '#98c1d9'];
      for (let i = 0; i < 18; i++) {
        const fall = ((rand(i * 29 + 8) * 720 + fi * (14 + rand(i) * 18)) % 760) - 20;
        add(front, {
          kind: 'ellipse', w: 9, h: 6, rotation: fi * 24 + i * 40,
          x: rand(i * 31 + 9) * 1260 + Math.sin(fi * 0.7 + i * 2.3) * 26,
          y: fall, fill: petalColors[i % petalColors.length], opacity: 0.55,
        });
      }
      const shapes = [...back, ...frame.shapes, ...front]
        .slice(0, ANIMATUS_MAX_SHAPES_PER_FRAME);
      return { ...frame, shapes };
    }),
  };
}

// ---------- Animatus Motion Model (dedicated, not a text LLM) ----------
// Afraz 2026-12-19: Animatus needs its OWN animation model, not Qwen
// writing JSON. This is that model v1: procedural motion generators
// that compose layered, brush-painted, truly animated scenes from
// motion primitives (swirl, orbit, twinkle, sway, flicker, wave).
// Instant, free, deterministic, seamless loops. The creative-lane LLM
// remains the fallback for arbitrary prompts.

export const ANIMATUS_MOTION_MODEL = 'Animatus Motion Model 1.0';

const spiralPoints = (
  cx: number, cy: number, maxR: number, turns: number, phase: number, squashY = 0.62,
): [number, number][] => {
  const pts: [number, number][] = [];
  const steps = 90;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = phase + t * turns * Math.PI * 2;
    const r = 6 + t * maxR;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * squashY]);
  }
  return pts;
};

/**
 * Starry Night, animated: spiral sky swirls rotate, stars orbit and
 * twinkle with halos, crescent moon pulses, cypress sways, village
 * windows flicker. 24-frame seamless loop (phase wraps at 2π).
 */
export function starryNightProject(ownerId?: string): AnimProject {
  const FRAMES = 24;
  const frames: AnimFrame[] = [];
  const rand = (seed: number) => {
    const x = Math.sin(seed * 127.1 + 71.3) * 43758.5453;
    return x - Math.floor(x);
  };
  const stars = Array.from({ length: 22 }, (_, i) => ({
    x: 60 + rand(i * 3 + 1) * 1160,
    y: 40 + rand(i * 5 + 2) * 360,
    r: 7 + rand(i * 7 + 3) * 13,
    orbit: 6 + rand(i * 11) * 16,
    speed: 1 + (i % 3),
    phase: rand(i * 13) * Math.PI * 2,
  }));
  const houses = Array.from({ length: 14 }, (_, i) => ({
    x: 300 + i * 68 + rand(i * 17) * 22,
    w: 46 + rand(i * 19) * 26,
    h: 44 + rand(i * 23) * 40,
    roof: ['#7b4a2d', '#5d3a5e', '#8a3324'][i % 3],
  }));
  for (let f = 0; f < FRAMES; f++) {
    const t = f / FRAMES;
    const phase = t * Math.PI * 2;
    const shapes: AnimShape[] = [];
    const add = (partial: Partial<AnimShape>) =>
      shapes.push(makeShape({ stroke: 'transparent', strokeWidth: 0, ...partial }));
    // Deep blue sky layers.
    add({ kind: 'rect', x: 0, y: 0, w: 1280, h: 720, fill: '#16265c', layer: 'background' });
    add({ kind: 'rect', x: 0, y: 0, w: 1280, h: 430, fill: '#1d3a7a', layer: 'background', opacity: 0.75 });
    // Rotating spiral swirls (the signature motion).
    const swirls: [number, number, number, string, number][] = [
      [330, 190, 210, '#7fb2e5', 1], [760, 150, 250, '#5b8fd6', -1],
      [1080, 260, 170, '#8fc3ee', 1], [560, 320, 150, '#4a76c4', -1],
      [140, 360, 120, '#6ea3dd', 1],
    ];
    for (const [cx, cy, r, color, dir] of swirls) {
      for (const [scale, width, alpha, brush] of [
        [1, 26, 0.28, 'watercolor'], [0.78, 15, 0.5, 'watercolor'], [0.55, 8, 0.8, 'round'],
      ] as const) {
        add({
          kind: 'stroke', layer: 'background', brush, stroke: color, fill: color,
          strokeWidth: width, opacity: alpha, blend: 'screen',
          points: spiralPoints(cx, cy, r * scale, 1.6, dir * phase + cx * 0.01),
        });
      }
    }
    // Flowing wind bands sweeping across the sky.
    for (let b = 0; b < 4; b++) {
      const pts: [number, number][] = [];
      for (let x = -40; x <= 1320; x += 60) {
        pts.push([x, 120 + b * 86 + Math.sin(x * 0.006 + phase * 2 + b * 1.7) * 34]);
      }
      add({
        kind: 'stroke', layer: 'background', brush: 'watercolor',
        stroke: b % 2 ? '#3d5a9e' : '#87b5e8', fill: '#87b5e8',
        strokeWidth: 20 - b * 3, opacity: 0.32, blend: 'screen', points: pts,
      });
    }
    // Orbiting, twinkling stars with halos.
    for (const [i, star] of stars.entries()) {
      const a = phase * star.speed + star.phase;
      const x = star.x + Math.cos(a) * star.orbit;
      const y = star.y + Math.sin(a) * star.orbit * 0.6;
      const tw = 0.72 + 0.28 * Math.sin(phase * 3 + star.phase * 2);
      add({ kind: 'ellipse', layer: 'effects', x: x - star.r * 2.4 * tw, y: y - star.r * 2.4 * tw,
        w: star.r * 4.8 * tw, h: star.r * 4.8 * tw, fill: '#f2c94c', opacity: 0.16, blend: 'screen' });
      add({ kind: 'star', layer: 'effects', x: x - star.r * tw, y: y - star.r * tw,
        w: star.r * 2 * tw, h: star.r * 2 * tw, fill: i % 4 ? '#ffd95e' : '#fff3b0',
        rotation: Math.sin(a) * 24, opacity: 0.95 });
      add({ kind: 'ellipse', layer: 'effects', x: x - 3, y: y - 3, w: 6, h: 6, fill: '#ffffff' });
    }
    // Crescent moon, pulsing halo (top right).
    const pulse = 1 + Math.sin(phase * 2) * 0.07;
    add({ kind: 'ellipse', layer: 'effects', x: 1090 - 70 * pulse, y: 30 - 20 * pulse,
      w: 190 * pulse, h: 190 * pulse, fill: '#f7dc6f', opacity: 0.22, blend: 'screen' });
    add({ kind: 'ellipse', layer: 'midground', x: 1108, y: 48, w: 118, h: 118, fill: '#ffd95e' });
    add({ kind: 'ellipse', layer: 'midground', x: 1148, y: 36, w: 108, h: 108, fill: '#1d3a7a' });
    // Rolling dark hills.
    add({ kind: 'ellipse', layer: 'midground', x: -300, y: 430, w: 1000, h: 380, fill: '#1c3d5a' });
    add({ kind: 'ellipse', layer: 'midground', x: 560, y: 460, w: 980, h: 360, fill: '#17334d' });
    add({ kind: 'rect', layer: 'midground', x: 0, y: 610, w: 1280, h: 110, fill: '#122a3f' });
    // Village: houses, roofs, church spire, flickering windows.
    for (const [i, house] of houses.entries()) {
      const baseY = 648;
      add({ kind: 'rect', layer: 'character', x: house.x, y: baseY - house.h, w: house.w, h: house.h, fill: '#2c4a73' });
      add({ kind: 'stroke', layer: 'character', brush: 'round', stroke: house.roof, fill: house.roof,
        strokeWidth: 12, points: [[house.x - 4, baseY - house.h], [house.x + house.w / 2, baseY - house.h - 30], [house.x + house.w + 4, baseY - house.h]] });
      for (let win = 0; win < 3; win++) {
        const flicker = 0.55 + 0.45 * Math.abs(Math.sin(phase * 2 + i * 2.1 + win * 1.3));
        add({ kind: 'rect', layer: 'effects', x: house.x + 7 + win * (house.w / 3),
          y: baseY - house.h + 12 + (win % 2) * 18, w: 9, h: 12,
          fill: '#ffd95e', opacity: flicker, blend: 'screen' });
      }
    }
    // Church spire.
    add({ kind: 'rect', layer: 'character', x: 806, y: 520, w: 44, h: 128, fill: '#33527e' });
    add({ kind: 'stroke', layer: 'character', brush: 'round', stroke: '#223c63', fill: '#223c63',
      strokeWidth: 16, points: [[800, 524], [828, 428], [856, 524]] });
    add({ kind: 'rect', layer: 'effects', x: 822, y: 560, w: 12, h: 20, fill: '#ffd95e',
      opacity: 0.6 + 0.4 * Math.abs(Math.sin(phase * 2 + 1)), blend: 'screen' });
    // Cypress flame tree swaying (left foreground).
    const sway = Math.sin(phase) * 14;
    for (let i = 0; i < 11; i++) {
      const yy = 664 - i * 42;
      const w = 152 - i * 11;
      add({ kind: 'ellipse', layer: 'foreground',
        x: 96 - w / 2 + sway * (i / 10), y: yy - 66, w, h: 120,
        fill: i % 2 ? '#14532d' : '#1b6b3a', rotation: sway * 0.35 });
    }
    for (let i = 0; i < 22; i++) {
      const gx = rand(i * 37) * 1280;
      add({ kind: 'line', layer: 'foreground', x: gx, y: 716,
        x2: gx + Math.sin(phase + i) * 8, y2: 688 - rand(i * 41) * 22,
        stroke: '#1b6b3a', fill: '#1b6b3a', strokeWidth: 3, opacity: 0.8 });
    }
    frames.push(makeFrame({
      durationMs: 120, background: '#16265c', shapes,
      saturation: 125, contrast: 106,
    }));
  }
  return makeProject({
    ownerId, title: 'Starry Night — Animatus Motion Model', fps: 12, frames,
  });
}

/** Ocean waves motion scene: layered sine waves, foam, sun, boat bobbing. */
export function oceanWavesProject(ownerId?: string): AnimProject {
  const FRAMES = 24;
  const frames: AnimFrame[] = [];
  for (let f = 0; f < FRAMES; f++) {
    const phase = (f / FRAMES) * Math.PI * 2;
    const shapes: AnimShape[] = [];
    const add = (partial: Partial<AnimShape>) =>
      shapes.push(makeShape({ stroke: 'transparent', strokeWidth: 0, ...partial }));
    add({ kind: 'rect', x: 0, y: 0, w: 1280, h: 720, fill: '#bfe3f2', layer: 'background' });
    add({ kind: 'ellipse', x: 1020, y: 60, w: 150, h: 150, fill: '#f2c94c', layer: 'background' });
    for (let layer = 0; layer < 5; layer++) {
      const baseY = 330 + layer * 76;
      const pts: [number, number][] = [];
      for (let x = -40; x <= 1320; x += 40) {
        pts.push([x, baseY + Math.sin(x * 0.008 + phase * (1 + layer * 0.35) + layer * 1.4) * (16 + layer * 5)]);
      }
      add({ kind: 'stroke', layer: layer < 2 ? 'midground' : 'foreground', brush: 'watercolor',
        stroke: ['#3d8bc2', '#2f7db3', '#256ea3', '#1d5f92', '#174f7d'][layer],
        fill: '#2f7db3', strokeWidth: 64, opacity: 0.82, points: pts });
      add({ kind: 'stroke', layer: 'effects', brush: 'round', stroke: '#ffffff', fill: '#ffffff',
        strokeWidth: 5, opacity: 0.75, points: pts.map(([x, y]) => [x, y - 26] as [number, number]) });
    }
    const bob = Math.sin(phase * 2) * 14;
    const tilt = Math.sin(phase * 2 + 0.6) * 6;
    add({ kind: 'stroke', layer: 'character', brush: 'round', stroke: '#8a3324', fill: '#8a3324',
      strokeWidth: 34, points: [[520, 392 + bob], [640, 424 + bob], [770, 392 + bob]] });
    add({ kind: 'line', layer: 'character', x: 645, y: 400 + bob, x2: 645 + tilt * 3, y2: 238 + bob,
      stroke: '#5d4037', fill: '#5d4037', strokeWidth: 9 });
    add({ kind: 'stroke', layer: 'character', brush: 'round', stroke: '#ffffff', fill: '#ffffff',
      strokeWidth: 10, points: [[652 + tilt * 3, 248 + bob], [652 + tilt * 2, 330 + bob], [742 + tilt, 386 + bob]] });
    add({ kind: 'ellipse', layer: 'character', x: 596, y: 330 + bob, w: 44, h: 44, fill: '#f2c94c' });
    frames.push(makeFrame({ durationMs: 120, background: '#bfe3f2', shapes, saturation: 118 }));
  }
  return makeProject({ ownerId, title: 'Ocean Waves — Animatus Motion Model', fps: 12, frames });
}

/** Fireworks motion scene: rockets burst into falling spark trails. */
export function fireworksProject(ownerId?: string): AnimProject {
  const FRAMES = 30;
  const frames: AnimFrame[] = [];
  const bursts = [
    { x: 320, y: 210, color: '#e8a2bf', offset: 0 },
    { x: 660, y: 150, color: '#ffd95e', offset: 0.33 },
    { x: 990, y: 240, color: '#8fc3ee', offset: 0.66 },
  ];
  for (let f = 0; f < FRAMES; f++) {
    const t = f / FRAMES;
    const shapes: AnimShape[] = [];
    const add = (partial: Partial<AnimShape>) =>
      shapes.push(makeShape({ stroke: 'transparent', strokeWidth: 0, ...partial }));
    add({ kind: 'rect', x: 0, y: 0, w: 1280, h: 720, fill: '#0d1530', layer: 'background' });
    for (let i = 0; i < 60; i++) {
      const x = Math.sin(i * 127.1) * 43758.5;
      add({ kind: 'ellipse', layer: 'background', w: 3, h: 3,
        x: (x - Math.floor(x)) * 1280, y: ((i * 53) % 420),
        fill: '#ffffff', opacity: 0.5 + 0.5 * Math.abs(Math.sin(t * 6.28 + i)) });
    }
    for (const burst of bursts) {
      const local = (t + burst.offset) % 1;
      if (local < 0.22) {
        const ry = 700 - (local / 0.22) * (700 - burst.y);
        add({ kind: 'stroke', layer: 'effects', brush: 'neon', stroke: burst.color, fill: burst.color,
          strokeWidth: 6, points: [[burst.x, ry + 60], [burst.x, ry]] });
      } else {
        const bt = (local - 0.22) / 0.78;
        for (let s = 0; s < 36; s++) {
          const a = (s / 36) * Math.PI * 2;
          const dist = bt * 240;
          const x = burst.x + Math.cos(a) * dist;
          const y = burst.y + Math.sin(a) * dist + bt * bt * 150;
          add({ kind: 'stroke', layer: 'effects', brush: 'neon', stroke: burst.color, fill: burst.color,
            strokeWidth: 5, opacity: Math.max(0, 1 - bt),
            points: [[x - Math.cos(a) * 26, y - Math.sin(a) * 26], [x, y]] });
        }
        add({ kind: 'ellipse', layer: 'effects', x: burst.x - 30, y: burst.y - 30, w: 60, h: 60,
          fill: burst.color, opacity: Math.max(0, 0.35 - bt * 0.35), blend: 'screen' });
      }
    }
    add({ kind: 'rect', layer: 'foreground', x: 0, y: 660, w: 1280, h: 60, fill: '#081020' });
    frames.push(makeFrame({ durationMs: 110, background: '#0d1530', shapes, saturation: 130 }));
  }
  return makeProject({ ownerId, title: 'Fireworks — Animatus Motion Model', fps: 12, frames });
}

export const ANIMATUS_MOTION_STYLES = [
  { id: 'starry-night', label: 'Starry Night', make: starryNightProject },
  { id: 'ocean', label: 'Ocean Waves', make: oceanWavesProject },
  { id: 'fireworks', label: 'Fireworks', make: fireworksProject },
] as const;

/**
 * Dedicated motion model router: known animated styles generate
 * instantly with real motion — no text LLM involved. Returns null
 * for arbitrary prompts (creative-lane LLM fallback).
 */
export function generateMotionScene(prompt: string, ownerId?: string): AnimProject | null {
  const text = prompt.toLowerCase();
  if (/starry|van gogh|vangogh|swirling stars|night sky painting/.test(text)) {
    return starryNightProject(ownerId);
  }
  if (/ocean|sea waves|waves crashing|sailboat|boat on.*sea/.test(text)) {
    return oceanWavesProject(ownerId);
  }
  if (/firework|fireworks|new year.*sky|celebration sky/.test(text)) {
    return fireworksProject(ownerId);
  }
  return null;
}
