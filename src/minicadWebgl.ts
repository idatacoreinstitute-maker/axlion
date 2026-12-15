// MiniCAD WebGL renderer — ultra-realistic but light (Afraz
// 2026-12-13). Hand-rolled WebGL2-preferred/WebGL1 (GLSL1 shaders
// run on both), no deps, no texture downloads: PBR-ish GGX spec,
// fresnel rim, hemisphere + key/fill/rim lights, procedural noise
// bump, wrap-lighting subsurface fake for biology, clearcoat lobe,
// environment gradient, ACES tone mapping + gamma, contact ground
// shadow, matcap-style materials, adaptive quality (Auto/Ultra/
// Lite), repeated parts batched into single typed-array draw calls.
// Canvas painter in minicad.ts is the last fallback.

import type { MiniCadCamera, MiniCadModel, Vec3 } from './minicad.ts';
import {
  computeNormals,
  partWorldVertices,
  rotateVec,
  sculptMesh,
  type SculptOffsets,
} from './minicadMesh.ts';

const VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
attribute float aAlpha;
attribute float aSpec;
uniform mat4 uMvp;
varying vec3 vNormal;
varying vec3 vColor;
varying float vAlpha;
varying float vSpec;
varying vec3 vWorld;
void main() {
  vNormal = aNormal;
  vColor = aColor;
  vAlpha = aAlpha;
  vSpec = aSpec;
  vWorld = aPos;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const FRAG = `
precision mediump float;
varying vec3 vNormal;
varying vec3 vColor;
varying float vAlpha;
varying float vSpec;
varying vec3 vWorld;
uniform vec3 uLightDir;
uniform vec3 uCamPos;
uniform float uSpecPower;
uniform float uSpecStrength;
uniform float uFresnel;
uniform float uAlphaScale;
uniform float uDetail;
uniform float uWrap;
float hash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}
float noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
        mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
        mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
    f.z);
}
float ggx(vec3 n, vec3 h, float roughness) {
  float a = roughness * roughness;
  float ndh = max(dot(n, h), 0.0);
  float d = ndh * ndh * (a - 1.0) + 1.0;
  return a / (3.14159 * d * d);
}
void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  if (uDetail > 0.001) {
    float e = 0.08;
    vec3 p = vWorld * 9.0;
    float n0 = noise(p);
    vec3 grad = vec3(
      noise(p + vec3(e,0,0)) - n0,
      noise(p + vec3(0,e,0)) - n0,
      noise(p + vec3(0,0,e)) - n0);
    n = normalize(n - grad * uDetail);
  }
  vec3 viewDir = normalize(uCamPos - vWorld);
  vec3 keyDir = uLightDir;
  vec3 fillDir = normalize(vec3(0.65, 0.25, 0.45));
  vec3 rimDir = normalize(vec3(-0.2, 0.55, -0.85));
  float wrap = uWrap;
  float diffKey = pow(clamp((dot(n, keyDir) + wrap) / (1.0 + wrap), 0.0, 1.0), 1.4);
  float diffFill = max(dot(n, fillDir), 0.0) * 0.32;
  float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0) * max(dot(n, rimDir), 0.0);
  vec3 hemi = mix(vec3(0.32, 0.36, 0.34), vec3(0.62, 0.7, 0.82), n.y * 0.5 + 0.5);
  float roughness = clamp(24.0 / max(uSpecPower, 1.0), 0.08, 0.95);
  vec3 halfDir = normalize(keyDir + viewDir);
  float spec = ggx(n, halfDir, roughness) * uSpecStrength * (0.35 + vSpec);
  float coat = pow(max(dot(n, halfDir), 0.0), 180.0) * vSpec * 0.9;
  float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 4.0) * uFresnel;
  vec3 env = mix(vec3(0.45, 0.52, 0.48), vec3(0.78, 0.86, 0.95),
    reflect(-viewDir, n).y * 0.5 + 0.5);
  vec3 col = vColor * (hemi * 0.55 + diffKey * 0.85 + diffFill)
    + spec + coat
    + fresnel * env
    + rim * vec3(0.55, 0.68, 0.9) * 0.55
    + vColor * wrap * 0.18 * pow(max(dot(viewDir, -keyDir), 0.0), 2.0);
  col = clamp(col * (2.51 * col + 0.03) / (col * (2.43 * col + 0.59) + 0.14), 0.0, 1.0);
  col = pow(col, vec3(0.4545));
  gl_FragColor = vec4(col, vAlpha * uAlphaScale);
}`;

const LINE_VERT = `
attribute vec3 aPos;
uniform mat4 uMvp;
void main() { gl_Position = uMvp * vec4(aPos, 1.0); }`;
const LINE_FRAG = `
precision mediump float;
uniform vec4 uColor;
void main() { gl_FragColor = uColor; }`;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || 'shader compile failed');
  }
  return shader;
}
function program(gl: WebGLRenderingContext, vert: string, frag: string): WebGLProgram {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, vert));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || 'program link failed');
  }
  return prog;
}

