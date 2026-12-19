// Macher triple-arch lanes: CPU + GPU + TPU.
//
// Afraz direction: models must get faster at EXACT Formian quality, both
// free Kaggle T4s at 100%, TPU as quota-guarded heavy lane, and now a CPU
// lane for generation-ADJACENT work so the accelerators never sit idle
// waiting on text/ffmpeg/bookkeeping — and that work never eats GPU time.
//
// Honest limits (stated wherever this plan is shown):
// - CPU does NOT run Wan2.1-14B diffusion. At 14B params a CPU segment is
//   hours-to-days and RAM-bound; claiming otherwise would be a lie. CPU
//   also does not run the VAE decode or a neural upscaler at usable speed.
// - CPU work inside a Kaggle GPU session still burns session wall-clock
//   (and therefore GPU quota) if it runs SERIALLY while the GPUs idle.
//   It only saves quota when it (a) overlaps generation (pipeline), or
//   (b) runs off-session (serverless/local/Lightning CPU) before/after.
// - Motion interpolation (minterpolate 16->24fps) is CPU-expensive; it is
//   allowed on CPU but flagged, never assumed free.
// - TPU lane is UNPROVEN and blocked by Kaggle identity verification
//   (parent/adult decision). Nothing routes to TPU until that clears and
//   a spike proves exact-quality parity. Do not route around the gate.
// - This module is a pure planner/router. It runs nothing, calls nothing.

export const MACHER_LANES = ['cpu', 'gpu', 'tpu'];

export const MACHER_LANE_INFO = Object.freeze({
  cpu: Object.freeze({
    lane: 'cpu',
    label: 'CPU lane — generation-adjacent tasks only',
    hardware: 'Kaggle session vCPUs (overlap only), Lightning CPU Studio, or serverless/local',
    status: 'available',
    role: 'Prompt/dialogue prep, segment planning, ffmpeg stitch/encode/mux, watermark, thumbnails, A/B frame extraction, quality metrics, packaging/manifests.',
    limits: [
      'No Wan diffusion, no VAE decode, no neural upscale — hours-to-days per segment, RAM-bound.',
      'Serial CPU work inside a GPU session still burns GPU quota wall-clock; overlap or run off-session.',
      'minterpolate motion interpolation is CPU-heavy; budget it, do not assume it is free.',
    ],
  }),
  gpu: Object.freeze({
    lane: 'gpu',
    label: 'GPU lane — Kaggle T4 x2, both at 100%',
    hardware: '2x Tesla T4 16GB (free quota, 30h/week)',
    status: 'live',
    role: 'Wan2.1-T2V-14B diffusion segments in parallel (one segment per T4), VAE decode, Stillmin, Vono.',
    limits: ['Exact Formian quality settings only; no distilled/lower-quality fast tier.'],
  }),
  tpu: Object.freeze({
    lane: 'tpu',
    label: 'TPU lane — quota-guarded heavy lane, UNPROVEN',
    hardware: 'Kaggle TPU v5e-8 (free quota, 20h/week)',
    status: 'blocked-identity-verification',
    role: 'Future heavy generation only after identity gate clears (parent/adult decision) and a spike proves exact-quality parity.',
    limits: [
      'Blocked: Kaggle identity verification. Never route around it.',
      'Unproven: no exact-quality A/B exists yet; CUDA stack does not port for free.',
    ],
  }),
});

// Task catalog. `lanes` = lanes allowed, best first. `phase` orders the
// pipeline; `overlap` = may run while GPU generates another segment.
export const MACHER_TASKS = Object.freeze({
  'prompt-check': { label: 'Prompt check (length, safety, stage rules)', lanes: ['cpu'], phase: 'pre', overlap: true },
  'dialogue-clean': { label: 'Dialogue clean (strip speaker labels/stage directions)', lanes: ['cpu'], phase: 'pre', overlap: true },
  'segment-plan': { label: 'Segment plan (split duration into 81-frame segments + seeds)', lanes: ['cpu'], phase: 'pre', overlap: true },
  'audio-plan': { label: 'Audio plan (speech lines, real ambience/animal picks, attribution)', lanes: ['cpu'], phase: 'pre', overlap: true },
  'metadata': { label: 'Metadata/caption/attribution manifest', lanes: ['cpu'], phase: 'pre', overlap: true },
  'text-encode': { label: 'Text encoding (UMT5 prompt embeddings)', lanes: ['gpu'], phase: 'generate', overlap: false,
    cpuNote: 'CPU-possible in principle but slow + RAM-heavy; kept on GPU until measured.' },
  'diffusion': { label: 'Wan2.1-14B diffusion steps (exact Formian settings)', lanes: ['gpu', 'tpu'], phase: 'generate', overlap: false },
  'vae-decode': { label: 'VAE decode latents to frames', lanes: ['gpu'], phase: 'generate', overlap: false },
  'neural-upscale': { label: 'Neural upscale/refine model pass', lanes: ['gpu', 'tpu'], phase: 'generate', overlap: false },
  'stitch': { label: 'Stitch finished segments (ffmpeg concat)', lanes: ['cpu'], phase: 'post', overlap: true },
  'encode-mux': { label: 'Encode/mux finished clip (720x480/24fps H.264 + AAC)', lanes: ['cpu'], phase: 'post', overlap: true },
  'motion-interpolate': { label: 'Motion interpolation 16->24fps (minterpolate)', lanes: ['cpu'], phase: 'post', overlap: true,
    cpuNote: 'CPU-heavy: the most expensive CPU-lane task; overlap with next segment or budget minutes.' },
  'watermark': { label: 'Watermark pill burn-in (Settings toggle, default on)', lanes: ['cpu'], phase: 'post', overlap: true },
  'thumbnail': { label: 'Thumbnail/poster frame extract', lanes: ['cpu'], phase: 'post', overlap: true },
  'ab-frames': { label: 'A/B frame extraction vs quality-reference frame', lanes: ['cpu'], phase: 'post', overlap: true },
  'quality-metrics': { label: 'Quality metrics (SSIM/PSNR, loudness, seam check)', lanes: ['cpu'], phase: 'post', overlap: true },
  'package': { label: 'Package output + hash/manifest for delivery', lanes: ['cpu'], phase: 'post', overlap: true },
});

