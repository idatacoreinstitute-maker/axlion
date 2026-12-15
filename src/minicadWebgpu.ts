// MiniCAD WebGPU renderer (Afraz 2026-12-15: "Vulkan + WebGL").
//
// Honest naming: browsers do not expose Vulkan. WebGPU is the web
// API built on Vulkan/Metal/D3D12 underneath — where the device
// supports it, this renderer uses real WebGPU (WGSL shaders, GPU
// buffers, depth texture). Where it does not, MiniCAD falls back
// to the WebGL renderer, then the canvas painter. No fake Vulkan
// claim: the UI label says which renderer actually ran.

import type { MiniCadCamera, MiniCadModel } from './minicad.ts';
import type { SculptOffsets } from './minicadMesh.ts';
import { buildMiniCadTriangles, mvpMatrix } from './minicadWebgl.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyGpu = any;

const WGSL = `
struct Uniforms { mvp: mat4x4<f32>, camPos: vec3<f32>, pad: f32 };
@group(0) @binding(0) var<uniform> u: Uniforms;
struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) color: vec3<f32>,
  @location(2) alpha: f32,
  @location(3) spec: f32,
  @location(4) world: vec3<f32>,
};
@vertex fn vs(
  @location(0) aPos: vec3<f32>,
  @location(1) aNormal: vec3<f32>,
  @location(2) aColor: vec3<f32>,
  @location(3) aAlpha: f32,
  @location(4) aSpec: f32,
) -> VsOut {
  var out: VsOut;
  var clip = u.mvp * vec4<f32>(aPos, 1.0);
  // WebGL clip z is -w..w; WebGPU clip z is 0..w.
  clip.z = clip.z * 0.5 + clip.w * 0.5;
  out.pos = clip;
  out.normal = aNormal;
  out.color = aColor;
  out.alpha = aAlpha;
  out.spec = aSpec;
  out.world = aPos;
  return out;
}
@fragment fn fs(in: VsOut) -> @location(0) vec4<f32> {
  let n = normalize(in.normal);
  let viewDir = normalize(u.camPos - in.world);
  let keyDir = normalize(vec3<f32>(-0.45, 0.8, 0.65));
  let fillDir = normalize(vec3<f32>(0.65, 0.25, 0.45));
  let rimDir = normalize(vec3<f32>(-0.2, 0.55, -0.85));
  let diffKey = pow(clamp((dot(n, keyDir) + 0.12) / 1.12, 0.0, 1.0), 1.4);
  let diffFill = max(dot(n, fillDir), 0.0) * 0.32;
  let rim = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0)
    * max(dot(n, rimDir), 0.0);
  let hemi = mix(vec3<f32>(0.32, 0.36, 0.34),
    vec3<f32>(0.62, 0.7, 0.82), n.y * 0.5 + 0.5);
  let halfDir = normalize(keyDir + viewDir);
  let spec = pow(max(dot(n, halfDir), 0.0), 64.0) * (0.2 + in.spec);
  let fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 4.0) * 0.35;
  var col = in.color * (hemi * 0.55 + diffKey * 0.85 + diffFill)
    + spec + fresnel * vec3<f32>(0.6, 0.7, 0.85)
    + rim * vec3<f32>(0.55, 0.68, 0.9) * 0.55;
  col = clamp(col * (2.51 * col + 0.03)
    / (col * (2.43 * col + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
  col = pow(col, vec3<f32>(0.4545));
  return vec4<f32>(col, in.alpha);
}
`;

/** True only when the browser really exposes WebGPU + an adapter. */
export async function webgpuAvailable(): Promise<boolean> {
  const gpu = (navigator as AnyGpu).gpu;
  if (!gpu) return false;
  try {
    return Boolean(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

export class MiniCadWebgpu {
  private device: AnyGpu;
  private context: AnyGpu;
  private pipeline: AnyGpu;
  private uniformBuffer: AnyGpu;
  private bindGroup: AnyGpu;
  private depthTexture: AnyGpu = null;
  private canvas: HTMLCanvasElement;

  private constructor(canvas: HTMLCanvasElement, device: AnyGpu, context: AnyGpu) {
    this.canvas = canvas;
    this.device = device;
    this.context = context;
    const format = (navigator as AnyGpu).gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'premultiplied' });
    const module = device.createShaderModule({ code: WGSL });
    this.uniformBuffer = device.createBuffer({
      size: 80,
      usage: 0x40 | 0x8, // UNIFORM | COPY_DST
    });
    const layout = device.createBindGroupLayout({
      entries: [{
        binding: 0,
        visibility: 0x1 | 0x2, // VERTEX | FRAGMENT
        buffer: { type: 'uniform' },
      }],
    });
    this.bindGroup = device.createBindGroup({
      layout,
      entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
    });
    this.pipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [{
          arrayStride: 44,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32x3' },
            { shaderLocation: 3, offset: 36, format: 'float32' },
            { shaderLocation: 4, offset: 40, format: 'float32' },
          ],
        }],
      },
      fragment: {
        module,
        entryPoint: 'fs',
        targets: [{
          format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          },
        }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });
  }

  /** Null when WebGPU/adapter/device/context is unavailable —
   * caller then falls back to WebGL on the same canvas. Adapter is
   * checked BEFORE taking the canvas context so fallback stays open. */
  static async create(canvas: HTMLCanvasElement): Promise<MiniCadWebgpu | null> {
    const gpu = (navigator as AnyGpu).gpu;
    if (!gpu) return null;
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      const context = canvas.getContext('webgpu' as never) as AnyGpu;
      if (!context) return null;
      return new MiniCadWebgpu(canvas, device, context);
    } catch {
      return null;
    }
  }

  render(
    model: MiniCadModel,
    offsets: SculptOffsets,
    camera: MiniCadCamera,
    width: number,
    height: number,
    opts: { selectedId: string | null; level?: number; dprCap?: number },
  ): void {
    const dpr = Math.min(opts.dprCap ?? 2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.depthTexture?.destroy?.();
      this.depthTexture = null;
    }
    if (!this.depthTexture) {
      this.depthTexture = this.device.createTexture({
        size: [w, h],
        format: 'depth24plus',
        usage: 0x10, // RENDER_ATTACHMENT
      });
    }
    const { mvp, camPos } = mvpMatrix(camera, width, height);
    const uniforms = new Float32Array(20);
    uniforms.set(mvp, 0);
    uniforms.set(camPos, 16);
    this.device.queue.writeBuffer(this.uniformBuffer, 0, uniforms);

    const { opaque, transparent } = buildMiniCadTriangles(
      model, offsets, opts.level ?? 0, opts.selectedId,
    );
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.depthTexture.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    for (const data of [opaque, transparent]) {
      if (!data.length) continue;
      const buffer = this.device.createBuffer({
        size: data.byteLength,
        usage: 0x20 | 0x8, // VERTEX | COPY_DST
      });
      this.device.queue.writeBuffer(buffer, 0, data);
      pass.setVertexBuffer(0, buffer);
      pass.draw(data.length / 11);
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }
}
