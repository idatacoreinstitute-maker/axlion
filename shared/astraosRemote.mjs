// AstraOS pre-hosted (remote desktop) protocol — pure logic, no I/O.
//
// Idea (Afraz, 2026-12-15): don't boot/paint Linux on the phone/laptop.
// Keep AstraOS already booted on a free machine and stream the desktop;
// the client only decodes frames and sends input.
//
// Host roles, honestly:
// - Lightning AI Studio (free CPU ~4 vCPU/16GB, restart every 4h) is the
//   only free lane with enough RAM/CPU to hold a booted Tiny AstraOS
//   desktop (the ONLY AstraOS; no Alpine lane). It can expose a public port
//   (Port viewer / API builder), so frames go Studio -> client directly.
// - Render free (0.1 CPU, 512MB, sleeps after 15min idle, ~5GB/mo
//   outbound) CANNOT host the desktop and must not relay frames: at
//   500kbps the bandwidth cap is ~22h/month, at 2Mbps ~5.5h. Render's
//   job is wake/signaling only (it already runs the Arkon runner).
// - Local v86 stays as the offline/no-account fallback.

// True Tiny AstraOS guest geometry. Remote input/frames must use the
// same 1280x720 box as the local v86 guest (TINY_IMAGE.cmdline), or
// clicks land scaled into the wrong place.
export const ASTRAOS_REMOTE_WIDTH = 1280;
export const ASTRAOS_REMOTE_HEIGHT = 720;

export const REMOTE_HOSTS = {
  lightning: {
    id: 'lightning', role: 'desktop-host', cpu: 4, ramMb: 16384,
    restartHours: 4, sleepsWhenIdle: true, frameRelay: 'direct',
  },
  render: {
    id: 'render', role: 'wake-signaling-only', cpu: 0.1, ramMb: 512,
    restartHours: null, sleepsWhenIdle: true, frameRelay: 'never',
    outboundGbPerMonth: 5,
  },
  local: {
    id: 'local', role: 'fallback-v86', cpu: null, ramMb: null,
    restartHours: null, sleepsWhenIdle: false, frameRelay: 'none',
  },
};

export function pickRemoteHost({ lightningAwake = false, lightningConfigured = false } = {}) {
  if (lightningConfigured && lightningAwake) return { host: 'lightning', state: 'streaming-ready', wakeVia: null };
  if (lightningConfigured) return { host: 'lightning', state: 'needs-wake', wakeVia: 'render' };
  return { host: 'local', state: 'fallback', wakeVia: null };
}

// Session lifecycle. "pre-hosted" only feels instant in `streaming`;
// every earlier state is real waiting and must be shown, not hidden
// behind a fake desktop.
export const SESSION_STATES = ['cold', 'waking', 'booting', 'streaming', 'restarting', 'ended'];
const TRANSITIONS = {
  cold: ['waking', 'booting', 'ended'],
  waking: ['booting', 'cold', 'ended'],
  booting: ['streaming', 'restarting', 'cold', 'ended'],
  streaming: ['restarting', 'ended'],
  restarting: ['booting', 'cold', 'ended'],
  ended: [],
};
export function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

// Honest latency budget (ms). Remote wins on time-to-desktop when the
// Studio is already awake+booted (first frame <1s vs local snapshot
// restore ~3.8s + paint churn, cold boot minutes). Remote LOSES on
// input feel: every click pays RTT + encode + decode. Local v86 input
// is same-device. Neither number is measured end-to-end yet — these
// are planning ranges, labelled as estimates in the UI.
export function latencyBudget({ rttMs = 60, encodeMs = 33, decodeMs = 16, jitterMs = 20 } = {}) {
  const inputToPhotonMs = Math.round(rttMs + encodeMs + decodeMs + jitterMs);
  return {
    inputToPhotonMs,
    feel: inputToPhotonMs <= 100 ? 'snappy' : inputToPhotonMs <= 200 ? 'usable' : inputToPhotonMs <= 350 ? 'laggy' : 'slideshow',
    estimate: true,
  };
}

