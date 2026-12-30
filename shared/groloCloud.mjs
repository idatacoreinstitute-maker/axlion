// Grolo Cloud lane: provider abstraction for the cloud video model
// (Afraz 2026-12-24: cloud replaces Grolo's primary backend, free lane
// first). Pure validation + cost math shared by UI and server.
// Provider chain (server-side, env-keyed, free first):
//   0. $0 trial lane (<=12s, 720p, limited-time free; hard-stops rather
//      than billing when the trial ends — Flash model only, no paid
//      fallback on that lane)
//   1. Daily free credits, then signup-credit lanes, paid last.
// HeyGen is deliberately NOT wired: its free plan has no API credits.
// UI shows branded names only; provider ids live in server code/config.
import { GROLO_LENGTHS, GROLO_MAX_DURATION_SECONDS, GROLO_MAX_PROMPT_CHARS, GROLO_MAX_DIALOGUE_CHARS, cleanGroloDialogue } from './groloValidation.mjs';

export const GROLO_CLOUD_LABEL = 'Grolo Cloud';
export const GROLO_FREE_LABEL = 'Grolo Macher (free GPU lane)';
// Rates in chain order, deliberately unnamed: provider ids/env keys are
// server-only (netlify/lib/groloCloud.mjs) and must not ship to client.
export const GROLO_CLOUD_RATES = [
  // $0 trial lane: limited-time free, 720p, max 12s. Estimate is
  // always $0 with trial wording; if the trial ends the lane errors
  // honestly instead of ever billing (list price is $0.025/s).
  { kind: 'free-trial', creditsPerSecond: null, usdPerSecond: 0, maxSeconds: 12 },
  // Daily free credits (amount unpublished by provider docs);
  // cheapest model 480p, longer clips use the flash tier rate.
  { kind: 'free-credits', creditsPerSecond: 14.25, longCreditsPerSecond: 18.5, usdPerSecond: 0.1425, maxCredits: 400 },
  { kind: 'free-credits', creditsPerSecond: 2.4, usdPerSecond: 0.03 },
  { kind: 'free-credits', creditsPerSecond: 2.4, usdPerSecond: 0.012 },
  { kind: 'paid', creditsPerSecond: null, usdPerSecond: 0.08 },
  // Free-endpoint lane (server picks it first when its key is set):
  // 720p, one clip up to ~7.9s, $0 trial terms, hard-stops on
  // 402/403/429, never a paid fallback.
  { kind: 'free-endpoint', creditsPerSecond: null, usdPerSecond: 0, maxSeconds: 10 },
];
// Server hard cap: never submit a clip estimated above this, whatever
// the client confirmed. 20s paid worst case is $1.60.
export const GROLO_CLOUD_MAX_USD = 1.6;
export const GROLO_CLOUD_MAX_CREDITS = 48; // default cap; primary lane carries its own

export function cloudEstimate(rate, durationSeconds) {
  const perSec = durationSeconds > 15 && rate.longCreditsPerSecond ? rate.longCreditsPerSecond : rate.creditsPerSecond;
  const credits = rate.flatCredits ?? (perSec ? Math.ceil(perSec * durationSeconds) : null);
  const usd = Math.round(rate.usdPerSecond * durationSeconds * 100) / 100;
  return { kind: rate.kind, durationSeconds, credits, usd,
    label: rate.kind === 'free-trial' ? '$0 (limited-time free trial)'
      : rate.kind === 'free-endpoint' ? '$0 (free endpoint)'
      : credits != null ? `${credits} credits` : `$${usd.toFixed(2)}` };
}
export function allCloudEstimates(durationSeconds) {
  return GROLO_CLOUD_RATES.map((r) => cloudEstimate(r, durationSeconds));
}

/** Validate a cloud submit. Spend-safety: explicit confirmSpend:true and
 *  confirmedLabel must match the server-chosen provider's exact estimate. */
