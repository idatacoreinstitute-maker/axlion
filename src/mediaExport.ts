// MP4 / animated WebP export helpers shared by Animatus and Grolo.
//
// Animatus MP4 and WebM go through canvas.captureStream + MediaRecorder
// (browser support varies — MP4 recording is Safari/newer-Chrome only,
// so callers must show the exact unsupported error, never fake a file).
// Animated WebP has no browser encoder API, so frames are encoded as
// still WebP images (canvas.toBlob) and muxed into an animated WebP
// container here in pure JS: RIFF/WEBP + VP8X + ANIM + one ANMF chunk
// per frame wrapping the still frame's VP8/VP8L bitstream. No deps,
// nothing leaves the device, no secrets involved.

export const WEBP_MAX_FRAMES = 240;
export const WEBP_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
export const GROLO_WEBP_FPS = 8;
export const GROLO_WEBP_MAX_FRAMES = 160;
export const GROLO_WEBP_MAX_WIDTH = 640;

export interface WebpFrameInput {
  /** Complete still-WebP file bytes (e.g. from canvas.toBlob). */
  stillWebp: Uint8Array;
  durationMs: number;
}

export interface MuxAnimatedWebpOptions {
  width: number;
  height: number;
  frames: WebpFrameInput[];
  /** 0 = loop forever (default). */
  loopCount?: number;
  /** Background as [r, g, b, a], shown between disposed frames. */
  background?: [number, number, number, number];
}

// ---------- Pure helpers (unit-tested) ----------

/** Filesystem-safe export filename from a title/prompt. */
export function exportFileName(title: string, extension: string): string {
  const slug = title
    .replace(/[^\w-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 60)
    .replace(/-$/, '');
  return `${slug || 'axlion-export'}.${extension.replace(/^\./, '')}`;
}

/**
 * First MediaRecorder mime type the browser accepts, or null.
 * `isTypeSupported` is injected so this stays pure/testable.
 */
export function pickRecorderMimeType(
  candidates: string[],
  isTypeSupported: (mimeType: string) => boolean,
): string | null {
  for (const candidate of candidates) {
    try {
      if (isTypeSupported(candidate)) return candidate;
    } catch {
      // Some browsers throw on unknown codecs; treat as unsupported.
    }
  }
  return null;
}

export const MP4_RECORDER_CANDIDATES = [
  'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
  'video/mp4;codecs=avc1',
  'video/mp4',
];
export const WEBM_RECORDER_CANDIDATES = ['video/webm'];

export interface WebpSamplePlan {
  frameCount: number;
  /** Timestamp (seconds) to sample each frame at. */
  timestamps: number[];
  /** Per-frame display duration in the animated WebP. */
  durationMs: number;
  fps: number;
}

/**
 * Sampling plan for turning a finished Grolo clip into animated WebP:
 * fixed fps, hard frame cap, so a 20s clip stays a sane file size.
 */
export function planWebpSampling(
  durationSeconds: number,
  fps: number = GROLO_WEBP_FPS,
  maxFrames: number = GROLO_WEBP_MAX_FRAMES,
): WebpSamplePlan {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error('WebP export needs a clip with a known duration.');
  }
  const wantedFps = Math.max(1, Math.min(12, fps));
  const frameCount = Math.max(
    1,
    Math.min(maxFrames, Math.round(durationSeconds * wantedFps)),
  );
  const effectiveFps = frameCount / durationSeconds;
  const durationMs = Math.max(1, Math.round(1000 / effectiveFps));
  const timestamps = Array.from(
    { length: frameCount },
    (_, i) => Math.min(durationSeconds - 0.001, i / effectiveFps),
  );
  return { frameCount, timestamps, durationMs, fps: effectiveFps };
}

/** Scale down to a max width, preserving aspect; never upscale. */
export function scaledDimensions(
  width: number,
  height: number,
  maxWidth: number,
): { width: number; height: number } {
  if (width <= maxWidth) return { width, height };
  const scale = maxWidth / width;
  return {
    width: maxWidth,
    height: Math.max(1, Math.round(height * scale)),
  };
}

