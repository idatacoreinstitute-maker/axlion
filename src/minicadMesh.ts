// MiniCAD mesh + sculpt math (Afraz 2026-12-13: "mesh and press
// and sculpt that's it AR and XR is 3D WebGl"). Dense editable
// meshes per part, press/drag sculpt brush (push/pull/smooth/
// inflate) with cosine falloff, CPU raycast picking, smooth normal
// recompute. Pure math, no DOM — unit tested. Rendering lives in
// minicadWebgl.ts; canvas painter in minicad.ts is the fallback.

import { shapeMesh, type MiniCadModel, type MiniCadPart, type MiniCadShape, type Vec3 } from './minicad.ts';

export type SculptMode = 'push' | 'pull' | 'smooth' | 'inflate' | 'pinch' | 'flatten';
export const SCULPT_MODES: SculptMode[] = ['push', 'pull', 'smooth', 'inflate', 'pinch', 'flatten'];
export const MAX_SUBDIVIDE_LEVEL = 2;

export interface EditableMesh {
  /** Unit-space vertices (before part transform), sculpt offsets applied separately. */
  vertices: Vec3[];
  faces: number[][];
  /** Vertex adjacency for smoothing. */
  neighbors: number[][];
}

const meshCache = new Map<string, EditableMesh>();

function lathe(profile: [number, number][], segments: number): { vertices: Vec3[]; faces: number[][] } {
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

function subdividedCube(div = 6): { vertices: Vec3[]; faces: number[][] } {
  // Six grids, welded by position key so sculpting is continuous.
  const vertices: Vec3[] = [];
  const index = new Map<string, number>();
  const faces: number[][] = [];
  const vid = (p: Vec3) => {
    const key = p.map((v) => v.toFixed(4)).join(',');
    let i = index.get(key);
    if (i === undefined) {
      i = vertices.length;
      index.set(key, i);
      vertices.push(p);
    }
    return i;
  };
  const facesDef: [Vec3, Vec3, Vec3][] = [
    [[-0.5, -0.5, 0.5], [1, 0, 0], [0, 1, 0]],
    [[0.5, -0.5, -0.5], [-1, 0, 0], [0, 1, 0]],
    [[-0.5, 0.5, -0.5], [1, 0, 0], [0, 0, 1]],
    [[-0.5, -0.5, 0.5], [1, 0, 0], [0, 0, -1]],
    [[0.5, -0.5, 0.5], [0, 0, -1], [0, 1, 0]],
    [[-0.5, -0.5, -0.5], [0, 0, 1], [0, 1, 0]],
  ];
  for (const [origin, u, v] of facesDef) {
    const grid: number[][] = [];
    for (let j = 0; j <= div; j++) {
      grid.push([]);
      for (let i = 0; i <= div; i++) {
        grid[j].push(vid([
          origin[0] + u[0] * (i / div) + v[0] * (j / div),
          origin[1] + u[1] * (i / div) + v[1] * (j / div),
          origin[2] + u[2] * (i / div) + v[2] * (j / div),
        ]));
      }
    }
    for (let j = 0; j < div; j++) {
      for (let i = 0; i < div; i++) {
        faces.push([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]);
      }
    }
  }
  return { vertices, faces };
}

/** Denser sculptable mesh for a shape (unit size, centered). */
export function sculptMesh(shape: MiniCadShape, level = 0): EditableMesh {
  const lvl = Math.max(0, Math.min(MAX_SUBDIVIDE_LEVEL, Math.floor(level)));
  const key = `${shape}:${lvl}`;
  const cached = meshCache.get(key);
  if (cached) return cached;
  const density = 1 + lvl; // subdivision multiplier
  let base: { vertices: Vec3[]; faces: number[][] };
  switch (shape) {
    case 'sphere': {
      const profile: [number, number][] = [];
      const rings = 18 * density;
      for (let i = 0; i <= rings; i++) {
        const phi = (i / rings) * Math.PI;
        profile.push([Math.max(0.001, Math.sin(phi) * 0.5), Math.cos(phi) * 0.5]);
      }
      base = lathe(profile, 24 * density);
      break;
    }
    case 'capsule': {
      const profile: [number, number][] = [];
      const capRings = 9 * density;
      for (let i = 0; i <= capRings; i++) {
        const phi = (i / capRings) * (Math.PI / 2);
        profile.push([Math.max(0.001, Math.cos(phi) * 0.34), 0.32 + Math.sin(phi) * 0.34]);
      }
      profile.reverse();
      const bottom = profile.map(([r, y]) => [r, -y] as [number, number]).reverse();
      base = lathe([...profile, ...bottom.slice(1)], 24 * density);
      break;
    }
    case 'cylinder':
      base = lathe(
        [[0.001, 0.5], [0.42, 0.5], [0.42, 0.25], [0.42, 0], [0.42, -0.25], [0.42, -0.5], [0.001, -0.5]], 28 * density,
      );
      break;
    case 'cone': {
      const profile: [number, number][] = [];
      const coneRings = 8 * density;
      for (let i = 0; i <= coneRings; i++) {
        profile.push([0.001 + (i / coneRings) * 0.479, 0.55 - (i / coneRings) * 1.0]);
      }
      profile.push([0.001, -0.45]);
      base = lathe(profile, 28 * density);
      break;
    }
    case 'torus': {
      const vertices: Vec3[] = [];
      const faces: number[][] = [];
      const ringSegs = 36 * density, tubeSegs = 18 * density, R = 0.36, r = 0.15;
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
      base = { vertices, faces };
      break;
    }
    case 'cube':
      base = subdividedCube(6 * density);
      break;
    default:
      // pyramid / prism / gear: base mesh (flat faces sculpt coarsely).
      base = shapeMesh(shape);
  }
  const neighborSets = base.vertices.map(() => new Set<number>());
  for (const face of base.faces) {
    for (let i = 0; i < face.length; i++) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      neighborSets[a].add(b);
      neighborSets[b].add(a);
    }
  }
  const mesh: EditableMesh = {
    vertices: base.vertices,
    faces: base.faces,
    neighbors: neighborSets.map((s) => [...s]),
  };
  meshCache.set(key, mesh);
  return mesh;
}

