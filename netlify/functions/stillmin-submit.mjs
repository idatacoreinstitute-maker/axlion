// POST /api/stillmin-submit — Grolo Stillmin image composer.
// Gated; queues Z-Image-Turbo (bf16) on Kaggle T4 via the
// smoke-verified private notebook. Cold run takes minutes
// (model download/load + ~133s gen at 832x480), never seconds.
import { json, parseBody, accessGate } from '../lib/shared.mjs';
import { resolveConfig } from '../lib/config.mjs';
import { submitStillmin, STILLMIN_NOTEBOOK } from '../lib/stillmin.mjs';
import { validateStillminRequest } from '../../shared/stillminValidation.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.' });
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body) return json(400, { error: 'Request body must be valid JSON.' });
  const checked = validateStillminRequest(body);
  if (checked.error) return json(400, { error: checked.error });
  if (!resolveConfig().kaggleReady) {
    return json(503, {
      error: 'Missing server secret: KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY). '
        + 'Afraz step: paste KAGGLE_API_TOKEN in Vercel Production env, then redeploy. '
        + 'No Stillmin job was submitted.',
      missingSecret: 'KAGGLE_API_TOKEN',
      afrazStep: 'Afraz pastes KAGGLE_API_TOKEN in Vercel Production env, then redeploy.',
    });
  }
  try {
    const result = await submitStillmin(checked.value);
    return json(202, {
      ...result, status: 'queued', notebook: STILLMIN_NOTEBOOK,
      model: 'Z-Image-Turbo bf16 on Kaggle T4',
      size: checked.value.size, seed: checked.value.seed, watermark: checked.value.watermark,
      note: 'Stillmin cold runs take minutes (model load + generation). Poll stillmin-status.',
    });
  } catch (err) {
    return json(err.missingSecret ? 503 : 502, {
      error: err.message,
      ...(err.missingSecret ? { missingSecret: err.missingSecret } : {}),
    });
  }
}
