// Arkon shared cloud family computer endpoint (/api/neoi-cloud).
// UI actions sit behind the Axlion security-code gate, always.
// Runner actions (runner-claim/complete/fail) authenticate with
// NEOI_RUNNER_TOKEN instead — the Render runner never holds
// Afraz's access code. See netlify/lib/neoiCloud.mjs.
import { accessGate, json, parseBody } from '../lib/shared.mjs';
import { handleNeoiCloud } from '../lib/neoiCloud.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Use POST with { action, ... }.' });
  }
  const body = parseBody(event);
  const action = String(body?.action ?? '');
  if (!action.startsWith('runner-')) {
    const blocked = await accessGate(event);
    if (blocked) return blocked;
  }
  return handleNeoiCloud(event);
}