// ---------- Transforms (match minicad.ts rotate order X,Y,Z) ----------

const rad = (deg: number) => (deg * Math.PI) / 180;
export function rotateVec([x, y, z]: Vec3, [rx, ry, rz]: Vec3): Vec3 {
  let a = rad(rx), c = Math.cos(a), s = Math.sin(a);
  [y, z] = [y * c - z * s, y * s + z * c];
  a = rad(ry); c = Math.cos(a); s = Math.sin(a);
  [x, z] = [x * c + z * s, -x * s + z * c];
  a = rad(rz); c = Math.cos(a); s = Math.sin(a);
  [x, y] = [x * c - y * s, x * s + y * c];
  return [x, y, z];
}
export const inverseRotateVec = (v: Vec3, r: Vec3): Vec3 =>
  rotateVec(rotateVec(rotateVec(v, [0, 0, -r[2]]), [0, -r[1], 0]), [-r[0], 0, 0]);

/** Sculpt offsets per part id: flat [x,y,z,...] in unit-mesh space. */
export type SculptOffsets = Record<string, number[]>;

export function partWorldVertices(part: MiniCadPart, offsets?: number[], level = 0): Vec3[] {
  const mesh = sculptMesh(part.shape, level);
  return mesh.vertices.map((v, i) => {
    const o = offsets && offsets.length >= (i + 1) * 3
      ? [offsets[i * 3], offsets[i * 3 + 1], offsets[i * 3 + 2]] as Vec3
      : [0, 0, 0] as Vec3;
    const local: Vec3 = [
      (v[0] + o[0]) * part.scale[0],
      (v[1] + o[1]) * part.scale[1],
      (v[2] + o[2]) * part.scale[2],
    ];
    const rotated = rotateVec(local, part.rotation);
    return [
      rotated[0] + part.position[0],
      rotated[1] + part.position[1],
      rotated[2] + part.position[2],
    ];
  });
}

/** Smooth per-vertex normals from world vertices + faces. */
export function computeNormals(vertices: Vec3[], faces: number[][]): Vec3[] {
  const normals: Vec3[] = vertices.map(() => [0, 0, 0]);
  for (const face of faces) {
    for (let t = 1; t + 1 < face.length; t++) {
      const [ia, ib, ic] = [face[0], face[t], face[t + 1]];
      const a = vertices[ia], b = vertices[ib], c = vertices[ic];
      const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n: Vec3 = [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ];
      for (const i of [ia, ib, ic]) {
        normals[i][0] += n[0];
        normals[i][1] += n[1];
        normals[i][2] += n[2];
      }
    }
  }
  return normals.map((n) => {
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / len, n[1] / len, n[2] / len] as Vec3;
  });
}

