// Animatus — Grolo's animator sibling. Grolo is AI video on Kaggle
// (slow, photoreal); Animatus is animation made of code: HTML/TSX/CSS
// concepts rendered on canvas, instantly, in the browser. The AI
// outputs a structured scene spec (JSON shapes/text per frame) which is
// validated + sanitized here and rendered as shapes only — never eval,
// never arbitrary HTML injection. Afraz can also paint by hand in the
// paint studio and cut frames in the editing workstation.

export const ANIMATUS_STAGE = { width: 1280, height: 720 } as const;
export const ANIMATUS_MAX_FRAMES = 60;
export const ANIMATUS_MAX_SHAPES_PER_FRAME = 200;
export const ANIMATUS_MAX_POINTS = 2000;

export type AnimShapeKind = 'rect' | 'ellipse' | 'line' | 'text' | 'stroke';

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

const SHAPE_KINDS: AnimShapeKind[] = ['rect', 'ellipse', 'line', 'text', 'stroke'];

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

export function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: AnimShape,
): void {
  ctx.save();
  ctx.globalAlpha = shape.opacity;
  const cx = shape.x + shape.w / 2;
  const cy = shape.y + shape.h / 2;
  if (shape.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((shape.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  ctx.fillStyle = shape.fill;
  ctx.strokeStyle = shape.stroke;
  ctx.lineWidth = shape.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (shape.kind) {
    case 'rect':
      if (shape.fill !== 'transparent') ctx.fillRect(shape.x, shape.y, shape.w, shape.h);
      if (shape.strokeWidth > 0) ctx.strokeRect(shape.x, shape.y, shape.w, shape.h);
      break;
    case 'ellipse':
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.abs(shape.w) / 2, Math.abs(shape.h) / 2, 0, 0, Math.PI * 2);
      if (shape.fill !== 'transparent') ctx.fill();
      if (shape.strokeWidth > 0) ctx.stroke();
      break;
    case 'line':
      ctx.beginPath();
      ctx.moveTo(shape.x, shape.y);
      ctx.lineTo(shape.x2, shape.y2);
      ctx.strokeStyle = shape.stroke === 'transparent' ? shape.fill : shape.stroke;
      ctx.stroke();
      break;
    case 'stroke':
      if (shape.points.length > 1) {
        ctx.beginPath();
        ctx.moveTo(shape.points[0][0], shape.points[0][1]);
        for (const [x, y] of shape.points.slice(1)) ctx.lineTo(x, y);
        ctx.strokeStyle = shape.stroke === 'transparent' ? shape.fill : shape.stroke;
        ctx.stroke();
      }
      break;
    case 'text':
      ctx.font = `600 ${shape.fontSize}px Inter, system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(shape.text, shape.x, shape.y);
      break;
  }
  ctx.restore();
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
  if (frame.showBackground) {
    ctx.fillStyle = frame.background;
    ctx.fillRect(0, 0, W, H);
  }
  if (onionFrame) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    if (onionFrame.image && onionFrame.frame.showPaint) {
      ctx.drawImage(onionFrame.image, 0, 0, W, H);
    }
    if (onionFrame.frame.showShapes) {
      for (const s of onionFrame.frame.shapes) drawShape(ctx, s);
    }
    ctx.restore();
  }
  ctx.save();
  const filters: string[] = [];
  if (frame.blur > 0) filters.push(`blur(${frame.blur}px)`);
  if (frame.glow > 0) filters.push(`drop-shadow(0 0 ${frame.glow}px rgba(47,125,107,0.65))`);
  if (filters.length) ctx.filter = filters.join(' ');
  if (frame.shadow > 0) {
    ctx.shadowColor = 'rgba(31,35,33,0.35)';
    ctx.shadowBlur = frame.shadow;
    ctx.shadowOffsetY = Math.round(frame.shadow / 2);
  }
  if (frame.showPaint && paintImage) ctx.drawImage(paintImage, 0, 0, W, H);
  if (frame.showShapes) for (const s of frame.shapes) drawShape(ctx, s);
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
<figure><canvas id="stage" width="${project.width}" height="${project.height}"></canvas>
<figcaption>${title} · Animatus (Axlion) · code/canvas animation</figcaption></figure>
<script>
const project = ${data};
const ctx = document.getElementById('stage').getContext('2d');
const images = project.frames.map(f => {
  if (!f.image) return null;
  const img = new Image(); img.src = f.image; return img;
});
function drawShape(s){
  ctx.save(); ctx.globalAlpha = s.opacity;
  const cx = s.x + s.w/2, cy = s.y + s.h/2;
  if (s.rotation){ ctx.translate(cx,cy); ctx.rotate(s.rotation*Math.PI/180); ctx.translate(-cx,-cy); }
  ctx.fillStyle = s.fill; ctx.strokeStyle = s.stroke; ctx.lineWidth = s.strokeWidth;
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
    for (const p of s.points.slice(1)) ctx.lineTo(p[0],p[1]);
    ctx.strokeStyle = s.stroke === 'transparent' ? s.fill : s.stroke; ctx.stroke();
  } else if (s.kind === 'text'){
    ctx.font = '600 ' + s.fontSize + 'px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'top'; ctx.fillText(s.text,s.x,s.y);
  }
  ctx.restore();
}
function draw(i){
  const f = project.frames[i];
  ctx.clearRect(0,0,project.width,project.height);
  if (f.showBackground){ ctx.fillStyle = f.background; ctx.fillRect(0,0,project.width,project.height); }
  ctx.save();
  const filters = [];
  if (f.blur > 0) filters.push('blur(' + f.blur + 'px)');
  if (f.glow > 0) filters.push('drop-shadow(0 0 ' + f.glow + 'px rgba(47,125,107,0.65))');
  if (filters.length) ctx.filter = filters.join(' ');
  if (f.shadow > 0){ ctx.shadowColor = 'rgba(31,35,33,0.35)'; ctx.shadowBlur = f.shadow; ctx.shadowOffsetY = Math.round(f.shadow/2); }
  if (f.showPaint && images[i] && images[i].complete) ctx.drawImage(images[i],0,0,project.width,project.height);
  if (f.showShapes) for (const s of f.shapes) drawShape(s);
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

/** A starter scene so Animatus opens alive, not blank. */
export function starterProject(ownerId?: string): AnimProject {
  const frames: AnimFrame[] = [];
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    frames.push(
      makeFrame({
        durationMs: 160,
        background: '#f7f7f5',
        shapes: [
          makeShape({ kind: 'ellipse', x: 1060, y: 70, w: 110, h: 110, fill: '#f2c94c', stroke: 'transparent', strokeWidth: 0 }),
          makeShape({ kind: 'rect', x: 0, y: 560, w: 1280, h: 160, fill: '#cfe6dd', stroke: 'transparent', strokeWidth: 0 }),
          makeShape({
            kind: 'ellipse',
            x: 120 + t * 880,
            y: 430 - Math.sin(t * Math.PI) * 140,
            w: 130, h: 130, fill: '#2f7d6b', stroke: 'transparent', strokeWidth: 0,
          }),
          makeShape({ kind: 'text', x: 70, y: 60, text: 'Animatus', fill: '#1f2321', fontSize: 64 }),
          makeShape({ kind: 'text', x: 72, y: 140, text: 'animation in code — instant, no Kaggle', fill: '#6b726d', fontSize: 30 }),
        ],
      }),
    );
  }
  return makeProject({ ownerId, title: 'Animatus starter — bouncing ball', fps: 12, frames });
}
