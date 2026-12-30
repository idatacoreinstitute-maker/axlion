// Shared free-lane request budget (server-side only).
//
// Afraz's idea (2026-12-30): "you chose to use this much Grolo clips
// now wait a min untill chatting" — one NVIDIA_API_KEY feeds Grolo
// Cloud clips (Cosmos), Astra vision + clip judge (Nemotron VL),
// n4m's heavy brain, and the chat fallback lane, and the free
// endpoint allows ~40 requests/minute TOTAL. So every lane spends
// from ONE shared sliding-window budget instead of each lane
// discovering the 429 on its own.
//
// Lanes:
//   'chat'  — chatting (main chat fallback, n4m heavy brain).
//             Guaranteed slice: may spend the whole window.
//   'media' — Grolo clips, vision looks, clip judge. Capped at
//             MEDIA_CAP of the window, so a clip binge can never
//             starve chatting entirely: at least RESERVE slots
//             always remain reachable by chat.
//
// Honesty: serverless has no shared store, so this counter is
// per-instance best-effort (cold starts / parallel instances each
// see their own window). It keeps one warm instance polite and
// tells the user the truth with a countdown; the provider's own
// 429 hard-stop still stands behind it. UI copy is branded
// ("Free lane budget") — provider names never reach the client.
export const BUDGET_LIMIT = 40; // requests per rolling window
export const BUDGET_WINDOW_MS = 60_000;
export const BUDGET_RESERVE = 10; // slots media can never take
export const BUDGET_MEDIA_CAP = BUDGET_LIMIT - BUDGET_RESERVE; // 30

const entries = []; // { t: epochMs, lane: 'chat' | 'media' }

function prune(now) {
  while (entries.length && now - entries[0].t >= BUDGET_WINDOW_MS) entries.shift();
}

const normLane = (lane) => (lane === 'media' ? 'media' : 'chat');

/** Seconds until `lane` could spend again (0 = slot open now). */
export function budgetWaitSeconds(lane = 'chat', now = Date.now()) {
  prune(now);
  const kind = normLane(lane);
  const media = entries.filter((e) => e.lane === 'media');
  const blockedByTotal = entries.length >= BUDGET_LIMIT;
  const blockedByMediaCap = kind === 'media' && media.length >= BUDGET_MEDIA_CAP;
  if (!blockedByTotal && !blockedByMediaCap) return 0;
  // The slot opens when enough old entries age out of the window:
  // for the total cap, when (count - LIMIT + 1) oldest entries expire;
  // for the media cap, when (media - MEDIA_CAP + 1) oldest media expire.
  let opensAt = 0;
  if (blockedByTotal) {
    const idx = entries.length - BUDGET_LIMIT;
    opensAt = Math.max(opensAt, entries[idx].t + BUDGET_WINDOW_MS);
  }
  if (blockedByMediaCap) {
    const idx = media.length - BUDGET_MEDIA_CAP;
    opensAt = Math.max(opensAt, media[idx].t + BUDGET_WINDOW_MS);
  }
  return Math.max(1, Math.ceil((opensAt - now) / 1000));
}

/** Branded snapshot for UI meters. No provider names, ever. */
export function budgetSnapshot(now = Date.now()) {
  prune(now);
  const used = entries.length;
  const mediaUsed = entries.filter((e) => e.lane === 'media').length;
  return {
    used,
    limit: BUDGET_LIMIT,
    remaining: Math.max(0, BUDGET_LIMIT - used),
    mediaUsed,
    mediaCap: BUDGET_MEDIA_CAP,
    chatWaitSeconds: budgetWaitSeconds('chat', now),
    mediaWaitSeconds: budgetWaitSeconds('media', now),
    label: `Free lane budget: ${used}/${BUDGET_LIMIT} this minute`,
    // Per-instance best effort (serverless, no shared store).
    bestEffort: true,
  };
}

/**
 * Spend one slot for `lane` if the budget allows.
 * Returns { ok:true, budget } or { ok:false, waitSeconds, budget }.
 * A denied spend records nothing — waiting is free.
 */
export function tryAcquireBudget(lane = 'chat', now = Date.now()) {
  const kind = normLane(lane);
  const waitSeconds = budgetWaitSeconds(kind, now);
  if (waitSeconds > 0) return { ok: false, waitSeconds, budget: budgetSnapshot(now) };
  entries.push({ t: now, lane: kind });
  return { ok: true, budget: budgetSnapshot(now) };
}

/** Honest Waiting copy, branded. `what` = 'chatting' | 'clips' | ... */
export function budgetWaitingCopy(waitSeconds, what = 'chatting') {
  return `Budget used — you spent this minute's free lane requests. Wait ${waitSeconds}s, then ${what} resumes. Nothing was faked or billed.`;
}

// Test hook: clear the in-memory window.
export function resetBudget() { entries.length = 0; }
