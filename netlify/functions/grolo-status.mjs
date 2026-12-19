// GET /api/grolo-status?jobId=grolo_...
// Polls a real Grolo Kaggle job: session status, and when complete the
// finished mp4 URL from session output (audio mux preferred). Returns
// queued/running/done/failed with exact errors. Never holds the function
// open waiting for Kaggle — the client polls every 60s.
import { json, secretStatus, accessGate } from '../lib/shared.mjs';
import { decodeJobId, getGroloJobStatus } from '../lib/grolo.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'GET') {
    return json(405, { error: 'Method not allowed. Use GET.' });
  }
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const jobId = event.queryStringParameters?.jobId || '';
  if (!jobId) {
    return json(400, { error: 'jobId query parameter is required.' });
  }
  let job;
  try {
    job = decodeJobId(jobId);
  } catch (err) {
    return json(400, { error: err.message, jobId });
  }
  if (!secretStatus().kaggleReady) {
    return json(503, {
      error:
        'Missing server secret: KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY). ' +
        "Add it in the host's environment variables, then redeploy.",
      missingSecret: 'KAGGLE_API_TOKEN',
      jobId,
    });
  }
  try {
    const result = await getGroloJobStatus(job);
    const stage = job.stage ?? 'final';
    return json(200, {
      jobId, ...result, stage,
      stageLabel:
        stage === 'preview240'
          ? 'Macher 240p grainy preview — NOT final quality'
          : stage === 'refine'
            ? 'Upscale + refine — exact final settings, A/B unproven'
            : 'Direct exact final (no 240p preview)',
      approvalRequired: stage === 'preview240' && result.status === 'done',
      ...(stage === 'preview240' && result.videoUrl ? { previewUrl: result.videoUrl } : {}),
    });
  } catch (err) {
    return json(err.missingSecret ? 503 : 502, {
      error: err.message,
      jobId,
      ...(err.missingSecret ? { missingSecret: err.missingSecret } : {}),
    });
  }
}