/** Cosine brush falloff: 1 at center, 0 at/after radius. */
export function brushFalloff(distance: number, radius: number): number {
  if (radius <= 0 || distance >= radius) return 0;
  return 0.5 * (1 + Math.cos(Math.PI * (distance / radius)));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Apply one sculpt dab. Hit point + normal are in world space;
 * offsets are stored in unit-mesh space, so displacement is
 * converted back through inverse rotation and scale.
 * Returns a new offsets array for the part (input untouched).
 */
export function sculptDab(
  part: MiniCadPart,
  offsets: number[] | undefined,
  hitPoint: Vec3,
  hitNormal: Vec3,
  mode: SculptMode,
  radius: number,
  strength: number,
  opts: { symmetry?: boolean; level?: number } = {},
): number[] {
  if (opts.symmetry) {
    const once = sculptDab(part, offsets, hitPoint, hitNormal, mode, radius, strength,
      { level: opts.level });
    return sculptDab(part, once,
      [-hitPoint[0], hitPoint[1], hitPoint[2]],
      [-hitNormal[0], hitNormal[1], hitNormal[2]],
      mode, radius, strength, { level: opts.level });
  }
  const mesh = sculptMesh(part.shape, opts.level ?? 0);
  const next = new Array(mesh.vertices.length * 3).fill(0);
  if (offsets) {
    for (let i = 0; i < Math.min(offsets.length, next.length); i++) next[i] = offsets[i] || 0;
  }
  const world = partWorldVertices(part, next, opts.level ?? 0);
  const normals = computeNormals(world, mesh.faces);
  const snapshot = [...next];

  for (let i = 0; i < mesh.vertices.length; i++) {
    const w = world[i];
    const dist = Math.hypot(w[0] - hitPoint[0], w[1] - hitPoint[1], w[2] - hitPoint[2]);
    const fall = brushFalloff(dist, radius);
    if (fall <= 0) continue;
    const amt = strength * fall;
    let deltaWorld: Vec3;
    if (mode === 'push') {
      deltaWorld = [-hitNormal[0] * amt, -hitNormal[1] * amt, -hitNormal[2] * amt];
    } else if (mode === 'pull') {
      deltaWorld = [hitNormal[0] * amt, hitNormal[1] * amt, hitNormal[2] * amt];
    } else if (mode === 'inflate') {
      const n = normals[i];
      deltaWorld = [n[0] * amt, n[1] * amt, n[2] * amt];
    } else if (mode === 'pinch') {
      // Pull vertices toward the brush center line (hit point).
      deltaWorld = [
        (hitPoint[0] - w[0]) * amt * 0.9,
        (hitPoint[1] - w[1]) * amt * 0.9,
        (hitPoint[2] - w[2]) * amt * 0.9,
      ];
    } else if (mode === 'flatten') {
      // Move vertices toward the tangent plane at the hit point.
      const d = (w[0] - hitPoint[0]) * hitNormal[0]
        + (w[1] - hitPoint[1]) * hitNormal[1]
        + (w[2] - hitPoint[2]) * hitNormal[2];
      const k = clamp(amt * 2.4, 0, 0.9);
      deltaWorld = [-hitNormal[0] * d * k, -hitNormal[1] * d * k, -hitNormal[2] * d * k];
    } else {
      // smooth: move toward neighbor average (in offset space below)
      const nb = mesh.neighbors[i];
      if (!nb.length) continue;
      const avg = [0, 0, 0];
      for (const j of nb) {
        avg[0] += snapshot[j * 3];
        avg[1] += snapshot[j * 3 + 1];
        avg[2] += snapshot[j * 3 + 2];
      }
      const k = clamp(amt * 2.2, 0, 0.85);
      next[i * 3] += (avg[0] / nb.length - snapshot[i * 3]) * k;
      next[i * 3 + 1] += (avg[1] / nb.length - snapshot[i * 3 + 1]) * k;
      next[i * 3 + 2] += (avg[2] / nb.length - snapshot[i * 3 + 2]) * k;
      continue;
    }
    const unrotated = inverseRotateVec(deltaWorld, part.rotation);
    next[i * 3] = clamp(next[i * 3] + unrotated[0] / Math.max(0.05, part.scale[0]), -1.2, 1.2);
    next[i * 3 + 1] = clamp(next[i * 3 + 1] + unrotated[1] / Math.max(0.05, part.scale[1]), -1.2, 1.2);
    next[i * 3 + 2] = clamp(next[i * 3 + 2] + unrotated[2] / Math.max(0.05, part.scale[2]), -1.2, 1.2);
  }
  return next;
}

export interface RayHit {
  partId: string;
  point: Vec3;
  normal: Vec3;
  distance: number;
}

/** Möller–Trumbore raycast against all sculpt meshes in the model. */
export function raycastModel(
  model: MiniCadModel,
  offsets: SculptOffsets,
  origin: Vec3,
  direction: Vec3,
  level = 0,
): RayHit | null {
  let best: RayHit | null = null;
  for (const part of model.parts) {
    const mesh = sculptMesh(part.shape, level);
    const world = partWorldVertices(part, offsets[part.id], level);
    for (const face of mesh.faces) {
      for (let t = 1; t + 1 < face.length; t++) {
        const a = world[face[0]], b = world[face[t]], c = world[face[t + 1]];
        const e1: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const e2: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const p: Vec3 = [
          direction[1] * e2[2] - direction[2] * e2[1],
          direction[2] * e2[0] - direction[0] * e2[2],
          direction[0] * e2[1] - direction[1] * e2[0],
        ];
        const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
        if (Math.abs(det) < 1e-9) continue;
        const inv = 1 / det;
        const tv: Vec3 = [origin[0] - a[0], origin[1] - a[1], origin[2] - a[2]];
        const u = (tv[0] * p[0] + tv[1] * p[1] + tv[2] * p[2]) * inv;
        if (u < -0.001 || u > 1.001) continue;
        const q: Vec3 = [
          tv[1] * e1[2] - tv[2] * e1[1],
          tv[2] * e1[0] - tv[0] * e1[2],
          tv[0] * e1[1] - tv[1] * e1[0],
        ];
        const v = (direction[0] * q[0] + direction[1] * q[1] + direction[2] * q[2]) * inv;
        if (v < -0.001 || u + v > 1.001) continue;
        const dist = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
        if (dist <= 0 || (best && dist >= best.distance)) continue;
        const n: Vec3 = [
          e1[1] * e2[2] - e1[2] * e2[1],
          e1[2] * e2[0] - e1[0] * e2[2],
          e1[0] * e2[1] - e1[1] * e2[0],
        ];
        const len = Math.hypot(n[0], n[1], n[2]) || 1;
        let normal: Vec3 = [n[0] / len, n[1] / len, n[2] / len];
        // Face the camera for sculpt direction sanity.
        if (normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2] > 0) {
          normal = [-normal[0], -normal[1], -normal[2]];
        }
        best = {
          partId: part.id,
          point: [
            origin[0] + direction[0] * dist,
            origin[1] + direction[1] * dist,
            origin[2] + direction[2] * dist,
          ],
          normal,
          distance: dist,
        };
      }
    }
  }
  return best;
}