/** chosen = server-picked {provider, estimate} or null when no key set. */
export function validateGroloCloudRequest(body, chosen = null) {
  const input = body && typeof body === 'object' ? body : {};
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) return { error: 'Describe the clip first — one sentence is enough to start.', status: 'Needs your input' };
  if (prompt.length > GROLO_MAX_PROMPT_CHARS) return { error: 'prompt is too long (max 2000 characters).', status: 'Needs your input' };
  const durationSeconds = Number(input.durationSeconds ?? 10);
  if (durationSeconds > GROLO_MAX_DURATION_SECONDS) return { error: 'Grolo clips are limited to 20 seconds for now.', status: 'Needs your input' };
  if (!GROLO_LENGTHS.includes(durationSeconds)) return { error: `Grolo lengths are ${GROLO_LENGTHS.join(' / ')} seconds for now.`, status: 'Needs your input' };
  const rawDialogue = typeof input.dialogue === 'string' ? input.dialogue.trim() : '';
  if (rawDialogue.length > GROLO_MAX_DIALOGUE_CHARS) return { error: 'dialogue is too long (max 500 characters).', status: 'Needs your input' };
  const dialogue = cleanGroloDialogue(rawDialogue);
  if (input.watermark !== undefined && typeof input.watermark !== 'boolean') return { error: 'watermark must be true or false.', status: 'Needs your input' };
  const watermark = input.watermark !== false;
  const idempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) return { error: 'A job id is required so a double-tap can never charge twice.', status: 'Needs your input' };
  if (!chosen) return { status: 'Needs attention',
    error: 'No cloud video key is set on the server yet. Your prompt is safe — add a free-credit key in Vercel env vars, or use the free GPU lane.' };
  const quote = { configured: true, status: 'Ready', estimate: chosen.estimate };
  const est = chosen.estimate;
  if ((est.kind === 'paid' && est.usd > GROLO_CLOUD_MAX_USD) || (est.credits != null && est.credits > (chosen.maxCredits ?? GROLO_CLOUD_MAX_CREDITS))) {
    return { error: `That clip is over the Grolo Cloud safety cap. Nothing was submitted or charged. Pick a shorter length.`, status: 'Needs attention', quote };
  }
  if (input.confirmSpend !== true || input.confirmedLabel !== est.label) {
    return { error: `Confirm the exact cost first: this ${durationSeconds}s clip costs ${est.label}. Nothing was submitted or charged.`,
      status: 'Needs your input', quote, needsConfirmation: true };
  }
  // Character speech, never narration (same rule as the free lane).
  const fullPrompt = dialogue
    ? `${prompt}\nThe character in the scene speaks in character, with synchronized audio, saying: "${dialogue}" No narrator.`
    : prompt;
  return { value: { prompt: fullPrompt, rawPrompt: prompt, durationSeconds, dialogue, watermark, idempotencyKey, provider: chosen.provider, estimate: est } };
}

/** Map any provider status to the shared status language + plain copy. */
export function cloudStatusCopy(rawStatus, detail = '') {
  const s = String(rawStatus || '').toLowerCase();
  if (['queued', 'pending', 'waiting'].includes(s)) return { status: 'Waiting', note: 'In the cloud queue. You can leave — your job and draft are saved.' };
  if (['running', 'in_progress', 'processing', 'generating'].includes(s)) return { status: 'Working', note: 'Grolo Cloud is rendering your clip (usually about a minute).' };
  if (['ready', 'completed', 'done', 'succeeded'].includes(s)) return { status: 'Done', note: 'Your clip is ready below.' };
  if (['failed', 'cancelled', 'expired', 'error'].includes(s)) return { status: 'Needs attention',
    note: `The cloud render did not finish${detail ? `: ${detail}` : ''}. Your prompt is safe and failed jobs are not charged. Next: tap Queue again, or switch to the free GPU lane.` };
  return { status: 'Working', note: 'Checking on your clip…' };
}
export function cloudHttpErrorCopy(httpStatus) {
  if (httpStatus === 402) return { status: 'Needs attention', error: 'Cloud credits are used up for now. Nothing was charged for this clip and your prompt is safe. Free daily credits refresh daily (exact amount is not published, and some video models may need purchased credits). Next: use the Macher alt lane (free, slower — about 72 min), or try again tomorrow. Nothing switches automatically.' };
  if (httpStatus === 401 || httpStatus === 403) return { status: 'Needs attention', error: 'The cloud video key on the server was rejected. Nothing was charged and your prompt is safe. Next: check the key in Vercel env vars, or use the free GPU lane.' };
  if (httpStatus === 409) return { status: 'Needs attention', error: 'The live price changed from the confirmed estimate, so nothing was submitted or charged. Your prompt is safe. Next: check the new estimate and confirm again.' };
  if (httpStatus === 429) return { status: 'Waiting', error: 'The cloud lane is rate-limited right now. Nothing was charged. Next: wait a minute and try again, or use the free GPU lane.' };
  if ([500, 502, 503, 504].includes(httpStatus)) return { status: 'Needs attention', error: `The cloud lane is temporarily unavailable (${httpStatus}). Nothing was charged for this clip and your prompt is safe. Next: wait a few minutes and tap Queue again, or use the Macher alt lane (free, slower — about 72 min). Nothing switches automatically.` };
  return { status: 'Needs attention', error: `The cloud lane returned an error (${httpStatus}). Nothing was charged for this clip and your prompt is safe. Next: try again, or use the free GPU lane.` };
}