// ---------- Animated WebP muxer (pure JS) ----------

interface WebpChunk {
  fourcc: string;
  data: Uint8Array;
}

function readFourcc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3],
  );
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

/** Parse the top-level chunks of a WebP file; throws exact errors. */
export function parseWebpChunks(bytes: Uint8Array): WebpChunk[] {
  if (bytes.length < 12 || readFourcc(bytes, 0) !== 'RIFF' || readFourcc(bytes, 8) !== 'WEBP') {
    throw new Error('Not a WebP file (missing RIFF/WEBP header).');
  }
  const chunks: WebpChunk[] = [];
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourcc = readFourcc(bytes, offset);
    const size = readU32LE(bytes, offset + 4);
    const start = offset + 8;
    if (start + size > bytes.length) {
      throw new Error(`Corrupt WebP: ${fourcc} chunk runs past end of file.`);
    }
    chunks.push({ fourcc, data: bytes.slice(start, start + size) });
    offset = start + size + (size % 2); // chunks are word-aligned
  }
  return chunks;
}

/**
 * Extract the frame bitstream chunks (optional ALPH + VP8/VP8L) from a
 * still WebP, dropping container/metadata chunks (VP8X, ICCP, EXIF…).
 */
export function extractWebpFrameBitstream(stillWebp: Uint8Array): {
  chunks: WebpChunk[];
  hasAlpha: boolean;
} {
  const chunks = parseWebpChunks(stillWebp);
  if (chunks.some((c) => c.fourcc === 'ANIM' || c.fourcc === 'ANMF')) {
    throw new Error('Frame source is already an animated WebP, not a still frame.');
  }
  const bitstream = chunks.filter(
    (c) => c.fourcc === 'ALPH' || c.fourcc === 'VP8 ' || c.fourcc === 'VP8L',
  );
  const imageChunks = bitstream.filter((c) => c.fourcc !== 'ALPH');
  if (imageChunks.length !== 1) {
    throw new Error('Still WebP frame has no VP8/VP8L image chunk to mux.');
  }
  return {
    chunks: bitstream,
    hasAlpha: bitstream.some((c) => c.fourcc === 'ALPH' || c.fourcc === 'VP8L'),
  };
}

class ByteWriter {
  private parts: Uint8Array[] = [];
  length = 0;

  raw(bytes: Uint8Array): this {
    this.parts.push(bytes);
    this.length += bytes.length;
    return this;
  }

  fourcc(text: string): this {
    return this.raw(Uint8Array.from(text, (c) => c.charCodeAt(0)));
  }

  u8(value: number): this {
    return this.raw(Uint8Array.of(value & 0xff));
  }

  u16LE(value: number): this {
    return this.raw(Uint8Array.of(value & 0xff, (value >> 8) & 0xff));
  }

  u24LE(value: number): this {
    return this.raw(
      Uint8Array.of(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff),
    );
  }

  u32LE(value: number): this {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, value >>> 0, true);
    return this.raw(out);
  }

  /** One RIFF chunk: fourcc + size + data + pad byte when odd. */
  chunk(fourcc: string, data: Uint8Array): this {
    this.fourcc(fourcc).u32LE(data.length).raw(data);
    if (data.length % 2) this.u8(0);
    return this;
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}

/**
 * Mux still-WebP frames into one animated WebP file.
 * Every frame is full-canvas at (0,0), disposed to the background
 * after display, so frames never composite onto each other.
 */