/**
 * Screen point -> world ray, matching minicad.ts camera
 * (rotate [pitch, yaw, 0], scale = min(w,h)*0.34*zoom).
 * Orthographic-ish ray from far plane; good for picking/sculpt.
 */
export function screenRay(
  camera: { yaw: number; pitch: number; zoom: number; panX: number; panY: number },
  x: number, y: number, width: number, height: number,
): { origin: Vec3; direction: Vec3 } {
  const scale = Math.min(width, height) * 0.34 * camera.zoom;
  const camX = (x - width / 2 - camera.panX) / scale;
  const camY = -(y - height / 2 - camera.panY) / scale;
  const originCam: Vec3 = [camX, camY, 12];
  const dirCam: Vec3 = [0, 0, -1];
  const inv = (v: Vec3) => inverseRotateVec(v, [camera.pitch, camera.yaw, 0]);
  return { origin: inv(originCam), direction: inv(dirCam) };
}

/** Pure WebGL availability decision (testable without a canvas). */
export function webglAvailable(env: {
  hasCanvas: boolean;
  context: unknown;
}): boolean {
  return Boolean(env.hasCanvas && env.context);
}

export interface WebglInfo {
  gl: WebGLRenderingContext;
  tier: 'webgl2' | 'webgl1';
  /** Unmasked renderer when the browser exposes it, else ''. */
  renderer: string;
  /** True for SwiftShader/llvmpipe-style software rasterizers. */
  software: boolean;
}

