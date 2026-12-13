// MiniCAD 3D + Biology presets (Afraz 2026-12-13, inspired by
// Google AR 3D presets): a real 3D viewport + mini CAD editor inside
// AstraOS. Hand-rolled canvas 3D — procedural meshes, orbit camera,
// perspective projection, painter-sorted shaded faces — no new deps,
// smooth on iPhone. Models are structured JSON parts (shape +
// transform + color + label), validated/sanitized here; AI specs are
// shapes only, never eval, never arbitrary code. Biology presets are
// honest STYLIZED teaching models, not medical/anatomical accuracy.
// Rendering/sculpting: real WebGL viewport + press-and-sculpt mesh
// deformation in src/minicadMesh.ts + src/minicadWebgl.ts, canvas
// painter here is the fallback when WebGL is unavailable.

export const MINICAD_SHAPES = [
  'cube', 'sphere', 'cylinder', 'cone', 'torus', 'pyramid', 'gear',
  'capsule', 'prism',
] as const;
export type MiniCadShape = (typeof MINICAD_SHAPES)[number];

export const MINICAD_MAX_PARTS = 140;
export const MINICAD_HONESTY =
  'Stylized 3D teaching models — shapes are simplified, not medical accuracy. WebGL 3D viewport: orbit, press and sculpt the mesh.';
export const minicadStorageKey = (ownerId: string) => `minicadModel:${ownerId}`;

export type Vec3 = [number, number, number];

export interface MiniCadPart {
  id: string;
  label: string;
  shape: MiniCadShape;
  position: Vec3;
  /** Degrees, XYZ euler. */
  rotation: Vec3;
  scale: Vec3;
  color: string;
  opacity: number;
}

export interface MiniCadModel {
  id: string;
  ownerId?: string;
  name: string;
  description: string;
  category: 'biology' | 'cad' | 'custom';
  parts: MiniCadPart[];
  createdAt: number;
  updatedAt: number;
}

let seq = 0;
export function minicadUid(): string {
  seq += 1;
  return `m${seq.toString(36)}${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36)}`;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const sanitizeMiniCadColor = (v: unknown, fallback = '#7fb3d5') =>
  typeof v === 'string' && COLOR_RE.test(v.trim()) ? v.trim().toLowerCase() : fallback;
const text = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max) : '';
const vec = (v: unknown, fallback: Vec3, lo: number, hi: number): Vec3 => {
  const a = Array.isArray(v) ? v : [];
  return [0, 1, 2].map((i) => clamp(num(a[i], fallback[i]), lo, hi)) as Vec3;
};

export function sanitizePart(raw: unknown): MiniCadPart | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const shape = (MINICAD_SHAPES as readonly string[]).includes(String(r.shape))
    ? (r.shape as MiniCadShape)
    : null;
  if (!shape) return null;
  return {
    id: text(r.id, 40) || minicadUid(),
    label: text(r.label, 48) || shape,
    shape,
    position: vec(r.position, [0, 0, 0], -8, 8),
    rotation: vec(r.rotation, [0, 0, 0], -360, 360),
    scale: vec(r.scale, [1, 1, 1], 0.05, 6),
    color: sanitizeMiniCadColor(r.color),
    opacity: clamp(num(r.opacity, 1), 0.08, 1),
  };
}

export function validateMiniCadModel(
  raw: unknown,
): { model: MiniCadModel } | { error: string } {
  if (!raw || typeof raw !== 'object') {
    return { error: 'MiniCAD model must be a JSON object with a parts array.' };
  }
  const r = raw as Record<string, unknown>;
  const rawParts = Array.isArray(r.parts) ? r.parts : null;
  if (!rawParts || rawParts.length === 0) {
    return { error: 'MiniCAD model needs a non-empty "parts" array.' };
  }
  const parts = rawParts
    .slice(0, MINICAD_MAX_PARTS)
    .map(sanitizePart)
    .filter((p): p is MiniCadPart => p !== null);
  if (!parts.length) {
    return { error: `MiniCAD model had no valid parts. Shapes: ${MINICAD_SHAPES.join(', ')}.` };
  }
  const seen = new Set<string>();
  for (const p of parts) {
    if (seen.has(p.id)) p.id = minicadUid();
    seen.add(p.id);
  }
  const now = Date.now();
  return {
    model: {
      id: text(r.id, 40) || minicadUid(),
      name: text(r.name, 80) || 'MiniCAD model',
      description: text(r.description, 240),
      category: r.category === 'biology' || r.category === 'cad' ? r.category : 'custom',
      parts,
      createdAt: num(r.createdAt, now),
      updatedAt: now,
    },
  };
}

export const modelToJson = (model: MiniCadModel) => JSON.stringify(model, null, 2);

export function parseModelJson(
  json: string,
): { model: MiniCadModel } | { error: string } {
  if (json.length > 512_000) return { error: 'MiniCAD JSON is limited to 512000 characters.' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { error: 'MiniCAD JSON did not parse.' };
  }
  return validateMiniCadModel(parsed);
}

export const cloneModel = (m: MiniCadModel): MiniCadModel =>
  JSON.parse(JSON.stringify(m)) as MiniCadModel;

// ---------- Procedural meshes (unit size, centered) ----------