export function muxAnimatedWebp(options: MuxAnimatedWebpOptions): Uint8Array {
  const { width, height, frames } = options;
  const loopCount = options.loopCount ?? 0;
  const [bgR, bgG, bgB, bgA] = options.background ?? [255, 255, 255, 255];
  if (
    !Number.isInteger(width) || !Number.isInteger(height) ||
    width < 1 || height < 1 || width > 16384 || height > 16384
  ) {
    throw new Error(`Animated WebP canvas ${width}x${height} is out of range (1..16384).`);
  }
  if (!frames.length) {
    throw new Error('Animated WebP export needs at least one frame.');
  }
  if (frames.length > WEBP_MAX_FRAMES) {
    throw new Error(
      `Animated WebP export is capped at ${WEBP_MAX_FRAMES} frames (got ${frames.length}) — shorten the clip or use MP4.`,
    );
  }
  if (!Number.isInteger(loopCount) || loopCount < 0 || loopCount > 65535) {
    throw new Error('Animated WebP loop count must be 0 (forever) to 65535.');
  }

  const extracted = frames.map((frame) => extractWebpFrameBitstream(frame.stillWebp));
  const hasAlpha = extracted.some((e) => e.hasAlpha);

  const body = new ByteWriter();
  // VP8X: feature flags + canvas size (stored minus one, 24-bit LE).
  const vp8x = new ByteWriter()
    .u8(0x02 | (hasAlpha ? 0x10 : 0x00)) // animation (+ alpha) flags
    .raw(new Uint8Array(3)) // reserved
    .u24LE(width - 1)
    .u24LE(height - 1)
    .bytes();
  body.chunk('VP8X', vp8x);
  // ANIM: background color in BGRA order + loop count (0 = forever).
  const anim = new ByteWriter()
    .raw(Uint8Array.of(bgB & 0xff, bgG & 0xff, bgR & 0xff, bgA & 0xff))
    .u16LE(loopCount)
    .bytes();
  body.chunk('ANIM', anim);
  // ANMF per frame: 16-byte header + the still frame's bitstream chunks.
  frames.forEach((frame, i) => {
    const durationMs = Math.max(1, Math.min(0xffffff, Math.round(frame.durationMs)));
    const header = new ByteWriter()
      .u24LE(0) // frame X / 2
      .u24LE(0) // frame Y / 2
      .u24LE(width - 1)
      .u24LE(height - 1)
      .u24LE(durationMs)
      .u8(0x01) // disposal: restore to background; alpha blending on
      .bytes();
    const frameBody = new ByteWriter().raw(header);
    for (const chunk of extracted[i].chunks) frameBody.chunk(chunk.fourcc, chunk.data);
    body.chunk('ANMF', frameBody.bytes());
  });

  const totalBytes = 12 + body.length;
  if (totalBytes > WEBP_MAX_TOTAL_BYTES) {
    throw new Error(
      `Animated WebP would be ${(totalBytes / 1024 / 1024).toFixed(1)} MB, over the ` +
        `${WEBP_MAX_TOTAL_BYTES / 1024 / 1024} MB export limit — shorten it or use MP4/WebM.`,
    );
  }
  return new ByteWriter()
    .fourcc('RIFF')
    .u32LE(4 + body.length) // everything after the size field
    .fourcc('WEBP')
    .raw(body.bytes())
    .bytes();
}

// ---------- Browser side (canvas / video / download) ----------

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Encode one canvas as still-WebP bytes; exact error if unsupported. */
export async function canvasToWebpBytes(
  canvas: HTMLCanvasElement,
  quality = 0.85,
): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    try {
      canvas.toBlob(resolve, 'image/webp', quality);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  }).catch((err: Error) => {
    // A tainted (cross-origin) canvas throws SecurityError here.
    throw new Error(
      `WebP frame encode was blocked (${err.message}). ` +
        'The clip host likely does not allow cross-origin canvas reads (CORS) — MP4 export still works.',
    );
  });
  if (!blob) {
    throw new Error('WebP frame encode failed in this browser (canvas.toBlob returned nothing).');
  }
  if (blob.type !== 'image/webp') {
    throw new Error(
      `This browser cannot encode WebP (canvas returned ${blob.type || 'an unknown type'} instead) — use MP4 or WebM.`,
    );
  }
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Download a finished Grolo clip's original MP4 as-is. Falls back to
 * opening the clip in a new tab when the host blocks cross-origin
 * fetch (the download attribute is ignored cross-origin), and says so.
 */
