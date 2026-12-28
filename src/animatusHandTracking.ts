// Free video hand tracking -> measure a real hand -> train the
// Animatus digital hand. No EMG hardware (expensive): a normal camera
// + MediaPipe hand landmarks (21 points, runs on-device in the
// browser, free) measures what the hand model needs:
//   * pen-tip path + speed (index fingertip, or pinch point),
//   * pressure proxy (thumb-index pinch distance vs hand size),
//   * micro-vibration / tremor spectrum (detrended tip wobble,
//     Goertzel scan 4–16 Hz — physiological tremor lives ~8–12 Hz),
//   * stroke segmentation (pinch = pen down, release = pen up).
// Video never leaves the device; only numbers (profile + training
// samples) are saved locally.

export interface HandLandmark { x: number; y: number; z: number }
export interface HandTrackFrame {
  tMs: number;
  /** 21 MediaPipe hand landmarks, normalized 0..1 image coords. */
  landmarks: HandLandmark[];
  /**
   * Video width/height. Landmark x is normalized by width and y by
   * height, so raw hypot(dx, dy) distorts every distance on a
   * non-square camera (640x480, 1280x720, Osmo 16:9...). Distances
   * must scale dx by this aspect first. Defaults to 1 (square).
   */
  aspect?: number;
}

export interface HandTrackAnalysis {
  durationMs: number;
  sampleHz: number;
  frameCount: number;
  /** Stage-coordinate (1280x720) pen-tip path. */
  tipPath: { x: number; y: number; tMs: number; pressure: number; speed: number; penDown: boolean }[];
  avgSpeed: number;
  maxSpeed: number;
  avgPressure: number;
  penDownRatio: number;
  strokeCount: number;
  /** Dominant micro-vibration frequency + amplitude (stage px). */
  tremorHz: number;
  tremorAmpPx: number;
}

export interface HandProfile {
  tremorHz: number;
  tremorAmpPx: number;
  avgPressure: number;
  avgSpeed: number;
  /** Multipliers applied to the digital hand plan. */
  tremorScale: number;
  pressureScale: number;
  measuredAt: number;
}

