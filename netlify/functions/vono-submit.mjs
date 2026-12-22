// POST /api/vono-submit — Grolo Vono 0.2 Phase E synthesis queue.
// Gated + approval-required before GPU burn. No runner = honest 503,
// never ElevenLabs labelled as Vono.
import { json, parseBody, accessGate } from '../lib/shared.mjs';
import { validateVonoRequest } from '../../shared/vono.mjs';
import { submitVono, vonoStatus } from '../lib/vono.mjs';

export async function handler(event) {
  if (event.httpMethod === 'GET') {
    const blocked = await accessGate(event);
    if (blocked) return blocked;
    return json(200, vonoStatus());
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.' });
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body) return json(400, { error: 'Request body must be valid JSON.' });
  const checked = validateVonoRequest(body);
  if (checked.error) return json(400, { error: checked.error });
  try {
    return json(202, await submitVono(checked.value));
  } catch (err) {
    return json(err.approvalRequired ? 403 : err.missingSecret ? 503 : 502, {
      error: err.message,
      ...(err.approvalRequired ? { approvalRequired: true } : {}),
      ...(err.missingSecret ? { missingSecret: err.missingSecret, vono: vonoStatus() } : {}),
    });
  }
}
