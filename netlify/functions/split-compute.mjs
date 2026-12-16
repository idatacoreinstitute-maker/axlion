// POST /.netlify/functions/split-compute — gated (spends Groq quota
// for the Qwen calculation lane). Body: {profile,width,height,apps,userMode}
import { json, parseBody, accessGate } from '../lib/shared.mjs';
import { splitCompute } from '../lib/splitCompute.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.' });
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body) return json(400, { error: 'Invalid JSON body.' });
  const result = await splitCompute(body);
  return json(200, result);
}
