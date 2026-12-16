// GET /api/quota — service usage only (Render/Groq/ElevenLabs/Kaggle/
// Lightning/AgentMail), behind the security-code gate like /api/status.
// Unknown stays unknown; see lib/quota.mjs. ?format=text returns
// Label|used|total|unit|note lines for the tiny-os Quota app, which
// reads them from /root/quota.txt (dropped via the virtual SSD — the
// guest never holds the access code or any provider key).
import { json, accessGate } from '../lib/shared.mjs';
import { collectQuota, quotaText } from '../lib/quota.mjs';

let cache = { at: 0, quota: null };

export async function handler(event) {
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method not allowed. Use GET.' });
  }
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  if (!cache.quota || Date.now() - cache.at > 60_000) {
    cache = { at: Date.now(), quota: await collectQuota() };
  }
  if (event.queryStringParameters?.format === 'text') {
    return {
      statusCode: 200,
      headers: { 'content-type': 'text/plain' },
      body: quotaText(cache.quota),
    };
  }
  return json(200, cache.quota);
}
