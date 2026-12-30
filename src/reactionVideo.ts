// Reaction-video reading, on-device only: sample downscaled frames
// from the video the person made of themselves listening, measure
// motion energy by frame differencing. No face recognition, no
// identity, the video itself is never stored or uploaded — only
// derived numbers leave this function. The result feeds an
// ESTIMATE of excitement that the person's real rating corrects.

export interface ReactionSignals {
  motionScore: number; // 0..1 normalized mean motion
  motionPeak: number; // 0..1 normalized peak motion
  frames: number;
  durationSeconds: number;
  sampledSeconds: number;
}

const W = 64;
const H = 36;
const MAX_SAMPLES = 240;
const MAX_SECONDS = 180;

function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('seek timeout')), 4000);
    const done = () => { window.clearTimeout(timer); resolve(); };
    video.addEventListener('seeked', done, { once: true });
    video.currentTime = t;
  });
}

export async function readReactionMotion(
  file: File,
  onStatus?: (label: string) => void,
): Promise<ReactionSignals> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    onStatus?.('Working: opening your reaction video on this device…');
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error('Could not open that video in this browser.')), 15000);
      video.onloadedmetadata = () => { window.clearTimeout(timer); resolve(); };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not open that video in this browser. Try an MP4 or MOV from your camera roll.'));
      };
    });
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (!duration || duration < 1) {
      throw new Error('That video is too short to read a reaction from.');
    }
    const sampledSeconds = Math.min(duration, MAX_SECONDS);
    const step = Math.max(0.25, sampledSeconds / MAX_SAMPLES);
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas is unavailable in this browser.');
    let prev: Float32Array | null = null;
    const diffs: number[] = [];
    let t = 0;
    while (t < sampledSeconds) {
      await seekTo(video, Math.min(t, Math.max(0, duration - 0.05)));
      ctx.drawImage(video, 0, 0, W, H);
      const img = ctx.getImageData(0, 0, W, H).data;
      const gray = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) {
        gray[i] = (img[i * 4] * 0.3 + img[i * 4 + 1] * 0.59 + img[i * 4 + 2] * 0.11) / 255;
      }
      if (prev) {
        let sum = 0;
        for (let i = 0; i < gray.length; i++) sum += Math.abs(gray[i] - prev[i]);
        diffs.push(sum / gray.length);
      }
      prev = gray;
      t += step;
      if (diffs.length % 20 === 0) {
        onStatus?.(`Working: reading your reaction movement… ${Math.round((t / sampledSeconds) * 100)}%`);
      }
    }
    if (diffs.length < 3) throw new Error('Not enough readable frames in that video.');
    const sorted = [...diffs].sort((a, b) => a - b);
    const meanDiff = diffs.reduce((a, b) => a + b, 0) / diffs.length;
    const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? meanDiff;
    // Typical mean abs diff: still ~0.002, nodding ~0.02, dancing 0.06+.
    const norm = (d: number) => Math.min(1, Math.max(0,
      (Math.log10(Math.max(d, 0.0005)) + 2.7) / 1.6));
    return {
      motionScore: Number(norm(meanDiff).toFixed(3)),
      motionPeak: Number(norm(p90).toFixed(3)),
      frames: diffs.length,
      durationSeconds: Number(duration.toFixed(1)),
      sampledSeconds: Number(sampledSeconds.toFixed(1)),
    };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