export interface Mesh { vertices: Vec3[]; faces: number[][] }
const meshCache = new Map<MiniCadShape, Mesh>();

function lathe(profile: [number, number][], segments: number): Mesh {
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  for (const [radius, y] of profile) {
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      vertices.push([Math.cos(a) * radius, y, Math.sin(a) * radius]);
    }
  }
  for (let ring = 0; ring < profile.length - 1; ring++) {
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      faces.push([
        ring * segments + i, ring * segments + j,
        (ring + 1) * segments + j, (ring + 1) * segments + i,
      ]);
    }
  }
  return { vertices, faces };
}

function extrude(points: [number, number][], depth: number): Mesh {
  const n = points.length;
  const vertices: Vec3[] = [
    ...points.map(([x, y]) => [x, y, -depth / 2] as Vec3),
    ...points.map(([x, y]) => [x, y, depth / 2] as Vec3),
  ];
  const faces: number[][] = [
    Array.from({ length: n }, (_, i) => n - 1 - i),
    Array.from({ length: n }, (_, i) => n + i),
  ];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([i, j, n + j, n + i]);
  }
  return { vertices, faces };
}

export function shapeMesh(shape: MiniCadShape): Mesh {
  const cached = meshCache.get(shape);
  if (cached) return cached;
  let mesh: Mesh;
  switch (shape) {
    case 'cube': {
      const v: Vec3[] = [];
      for (const z of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const x of [-0.5, 0.5]) v.push([x, y, z]);
      mesh = { vertices: v, faces: [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]] };
      break;
    }
    case 'sphere': {
      const profile: [number, number][] = [];
      for (let i = 0; i <= 8; i++) {
        const phi = (i / 8) * Math.PI;
        profile.push([Math.max(0.001, Math.sin(phi) * 0.5), Math.cos(phi) * 0.5]);
      }
      mesh = lathe(profile, 12);
      break;
    }
    case 'capsule': {
      const profile: [number, number][] = [];
      for (let i = 0; i <= 5; i++) {
        const phi = (i / 5) * (Math.PI / 2);
        profile.push([Math.max(0.001, Math.cos(phi) * 0.34), 0.32 + Math.sin(phi) * 0.34]);
      }
      profile.reverse();
      const bottom = profile.map(([r, y]) => [r, -y] as [number, number]).reverse();
      mesh = lathe([...profile, ...bottom.slice(1)], 12);
      break;
    }
    case 'cylinder':
      mesh = lathe([[0.001, 0.5], [0.42, 0.5], [0.42, -0.5], [0.001, -0.5]], 12);
      break;
    case 'cone':
      mesh = lathe([[0.001, 0.55], [0.48, -0.45], [0.001, -0.45]], 12);
      break;
    case 'torus': {
      const vertices: Vec3[] = [];
      const faces: number[][] = [];
      const ringSegs = 16, tubeSegs = 8, R = 0.36, r = 0.15;
      for (let i = 0; i < ringSegs; i++) {
        const a = (i / ringSegs) * Math.PI * 2;
        for (let j = 0; j < tubeSegs; j++) {
          const b = (j / tubeSegs) * Math.PI * 2;
          vertices.push([
            Math.cos(a) * (R + Math.cos(b) * r),
            Math.sin(b) * r,
            Math.sin(a) * (R + Math.cos(b) * r),
          ]);
        }
      }
      for (let i = 0; i < ringSegs; i++) {
        for (let j = 0; j < tubeSegs; j++) {
          faces.push([
            i * tubeSegs + j, ((i + 1) % ringSegs) * tubeSegs + j,
            ((i + 1) % ringSegs) * tubeSegs + ((j + 1) % tubeSegs),
            i * tubeSegs + ((j + 1) % tubeSegs),
          ]);
        }
      }
      mesh = { vertices, faces };
      break;
    }
    case 'pyramid':
      mesh = {
        vertices: [[0, 0.55, 0], [-0.5, -0.45, -0.5], [0.5, -0.45, -0.5], [0.5, -0.45, 0.5], [-0.5, -0.45, 0.5]],
        faces: [[0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4], [1, 2, 3, 4]],
      };
      break;
    case 'prism':
      mesh = extrude([[-0.5, -0.4], [0.5, -0.4], [0, 0.5]], 0.9);
      break;
    case 'gear': {
      const points: [number, number][] = [];
      const teeth = 9;
      for (let i = 0; i < teeth; i++) {
        const a = (i / teeth) * Math.PI * 2;
        const step = (Math.PI * 2) / teeth;
        for (const [da, r] of [[0, 0.38], [step * 0.28, 0.38], [step * 0.38, 0.52], [step * 0.62, 0.52], [step * 0.72, 0.38]] as [number, number][]) {
          points.push([Math.cos(a + da) * r, Math.sin(a + da) * r]);
        }
      }
      mesh = extrude(points, 0.34);
      break;
    }
  }
  meshCache.set(shape, mesh);
  return mesh;
}

// ---------- Camera + projection (pure, testable) ----------

