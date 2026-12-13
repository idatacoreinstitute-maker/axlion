// MiniCAD WebGL renderer (Afraz 2026-12-13: "AR and XR is 3D
// WebGl"). Hand-rolled WebGL1 (works everywhere WebGL exists,
// incl. iPhone Safari) — no deps. Smooth normals, lambert +
// specular, depth test, transparent parts sorted last, grid floor,
// selected-part highlight. Camera matches minicad.ts projection
// (rotate [pitch, yaw, 0]) so labels/picking line up.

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
uniform mat4 uMvp;
uniform mat3 uNormalMat;
varying vec3 vNormal;
varying vec3 vColor;
varying float vAlpha;
varying vec3 vWorld;
void main() {
  vNormal = normalize(uNormalMat * aNormal);
  vColor = aColor;
  vAlpha = aAlpha;
  vWorld = aPos;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const FRAG = `
precision mediump float;
varying vec3 vNormal;
varying vec3 vColor;
varying float vAlpha;
varying vec3 vWorld;
uniform vec3 uLightDir;
uniform vec3 uCamPos;
void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  float diff = max(dot(n, uLightDir), 0.0);
  vec3 viewDir = normalize(uCamPos - vWorld);
  vec3 halfDir = normalize(uLightDir + viewDir);
  float spec = pow(max(dot(n, halfDir), 0.0), 42.0) * 0.35;
  vec3 col = vColor * (0.42 + 0.68 * diff) + spec;
  gl_FragColor = vec4(col, vAlpha);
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
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** Column-major MVP matching minicad.ts camera + perspective. */
export function mvpMatrix(
  camera: MiniCadCamera, width: number, height: number,
): { mvp: Float32Array; normalMat: Float32Array; camPos: Vec3 } {
  // World -> camera rotation R = Rx(pitch) then Ry(yaw) applied as
  // rotateVec(p, [pitch, yaw, 0]) = Rz(0)Ry(yaw)Rx(pitch) p.
  const basis: Vec3[] = [
    rotateVec([1, 0, 0], [camera.pitch, camera.yaw, 0]),
    rotateVec([0, 1, 0], [camera.pitch, camera.yaw, 0]),
    rotateVec([0, 0, 1], [camera.pitch, camera.yaw, 0]),
  ];
  // Rows of R are images of basis? rotateVec is linear: R columns
  // are basis images. Build column-major.
  const scale = Math.min(width, height) * 0.34 * camera.zoom;
  const sx = (2 * scale) / width;
  const sy = (2 * scale) / height;
  const panX = (2 * camera.panX) / width;
  const panY = (-2 * camera.panY) / height;
  // Perspective-ish: clip z from cam z, w = 1 - camZ/14 (matches
  // canvas persp 7/(7-z) closely enough for depth + feel).
  const m = new Float32Array(16);
  // clipX = sx * camX + panX * w ; clipY = sy * camY + panY * w
  // cam = R * world ; w = 1 - camZ/14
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
  // Normals/light/camera all world-space for shading.
  const normalMat = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  // Camera world position: inverse rotation of [0,0,12].
  const camPos = rotateVec(
    rotateVec([0, 0, 12], [0, -camera.yaw, 0]), [-camera.pitch, 0, 0],
  );
  return { mvp: m, normalMat, camPos };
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
    opts: { wireframe: boolean; showGrid: boolean; selectedId: string | null },
  ): void {
    const gl = this.gl;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const canvas = gl.canvas as HTMLCanvasElement;
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.94, 0.97, 0.98, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);

    const { mvp, normalMat, camPos } = mvpMatrix(camera, width, height);

    if (opts.showGrid) this.drawGrid(mvp);

    // Build interleaved triangles: pos3 normal3 color3 alpha1.
    const opaque: number[] = [];
    const transparent: number[] = [];
    for (const part of model.parts) {
      const mesh = sculptMesh(part.shape);
      const world = partWorldVertices(part, offsets[part.id]);
      const normals = computeNormals(world, mesh.faces);
      const rgb = hexRgb(part.color);
      const target = part.opacity < 0.98 ? transparent : opaque;
      const boost = part.id === opts.selectedId ? 1.18 : 1;
      for (const face of mesh.faces) {
        for (let t = 1; t + 1 < face.length; t++) {
          for (const idx of [face[0], face[t], face[t + 1]]) {
            target.push(
              world[idx][0], world[idx][1], world[idx][2],
              normals[idx][0], normals[idx][1], normals[idx][2],
              Math.min(1, rgb[0] * boost), Math.min(1, rgb[1] * boost), Math.min(1, rgb[2] * boost),
              part.opacity,
            );
          }
        }
      }
    }

    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.prog, 'uMvp'), false, mvp);
    gl.uniformMatrix3fv(gl.getUniformLocation(this.prog, 'uNormalMat'), false, normalMat);
    const light: Vec3 = [-0.45, 0.8, 0.65];
    const ll = Math.hypot(light[0], light[1], light[2]) || 1;
    gl.uniform3f(gl.getUniformLocation(this.prog, 'uLightDir'),
      light[0] / ll, light[1] / ll, light[2] / ll);
    gl.uniform3f(gl.getUniformLocation(this.prog, 'uCamPos'), camPos[0], camPos[1], camPos[2]);

    const draw = (data: number[]) => {
      if (!data.length) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
      const stride = 10 * 4;
      const bind = (name: string, size: number, offset: number) => {
        const loc = gl.getAttribLocation(this.prog, name);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
      };
      bind('aPos', 3, 0);
      bind('aNormal', 3, 12);
      bind('aColor', 3, 24);
      bind('aAlpha', 1, 36);
      gl.drawArrays(opts.wireframe ? gl.LINES : gl.TRIANGLES, 0, data.length / 10);
    };
    draw(opaque);
    gl.depthMask(false);
    draw(transparent);
    gl.depthMask(true);
  }

  private drawGrid(mvp: Float32Array): void {
    const gl = this.gl;
    const pts: number[] = [];
    for (let i = -3; i <= 3; i++) {
      pts.push(i, -1.7, -3, i, -1.7, 3, -3, -1.7, i, 3, -1.7, i);
    }
    gl.useProgram(this.lineProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.lineProg, 'uMvp'), false, mvp);
    gl.uniform4f(gl.getUniformLocation(this.lineProg, 'uColor'), 0.35, 0.47, 0.59, 0.35);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.DYNAMIC_DRAW);
    const loc = gl.getAttribLocation(this.lineProg, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, pts.length / 3);
  }
}
