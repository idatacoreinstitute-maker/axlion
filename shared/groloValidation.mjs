// Pure Grolo request validation shared by the server submit function
// (netlify/functions/grolo-submit.mjs) and Self-Heal Break Lab
// (src/selfHeal.ts). One implementation, so break tests attack the real
// 20-second cap and field limits instead of a copy that can drift.
// Validation only — this module never calls Kaggle, ElevenLabs, or Groq.

export const GROLO_MAX_DURATION_SECONDS = 20;
export const GROLO_LENGTHS = [5, 10, 15, 20];
export const GROLO_OVER_LIMIT_MESSAGE =
  'Grolo clips are limited to 20 seconds for now.';
export const GROLO_MAX_PROMPT_CHARS = 2000;
export const GROLO_MAX_DIALOGUE_CHARS = 500;

/**
 * Validate a Grolo submit body. Returns { value } with normalized
 * prompt/durationSeconds/steps/dialogue, or { error } with the exact
 * message the submit function has always returned. Check order is
 * preserved from the original inline validation.
 */
export function validateGroloRequest(body) {
  const input = body && typeof body === 'object' ? body : {};

  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) return { error: 'A Grolo prompt is required.' };
  if (prompt.length > GROLO_MAX_PROMPT_CHARS) {
    return { error: 'prompt is too long (max 2000 characters).' };
  }

  const durationSeconds = Number(input.durationSeconds ?? 10);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { error: 'durationSeconds must be a positive number.' };
  }
  if (durationSeconds > GROLO_MAX_DURATION_SECONDS) {
    return { error: GROLO_OVER_LIMIT_MESSAGE };
  }
  if (!GROLO_LENGTHS.includes(durationSeconds)) {
    return {
      error: `Grolo lengths are ${GROLO_LENGTHS.join(' / ')} seconds for now.`,
    };
  }

  const steps = Number(input.steps ?? 4);
  if (!Number.isInteger(steps) || steps < 1 || steps > 50) {
    return { error: 'steps must be a whole number between 1 and 50 (default 4).' };
  }

  const dialogue = typeof input.dialogue === 'string' ? input.dialogue.trim() : '';
  if (dialogue.length > GROLO_MAX_DIALOGUE_CHARS) {
    return { error: 'dialogue is too long (max 500 characters).' };
  }

  return { value: { prompt, durationSeconds, steps, dialogue } };
}
