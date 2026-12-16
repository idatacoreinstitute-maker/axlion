// GET /api/stillmin-status?jobId=stillmin_... — poll Kaggle,
// return finished PNG URL when done. Exact errors, never faked.
import { json, accessGate } from '../lib/shared.mjs';
import { resolveConfig } from '../lib/config.mjs';
import { decodeStillminJobId, getStillminJobStatus } from '../lib/stillmin.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'GET') return json(405, { error: 'Method not allowed. Use GET.' });
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const jobId = event.queryStringParameters?.jobId || '';
  if (!jobId) return json(400, { error: 'jobId query parameter is required.' });
  let job;
  try { job = decodeStillminJobId(jobId); } catch (err) {
    return json(400, { error: err.message, jobId });
  }
  if (!resolveConfig().kaggleReady) {
    return json(503, {
      error: 'Missing server secret: KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY). '
        + 'Afraz step: paste KAGGLE_API_TOKEN in Vercel Production env, then redeploy.',
      missingSecret: 'KAGGLE_API_TOKEN', jobId,
    });
  }
  try {
    return json(200, { jobId, ...(await getStillminJobStatus(job)) });
  } catch (err) {
    return json(err.missingSecret ? 503 : 502, { error: err.message, jobId });
  }
}
