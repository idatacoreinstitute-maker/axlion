// Server-side Animatus / MiniCAD spec validation for the Axlion MCP
// server. Mirrors the client validators in src/animatus.ts
// (validateSceneSpec) and src/minicad.ts (validateMiniCadModel):
// same shapes, same clamps, unknown fields dropped, nothing executed.
// Keep the two in sync when either schema changes.

const clampNum = (value, min, max, fallback) => {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};
const cleanText = (value, max = 200) =>
  typeof value === 'string'
    ? value.replace(/[<>\u0000-\u001f]/g, '').slice(0, max)
    : '';

let seq = 0;
const uid = (prefix) => {
  seq += 1;
  return `${prefix}${seq.toString(36)}${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36)}`;
};

// ---------- Animatus ----------
export const ANIMATUS_STAGE = { width: 1280, height: 720 };
const ANIM_COLOR_RE =
  /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\)|transparent)$/;
const sanitizeAnimColor = (value, fallback) =>
  typeof value === 'string' && ANIM_COLOR_RE.test(value.trim()) ? value.trim() : fallback;
const SHAPE_KINDS = ['rect', 'ellipse', 'line', 'text', 'stroke', 'star', 'heart'];
const BRUSHES = ['round', 'pencil', 'marker', 'airbrush', 'watercolor', 'crayon', 'neon'];
const LAYERS = ['background', 'midground', 'character', 'foreground', 'effects'];
const BLENDS = ['source-over', 'multiply', 'screen', 'overlay', 'soft-light', 'lighter'];

function sanitizeShape(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = SHAPE_KINDS.includes(raw.kind) ? raw.kind : null;
  if (!kind) return null;
  const { width: W, height: H } = ANIMATUS_STAGE;
  const points = Array.isArray(raw.points)
    ? raw.points
        .filter(
          (p) =>
            Array.isArray(p) && p.length === 2 &&
            p.every((n) => typeof n === 'number' && Number.isFinite(n)),
        )
        .slice(0, 2000)
        .map(([x, y]) => [clampNum(x, -W, 2 * W, 0), clampNum(y, -H, 2 * H, 0)])
    : [];
  if (kind === 'stroke' && points.length < 2) return null;
  const text = cleanText(raw.text);
  if (kind === 'text' && !text) return null;
  return {
    id: uid('a'),
    kind,
    x: clampNum(raw.x, -W, 2 * W, 100),
    y: clampNum(raw.y, -H, 2 * H, 100),
    w: clampNum(raw.w, 0, 2 * W, 160),
    h: clampNum(raw.h, 0, 2 * H, 120),
    x2: clampNum(raw.x2, -W, 2 * W, 300),
    y2: clampNum(raw.y2, -H, 2 * H, 220),
    points,
    text,
    fill: sanitizeAnimColor(raw.fill, '#2f7d6b'),
    stroke: sanitizeAnimColor(raw.stroke, '#1f2321'),
    strokeWidth: clampNum(raw.strokeWidth, 0, 80, 4),
    fontSize: clampNum(raw.fontSize, 8, 240, 48),
    rotation: clampNum(raw.rotation, -360, 360, 0),
    opacity: clampNum(raw.opacity, 0, 1, 1),
    brush: BRUSHES.includes(raw.brush) ? raw.brush : 'round',
    layer: LAYERS.includes(raw.layer) ? raw.layer : 'midground',
    blend: BLENDS.includes(raw.blend) ? raw.blend : 'source-over',
  };
}

function sanitizeFrame(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const shapes = Array.isArray(raw.shapes)
    ? raw.shapes.map(sanitizeShape).filter(Boolean).slice(0, 200)
    : [];
  return {
    id: uid('a'),
    durationMs: clampNum(raw.durationMs, 40, 10_000, 500),
    background: sanitizeAnimColor(raw.background, '#ffffff'),
    image: null,
    shapes,
    showBackground: raw.showBackground !== false,
    showPaint: raw.showPaint !== false,
    showShapes: raw.showShapes !== false,
    blur: clampNum(raw.blur, 0, 40, 0),
    glow: clampNum(raw.glow, 0, 80, 0),
    shadow: clampNum(raw.shadow, 0, 80, 0),
    saturation: clampNum(raw.saturation, 0, 300, 100),
    contrast: clampNum(raw.contrast, 0, 300, 100),
    hue: clampNum(raw.hue, -180, 180, 0),
    hiddenLayers: Array.isArray(raw.hiddenLayers)
      ? raw.hiddenLayers.filter((l) => LAYERS.includes(l))
      : [],
  };
}

