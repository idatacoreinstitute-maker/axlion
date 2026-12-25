// Server-side Grolo Cloud provider chain. Keys read ONLY here from env;
// never sent to client/repo. Free-credit providers first, paid last.
// Verified contracts (2026-12-24/25):
//  Reviral: POST https://reviral.ai/api/v1/generate-media
//    {model:'muse-video-2-720p',prompt,durationSec,resolution:'720p',
//     aspectRatio:'16:9',generateAudio:true,maxCredits} + Idempotency-Key
//    -> {data:{jobId,creditsCharged,status:'queued',statusUrl}}
//    poll statusUrl -> {data:{status:'ready',outputUrl}}; 402 no credits,
//    409 price_changed (maxCredits lock), failed jobs refunded.
//  ToAPIs: POST https://api.toapis.com/v1/videos/generations
//    {model:'muse-video-2',prompt,duration,aspect_ratio,generate_audio}
//    -> {id,status}; poll GET .../generations/{id} -> status completed,
//    result.data[0].url. Pricing claim unverified; estimate shown first.
//  OpenRouter: POST https://openrouter.ai/api/v1/videos
//    {model:'meta/muse-video-2',prompt,duration,resolution:'720p',
//     aspect_ratio:'16:9',generate_audio:true} + Idempotency-Key
//    -> {id,polling_url,status}; poll -> completed + urls[]/unsigned_urls[].
import { cloudHttpErrorCopy, cloudStatusCopy, cloudEstimate, allCloudEstimates, GROLO_CLOUD_RATES } from '../../shared/groloCloud.mjs';

export const CLOUD_PROVIDERS = [
  { id: 'reviral', envKey: 'REVIRAL_API_KEY', rate: GROLO_CLOUD_RATES[0] },
  { id: 'toapis', envKey: 'TOAPIS_API_KEY', rate: GROLO_CLOUD_RATES[1] },
  { id: 'openrouter', envKey: 'OPENROUTER_API_KEY', rate: GROLO_CLOUD_RATES[2] },
];
export function pickCloudProvider(env = process.env) {
  const p = CLOUD_PROVIDERS.find((x) => env[x.envKey]);
  return p ? { provider: p.id, estimateFor: (d) => cloudEstimate(p.rate, d) } : null;
}
export function cloudQuote(env, durationSeconds) {
  const chosen = pickCloudProvider(env);
  if (!chosen) return { configured: false, status: 'Needs attention',
    error: 'No cloud video key is set on the server yet. Your prompt is safe — add a free-credit key (REVIRAL_API_KEY) in Vercel env vars, or use the free GPU lane.',
    estimates: allCloudEstimates(durationSeconds) };
  return { configured: true, status: 'Ready', estimate: chosen.estimateFor(durationSeconds),
    estimates: allCloudEstimates(durationSeconds) };
}

const MODELS = { reviral: 'muse-video-2-720p', toapis: 'muse-video-2', openrouter: 'meta/muse-video-2' };

async function call(fetchFn, url, key, opts = {}) {
  const res = await fetchFn(url, { ...opts, headers: {
    Authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(opts.headers || {}) } });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  return { httpStatus: res.status, ok: res.ok, data };
}