const hexRgb = (hex: string): Vec3 => {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => Math.pow(c / 255, 2.2);
  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
};

export type MiniCadMaterial = 'clay' | 'glossy' | 'metal' | 'translucent';
export const MINICAD_MATERIALS: MiniCadMaterial[] =
  ['clay', 'glossy', 'metal', 'translucent'];
const MATERIAL_PARAMS: Record<MiniCadMaterial, {
  specPower: number; specStrength: number; fresnel: number;
  alphaScale: number; wrap: number; detail: number;
}> = {
  clay: { specPower: 18, specStrength: 0.08, fresnel: 0.12, alphaScale: 1, wrap: 0.45, detail: 0.55 },
  glossy: { specPower: 64, specStrength: 0.55, fresnel: 0.35, alphaScale: 1, wrap: 0.12, detail: 0.18 },
  metal: { specPower: 96, specStrength: 0.9, fresnel: 0.6, alphaScale: 1, wrap: 0, detail: 0.3 },
  translucent: { specPower: 42, specStrength: 0.3, fresnel: 0.5, alphaScale: 0.62, wrap: 0.85, detail: 0.4 },
};

export type MiniCadQuality = 'auto' | 'ultra' | 'lite';
export interface QualitySettings {
  dprCap: number;
  detailScale: number;
  shadow: boolean;
  maxFaces: number;
  levelCap: number;
}
/** Adaptive quality: Auto scales by measured fps + device class. */
export function qualitySettings(
  quality: MiniCadQuality, fps: number, isMobile: boolean,
): QualitySettings {
  if (quality === 'lite') {
    return { dprCap: 1.25, detailScale: 0.35, shadow: false, maxFaces: 60_000, levelCap: 0 };
  }
  if (quality === 'ultra') {
    return {
      dprCap: isMobile ? 2 : 2.5, detailScale: 1, shadow: true,
      maxFaces: isMobile ? 90_000 : 220_000, levelCap: 2,
    };
  }
  if (fps > 0 && fps < 28) {
    return { dprCap: 1.25, detailScale: 0.4, shadow: false, maxFaces: 60_000, levelCap: 0 };
  }
  if (fps > 0 && fps < 45) {
    return { dprCap: 1.6, detailScale: 0.7, shadow: true, maxFaces: 110_000, levelCap: 1 };
  }
  return {
    dprCap: isMobile ? 2 : 2.5, detailScale: 1, shadow: true,
    maxFaces: isMobile ? 90_000 : 200_000, levelCap: 2,
  };
}

/** Repeated-shape part groups (batched into single draw calls). */
export function repeatedPartGroups(model: MiniCadModel): Record<string, number> {
  const groups: Record<string, number> = {};
  for (const part of model.parts) {
    groups[part.shape] = (groups[part.shape] ?? 0) + 1;
  }
  return groups;
}

/** Per-part specular boost: wet heart, glossy DNA, membranes. */
export function partSpecBoost(label: string): number {
  const l = label.toLowerCase();
  if (/heart|ventricle|atrium|aorta|membrane|envelope/.test(l)) return 1;
  if (/adenine|thymine|guanine|cytosine|backbone|spike/.test(l)) return 0.85;
  if (/brain|hemisphere|gyri|cerebellum/.test(l)) return 0.45;
  if (/nucleus|mitochondr|chloroplast|vacuole/.test(l)) return 0.6;
  return 0.3;
}