/** Validate an Animatus scene spec. Returns { project } or { error }. */
export function validateAnimatusSpec(raw) {
  if (!raw || typeof raw !== 'object') {
    return { error: 'Animatus scene spec must be a JSON object.' };
  }
  if (!Array.isArray(raw.frames) || raw.frames.length === 0) {
    return { error: 'Animatus scene spec needs a non-empty "frames" array.' };
  }
  const frames = raw.frames.slice(0, 60).map(sanitizeFrame).filter(Boolean);
  if (!frames.length) return { error: 'Animatus scene spec had no valid frames.' };
  const now = Date.now();
  return {
    project: {
      id: uid('a'),
      title: cleanText(raw.title, 80) || 'Animatus animation',
      fps: clampNum(raw.fps, 1, 60, 12),
      width: ANIMATUS_STAGE.width,
      height: ANIMATUS_STAGE.height,
      frames,
      createdAt: now,
      updatedAt: now,
    },
  };
}

/** Pull the first JSON object out of a model reply and validate it. */
export function extractAnimatusSpec(text) {
  const parsed = extractJsonObject(text);
  if (parsed.error) return { error: `Animatus: ${parsed.error}` };
  return validateAnimatusSpec(parsed.value);
}

// ---------- MiniCAD ----------
export const MINICAD_SHAPES = [
  'cube', 'sphere', 'cylinder', 'cone', 'torus', 'pyramid', 'gear',
  'capsule', 'prism',
];
export const MINICAD_MAX_PARTS = 140;
const MINICAD_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const vec = (v, fallback, lo, hi) => {
  const a = Array.isArray(v) ? v : [];
  return [0, 1, 2].map((i) => clampNum(num(a[i], fallback[i]), lo, hi));
};

function sanitizePart(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const shape = MINICAD_SHAPES.includes(String(raw.shape)) ? raw.shape : null;
  if (!shape) return null;
  return {
    id: cleanText(raw.id, 40).trim() || uid('m'),
    label: cleanText(raw.label, 48).trim() || shape,
    shape,
    position: vec(raw.position, [0, 0, 0], -8, 8),
    rotation: vec(raw.rotation, [0, 0, 0], -360, 360),
    scale: vec(raw.scale, [1, 1, 1], 0.05, 6),
    color:
      typeof raw.color === 'string' && MINICAD_COLOR_RE.test(raw.color.trim())
        ? raw.color.trim().toLowerCase()
        : '#7fb3d5',
    opacity: clampNum(num(raw.opacity, 1), 0.08, 1),
  };
}

/** Validate a MiniCAD model. Returns { model } or { error }. */
export function validateMiniCadSpec(raw) {
  if (!raw || typeof raw !== 'object') {
    return { error: 'MiniCAD model must be a JSON object with a parts array.' };
  }
  if (!Array.isArray(raw.parts) || raw.parts.length === 0) {
    return { error: 'MiniCAD model needs a non-empty "parts" array.' };
  }
  const parts = raw.parts.slice(0, MINICAD_MAX_PARTS).map(sanitizePart).filter(Boolean);
  if (!parts.length) {
    return { error: `MiniCAD model had no valid parts. Shapes: ${MINICAD_SHAPES.join(', ')}.` };
  }
  const seen = new Set();
  for (const p of parts) {
    if (seen.has(p.id)) p.id = uid('m');
    seen.add(p.id);
  }
  const now = Date.now();
  return {
    model: {
      id: cleanText(raw.id, 40).trim() || uid('m'),
      name: cleanText(raw.name, 80).trim() || 'MiniCAD model',
      description: cleanText(raw.description, 240).trim(),
      category: raw.category === 'biology' || raw.category === 'cad' ? raw.category : 'custom',
      parts,
      createdAt: num(raw.createdAt, now),
      updatedAt: now,
    },
  };
}

export function extractMiniCadSpec(text) {
  const parsed = extractJsonObject(text);
  if (parsed.error) return { error: `MiniCAD: ${parsed.error}` };
  return validateMiniCadSpec(parsed.value);
}

function extractJsonObject(text) {
  const s = String(text ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return { error: 'the AI reply contained no JSON object.' };
  try {
    return { value: JSON.parse(s.slice(start, end + 1)) };
  } catch {
    return { error: 'the AI reply JSON did not parse.' };
  }
}