export async function submitCloudJob(value, env = process.env, fetchFn = fetch) {
  const { provider, prompt, durationSeconds, estimate, idempotencyKey } = value;
  const key = env[{ reviral: 'REVIRAL_API_KEY', toapis: 'TOAPIS_API_KEY', openrouter: 'OPENROUTER_API_KEY' }[provider]];
  if (!key) return { ok: false, httpStatus: 503, ...cloudHttpErrorCopy(401),
    error: 'No cloud video key is set on the server yet. Nothing was charged and your prompt is safe. Next: add REVIRAL_API_KEY in Vercel env vars, or use the free GPU lane.' };
  let r;
  if (provider === 'reviral') {
    r = await call(fetchFn, 'https://reviral.ai/api/v1/generate-media', key, { method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ model: MODELS.reviral, prompt, durationSec: durationSeconds,
        resolution: '720p', aspectRatio: '16:9', generateAudio: true, maxCredits: estimate.credits }) });
    if (r.ok && r.data?.data?.jobId) return { ok: true, provider, jobId: r.data.data.jobId,
      statusUrl: r.data.data.statusUrl || `/api/v1/jobs/${r.data.data.jobId}`,
      creditsCharged: r.data.data.creditsCharged ?? estimate.credits, estimate };
  } else if (provider === 'toapis') {
    r = await call(fetchFn, 'https://api.toapis.com/v1/videos/generations', key, { method: 'POST',
      body: JSON.stringify({ model: MODELS.toapis, prompt, duration: durationSeconds,
        aspect_ratio: '16:9', generate_audio: true, client_business_id: idempotencyKey }) });
    const id = r.data?.id || r.data?.task_id;
    if (r.ok && id) return { ok: true, provider, jobId: id, estimate };
  } else {
    r = await call(fetchFn, 'https://openrouter.ai/api/v1/videos', key, { method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ model: MODELS.openrouter, prompt, duration: durationSeconds,
        resolution: '720p', aspect_ratio: '16:9', generate_audio: true }) });
    if (r.ok && r.data?.id) return { ok: true, provider, jobId: r.data.id,
      statusUrl: r.data.polling_url || null, estimate };
  }
  return { ok: false, provider, httpStatus: r.httpStatus, ...cloudHttpErrorCopy(r.httpStatus) };
}

function safePollUrl(provider, jobId, statusUrl) {
  if (provider === 'reviral') {
    if (statusUrl && /^\/api\/v1\/jobs\/[A-Za-z0-9-]+$/.test(statusUrl)) return `https://reviral.ai${statusUrl}`;
    return `https://reviral.ai/api/v1/jobs/${encodeURIComponent(jobId)}`;
  }
  if (provider === 'toapis') return `https://api.toapis.com/v1/videos/generations/${encodeURIComponent(jobId)}`;
  // OpenRouter polling_url may be a regional host; only trust openrouter.ai.
  try { const u = new URL(statusUrl);
    if (u.protocol === 'https:' && /(^|\.)openrouter\.ai$/.test(u.hostname) && u.pathname.startsWith('/api/v1/videos/')) return u.href;
  } catch { /* fall through */ }
  return `https://openrouter.ai/api/v1/videos/${encodeURIComponent(jobId)}`;
}

export async function pollCloudJob({ provider, jobId, statusUrl }, env = process.env, fetchFn = fetch) {
  const key = env[{ reviral: 'REVIRAL_API_KEY', toapis: 'TOAPIS_API_KEY', openrouter: 'OPENROUTER_API_KEY' }[provider]];
  if (!key) return { ok: false, httpStatus: 503, ...cloudHttpErrorCopy(401) };
  const r = await call(fetchFn, safePollUrl(provider, jobId, statusUrl), key, { method: 'GET' });
  if (!r.ok) return { ok: false, provider, httpStatus: r.httpStatus, ...cloudHttpErrorCopy(r.httpStatus) };
  const d = r.data?.data && provider === 'reviral' ? r.data.data : r.data;
  const raw = d?.status || '';
  const copy = cloudStatusCopy(raw, d?.error?.message || d?.error || '');
  let videoUrl = null;
  if (copy.status === 'Done') {
    videoUrl = d.outputUrl || d.output_url || d.result?.data?.[0]?.url || d.urls?.[0] || null;
    // OpenRouter unsigned_urls need the key: proxy through our status fn.
    if (!videoUrl && d.unsigned_urls?.[0]) videoUrl = `__proxy__:${jobId}`;
    if (!videoUrl) return { ok: true, provider, jobId, status: 'Needs attention', rawStatus: raw,
      error: 'The cloud render finished but no video link came back. Your prompt is safe. Next: queue it again or use the free GPU lane.' };
  }
  return { ok: true, provider, jobId, status: copy.status, note: copy.note, rawStatus: raw,
    ...(videoUrl ? { videoUrl } : {}),
    ...(copy.status === 'Needs attention' ? { error: copy.note } : {}) };
}

/** Download bytes for OpenRouter unsigned content (key stays server-side). */
export async function downloadCloudContent(jobId, env = process.env, fetchFn = fetch) {
  const key = env.OPENROUTER_API_KEY;
  if (!key || !/^[A-Za-z0-9_-]+$/.test(jobId)) return null;
  const res = await fetchFn(`https://openrouter.ai/api/v1/videos/${encodeURIComponent(jobId)}/content?index=0`,
    { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}