/** Column-major MVP matching minicad.ts camera + perspective. */
export function mvpMatrix(
  camera: MiniCadCamera, width: number, height: number,
): { mvp: Float32Array; camPos: Vec3 } {
  const basis: Vec3[] = [
    rotateVec([1, 0, 0], [camera.pitch, camera.yaw, 0]),
    rotateVec([0, 1, 0], [camera.pitch, camera.yaw, 0]),
    rotateVec([0, 0, 1], [camera.pitch, camera.yaw, 0]),
  ];
  const scale = Math.min(width, height) * 0.34 * camera.zoom;
  const sx = (2 * scale) / width;
  const sy = (2 * scale) / height;
  const panX = (2 * camera.panX) / width;
  const panY = (-2 * camera.panY) / height;
  const m = new Float32Array(16);
  for (let col = 0; col < 3; col++) {
    const camX = basis[col][0], camY = basis[col][1], camZ = basis[col][2];
    m[col * 4 + 0] = sx * camX - (panX * camZ) / 14;
    m[col * 4 + 1] = sy * camY - (panY * camZ) / 14;
    m[col * 4 + 2] = camZ * 0.08;
    m[col * 4 + 3] = -camZ / 14;
  }
  m[12] = panX;
  m[13] = panY;
  m[14] = 0;
  m[15] = 1;
  const camPos = rotateVec(
    rotateVec([0, 0, 12], [0, -camera.yaw, 0]), [-camera.pitch, 0, 0],
  );
  return { mvp: m, camPos };
}

/** Interleaved triangles (pos3 normal3 color3 alpha1 spec1),
 * shared by WebGL and WebGPU renderers so both draw the same mesh. */
export function buildMiniCadTriangles(
  model: MiniCadModel,
  offsets: SculptOffsets,
  level: number,
  selectedId: string | null,
): { opaque: Float32Array; transparent: Float32Array } {
  const opaque: number[] = [];
  const transparent: number[] = [];
  for (const part of model.parts) {
    const mesh = sculptMesh(part.shape, level);
    const world = partWorldVertices(part, offsets[part.id], level);
    const normals = computeNormals(world, mesh.faces);
    const rgb = hexRgb(part.color);
    const target = part.opacity < 0.98 ? transparent : opaque;
    const boost = part.id === selectedId ? 1.18 : 1;
    const specBoost = partSpecBoost(part.label);
    for (const face of mesh.faces) {
      for (let t = 1; t + 1 < face.length; t++) {
        for (const idx of [face[0], face[t], face[t + 1]]) {
          target.push(
            world[idx][0], world[idx][1], world[idx][2],
            normals[idx][0], normals[idx][1], normals[idx][2],
            Math.min(1, rgb[0] * boost),
            Math.min(1, rgb[1] * boost),
            Math.min(1, rgb[2] * boost),
            part.opacity, specBoost,
          );
        }
      }
    }
  }
  return {
    opaque: new Float32Array(opaque),
    transparent: new Float32Array(transparent),
  };
}

export class MiniCadWebgl {
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private lineProg: WebGLProgram;
  private buffer: WebGLBuffer;

  constructor(gl: WebGLRenderingContext) {
    this.gl = gl;
    this.prog = program(gl, VERT, FRAG);
    this.lineProg = program(gl, LINE_VERT, LINE_FRAG);
    this.buffer = gl.createBuffer()!;
  }

  render(
    model: MiniCadModel,
    offsets: SculptOffsets,
    camera: MiniCadCamera,
    width: number,
    height: number,
    opts: {
      wireframe: boolean; wireframeOverlay?: boolean; showGrid: boolean;
      selectedId: string | null; material?: MiniCadMaterial; level?: number;
      quality?: QualitySettings;
    },
  ): void {
    const gl = this.gl;
    const level = opts.level ?? 0;
    const dpr = Math.min(opts.quality?.dprCap ?? 2, window.devicePixelRatio || 1);
    const canvas = gl.canvas as HTMLCanvasElement;
    if (canvas.width !== Math.round(width * dpr)
      || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); // CSS environment gradient shows through
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);

    const { mvp, camPos } = mvpMatrix(camera, width, height);
    if (opts.showGrid) this.drawGrid(mvp);
    if (opts.quality?.shadow !== false) {
      this.drawGroundShadow(model, offsets, level, mvp);
    }

