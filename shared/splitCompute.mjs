// AstraOS split compute — pure protocol + calculation engine, no I/O.
//
// Afraz (2026-12-15): don't make the device run AstraOS all by itself.
// Server/AI does the calculations, device paints. AI renders only when
// hardware is really below grade.
//
// Modes:
//  - local:         strong device, everything on-device (v86 as today)
//  - split:         DEFAULT. Server computes a draw list (layout, icon
//                   grid, taskbar, wallpaper params, boot/app ranking);
//                   device only paints rects/text/icons to canvas.
//                   No pixel stream, tiny JSON, input stays local-feel.
//  - remote-render: weak hardware only. Server renders frames (dirty
//                   tiles, see astraosRemote.mjs) and streams them;
//                   device decodes. Costs bandwidth + input RTT, so it
//                   is the fallback, not the default.
//
// AI calculation lane: semantic decisions (boot plan, which services,
// app ranking, layout density) come from Qwen qwen/qwen3.8-27b via
// Groq (server-side, see netlify/lib/splitCompute.mjs), then this
// deterministic engine validates/clamps and turns them into a draw
// list. The model never emits raw pixels or unvalidated geometry.

export const AI_CALC_MODEL = 'qwen/qwen3.8-27b';
export const SPLIT_MODES = ['local', 'split', 'remote-render'];

// Device score 0..100 from cheap signals the client can measure:
// cores, RAM (navigator.deviceMemory, capped by browsers), a tiny
// benchmark (ms for a fixed loop; lower = faster), sustained fps.
export function scoreDevice({ cores = 4, memoryGb = 4, benchMs = 120, fps = 60 } = {}) {
  const coreScore = Math.min(cores, 8) / 8 * 25;
  const memScore = Math.min(memoryGb, 8) / 8 * 25;
  const benchScore = Math.max(0, Math.min(1, 1 - (benchMs - 40) / 360)) * 35;
  const fpsScore = Math.max(0, Math.min(1, fps / 60)) * 15;
  return Math.round(coreScore + memScore + benchScore + fpsScore);
}

export function pickMode(profile = {}, { serverReachable = true, userMode = null } = {}) {
  if (userMode && SPLIT_MODES.includes(userMode)) {
    // User override wins, except remote-render/split need a server.
    if (userMode !== 'local' && !serverReachable) return { mode: 'local', score: scoreDevice(profile), reason: 'server-unreachable' };
    return { mode: userMode, score: scoreDevice(profile), reason: 'user-override' };
  }
  const score = scoreDevice(profile);
  if (!serverReachable) return { mode: 'local', score, reason: 'server-unreachable' };
  if (score >= 70) return { mode: 'local', score, reason: 'strong-device' };
  if (score >= 35) return { mode: 'split', score, reason: 'server-calculates-device-paints' };
  return { mode: 'remote-render', score, reason: 'below-grade-hardware' };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

// Validate/clamp whatever the AI calc lane proposed. Unknown fields
// dropped; geometry recomputed here, never trusted from the model.
export function validateCalcPlan(raw = {}) {
  const density = ['compact', 'comfortable', 'spacious'].includes(raw.density) ? raw.density : 'comfortable';
  const services = Array.isArray(raw.services)
    ? raw.services.filter((s) => typeof s === 'string' && /^[a-z0-9-]{1,32}$/.test(s)).slice(0, 16)
    : [];
  const appOrder = Array.isArray(raw.appOrder)
    ? raw.appOrder.filter((s) => typeof s === 'string' && s.length <= 40).slice(0, 24)
    : [];
  return {
    density,
    iconSize: clamp(Math.round(raw.iconSize ?? 48), 32, 72),
    services,
    appOrder,
    wallpaperHue: clamp(Math.round(raw.wallpaperHue ?? 210), 0, 360),
    animations: raw.animations !== false,
  };
}

export const DEFAULT_APPS = [
  'Browser', 'App Store', 'Terminal', 'Files', 'Settings', 'Animatus',
  'MiniCAD', 'Arkons', 'Self-Heal', 'Live Maker', 'Model Cluster',
];

// The calculation itself: desktop geometry -> draw list the device
// paints verbatim. Pure, deterministic, testable, microseconds.
export function computeDesktop({ width = 1024, height = 768, apps = DEFAULT_APPS, plan = {} } = {}) {
  const p = validateCalcPlan(plan);
  const ordered = [...p.appOrder.filter((a) => apps.includes(a)), ...apps.filter((a) => !p.appOrder.includes(a))];
  const gap = p.density === 'compact' ? 12 : p.density === 'spacious' ? 28 : 20;
  const cell = p.iconSize + gap;
  const cols = Math.max(1, Math.floor((width - 32) / cell));
  const draw = [
    { op: 'wallpaper', hue: p.wallpaperHue, width, height },
    { op: 'taskbar', x: 0, y: height - 48, width, height: 48 },
    { op: 'start-button', x: Math.round(width / 2 - 24), y: height - 44, width: 48, height: 40 },
    { op: 'clock', x: width - 96, y: height - 36 },
  ];
  ordered.forEach((app, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    draw.push({
      op: 'icon', app,
      x: 16 + col * cell, y: 16 + row * (cell + 18),
      size: p.iconSize, labelY: 16 + row * (cell + 18) + p.iconSize + 14,
    });
  });
  return {
    mode: 'split', model: AI_CALC_MODEL, plan: p, draw,
    paintOps: draw.length,
    // Honest size: JSON draw list vs one 1024x768 JPEG frame (~60-120KB).
    approxBytes: JSON.stringify(draw).length,
  };
}

// Boot calculation: order guest services by dependency weight, drop
// non-essentials on weak profiles. AI may propose; engine decides.
export function computeBootPlan({ score = 50, plan = {} } = {}) {
  const p = validateCalcPlan(plan);
  const base = ['dbus', 'elogind', 'network', 'xorg', 'xfwm4', 'xfce-panel', 'desktop', 'appstore-index'];
  const optional = score >= 35 ? ['animations', 'thumbnailer'] : [];
  const wanted = p.services.length ? base.filter((s) => p.services.includes(s) || ['dbus', 'xorg', 'desktop'].includes(s)) : base;
  return { services: [...wanted, ...optional.filter((s) => p.animations || s !== 'animations')], skipped: base.filter((s) => !wanted.includes(s)) };
}