export interface MiniCadCamera {
  yaw: number; // degrees
  pitch: number; // degrees, clamped
  zoom: number; // 0.3..4
  panX: number;
  panY: number;
}
export const DEFAULT_CAMERA: MiniCadCamera = { yaw: -32, pitch: 22, zoom: 1, panX: 0, panY: 0 };
export const clampCamera = (c: MiniCadCamera): MiniCadCamera => ({
  yaw: ((c.yaw % 360) + 360) % 360,
  pitch: clamp(c.pitch, -85, 85),
  zoom: clamp(c.zoom, 0.3, 4),
  panX: clamp(c.panX, -600, 600),
  panY: clamp(c.panY, -600, 600),
});

const rad = (deg: number) => (deg * Math.PI) / 180;
function rotate([x, y, z]: Vec3, [rx, ry, rz]: Vec3): Vec3 {
  let a = rad(rx), c = Math.cos(a), s = Math.sin(a);
  [y, z] = [y * c - z * s, y * s + z * c];
  a = rad(ry); c = Math.cos(a); s = Math.sin(a);
  [x, z] = [x * c + z * s, -x * s + z * c];
  a = rad(rz); c = Math.cos(a); s = Math.sin(a);
  [x, y] = [x * c - y * s, x * s + y * c];
  return [x, y, z];
}

export interface ProjectedFace {
  partId: string;
  label: string;
  points: [number, number][];
  depth: number;
  color: string;
  opacity: number;
  /** 0..1 lambert shade from face normal vs fixed light. */
  shade: number;
}
export interface ProjectedLabel {
  partId: string;
  label: string;
  x: number;
  y: number;
  depth: number;
}
export interface Projection {
  faces: ProjectedFace[];
  labels: ProjectedLabel[];
  grid: [number, number][][];
}

const LIGHT: Vec3 = (() => {
  const v: Vec3 = [-0.45, 0.8, 0.65];
  const len = Math.hypot(...v);
  return [v[0] / len, v[1] / len, v[2] / len];
})();

export function projectModel(
  model: MiniCadModel,
  camera: MiniCadCamera,
  width: number,
  height: number,
  showGrid = true,
): Projection {
  const cam = clampCamera(camera);
  const scale = Math.min(width, height) * 0.34 * cam.zoom;
  const cx = width / 2 + cam.panX;
  const cy = height / 2 + cam.panY;
  const toCam = (p: Vec3): Vec3 => rotate(p, [cam.pitch, cam.yaw, 0]);
  const project = (p: Vec3): [number, number] => {
    const persp = 7 / Math.max(2.5, 7 - p[2]);
    return [cx + p[0] * scale * persp, cy - p[1] * scale * persp];
  };

  const faces: ProjectedFace[] = [];
  const labels: ProjectedLabel[] = [];
  for (const part of model.parts) {
    const mesh = shapeMesh(part.shape);
    const world = mesh.vertices.map((v) => {
      const scaled: Vec3 = [v[0] * part.scale[0], v[1] * part.scale[1], v[2] * part.scale[2]];
      const rotated = rotate(scaled, part.rotation);
      return toCam([
        rotated[0] + part.position[0],
        rotated[1] + part.position[1],
        rotated[2] + part.position[2],
      ]);
    });
    for (const face of mesh.faces) {
      const pts = face.map((i) => world[i]);
      const depth = pts.reduce((sum, p) => sum + p[2], 0) / pts.length;
      const [a, b, c] = pts;
      const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n: Vec3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const len = Math.hypot(...n) || 1;
      const lambert = Math.abs((n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]) / len);
      faces.push({
        partId: part.id,
        label: part.label,
        points: pts.map(project),
        depth,
        color: part.color,
        opacity: part.opacity,
        shade: 0.45 + 0.55 * lambert,
      });
    }
    const center = toCam(part.position);
    const [lx, ly] = project(center);
    labels.push({ partId: part.id, label: part.label, x: lx, y: ly, depth: center[2] });
  }
  faces.sort((a, b) => a.depth - b.depth);
  labels.sort((a, b) => a.depth - b.depth);

  const grid: [number, number][][] = [];
  if (showGrid) {
    for (let i = -3; i <= 3; i++) {
      grid.push([project(toCam([i, -1.7, -3])), project(toCam([i, -1.7, 3]))]);
      grid.push([project(toCam([-3, -1.7, i])), project(toCam([3, -1.7, i]))]);
    }
  }
  return { faces, labels, grid };
}

/** Topmost part under a screen point, or null. Painter order = hit order. */
export function pickPart(projection: Projection, x: number, y: number): string | null {
  for (let i = projection.faces.length - 1; i >= 0; i--) {
    const pts = projection.faces[i].points;
    let inside = false;
    for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
      const [ax, ay] = pts[a];
      const [bx, by] = pts[b];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    if (inside) return projection.faces[i].partId;
  }
  return null;
}

export function shadeColor(hex: string, shade: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (channel: number) =>
    Math.round(clamp(channel * shade + (shade > 1 ? (shade - 1) * 90 : 0), 0, 255));
  const r = mix((n >> 16) & 255), g = mix((n >> 8) & 255), b = mix(n & 255);
  return `rgb(${r},${g},${b})`;
}

// ---------- Presets (procedural, labelled) ----------

type PartSpec = [
  label: string, shape: MiniCadShape, position: Vec3,
  scale: Vec3, color: string, rotation?: Vec3, opacity?: number,
];
const parts = (specs: PartSpec[]): MiniCadPart[] =>
  specs.map(([label, shape, position, scale, color, rotation, opacity], i) => ({
    id: `p${i + 1}`,
    label, shape, position, scale, color,
    rotation: rotation ?? [0, 0, 0],
    opacity: opacity ?? 1,
  }));

