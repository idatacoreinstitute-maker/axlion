// POST /api/grolo-cloud-submit — Grolo Cloud lane (provider chain,
// free-credit first). Spend-safe: exact estimate must be confirmed by
// the client, server hard cap, idempotency key required. Gate first.
import { json, parseBody, accessGate } from '../lib/shared.mjs';
import { validateGroloCloudRequest, GROLO_CLOUD_LABEL } from '../../shared/groloCloud.mjs';
import { submitCloudJob, pickCloudProvider } from '../lib/groloCloud.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.' });
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body) return json(400, { error: 'Request body must be valid JSON.', status: 'Needs your input' });
  const d = Number(body.durationSeconds ?? 10);
  const picked = pickCloudProvider(process.env, body.engine === 'lite' ? 'lite' : 'primary',
    [5, 10, 15, 20].includes(d) ? d : 10);
  const checked = validateGroloCloudRequest(body,
    picked ? { provider: picked.provider, maxCredits: picked.maxCredits, estimate: picked.estimateFor([5,10,15,20].includes(d) ? d : 10) } : null);
  if (checked.error) return json(checked.needsConfirmation ? 409 : 400,
    { error: checked.error, status: checked.status, quote: checked.quote || null });
  const result = await submitCloudJob(checked.value);
  if (!result.ok) return json(result.status === 'Waiting' ? 429 : result.httpStatus === 402 ? 402 : 502,
    { error: result.error, status: result.status, upstreamStatus: result.upstreamStatus || null,
      upstreamDetail: result.upstreamDetail || null, upstreamRequestId: result.upstreamRequestId || null,
      ...(result.waitSeconds ? { waitSeconds: result.waitSeconds, budget: result.budget } : {}) });
  return json(202, { jobId: result.jobId, provider: result.provider, statusUrl: result.statusUrl || null,
    status: result.status || 'Waiting', lane: GROLO_CLOUD_LABEL, estimate: result.estimate,
    ...(result.budget ? { budget: result.budget } : {}),
    ...(result.videoUrl ? { videoUrl: result.videoUrl } : {}),
    creditsCharged: result.creditsCharged ?? null,
    watermark: checked.value.watermark,
    watermarkNote: checked.value.watermark
      ? 'Watermark toggle is on, but cloud clips cannot have the pill burned in yet — Axlion shows the Grolo label over the player instead. The downloaded file itself has no burned-in pill.'
      : 'Watermark off for this clip.',
    note: result.note || 'Grolo Cloud is rendering (usually about a minute). Poll grolo-cloud-status.' });
}