/** Pure software-rasterizer check on a renderer string. */
export function isSoftwareRenderer(renderer: string): boolean {
  return /swiftshader|llvmpipe|software|basic render/i.test(renderer);
}

/**
 * iGPU-first WebGL: no WebGPU dependency (Afraz's browser lacks it).
 * powerPreference 'low-power' asks dual-GPU laptops for the
 * integrated GPU; single-GPU/iGPU-only machines are unaffected.
 * desynchronized hints low-latency presentation where supported.
 */
export function detectWebglInfo(canvas: HTMLCanvasElement | null): WebglInfo | null {
  if (!canvas) return null;
  const attrs: WebGLContextAttributes = {
    antialias: true, alpha: true, depth: true, stencil: false,
    powerPreference: 'low-power', desynchronized: true,
    failIfMajorPerformanceCaveat: false, preserveDrawingBuffer: false,
  };
  try {
    const gl2 = canvas.getContext('webgl2', attrs);
    const gl = (gl2 || canvas.getContext('webgl', attrs)) as WebGLRenderingContext | null;
    if (!webglAvailable({ hasCanvas: true, context: gl }) || !gl) return null;
    let renderer = '';
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(gl.getParameter(
        ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    } catch { /* masked renderer is fine */ }
    return { gl, tier: gl2 ? 'webgl2' : 'webgl1', renderer,
      software: isSoftwareRenderer(renderer) };
  } catch {
    return null;
  }
}

export function detectWebgl(canvas: HTMLCanvasElement | null): WebGLRenderingContext | null {
  return detectWebglInfo(canvas)?.gl ?? null;
}

/** Sanitize persisted sculpt offsets (caps + finite numbers). */
export function sanitizeSculptOffsets(raw: unknown, model: MiniCadModel, level = 0): SculptOffsets {
  if (!raw || typeof raw !== 'object') return {};
  const out: SculptOffsets = {};
  for (const part of model.parts) {
    const arr = (raw as Record<string, unknown>)[part.id];
    if (!Array.isArray(arr)) continue;
    const max = sculptMesh(part.shape, level).vertices.length * 3;
    const clean = arr.slice(0, max).map((v) =>
      typeof v === 'number' && Number.isFinite(v) ? clamp(v, -1.2, 1.2) : 0);
    if (clean.some((v) => v !== 0)) out[part.id] = clean;
  }
  return out;
}

/** Relax every vertex offset toward neighbor average (smooth-all). */
export function smoothAllOffsets(
  part: MiniCadPart, offsets: number[] | undefined, iterations = 2, level = 0,
): number[] {
  const mesh = sculptMesh(part.shape, level);
  let current = new Array(mesh.vertices.length * 3).fill(0);
  if (offsets) {
    for (let i = 0; i < Math.min(offsets.length, current.length); i++) {
      current[i] = offsets[i] || 0;
    }
  }
  for (let iter = 0; iter < iterations; iter++) {
    const snapshot = [...current];
    for (let i = 0; i < mesh.vertices.length; i++) {
      const nb = mesh.neighbors[i];
      if (!nb.length) continue;
      for (let k = 0; k < 3; k++) {
        const avg = nb.reduce((sum, j) => sum + snapshot[j * 3 + k], 0) / nb.length;
        current[i * 3 + k] += (avg - snapshot[i * 3 + k]) * 0.45;
      }
    }
  }
  return current;
}

export type WebglTier = 'webgl2' | 'webgl1' | 'canvas';
/** Pure renderer-tier decision: WebGL2 > WebGL1 > canvas fallback. */
export function webglTier(env: { webgl2: unknown; webgl1: unknown }): WebglTier {
  if (env.webgl2) return 'webgl2';
  if (env.webgl1) return 'webgl1';
  return 'canvas';
}
