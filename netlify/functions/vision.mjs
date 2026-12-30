// POST /api/vision — Astra vision lane. Gate first, key server-side
// only, branded copy only. Body: { prompt, imageDataUrl }.
import { json, parseBody, accessGate } from '../lib/shared.mjs';
import { validateVisionRequest, runVision, validateJudgeRequest, runClipJudge } from '../lib/vision.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.', status: 'Needs your input' });
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body) return json(400, { error: 'Request body must be valid JSON.', status: 'Needs your input' });
  if (body.mode === 'judge') {
    const jc = validateJudgeRequest(body);
    if (jc.error) return json(400, { error: jc.error, status: jc.status });
    const jr = await runClipJudge(jc.value);
    if (!jr.ok) return json(jr.httpStatus, { error: jr.error, status: jr.status,
      ...(jr.waitSeconds ? { waitSeconds: jr.waitSeconds, budget: jr.budget } : {}) });
    const { ok, ...rest } = jr;
    return json(200, rest);
  }
  const checked = validateVisionRequest(body);
  if (checked.error) return json(400, { error: checked.error, status: checked.status });
  const result = await runVision(checked.value);
  if (!result.ok) return json(result.httpStatus, { error: result.error, status: result.status,
    ...(result.waitSeconds ? { waitSeconds: result.waitSeconds, budget: result.budget } : {}) });
  return json(200, { message: { role: 'assistant', content: result.content }, status: result.status, lane: result.lane, budget: result.budget });
}