const STAGE_W = 1280;
const STAGE_H = 720;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Goertzel power of a uniformly-resampled signal at one frequency. */
function goertzelPower(signal: number[], sampleHz: number, freq: number): number {
  const n = signal.length;
  if (n < 8) return 0;
  const k = (n * freq) / sampleHz;
  const w = (2 * Math.PI * k) / n;
  const coeff = 2 * Math.cos(w);
  let s0 = 0; let s1 = 0; let s2 = 0;
  for (let i = 0; i < n; i++) {
    s0 = signal[i] + coeff * s1 - s2;
    s2 = s1; s1 = s0;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
}

export function analyzeHandTrack(frames: HandTrackFrame[]): HandTrackAnalysis | null {
  const valid = frames.filter((f) => f.landmarks?.length >= 21);
  if (valid.length < 12) return null;
  const t0 = valid[0].tMs;
  const durationMs = Math.max(1, valid[valid.length - 1].tMs - t0);
  const sampleHz = (valid.length - 1) / (durationMs / 1000);

  const tipPath = valid.map((f, i) => {
    const tip = f.landmarks[8]; // index fingertip = pen tip
    const thumb = f.landmarks[4];
    const wrist = f.landmarks[0];
    const middleMcp = f.landmarks[9];
    const aspect = f.aspect && f.aspect > 0 ? f.aspect : 1;
    const handSize = Math.hypot((middleMcp.x - wrist.x) * aspect, middleMcp.y - wrist.y) || 0.2;
    const pinch = Math.hypot((tip.x - thumb.x) * aspect, tip.y - thumb.y) / handSize;
    // Pinched tight = pressing hard; open hand = pen up / light.
    const pressure = clamp(1.25 - pinch * 1.7, 0, 1);
    const x = tip.x * STAGE_W;
    const y = tip.y * STAGE_H;
    let speed = 0;
    if (i > 0) {
      const prev = valid[i - 1].landmarks[8];
      const dt = Math.max(1, f.tMs - valid[i - 1].tMs) / 1000;
      speed = Math.hypot(x - prev.x * STAGE_W, y - prev.y * STAGE_H) / dt;
    }
    return { x, y, tMs: f.tMs - t0, pressure, speed, penDown: pinch < 0.62 };
  });
  // Smooth speed (camera jitter inflates raw frame-to-frame speed).
  for (let i = 0; i < tipPath.length; i++) {
    const window = tipPath.slice(Math.max(0, i - 2), i + 3);
    tipPath[i].speed = window.reduce((s, p) => s + p.speed, 0) / window.length;
  }

  // Micro-vibration: residual after removing slow intentional motion
  // (moving-average detrend ~0.35 s), then scan tremor frequencies.
  const win = Math.max(3, Math.round(sampleHz * 0.35) | 1);
  const residual = tipPath.map((p, i) => {
    const lo = Math.max(0, i - Math.floor(win / 2));
    const hi = Math.min(tipPath.length, lo + win);
    const slice = tipPath.slice(lo, hi);
    const mx = slice.reduce((s, q) => s + q.x, 0) / slice.length;
    const my = slice.reduce((s, q) => s + q.y, 0) / slice.length;
    return { dx: p.x - mx, dy: p.y - my };
  });
  let tremorHz = 0;
  let bestPower = -1;
  for (let freq = 4; freq <= 16.01; freq += 0.25) {
    const power = goertzelPower(residual.map((r) => r.dx), sampleHz, freq)
      + goertzelPower(residual.map((r) => r.dy), sampleHz, freq);
    if (power > bestPower) { bestPower = power; tremorHz = freq; }
  }
  const tremorAmpPx = Math.sqrt(
    residual.reduce((s, r) => s + r.dx * r.dx + r.dy * r.dy, 0) / residual.length,
  ) * Math.SQRT2;

  let strokeCount = 0;
  let downSince: number | null = null;
  for (const p of tipPath) {
    if (p.penDown && downSince === null) downSince = p.tMs;
    if (!p.penDown && downSince !== null) {
      if (p.tMs - downSince > 180) strokeCount += 1;
      downSince = null;
    }
  }
  if (downSince !== null && tipPath[tipPath.length - 1].tMs - downSince > 180) strokeCount += 1;

  const down = tipPath.filter((p) => p.penDown);
  return {
    durationMs,
    sampleHz,
    frameCount: valid.length,
    tipPath,
    avgSpeed: down.length ? down.reduce((s, p) => s + p.speed, 0) / down.length : 0,
    maxSpeed: Math.max(...tipPath.map((p) => p.speed)),
    avgPressure: down.length ? down.reduce((s, p) => s + p.pressure, 0) / down.length : 0,
    penDownRatio: down.length / tipPath.length,
    strokeCount,
    tremorHz,
    tremorAmpPx,
  };
}

export function profileFromAnalysis(a: HandTrackAnalysis): HandProfile {
  return {
    tremorHz: a.tremorHz,
    tremorAmpPx: a.tremorAmpPx,
    avgPressure: a.avgPressure,
    avgSpeed: a.avgSpeed,
    // Measured wobble vs the model's built-in ~1.2 px tremor.
    tremorScale: clamp(a.tremorAmpPx / 1.2, 0.3, 2.5),
    // Measured pinch pressure vs model average ~0.57.
    pressureScale: clamp(a.avgPressure / 0.57, 0.6, 1.5),
    measuredAt: Date.now(),
  };
}

/**
 * Convert a measured track into training rows for
 * scripts/train-animatus-hand.py (same feature/target shape as the
 * synthetic demos), so real-hand data retrains Hand Model 0.2.
 */
export function handTrackToTrainingSamples(frames: HandTrackFrame[]): {
  features: number[][];
  targets: number[][];
} {
  const analysis = analyzeHandTrack(frames);
  if (!analysis) return { features: [], targets: [] };
  const path = analysis.tipPath.filter((p) => p.penDown);
  const features: number[][] = [];
  const targets: number[][] = [];
  // Segment into strokes, phase = position inside its stroke.
  let strokeStart = 0;
  const flush = (end: number) => {
    const stroke = path.slice(strokeStart, end);
    if (stroke.length < 6) return;
    const length = stroke.reduce(
      (s, p, i) => (i ? s + Math.hypot(p.x - stroke[i - 1].x, p.y - stroke[i - 1].y) : 0), 0,
    );
    stroke.forEach((p, i) => {
      const phase = i / Math.max(1, stroke.length - 1);
      const a0 = i > 0 ? Math.atan2(p.y - stroke[i - 1].y, p.x - stroke[i - 1].x) : 0;
      const next = stroke[Math.min(i + 1, stroke.length - 1)];
      const a1 = Math.atan2(next.y - p.y, next.x - p.x);
      let turn = a1 - a0;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      const step = Math.max(1, Math.hypot(next.x - p.x, next.y - p.y));
      const curvature = Math.abs(turn) / step;
      features.push([
        phase,
        Math.sin(Math.PI * phase),
        Math.min(1.5, Math.log1p(curvature * 100) / 3),
        Math.min(1, Math.abs(turn) / Math.PI),
        clamp(Math.log(Math.max(length, 1) / 300), -1.5, 1.5),
        0.33,
        i > 0 ? stroke[i - 1].pressure : 0,
        i > 0 ? clamp(stroke[i - 1].speed / 620, 0.05, 2.2) : 0.2,
      ]);
      targets.push([
        Math.log(clamp(p.speed / 620, 0.05, 2.2)),
        clamp(p.pressure, 0.02, 1),
      ]);
    });
  };
  for (let i = 1; i <= path.length; i++) {
    if (i === path.length || path[i].tMs - path[i - 1].tMs > 400) {
      flush(i);
      strokeStart = i;
    }
  }
  return { features, targets };
}

/**
 * ActiveTrack compensation. DJI ActiveTrack is especially useful for
 * hand tracking: the gimbal follows the hand, so wide drawing never
 * leaves the frame (the exact problem with a fixed phone). But a
 * moving camera moves the coordinate frame — fingertip speed/tremor
 * in image coords then mixes hand motion with camera motion.
 *
 * Fix: track one FIXED reference in the scene (paper corner, printed
 * marker, desk edge) per frame. Subtracting its apparent motion
 * reconstructs hand motion in world/paper coordinates:
 *   tipWorld = tipImage - referenceImage + referenceStart
 * With compensation, ActiveTrack footage measures honestly for
 * speed/strokes/pressure. For pure micro-vibration, locked-tripod
 * footage is still cleanest: gimbal stabilization itself smooths
 * some tremor before the sensor ever sees it.
 */
export interface ReferenceTrackPoint { tMs: number; x: number; y: number }

export function compensateCameraMotion(
  frames: HandTrackFrame[],
  reference: ReferenceTrackPoint[],
): HandTrackFrame[] {
  if (!frames.length || !reference.length) return frames;
  const ref0 = reference[0];
  const refAt = (tMs: number): ReferenceTrackPoint => {
    let best = reference[0];
    for (const r of reference) {
      if (Math.abs(r.tMs - tMs) < Math.abs(best.tMs - tMs)) best = r;
    }
    return best;
  };
  return frames.map((f) => {
    const ref = refAt(f.tMs);
    const dx = ref0.x - ref.x;
    const dy = ref0.y - ref.y;
    return {
      tMs: f.tMs,
      landmarks: f.landmarks.map((lm) => ({ ...lm, x: lm.x + dx, y: lm.y + dy })),
    };
  });
}

/**
 * Live, on-the-fly hand measures from ONE frame of landmarks.
 *
 * Afraz's 2026-12-28 verdict: "it doesn't measure hand properly it
 * doesn't give measures on the fly" — correct on both counts. The
 * old loop only stored frames and analyzed on Stop, so nothing was
 * shown while the hand moved; and distances used raw normalized
 * dx/dy, which distorts on any non-square camera.
 *
 * Units are honest relatives, never fake cm (no ruler in frame):
 *   * `*Rel`  — multiples of palm length (wrist -> middle knuckle),
 *               stable when the hand moves closer/farther.
 *   * `*Img`  — fraction of frame height, grows as the hand nears
 *               the camera. Aspect-corrected (dx scaled by w/h).
 *   * pressure is a pinch-distance PROXY, labelled as such in UI.
 */
export interface LiveHandMeasures {
  /** Wrist -> middle-finger knuckle, fraction of frame height. */
  palmLengthImg: number;
  /** Index knuckle -> pinky knuckle. */
  palmWidthImg: number;
  palmWidthRel: number;
  /** Wrist -> middle fingertip. */
  handLengthImg: number;
  handLengthRel: number;
  /** Thumb tip -> pinky tip (open-hand span). */
  spanImg: number;
  spanRel: number;
  /** Thumb tip -> index tip. Small = pinching = pen down. */
  pinchImg: number;
  pinchRel: number;
  penDown: boolean;
  /** 0..1 pinch-pressure proxy (not a real force sensor). */
  pressureProxy: number;
  /** Chain lengths [thumb, index, middle, ring, pinky], x palm. */
  fingerLengthsRel: number[];
  /** Straightness per finger 0..1 (1 = fully extended). */
  fingerStraightness: number[];
  /** Index fingertip, normalized image coords + relative depth. */
  indexTip: { x: number; y: number; z: number };
  thumbTip: { x: number; y: number; z: number };
}

const FINGER_CHAINS: number[][] = [
  [1, 2, 3, 4], // thumb
  [5, 6, 7, 8], // index
  [9, 10, 11, 12], // middle
  [13, 14, 15, 16], // ring
  [17, 18, 19, 20], // pinky
];

/** Hand skeleton connections for the live overlay. */
export const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export function measureHandLive(
  landmarks: HandLandmark[],
  aspect = 1,
): LiveHandMeasures | null {
  if (!landmarks || landmarks.length < 21) return null;
  if (landmarks.some((lm) => !Number.isFinite(lm.x) || !Number.isFinite(lm.y))) return null;
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  // Isotropic coords: x scaled by aspect so 1 unit = frame height
  // in both axes. Without this, horizontal distances on a 16:9
  // camera read ~44% too small next to vertical ones.
  const dist = (i: number, j: number) => Math.hypot(
    (landmarks[i].x - landmarks[j].x) * a,
    landmarks[i].y - landmarks[j].y,
  );
  const palmLengthImg = dist(0, 9);
  if (!(palmLengthImg > 0.01)) return null;
  const rel = (d: number) => d / palmLengthImg;
  const fingerLengthsRel = FINGER_CHAINS.map((chain) => {
    let len = 0;
    for (let k = 1; k < chain.length; k++) len += dist(chain[k - 1], chain[k]);
    return rel(len);
  });
  const fingerStraightness = FINGER_CHAINS.map((chain, fi) => {
    const chainLen = fingerLengthsRel[fi] * palmLengthImg;
    return chainLen > 0 ? clamp(dist(chain[0], chain[chain.length - 1]) / chainLen, 0, 1) : 0;
  });
  const pinchImg = dist(4, 8);
  const pinchRel = rel(pinchImg);
  return {
    palmLengthImg,
    palmWidthImg: dist(5, 17),
    palmWidthRel: rel(dist(5, 17)),
    handLengthImg: dist(0, 12),
    handLengthRel: rel(dist(0, 12)),
    spanImg: dist(4, 20),
    spanRel: rel(dist(4, 20)),
    pinchImg,
    pinchRel,
    penDown: pinchRel < 0.62,
    pressureProxy: clamp(1.25 - pinchRel * 1.7, 0, 1),
    fingerLengthsRel,
    fingerStraightness,
    indexTip: { ...landmarks[8] },
    thumbTip: { ...landmarks[4] },
  };
}

/**
 * Exponential smoothing so live numbers are readable instead of
 * jittering every frame. alpha = weight of the newest frame
 * (0.35 at ~30fps settles in ~5 frames, still feels instant).
 */
export function smoothLiveMeasures(
  prev: LiveHandMeasures | null,
  next: LiveHandMeasures,
  alpha = 0.35,
): LiveHandMeasures {
  if (!prev) return next;
  const w = clamp(alpha, 0.01, 1);
  const mix = (p: number, n: number) => p + (n - p) * w;
  const mixArr = (p: number[], n: number[]) => n.map((v, i) => mix(p[i] ?? v, v));
  return {
    palmLengthImg: mix(prev.palmLengthImg, next.palmLengthImg),
    palmWidthImg: mix(prev.palmWidthImg, next.palmWidthImg),
    palmWidthRel: mix(prev.palmWidthRel, next.palmWidthRel),
    handLengthImg: mix(prev.handLengthImg, next.handLengthImg),
    handLengthRel: mix(prev.handLengthRel, next.handLengthRel),
    spanImg: mix(prev.spanImg, next.spanImg),
    spanRel: mix(prev.spanRel, next.spanRel),
    pinchImg: mix(prev.pinchImg, next.pinchImg),
    pinchRel: mix(prev.pinchRel, next.pinchRel),
    // Pen state follows the smoothed pinch so it cannot flicker
    // frame-to-frame when the pinch sits near the threshold.
    penDown: mix(prev.pinchRel, next.pinchRel) < 0.62,
    pressureProxy: mix(prev.pressureProxy, next.pressureProxy),
    fingerLengthsRel: mixArr(prev.fingerLengthsRel, next.fingerLengthsRel),
    fingerStraightness: mixArr(prev.fingerStraightness, next.fingerStraightness),
    indexTip: {
      x: mix(prev.indexTip.x, next.indexTip.x),
      y: mix(prev.indexTip.y, next.indexTip.y),
      z: mix(prev.indexTip.z, next.indexTip.z),
    },
    thumbTip: {
      x: mix(prev.thumbTip.x, next.thumbTip.x),
      y: mix(prev.thumbTip.y, next.thumbTip.y),
      z: mix(prev.thumbTip.z, next.thumbTip.z),
    },
  };
}

export type LiveTrackStatus =
  | 'starting-camera'
  | 'loading-model'
  | 'searching'
  | 'hand-found'
  | 'hand-lost'
  | 'error';

/**
 * Honest live status. The old UI showed only the camera preview:
 * model still loading, hand never found, and detect() throwing
 * every frame all looked identical (nothing happening).
 */
export function deriveLiveStatus(input: {
  cameraReady: boolean;
  modelReady: boolean;
  framesSeen: number;
  msSinceHandSeen: number | null;
  consecutiveErrors: number;
}): LiveTrackStatus {
  if (input.consecutiveErrors >= 30) return 'error';
  if (!input.cameraReady) return 'starting-camera';
  if (!input.modelReady) return 'loading-model';
  if (input.framesSeen === 0) return 'searching';
  if (input.msSinceHandSeen !== null && input.msSinceHandSeen > 600) return 'hand-lost';
  return 'hand-found';
}

export const LIVE_STATUS_LABEL: Record<LiveTrackStatus, string> = {
  'starting-camera': '📷 Starting camera…',
  'loading-model': '⏳ Loading hand model (free, on-device)… keep your hand ready',
  searching: '🔍 Searching for your hand — hold it up in view, palm to camera',
  'hand-found': '✅ Hand found — measuring live',
  'hand-lost': '⚠️ Hand lost — bring it back into view',
  error: '❌ Hand detector keeps failing on this device',
};