function preset(
  id: string, name: string, description: string,
  category: 'biology' | 'cad', specs: PartSpec[],
): MiniCadModel {
  return {
    id, name, description, category,
    parts: parts(specs),
    createdAt: 0, updatedAt: 0,
  };
}

const dnaSpecs = (): PartSpec[] => {
  const specs: PartSpec[] = [];
  const pairs: [string, string, string, string][] = [
    ['#e4572e', '#2e86e4', 'Adenine (A)', 'Thymine (T)'],
    ['#f2b134', '#3fae6a', 'Guanine (G)', 'Cytosine (C)'],
  ];
  for (let i = 0; i < 11; i++) {
    const y = -1.7 + i * 0.34;
    const a = i * 0.62;
    const x1 = Math.cos(a) * 0.62, z1 = Math.sin(a) * 0.62;
    specs.push(['Sugar-phosphate backbone', 'sphere', [x1, y, z1], [0.42, 0.42, 0.42], '#7b5ea7']);
    specs.push(['Sugar-phosphate backbone', 'sphere', [-x1, y, -z1], [0.42, 0.42, 0.42], '#7b5ea7']);
    const [c1, c2, l1, l2] = pairs[i % 2];
    const angle = (-a * 180) / Math.PI;
    specs.push([l1, 'cylinder', [x1 / 2, y, z1 / 2], [0.34, 0.72, 0.34], c1, [0, angle, 90]]);
    specs.push([l2, 'cylinder', [-x1 / 2, y, -z1 / 2], [0.34, 0.72, 0.34], c2, [0, angle, 90]]);
  }
  return specs;
};

const virusSpecs = (): PartSpec[] => {
  const specs: PartSpec[] = [
    ['Envelope', 'sphere', [0, 0, 0], [2.5, 2.5, 2.5], '#b388d9', [0, 0, 0], 0.55],
    ['Genome (RNA)', 'torus', [0, 0, 0], [1.5, 1.5, 1.5], '#e4572e', [65, 0, 20]],
    ['Capsid proteins', 'sphere', [0, 0, 0], [1.5, 1.5, 1.5], '#8e6cc8', [0, 0, 0], 0.35],
  ];
  for (let i = 0; i < 14; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / 14);
    const theta = i * 2.39996;
    const dir: Vec3 = [
      Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta),
    ];
    specs.push(['Spike protein', 'sphere',
      [dir[0] * 1.55, dir[1] * 1.55, dir[2] * 1.55], [0.42, 0.42, 0.42], '#e4572e']);
    specs.push(['Spike stalk', 'cylinder',
      [dir[0] * 1.28, dir[1] * 1.28, dir[2] * 1.28], [0.2, 0.55, 0.2], '#c94f30',
      [dir[2] * 70, 0, -dir[0] * 70]]);
  }
  return specs;
};

