// GET /api/grolo-cloud-status?action=quote&durationSeconds=10
// GET /api/grolo-cloud-status?provider=reviral&jobId=...&statusUrl=...
// GET /api/grolo-cloud-status?action=content&jobId=... (paid-lane proxy)
// Gate first, like every credit-spending endpoint.
import { json, accessGate } from '../lib/shared.mjs';
import { pollCloudJob, downloadCloudContent, cloudQuote } from '../lib/groloCloud.mjs';
import { budgetSnapshot } from '../lib/nvidiaBudget.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'GET') return json(405, { error: 'Method not allowed. Use GET.' });
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const q = event.queryStringParameters || {};
  if (q.action === 'budget') {
    return json(200, { status: 'Ready', budget: budgetSnapshot() });
  }
  if (q.action === 'quote') {
    const d = Number(q.durationSeconds ?? 10);
    return json(200, cloudQuote(process.env, [5, 10, 15, 20].includes(d) ? d : 10, q.engine === 'lite' ? 'lite' : 'primary'));
  }
  if (q.action === 'content') {
    const bytes = await downloadCloudContent(q.jobId || '', process.env, fetch, q.provider || null);
    if (!bytes) return json(502, { error: 'Could not download the finished clip. Your job is safe — try again.', status: 'Needs attention' });
    return { statusCode: 200, headers: { 'content-type': 'video/mp4' },
      body: bytes.toString('base64'), isBase64Encoded: true };
  }
  const provider = ['cosmos', 'agnes', 'seedance', 'reviral', 'reviral-veo', 'toapis', 'openrouter'].includes(q.provider) ? q.provider : null;
  if (!provider || !q.jobId) return json(400, { error: 'provider and jobId are required.', status: 'Needs your input' });
  const result = await pollCloudJob({ provider, jobId: q.jobId, statusUrl: q.statusUrl || null });
  if (!result.ok) return json(502, { error: result.error, status: result.status,
    upstreamStatus: result.upstreamStatus || null, upstreamDetail: result.upstreamDetail || null,
    upstreamRequestId: result.upstreamRequestId || null });
  const { ok, ...rest } = result;
  if (rest.videoUrl?.startsWith('__proxy__:')) {
    rest.videoUrl = `/api/grolo-cloud-status?action=content&provider=${encodeURIComponent(provider)}&jobId=${encodeURIComponent(q.jobId)}`;
    rest.videoUrlNeedsGateHeader = true;
  }
  return json(200, rest);
}