// Bandwidth: dirty-tile streaming of a mostly-static Tiny desktop.
// Full-frame 1280x720 JPEG ~80-150KB; idle desktop changes ~0 tiles.
export function bandwidthEstimate({ kbps = 500, hoursPerDay = 2 } = {}) {
  const gbPerMonth = (kbps * 1000 / 8) * 3600 * hoursPerDay * 30 / 1e9;
  return {
    gbPerMonth: Math.round(gbPerMonth * 100) / 100,
    renderRelayHoursPerMonth: Math.round((5e9 / (kbps * 1000 / 8) / 3600) * 10) / 10,
    renderRelayViable: gbPerMonth <= 5,
  };
}

// Dirty-tile diff over raw RGBA frames. Tile = 64x64. Returns tile
// indices that changed; encoder sends only those (PNG/WebP per tile
// or one cropped rect). Pure + testable; capture/encode live host-side.
export function dirtyTiles(prev, next, width = ASTRAOS_REMOTE_WIDTH, height = ASTRAOS_REMOTE_HEIGHT, tile = 64) {
  if (!(width > 0) || !(height > 0) || !(tile > 0)) return { cols: 0, rows: 0, tiles: [], full: true };
  // A frame that does not match the declared geometry cannot be
  // diffed safely: repaint everything instead of silently keeping
  // stale tiles (repaint-only-what-moves needs an honest diff).
  const expected = width * height * 4;
  if (!prev || !next || prev.length !== expected || next.length !== expected) {
    const cols = Math.ceil(width / tile), rows = Math.ceil(height / tile);
    return { cols, rows, tiles: Array.from({ length: cols * rows }, (_, i) => i), full: true };
  }
  const cols = Math.ceil(width / tile), rows = Math.ceil(height / tile);
  const tiles = [];
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      let changed = false;
      const x1 = Math.min(width, (tx + 1) * tile), y1 = Math.min(height, (ty + 1) * tile);
      outer: for (let y = ty * tile; y < y1; y++) {
        let i = (y * width + tx * tile) * 4;
        const end = (y * width + x1) * 4;
        for (; i < end; i += 4) {
          if (prev[i] !== next[i] || prev[i + 1] !== next[i + 1] || prev[i + 2] !== next[i + 2] || prev[i + 3] !== next[i + 3]) { changed = true; break outer; }
        }
      }
      if (changed) tiles.push(ty * cols + tx);
    }
  }
  return { cols, rows, tiles, full: false };
}

// Input events from client -> host. Clamp everything; the host feeds
// these to xdotool/QEMU monitor, so nothing free-form crosses.
const KEYS = new Set(['Return','Escape','Tab','BackSpace','Delete','space','Up','Down','Left','Right','Home','End','Prior','Next','shift','ctrl','alt','super']);
export function sanitizeInput(ev, { width = ASTRAOS_REMOTE_WIDTH, height = ASTRAOS_REMOTE_HEIGHT } = {}) {
  if (!ev || typeof ev !== 'object') return null;
  const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
  switch (ev.type) {
    case 'pointer': return { type: 'pointer', x: clamp(ev.x, width - 1), y: clamp(ev.y, height - 1), buttons: clamp(ev.buttons, 7) };
    case 'click': return { type: 'click', x: clamp(ev.x, width - 1), y: clamp(ev.y, height - 1), button: [1,2,3].includes(ev.button) ? ev.button : 1 };
    case 'scroll': return { type: 'scroll', x: clamp(ev.x, width - 1), y: clamp(ev.y, height - 1), dy: Math.max(-10, Math.min(10, Math.round(Number(ev.dy) || 0))) };
    case 'key': return KEYS.has(ev.key) ? { type: 'key', key: ev.key, down: !!ev.down } : null;
    case 'text': {
      const text = String(ev.text || '').slice(0, 200);
      return text ? { type: 'text', text } : null;
    }
    default: return null;
  }
}

// 4-hour Lightning restart: warn + checkpoint (QEMU savevm / guest
// snapshot) before the deadline, restore after, session resumes.
// Never auto-click/UI-bypass; SDK restart or manual, per heavy lane.
export function restartPlan({ sessionStartedAt, now = Date.now(), restartHours = 4, warnMinutes = 10 } = {}) {
  if (!Number.isFinite(sessionStartedAt)) return { deadline: null, msLeft: null, action: 'none' };
  const deadline = sessionStartedAt + restartHours * 3600_000;
  const msLeft = deadline - now;
  return {
    deadline,
    msLeft,
    action: msLeft <= 0 ? 'restart-now' : msLeft <= warnMinutes * 60_000 ? 'checkpoint-now' : 'none',
  };
}