export const BIOLOGY_PRESETS: MiniCadModel[] = [
  preset('bio-animal-cell', 'Animal cell',
    'Stylized animal cell: membrane, nucleus, mitochondria and friends. Tap a part or label.',
    'biology', [
      ['Cell membrane', 'sphere', [0, 0, 0], [3.1, 2.9, 3.1], '#f2c6d8', [0, 0, 0], 0.32],
      ['Nucleus', 'sphere', [-0.45, 0.25, 0.2], [1.45, 1.45, 1.45], '#7b5ea7'],
      ['Nucleolus', 'sphere', [-0.45, 0.25, 0.75], [0.55, 0.55, 0.55], '#4a3570'],
      ['Mitochondrion', 'capsule', [0.95, 0.75, 0.35], [0.85, 1.15, 0.85], '#e4572e', [20, 0, 55]],
      ['Mitochondrion', 'capsule', [0.75, -0.85, -0.3], [0.8, 1.05, 0.8], '#e4572e', [-30, 40, -40]],
      ['Mitochondrion', 'capsule', [-1.05, -0.7, 0.45], [0.75, 1, 0.75], '#e88a4e', [0, 0, 80]],
      ['Endoplasmic reticulum', 'torus', [-0.45, 0.25, 0.1], [2.1, 2.1, 2.1], '#5b8dd9', [78, 0, 12], 0.8],
      ['Golgi apparatus', 'sphere', [0.35, 1.15, -0.55], [1.15, 0.42, 0.8], '#3fae6a'],
      ['Golgi apparatus', 'sphere', [0.35, 0.88, -0.55], [0.95, 0.36, 0.7], '#57c47e'],
      ['Ribosome', 'sphere', [1.15, 0.05, 0.8], [0.3, 0.3, 0.3], '#33415c'],
      ['Ribosome', 'sphere', [-0.1, -1.1, 0.7], [0.3, 0.3, 0.3], '#33415c'],
      ['Ribosome', 'sphere', [0.5, 0.45, 1.05], [0.3, 0.3, 0.3], '#33415c'],
      ['Lysosome', 'sphere', [-1.2, 0.85, -0.35], [0.55, 0.55, 0.55], '#f2b134'],
      ['Cytoplasm', 'sphere', [0, 0, 0], [2.9, 2.7, 2.9], '#fbe3ee', [0, 0, 0], 0.14],
    ]),
  preset('bio-plant-cell', 'Plant cell',
    'Stylized plant cell: rigid wall, chloroplasts catching light, big vacuole.',
    'biology', [
      ['Cell wall', 'cube', [0, 0, 0], [3.3, 2.7, 2.5], '#a8c686', [0, 0, 0], 0.3],
      ['Cell membrane', 'cube', [0, 0, 0], [3.05, 2.45, 2.25], '#cfe3ae', [0, 0, 0], 0.35],
      ['Vacuole', 'sphere', [0.35, -0.1, 0], [1.9, 1.7, 1.5], '#7fc8e8', [0, 0, 0], 0.75],
      ['Nucleus', 'sphere', [-1.05, 0.7, 0.35], [1.05, 1.05, 1.05], '#7b5ea7'],
      ['Chloroplast', 'capsule', [-0.95, -0.75, 0.55], [0.8, 1.2, 0.55], '#2e9e57', [0, 0, 65]],
      ['Chloroplast', 'capsule', [1.15, 0.85, 0.45], [0.8, 1.2, 0.55], '#2e9e57', [0, 0, -50]],
      ['Chloroplast', 'capsule', [1.2, -0.9, -0.4], [0.75, 1.1, 0.5], '#3fae6a', [35, 0, 30]],
      ['Chloroplast', 'capsule', [-1.25, 0.05, -0.55], [0.75, 1.1, 0.5], '#3fae6a', [-25, 0, 95]],
      ['Mitochondrion', 'capsule', [0.15, 1.0, -0.6], [0.65, 0.95, 0.65], '#e4572e', [0, 0, 75]],
      ['Cytoplasm', 'cube', [0, 0, 0], [2.9, 2.3, 2.1], '#eef6da', [0, 0, 0], 0.12],
    ]),
  preset('bio-dna', 'DNA double helix',
    'Two sugar-phosphate backbones twisting around colored base pairs.',
    'biology', dnaSpecs()),
  preset('bio-heart', 'Heart (stylized)',
    'Stylized heart: ventricles below, atria and great vessels on top.',
    'biology', [
      ['Left ventricle', 'cone', [-0.35, -0.75, 0], [1.9, 2.5, 1.7], '#c0392b', [180, 0, 14]],
      ['Right ventricle', 'cone', [0.55, -0.6, 0.25], [1.5, 2.1, 1.45], '#d35450', [180, 0, -10]],
      ['Left atrium', 'sphere', [-0.75, 0.55, -0.15], [1.25, 1.1, 1.15], '#e0705f'],
      ['Right atrium', 'sphere', [0.8, 0.5, 0.2], [1.2, 1.05, 1.1], '#e88a7a'],
      ['Aorta', 'torus', [-0.15, 1.35, -0.1], [1.25, 1.25, 1.25], '#a93226', [0, 18, 0]],
      ['Aorta', 'cylinder', [-0.72, 0.95, -0.1], [0.55, 1.1, 0.55], '#a93226'],
      ['Pulmonary artery', 'cylinder', [0.45, 1.25, 0.3], [0.48, 1.15, 0.48], '#5b8dd9', [0, 0, -28]],
      ['Superior vena cava', 'cylinder', [1.0, 1.35, 0.1], [0.45, 1.25, 0.45], '#7fb3d5'],
      ['Coronary artery', 'torus', [0, -0.35, 0.72], [1.5, 1.5, 0.7], '#f2b134', [82, 0, 18]],
    ]),
  preset('bio-brain', 'Brain (stylized)',
    'Stylized brain: two cerebral hemispheres, cerebellum, brain stem.',
    'biology', [
      ['Left hemisphere', 'sphere', [-0.72, 0.45, 0], [1.75, 1.65, 2.5], '#e8a2bf'],
      ['Right hemisphere', 'sphere', [0.72, 0.45, 0], [1.75, 1.65, 2.5], '#edaec9'],
      ['Frontal lobe', 'sphere', [0, 0.55, 1.05], [2.2, 1.5, 1.2], '#f0bcd2'],
      ['Cerebellum', 'sphere', [0, -0.55, -1.0], [1.9, 0.95, 1.1], '#d98cb3'],
      ['Brain stem', 'cylinder', [0, -1.25, -0.55], [0.55, 1.3, 0.55], '#c97ba3', [18, 0, 0]],
      ['Corpus callosum', 'torus', [0, 0.62, 0], [1.15, 1.15, 1.15], '#f7d3e3', [0, 90, 0], 0.85],
      ['Gyri (folds)', 'sphere', [-0.95, 1.15, 0.55], [0.85, 0.6, 0.85], '#e8a2bf'],
      ['Gyri (folds)', 'sphere', [0.95, 1.15, -0.35], [0.85, 0.6, 0.85], '#edaec9'],
      ['Gyri (folds)', 'sphere', [-0.55, 1.25, -0.75], [0.8, 0.55, 0.8], '#e8a2bf'],
    ]),
  preset('bio-bacteria', 'Bacterium',
    'Stylized rod bacterium: capsule, flagellum tail, pili, DNA loop.',
    'biology', [
      ['Capsule', 'capsule', [0, 0.25, 0], [1.9, 2.6, 1.9], '#8fd0a8', [0, 0, 90], 0.4],
      ['Cell wall', 'capsule', [0, 0.25, 0], [1.7, 2.4, 1.7], '#57b57e', [0, 0, 90], 0.55],
      ['Cytoplasm', 'capsule', [0, 0.25, 0], [1.5, 2.2, 1.5], '#d8f3dc', [0, 0, 90], 0.5],
      ['DNA (nucleoid)', 'torus', [-0.35, 0.3, 0.25], [1.05, 1.05, 1.05], '#e4572e', [60, 25, 0]],
      ['Ribosome', 'sphere', [0.75, 0.65, 0.4], [0.3, 0.3, 0.3], '#33415c'],
      ['Ribosome', 'sphere', [0.55, -0.1, -0.45], [0.3, 0.3, 0.3], '#33415c'],
      ['Ribosome', 'sphere', [-1.0, 0.7, -0.3], [0.3, 0.3, 0.3], '#33415c'],
      ['Flagellum', 'cylinder', [-1.95, -0.05, 0], [0.14, 1.5, 0.14], '#2e7d4f', [0, 0, 78]],
      ['Flagellum', 'cylinder', [-2.6, -0.5, 0.25], [0.14, 1.3, 0.14], '#2e7d4f', [25, 0, 55]],
      ['Flagellum', 'cylinder', [-3.05, -1.15, 0.55], [0.14, 1.15, 0.14], '#2e7d4f', [40, 0, 30]],
      ['Pilus', 'cylinder', [0.4, 1.15, 0.3], [0.1, 0.8, 0.1], '#3fae6a', [0, 0, -18]],
      ['Pilus', 'cylinder', [1.35, 0.85, -0.25], [0.1, 0.8, 0.1], '#3fae6a', [0, 0, -55]],
      ['Pilus', 'cylinder', [-0.7, 1.1, -0.35], [0.1, 0.75, 0.1], '#3fae6a', [15, 0, 22]],
    ]),
  preset('bio-virus', 'Virus',
    'Stylized virus: envelope, spike proteins, genome inside.',
    'biology', virusSpecs()),
  preset('bio-neuron', 'Neuron',
    'Stylized neuron: dendrites in, axon out, myelin speeding the signal.',
    'biology', [
      ['Cell body (soma)', 'sphere', [-1.55, 0.35, 0], [1.35, 1.35, 1.35], '#f2b134'],
      ['Nucleus', 'sphere', [-1.55, 0.35, 0.42], [0.62, 0.62, 0.62], '#7b5ea7'],
      ['Dendrite', 'cylinder', [-2.35, 1.05, 0.2], [0.2, 1.5, 0.2], '#e8a13a', [0, 0, 48]],
      ['Dendrite', 'cylinder', [-2.5, 0.25, -0.3], [0.2, 1.5, 0.2], '#e8a13a', [18, 0, 88]],
      ['Dendrite', 'cylinder', [-2.25, -0.55, 0.35], [0.2, 1.4, 0.2], '#e8a13a', [-15, 0, 128]],
      ['Dendrite', 'cylinder', [-1.75, 1.35, -0.35], [0.18, 1.3, 0.18], '#e8a13a', [22, 0, 18]],
      ['Axon', 'cylinder', [0.35, 0.35, 0], [0.3, 3.6, 0.3], '#f7c873', [0, 0, 90]],
      ['Myelin sheath', 'capsule', [-0.55, 0.35, 0], [0.72, 1.05, 0.72], '#5b8dd9', [0, 0, 90]],
      ['Myelin sheath', 'capsule', [0.55, 0.35, 0], [0.72, 1.05, 0.72], '#5b8dd9', [0, 0, 90]],
      ['Myelin sheath', 'capsule', [1.6, 0.35, 0], [0.72, 1.05, 0.72], '#5b8dd9', [0, 0, 90]],
      ['Axon terminal', 'sphere', [2.45, 0.85, 0.3], [0.5, 0.5, 0.5], '#e4572e'],
      ['Axon terminal', 'sphere', [2.6, 0.3, -0.35], [0.5, 0.5, 0.5], '#e4572e'],
      ['Axon terminal', 'sphere', [2.45, -0.25, 0.3], [0.5, 0.5, 0.5], '#e4572e'],
    ]),
  preset('bio-skull', 'Skull (stylized)',
    'Stylized skull: cranium, eye sockets, jaw and teeth.',
    'biology', [
      ['Cranium', 'sphere', [0, 0.65, -0.15], [2.3, 2.35, 2.55], '#f1ead8'],
      ['Face', 'cube', [0, -0.55, 0.75], [1.7, 1.35, 1.1], '#ece2cc'],
      ['Eye socket', 'sphere', [-0.48, -0.25, 1.28], [0.62, 0.72, 0.3], '#2b2620'],
      ['Eye socket', 'sphere', [0.48, -0.25, 1.28], [0.62, 0.72, 0.3], '#2b2620'],
      ['Nasal cavity', 'cone', [0, -0.85, 1.3], [0.42, 0.7, 0.25], '#2b2620', [180, 0, 0]],
      ['Cheekbone', 'sphere', [-0.95, -0.7, 0.75], [0.55, 0.45, 0.7], '#e6dcc2'],
      ['Cheekbone', 'sphere', [0.95, -0.7, 0.75], [0.55, 0.45, 0.7], '#e6dcc2'],
      ['Jaw (mandible)', 'cube', [0, -1.55, 0.55], [1.55, 0.5, 1.35], '#e9dfc6'],
      ['Teeth', 'cube', [0, -1.18, 1.08], [1.25, 0.34, 0.3], '#ffffff'],
      ['Teeth', 'cube', [0, -1.42, 1.05], [1.15, 0.26, 0.28], '#f7f3e8'],
    ]),
  preset('bio-leaf', 'Leaf + chloroplast',
    'Stylized leaf with a chloroplast zoom: thylakoid stacks inside.',
    'biology', [
      ['Leaf blade', 'sphere', [-0.9, 0.55, 0], [2.9, 0.5, 1.7], '#3fae6a', [0, 0, -18]],
      ['Midrib vein', 'cylinder', [-0.9, 0.62, 0], [0.14, 3.1, 0.14], '#2e7d4f', [0, 0, 72]],
      ['Petiole (stalk)', 'cylinder', [-2.35, -0.35, 0], [0.16, 1.5, 0.16], '#2e7d4f', [0, 0, 38]],
      ['Chloroplast', 'capsule', [1.55, -0.55, 0.3], [1.85, 2.5, 1.35], '#57b57e', [0, 0, 90], 0.42],
      ['Outer membrane', 'capsule', [1.55, -0.55, 0.3], [1.7, 2.35, 1.2], '#8fd0a8', [0, 0, 90], 0.3],
      ['Thylakoid stack (granum)', 'cylinder', [1.05, -0.55, 0.75], [0.72, 0.62, 0.72], '#1e7a43', [90, 0, 0]],
      ['Thylakoid stack (granum)', 'cylinder', [1.95, -0.35, 0.75], [0.66, 0.55, 0.66], '#2e9e57', [90, 0, 0]],
      ['Thylakoid stack (granum)', 'cylinder', [1.55, -0.95, 0.72], [0.6, 0.5, 0.6], '#1e7a43', [90, 0, 0]],
      ['Stroma', 'capsule', [1.55, -0.55, 0.15], [1.45, 2.1, 0.9], '#d8f3dc', [0, 0, 90], 0.35],
      ['Starch grain', 'sphere', [2.25, -0.95, 0.7], [0.45, 0.45, 0.35], '#f2e3a1'],
    ]),
];