    const { opaque, transparent } = buildMiniCadTriangles(
      model, offsets, level, opts.selectedId,
    );

    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.prog, 'uMvp'), false, mvp);
    const light: Vec3 = [-0.45, 0.8, 0.65];
    const ll = Math.hypot(light[0], light[1], light[2]) || 1;
    gl.uniform3f(gl.getUniformLocation(this.prog, 'uLightDir'),
      light[0] / ll, light[1] / ll, light[2] / ll);
    gl.uniform3f(gl.getUniformLocation(this.prog, 'uCamPos'),
      camPos[0], camPos[1], camPos[2]);
    const mat = MATERIAL_PARAMS[opts.material ?? 'glossy'];
    gl.uniform1f(gl.getUniformLocation(this.prog, 'uSpecPower'), mat.specPower);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'uSpecStrength'), mat.specStrength);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'uFresnel'), mat.fresnel);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'uAlphaScale'), mat.alphaScale);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'uDetail'),
      mat.detail * (opts.quality?.detailScale ?? 1));
    gl.uniform1f(gl.getUniformLocation(this.prog, 'uWrap'), mat.wrap);

    const draw = (data: Float32Array) => {
      if (!data.length) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      const stride = 11 * 4;
      const bind = (name: string, size: number, offset: number) => {
        const loc = gl.getAttribLocation(this.prog, name);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
      };
      bind('aPos', 3, 0);
      bind('aNormal', 3, 12);
      bind('aColor', 3, 24);
      bind('aAlpha', 1, 36);
      bind('aSpec', 1, 40);
      gl.drawArrays(opts.wireframe ? gl.LINES : gl.TRIANGLES, 0, data.length / 11);
    };
    draw(opaque);
    gl.depthMask(false);
    draw(transparent);
    gl.depthMask(true);

    if (opts.wireframeOverlay && !opts.wireframe) {
      const lineData: number[] = [];
      for (const part of model.parts) {
        const mesh = sculptMesh(part.shape, level);
        const world = partWorldVertices(part, offsets[part.id], level);
        for (const face of mesh.faces) {
          for (let i = 0; i < face.length; i++) {
            for (const idx of [face[i], face[(i + 1) % face.length]]) {
              lineData.push(world[idx][0], world[idx][1], world[idx][2]);
            }
          }
        }
      }
      this.drawLines(lineData, mvp, [0.16, 0.24, 0.34, 0.28]);
    }
  }

  private drawLines(pts: number[], mvp: Float32Array, color: number[]): void {
    const gl = this.gl;
    if (!pts.length) return;
    gl.useProgram(this.lineProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.lineProg, 'uMvp'), false, mvp);
    gl.uniform4f(gl.getUniformLocation(this.lineProg, 'uColor'),
      color[0], color[1], color[2], color[3]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.DYNAMIC_DRAW);
    const loc = gl.getAttribLocation(this.lineProg, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    gl.depthMask(false);
    gl.drawArrays(gl.LINES, 0, pts.length / 3);
    gl.depthMask(true);
  }

  /** Soft contact shadow: parts projected flat onto the floor. */
  private drawGroundShadow(
    model: MiniCadModel, offsets: SculptOffsets, level: number, mvp: Float32Array,
  ): void {
    const gl = this.gl;
    const pts: number[] = [];
    for (const part of model.parts) {
      const mesh = sculptMesh(part.shape, level);
      const world = partWorldVertices(part, offsets[part.id], level);
      for (const face of mesh.faces) {
        for (let t = 1; t + 1 < face.length; t++) {
          for (const idx of [face[0], face[t], face[t + 1]]) {
            pts.push(world[idx][0] + 0.18, -1.68, world[idx][2] + 0.1);
          }
        }
      }
    }
    if (!pts.length) return;
    gl.useProgram(this.lineProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.lineProg, 'uMvp'), false, mvp);
    gl.uniform4f(gl.getUniformLocation(this.lineProg, 'uColor'), 0.1, 0.16, 0.22, 0.16);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.DYNAMIC_DRAW);
    const loc = gl.getAttribLocation(this.lineProg, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, pts.length / 3);
    gl.depthMask(true);
  }

  private drawGrid(mvp: Float32Array): void {
    const pts: number[] = [];
    for (let i = -3; i <= 3; i++) {
      pts.push(i, -1.7, -3, i, -1.7, 3, -3, -1.7, i, 3, -1.7, i);
    }
    this.drawLines(pts, mvp, [0.35, 0.47, 0.59, 0.35]);
  }
}