export async function downloadOriginalMp4(
  videoUrl: string,
  fileName: string,
): Promise<'downloaded' | 'opened'> {
  try {
    const response = await fetch(videoUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    downloadBlob(fileName, await response.blob());
    return 'downloaded';
  } catch {
    window.open(videoUrl, '_blank', 'noopener');
    return 'opened';
  }
}

function loadVideo(src: string, crossOrigin: boolean): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    if (crossOrigin) video.crossOrigin = 'anonymous';
    const timer = setTimeout(
      () => reject(new Error('Timed out loading the clip for WebP export.')),
      30_000,
    );
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      resolve(video);
    };
    video.onerror = () => {
      clearTimeout(timer);
      reject(new Error('The clip could not be loaded for WebP export (codec or network error).'));
    };
    video.src = src;
  });
}

function seekVideo(video: HTMLVideoElement, timeSeconds: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out sampling the clip at ${timeSeconds.toFixed(2)}s.`)),
      15_000,
    );
    video.onseeked = () => {
      clearTimeout(timer);
      resolve();
    };
    video.onerror = () => {
      clearTimeout(timer);
      reject(new Error('The clip errored while sampling frames for WebP export.'));
    };
    video.currentTime = timeSeconds;
  });
}

export interface VideoWebpResult {
  blob: Blob;
  frameCount: number;
  width: number;
  height: number;
  fps: number;
}

/**
 * Sample a finished Grolo clip into an animated WebP, entirely
 * client-side. Tries a CORS fetch first (same-origin blob = clean
 * canvas); otherwise loads the URL directly and surfaces the exact
 * CORS/codec error if frame reads are blocked.
 */
export async function videoToAnimatedWebpBlob(
  videoUrl: string,
  options: {
    fps?: number;
    maxWidth?: number;
    quality?: number;
    onProgress?: (frame: number, totalFrames: number) => void;
  } = {},
): Promise<VideoWebpResult> {
  let objectUrl: string | null = null;
  let src = videoUrl;
  let crossOrigin = true;
  try {
    const response = await fetch(videoUrl);
    if (response.ok) {
      objectUrl = URL.createObjectURL(await response.blob());
      src = objectUrl;
      crossOrigin = false;
    }
  } catch {
    // Host blocks CORS fetch; direct load below may still play, and
    // canvas reads will then fail with the exact CORS error.
  }
  try {
    let video: HTMLVideoElement;
    try {
      video = await loadVideo(src, crossOrigin);
    } catch (err) {
      if (!crossOrigin) throw err;
      // CORS-mode load refused; retry plain so the failure mode is the
      // honest canvas-taint error at encode time, not a load error.
      video = await loadVideo(src, false);
    }
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('WebP export needs a clip with a known duration.');
    }
    const plan = planWebpSampling(duration, options.fps ?? GROLO_WEBP_FPS);
    const { width, height } = scaledDimensions(
      video.videoWidth || GROLO_WEBP_MAX_WIDTH,
      video.videoHeight || 480,
      options.maxWidth ?? GROLO_WEBP_MAX_WIDTH,
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('WebP export could not create a canvas in this browser.');
    const frames: WebpFrameInput[] = [];
    for (let i = 0; i < plan.frameCount; i++) {
      options.onProgress?.(i + 1, plan.frameCount);
      await seekVideo(video, plan.timestamps[i]);
      ctx.drawImage(video, 0, 0, width, height);
      frames.push({
        stillWebp: await canvasToWebpBytes(canvas, options.quality ?? 0.75),
        durationMs: plan.durationMs,
      });
    }
    video.removeAttribute('src');
    video.load();
    const bytes = muxAnimatedWebp({ width, height, frames, loopCount: 0 });
    return {
      blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'image/webp' }),
      frameCount: plan.frameCount,
      width,
      height,
      fps: plan.fps,
    };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