const PHASE_ORDER = { pre: 0, generate: 1, post: 2 };

/**
 * Route one task to a lane. Returns { task, lane, reason } or { error }.
 * CPU is refused for generation itself with the honest reason; TPU is
 * refused while blocked unless the caller asserts it is available AND
 * parity-proven (both must be true — quota guard stays with the caller).
 */
export function routeMacherTask(taskId, { preferLane, tpuAvailable = false, tpuParityProven = false } = {}) {
  const task = MACHER_TASKS[taskId];
  if (!task) {
    return { error: `Unknown Macher task "${taskId}". Known: ${Object.keys(MACHER_TASKS).join(', ')}.` };
  }
  if (preferLane !== undefined && !MACHER_LANES.includes(preferLane)) {
    return { error: `computeLane must be one of: ${MACHER_LANES.join(', ')}.` };
  }
  const tpuUsable = tpuAvailable && tpuParityProven;
  const usable = task.lanes.filter((l) => l !== 'tpu' || tpuUsable);
  if (preferLane) {
    if (preferLane === 'cpu' && !task.lanes.includes('cpu')) {
      return { error: `"${task.label}" cannot run on the CPU lane: CPU does generation-adjacent work only, never Wan diffusion/VAE/neural upscale (hours-to-days per segment). Use the GPU lane.` };
    }
    if (preferLane === 'tpu' && !tpuUsable) {
      return { error: 'TPU lane is blocked (Kaggle identity verification, parent/adult decision) and exact-quality parity is unproven. Nothing routes to TPU yet.' };
    }
    if (!usable.includes(preferLane)) {
      return { error: `"${task.label}" does not run on the ${preferLane} lane. Allowed: ${task.lanes.join(', ')}.` };
    }
    return { task: taskId, lane: preferLane, reason: `Requested ${preferLane} lane; allowed for this task.` };
  }
  const lane = usable[0];
  return {
    task: taskId,
    lane,
    reason: lane === 'cpu'
      ? 'Generation-adjacent: CPU lane keeps both T4s on diffusion.'
      : lane === 'gpu'
        ? 'Generation itself: GPU lane (both T4s at 100%, exact Formian quality).'
        : 'Heavy lane.',
  };
}

/**
 * Full triple-arch plan for one clip: every task routed, ordered by phase,
 * with overlap groups so CPU post work on segment N runs while the GPUs
 * generate segment N+1. `segments` comes from duration (81f @16fps each).
 */
export function macherLanePlan({ durationSeconds = 10, watermark = true, dialogue = '', tpuAvailable = false, tpuParityProven = false } = {}) {
  const segments = Math.max(1, Math.ceil((durationSeconds * 16) / 81));
  const ids = [
    'prompt-check', 'segment-plan', 'metadata',
    ...(dialogue ? ['dialogue-clean', 'audio-plan'] : []),
    'text-encode', 'diffusion', 'vae-decode',
    ...(segments > 1 ? ['stitch'] : []),
    'motion-interpolate', 'encode-mux',
    ...(watermark ? ['watermark'] : []),
    'thumbnail', 'ab-frames', 'quality-metrics', 'package',
  ];
  const tasks = ids.map((id) => {
    const routed = routeMacherTask(id, { tpuAvailable, tpuParityProven });
    const t = MACHER_TASKS[id];
    return {
      task: id, label: t.label, lane: routed.lane, phase: t.phase,
      overlap: t.overlap, reason: routed.reason,
      ...(t.cpuNote ? { cpuNote: t.cpuNote } : {}),
      ...(id === 'diffusion' ? { segments, note: `One segment per T4 in parallel where possible (${segments} segment${segments === 1 ? '' : 's'}); exact Formian settings, no quality cut.` } : {}),
    };
  }).sort((a, b) => PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase]);
  return {
    arch: 'triple (cpu+gpu+tpu)',
    lanes: MACHER_LANES.map((l) => ({ ...MACHER_LANE_INFO[l] })),
    segments,
    tasks,
    cpuTasks: tasks.filter((t) => t.lane === 'cpu').map((t) => t.task),
    gpuTasks: tasks.filter((t) => t.lane === 'gpu').map((t) => t.task),
    tpuTasks: tasks.filter((t) => t.lane === 'tpu').map((t) => t.task),
    honestLimits: [
      'CPU lane is generation-adjacent only: no diffusion, VAE decode, or neural upscale on CPU.',
      'CPU work saves GPU quota only when overlapped with generation or run off-session; serial CPU inside a GPU session still burns quota wall-clock.',
      'TPU lane routes nothing until identity verification clears and exact-quality parity is proven.',
      'Benchmark 2026-12-19: parallel T4x2 2.04x faster, bit-identical quality (SSIM 1.0); 240p grain preview then refine injects exact final.',
    ],
  };
}