export const CAD_PRESETS: MiniCadModel[] = [
  preset('cad-cube', 'Cube', 'One honest cube. Edit it.', 'cad', [
    ['Cube', 'cube', [0, 0, 0], [2.2, 2.2, 2.2], '#5b8dd9'],
  ]),
  preset('cad-sphere', 'Sphere', 'One smooth sphere.', 'cad', [
    ['Sphere', 'sphere', [0, 0, 0], [2.6, 2.6, 2.6], '#e88a4e'],
  ]),
  preset('cad-cylinder', 'Cylinder', 'One cylinder, caps included.', 'cad', [
    ['Cylinder', 'cylinder', [0, 0, 0], [2.2, 2.6, 2.2], '#3fae6a'],
  ]),
  preset('cad-cone', 'Cone', 'One cone, point up.', 'cad', [
    ['Cone', 'cone', [0, 0, 0], [2.5, 2.7, 2.5], '#e4572e'],
  ]),
  preset('cad-torus', 'Torus', 'A donut, mathematically.', 'cad', [
    ['Torus', 'torus', [0, 0, 0], [3, 3, 3], '#7b5ea7', [68, 0, 0]],
  ]),
  preset('cad-pyramid', 'Pyramid', 'Square pyramid.', 'cad', [
    ['Pyramid', 'pyramid', [0, 0, 0], [2.8, 2.6, 2.8], '#f2b134'],
  ]),
  preset('cad-gear', 'Gear', 'Nine teeth, ready to mesh.', 'cad', [
    ['Gear', 'gear', [0, 0, 0], [3.2, 3.2, 3.2], '#8a94a6'],
    ['Axle hole', 'cylinder', [0, 0, 0], [0.85, 1.3, 0.85], '#4a5568', [90, 0, 0]],
  ]),
  preset('cad-house', 'House', 'Stylized house: walls, roof, door, windows, chimney.', 'cad', [
    ['Walls', 'cube', [0, -0.55, 0], [2.5, 1.9, 2.2], '#f6e7c8'],
    ['Roof', 'prism', [0, 0.95, 0], [3, 1.5, 2.7], '#c0392b'],
    ['Door', 'cube', [-0.55, -1.0, 1.12], [0.62, 1.15, 0.1], '#8a5a33'],
    ['Window', 'cube', [0.65, -0.45, 1.12], [0.66, 0.66, 0.1], '#7fc8e8'],
    ['Window', 'cube', [-0.85, -0.35, 1.12], [0.5, 0.5, 0.1], '#7fc8e8'],
    ['Chimney', 'cube', [0.85, 1.55, -0.4], [0.45, 1.1, 0.45], '#a9714b'],
    ['Ground', 'cube', [0, -1.58, 0], [3.6, 0.18, 3.2], '#8fd0a8'],
  ]),
  preset('cad-rocket', 'Rocket', 'Stylized rocket, ready for launch.', 'cad', [
    ['Body', 'capsule', [0, 0.25, 0], [1.5, 2.9, 1.5], '#eef1f5'],
    ['Nose cone', 'cone', [0, 1.95, 0], [1.35, 1.5, 1.35], '#e4572e'],
    ['Window', 'sphere', [0, 0.95, 0.68], [0.62, 0.62, 0.35], '#7fc8e8'],
    ['Fin', 'prism', [-0.95, -1.15, 0], [0.85, 1.35, 0.18], '#e4572e', [0, 0, 18]],
    ['Fin', 'prism', [0.95, -1.15, 0], [0.85, 1.35, 0.18], '#e4572e', [0, 0, -18]],
    ['Fin', 'prism', [0, -1.15, -0.95], [0.18, 1.35, 0.85], '#c94f30', [-18, 0, 0]],
    ['Engine', 'cone', [0, -1.55, 0], [0.85, 0.8, 0.85], '#4a5568', [180, 0, 0]],
    ['Flame', 'cone', [0, -2.25, 0], [0.7, 1.1, 0.7], '#f2b134', [180, 0, 0], 0.85],
  ]),
  preset('cad-car', 'Car', 'Stylized car: body, cabin, four wheels.', 'cad', [
    ['Body', 'cube', [0, -0.55, 0], [3.6, 0.85, 1.8], '#2e86e4'],
    ['Cabin', 'cube', [-0.15, 0.18, 0], [1.9, 0.85, 1.65], '#7fc8e8'],
    ['Roof', 'cube', [-0.15, 0.68, 0], [2.0, 0.18, 1.75], '#2e86e4'],
    ['Wheel', 'cylinder', [-1.25, -1.15, 0.92], [0.95, 0.35, 0.95], '#2b2620', [90, 0, 0]],
    ['Wheel', 'cylinder', [1.25, -1.15, 0.92], [0.95, 0.35, 0.95], '#2b2620', [90, 0, 0]],
    ['Wheel', 'cylinder', [-1.25, -1.15, -0.92], [0.95, 0.35, 0.95], '#2b2620', [90, 0, 0]],
    ['Wheel', 'cylinder', [1.25, -1.15, -0.92], [0.95, 0.35, 0.95], '#2b2620', [90, 0, 0]],
    ['Headlight', 'sphere', [1.82, -0.45, 0.55], [0.22, 0.34, 0.4], '#f7e08a'],
    ['Headlight', 'sphere', [1.82, -0.45, -0.55], [0.22, 0.34, 0.4], '#f7e08a'],
  ]),
  preset('cad-blue-smile', 'Blue Smile',
    'Glossy blue sphere with a black smiley face, chilling on Minecraft-grass green. Sculpt him.',
    'cad', [
    ['Blue head', 'sphere', [0, 0.15, 0], [2.6, 2.6, 2.6], '#1e7fe0'],
    ['Eye', 'sphere', [-0.46, 0.55, 1.16], [0.3, 0.42, 0.2], '#14181f'],
    ['Eye', 'sphere', [0.46, 0.55, 1.16], [0.3, 0.42, 0.2], '#14181f'],
    ['Eye shine', 'sphere', [-0.38, 0.68, 1.3], [0.1, 0.14, 0.08], '#ffffff'],
    ['Eye shine', 'sphere', [0.54, 0.68, 1.3], [0.1, 0.14, 0.08], '#ffffff'],
    ['Smile', 'capsule', [-0.51, -0.29, 1.10], [0.16, 0.42, 0.16], '#14181f', [0, 0, 145]],
    ['Smile', 'capsule', [-0.29, -0.46, 1.12], [0.16, 0.42, 0.16], '#14181f', [0, 0, 118]],
    ['Smile', 'capsule', [0.00, -0.52, 1.13], [0.16, 0.42, 0.16], '#14181f', [0, 0, 90]],
    ['Smile', 'capsule', [0.29, -0.46, 1.12], [0.16, 0.42, 0.16], '#14181f', [0, 0, 62]],
    ['Smile', 'capsule', [0.51, -0.29, 1.10], [0.16, 0.42, 0.16], '#14181f', [0, 0, 35]],
    ['Grass ground', 'cube', [0, -1.32, 0], [3.8, 0.35, 3.4], '#58a83c'],
    ['Dirt under grass', 'cube', [0, -1.62, 0], [3.8, 0.3, 3.4], '#8a5a33'],
  ]),
];

export const ALL_PRESETS: MiniCadModel[] = [...BIOLOGY_PRESETS, ...CAD_PRESETS];

export function presetById(id: string): MiniCadModel | null {
  const found = ALL_PRESETS.find((p) => p.id === id);
  return found ? cloneModel(found) : null;
}

export function newPart(shape: MiniCadShape, index: number): MiniCadPart {
  const colors = ['#5b8dd9', '#e4572e', '#3fae6a', '#f2b134', '#7b5ea7', '#e88a4e'];
  return {
    id: minicadUid(),
    label: shape[0].toUpperCase() + shape.slice(1),
    shape,
    position: [(index % 5 - 2) * 0.55, 0, ((index / 5 | 0) % 3 - 1) * 0.55],
    rotation: [0, 0, 0],
    scale: [1.2, 1.2, 1.2],
    color: colors[index % colors.length],
    opacity: 1,
  };
}
