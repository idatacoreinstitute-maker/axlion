// POST /.netlify/functions/grolo-submit
// Body: { prompt, durationSeconds, steps, dialogue }
//
// Grolo verified spec (v26): dense Wan2.1-T2V-14B, INT4/NF4, fp16, ~14GB,
// Kaggle T4 x2 queued job. 4 steps, guidance 1.0, stitched 81-frame
// segments, raw 832x480/16fps, finished 720x480/24fps. ~35 min GPU per
// segment; a 10s clip takes ~80 min. Not in-browser, not a trained LoRA.
// Clip limit: 20 seconds max for now.
//
// Audio rules (hard): NO narrator — speech is the character in the scene,
// in character. NO Kokoro, no gTTS — ElevenLabs only (Daniel,
// eleven_turbo_v2_5), server-side. Animal sounds + ambience must be real
// open-license internet recordings with attribution recorded; never
// synthesized. Final mix: mono AAC 24kHz, channels=1, ambience ducked
// under speech. (The notebook owns the final mux.)
//
// HONEST STATUS: Kaggle's kernels/push API runs a notebook version; it does
// not inject environment variables / parameters (GROLO_PROMPT etc.) into an
// existing private notebook run. Injecting parameters would require pulling
// the notebook source, rewriting it with the job parameters, and pushing a
// new version — that flow is NOT wired or tested yet, and doing it blind
// could overwrite the working v26 notebook. So this function validates
// everything, checks the exact secret names, and then returns an exact
// honest error instead of faking a job ID or a success. It also does not
// spend ElevenLabs credits generating dialogue audio it cannot yet deliver
// to the notebook.
import {
  json,
  parseBody,
  secretStatus,
  GROLO_MAX_DURATION_SECONDS,
  GROLO_OVER_LIMIT_MESSAGE,
  GROLO_NOTEBOOK,
  accessGate,
} from '../lib/shared.mjs';

const ALLOWED_LENGTHS = [5, 10, 15, 20];

export async function handler(event) {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed. Use POST.' });
  }
  const blocked = accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body) return json(400, { error: 'Request body must be valid JSON.' });

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) return json(400, { error: 'A Grolo prompt is required.' });

  const durationSeconds = Number(body.durationSeconds ?? 10);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return json(400, { error: 'durationSeconds must be a positive number.' });
  }
  if (durationSeconds > GROLO_MAX_DURATION_SECONDS) {
    return json(400, { error: GROLO_OVER_LIMIT_MESSAGE });
  }
  if (!ALLOWED_LENGTHS.includes(durationSeconds)) {
    return json(400, {
      error: `Grolo lengths are ${ALLOWED_LENGTHS.join(' / ')} seconds for now.`,
    });
  }

  const steps = Number(body.steps ?? 4);
  if (!Number.isInteger(steps) || steps < 1 || steps > 50) {
    return json(400, { error: 'steps must be a whole number between 1 and 50 (default 4).' });
  }

  const dialogue = typeof body.dialogue === 'string' ? body.dialogue.trim() : '';
  if (dialogue.length > 500) {
    return json(400, { error: 'dialogue is too long (max 500 characters).' });
  }

  const secrets = secretStatus();
  if (!secrets.kaggleReady) {
    return json(503, {
      error:
        'Missing server secret: KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY). ' +
        'Add it in Netlify (Site settings → Environment variables), then redeploy. ' +
        'No Grolo job was submitted.',
      missingSecret: 'KAGGLE_API_TOKEN',
    });
  }
  if (dialogue && !secrets.ELEVENLABS_API_KEY) {
    return json(503, {
      error:
        'Missing server secret: ELEVENLABS_API_KEY. Character dialogue needs ElevenLabs ' +
        '(Daniel, eleven_turbo_v2_5). Add ELEVENLABS_API_KEY in Netlify, then redeploy. ' +
        'No Grolo job was submitted.',
      missingSecret: 'ELEVENLABS_API_KEY',
    });
  }

  // Secrets are present, but parameter injection is not wired yet (see header).
  // Return the exact parameters that WOULD be submitted, and say plainly that
  // nothing was submitted. Never fake a job ID.
  return json(501, {
    error:
      `Grolo submission is not wired yet: Kaggle's API cannot inject GROLO_* parameters ` +
      `into the existing private notebook ${GROLO_NOTEBOOK} without pulling its source, ` +
      `rewriting it with the job parameters, and pushing a new version. That flow has not ` +
      `been built or tested, so no job was submitted and no ElevenLabs audio was generated. ` +
      `Next step: wire + test notebook param injection against ${GROLO_NOTEBOOK} ` +
      `(GPU T4, internet on), then this function can return a real job ID.`,
    notWired: 'kaggle-param-injection',
    wouldSubmit: {
      notebook: GROLO_NOTEBOOK,
      GROLO_PROMPT: prompt,
      GROLO_DURATION_SECONDS: durationSeconds,
      GROLO_MAX_DURATION_SECONDS: GROLO_MAX_DURATION_SECONDS,
      GROLO_STEPS: steps,
      GROLO_DIALOGUE: dialogue,
    },
  });
}
