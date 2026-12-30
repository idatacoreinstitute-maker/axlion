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
import { tryAcquireBudget, budgetSnapshot, budgetWaitingCopy } from './nvidiaBudget.mjs';

// Agnes (parent-owned account, AGNES_API_KEY): agnes-video-2.5-flash
//   ONLY, 720P, seconds "4"-"12", $0/s limited-time trial (list
//   $0.025/s). Create POST https://apihub.agnes-ai.com/v1/videos
//   {model,prompt,mode:'text',seconds,size:'720P',aspect_ratio,n:1}
//   -> video_id; poll GET https://apihub.agnes-ai.com/agnesapi
//   ?video_id=..&model_name=agnes-video-2.5-flash -> status + url.
//   Never fall back to a paid Agnes model: trial end = honest error.
// Chain: Agnes $0 trial first (<=12s), Seedance daily-free (Mini 480p
// 14.25cr/s <=15s, Flash 480p 18.5cr/s for 20s; daily amount
// unpublished, docs note some video models need purchased credits),
// then Muse Video 2 lanes. Engine 'lite' = Veo 3.1 Lite via Reviral
// (veo-3.1-lite, flat 12 credits, 8s only, no sound).
export const CLOUD_PROVIDERS = [
  // Free-endpoint video lane first when NVIDIA_API_KEY is set
  // (parent-owned account; synchronous text2video, b64 MP4 back).
  { id: 'cosmos', envKey: 'NVIDIA_API_KEY', rate: GROLO_CLOUD_RATES[5] },
  { id: 'agnes', envKey: 'AGNES_API_KEY', rate: GROLO_CLOUD_RATES[0] },
  { id: 'seedance', envKey: 'SEEDANCE_API_KEY', rate: GROLO_CLOUD_RATES[1] },
  { id: 'reviral', envKey: 'REVIRAL_API_KEY', rate: GROLO_CLOUD_RATES[2] },
  { id: 'toapis', envKey: 'TOAPIS_API_KEY', rate: GROLO_CLOUD_RATES[3] },
  { id: 'openrouter', envKey: 'OPENROUTER_API_KEY', rate: GROLO_CLOUD_RATES[4] },
];
export const VEO_LITE_RATE = { kind: 'free-credits', flatCredits: 12, creditsPerSecond: 1.5, usdPerSecond: 0.01875 };
export function pickCloudProvider(env = process.env, engine = 'primary', durationSeconds = 10) {
  if (engine === 'lite') {
    return env.REVIRAL_API_KEY
      ? { provider: 'reviral-veo', estimateFor: () => cloudEstimate(VEO_LITE_RATE, 8) } : null;
  }
  // $0 trial lane caps at 12s; longer clips route to the next lane.
  const p = CLOUD_PROVIDERS.find((x) => env[x.envKey]
    && (!x.rate.maxSeconds || durationSeconds <= x.rate.maxSeconds));
  return p ? { provider: p.id, maxCredits: p.rate.maxCredits, estimateFor: (d) => cloudEstimate(p.rate, d) } : null;
}
export function cloudQuote(env, durationSeconds, engine = 'primary') {
  const chosen = pickCloudProvider(env, engine, durationSeconds);
  if (!chosen) return { configured: false, status: 'Needs attention', budget: budgetSnapshot(),
    error: engine === 'lite'
      ? 'Grolo Cloud Lite needs REVIRAL_API_KEY set on the server. Your prompt is safe — add it in Vercel env vars, or use the primary cloud lane / free GPU lane.'
      : 'No cloud video key is set on the server yet. Your prompt is safe — add a free-lane key in Vercel env vars, or use the free GPU lane.',
    estimates: allCloudEstimates(durationSeconds) };
  return { configured: true, status: 'Ready', budget: budgetSnapshot(), estimate: chosen.estimateFor(durationSeconds),
    ...(engine === 'lite' ? { note: 'Grolo Cloud Lite makes one fixed 8s clip, no sound, flat 12 credits.' }
      : chosen.provider === 'cosmos' ? { note: 'Grolo Cloud free-endpoint lane: 720p, one clip up to about 7.9s, fictional/drawn prompts only. The provider watermark is burned in; the Grolo label still shows over the player per your toggle. If the trial ends this lane stops — it never bills silently.' }
      : chosen.provider === 'agnes' ? { note: 'Grolo Cloud $0 trial lane: 720p, up to 12s, limited-time free. If the trial ends this lane stops — it never bills silently.' }
      : env.AGNES_API_KEY && durationSeconds > 12 ? { note: 'The $0 trial lane caps at 12s, so this longer clip uses the next cloud lane.' } : {}),
    estimates: allCloudEstimates(durationSeconds) };
}

const MODELS = { agnes: 'agnes-video-2.5-flash', reviral: 'muse-video-2-720p', 'reviral-veo': 'veo-3.1-lite', toapis: 'muse-video-2', openrouter: 'meta/muse-video-2' };
const ENV_KEYS = { cosmos: 'NVIDIA_API_KEY', agnes: 'AGNES_API_KEY', seedance: 'SEEDANCE_API_KEY', reviral: 'REVIRAL_API_KEY', 'reviral-veo': 'REVIRAL_API_KEY', toapis: 'TOAPIS_API_KEY', openrouter: 'OPENROUTER_API_KEY' };

function safeUpstreamDetail(value) {
  const raw = typeof value === 'string' ? value
    : value && typeof value === 'object'
      ? value.detail || value.message || value.error?.message || value.error || value.code || ''
      : '';
  return String(raw || '')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk|api)[-_][A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/agnes(?:[-_ ]?ai|[-_ ]video[-_ ]2\.5(?:[-_ ]flash)?)?/gi, 'cloud lane')
    .replace(/nvidia|cosmos3?(?:[-_ ]?nano)?/gi, 'cloud lane')
    .replace(/\bnvapi-[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

async function call(fetchFn, url, key, opts = {}) {
  let res;
  try {
    res = await fetchFn(url, { ...opts, headers: {
      Authorization: `Bearer ${key}`, 'content-type': 'application/json', Accept: 'application/json', ...(opts.headers || {}) } });
  } catch (err) {
    return { httpStatus: 502, ok: false, data: null,
      detail: safeUpstreamDetail(`network error: ${err?.name || 'Error'} ${err?.message || ''}`) };
  }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  const requestId = safeUpstreamDetail(
    res.headers?.get?.('x-request-id') || res.headers?.get?.('request-id') || data?.request_id || data?.requestId || '');
  return { httpStatus: res.status, ok: res.ok, data,
    detail: safeUpstreamDetail(data), ...(requestId ? { requestId } : {}) };
}

function upstreamFailure(provider, r, operation = 'submit') {
  const httpStatus = r.ok ? 502 : r.httpStatus;
  const detail = r.detail || (r.ok ? 'provider accepted the request but returned no job id' : '');
  const copy = cloudHttpErrorCopy(httpStatus);
  // Server log only: provider/status/detail/request id. Never prompt or key.
  console.error('[grolo-cloud]', JSON.stringify({ provider, operation,
    upstreamStatus: r.httpStatus, detail, requestId: r.requestId || null }));
  return { ok: false, provider, httpStatus, upstreamStatus: r.httpStatus,
    ...(detail ? { upstreamDetail: detail } : {}),
    ...(r.requestId ? { upstreamRequestId: r.requestId } : {}),
    status: copy.status,
    error: detail ? `${copy.error} Provider detail: ${detail}` : copy.error };
}

// $0 trial lane guards. Serverless has no shared store, so the daily
// cap + idempotency dedupe are per-instance best-effort (reset on cold
// start); the hard protection is the Flash-only $0 model lock above.
export const AGNES_DAILY_CLIP_CAP_DEFAULT = 20;
const agnesDay = { date: '', count: 0 };
const agnesSeenJobs = new Map();
export function agnesDailyCap(env = process.env) {
  const n = Number(env.AGNES_DAILY_CLIP_CAP);
  return Number.isInteger(n) && n >= 0 ? n : AGNES_DAILY_CLIP_CAP_DEFAULT;
}
export const COSMOS_DAILY_CLIP_CAP_DEFAULT = 20;
const cosmosDay = { date: '', count: 0 };
const cosmosJobs = new Map(); // jobId -> {bytes, result} same-instance poll/content fallback
export function cosmosDailyCap(env = process.env) {
  const n = Number(env.NVIDIA_DAILY_CLIP_CAP);
  return Number.isInteger(n) && n >= 0 ? n : COSMOS_DAILY_CLIP_CAP_DEFAULT;
}
function agnesToday() { return new Date().toISOString().slice(0, 10); }

export async function submitCloudJob(value, env = process.env, fetchFn = fetch) {
  const { provider, prompt, durationSeconds, estimate, idempotencyKey } = value;
  const key = env[ENV_KEYS[provider]];
  if (!key) return { ok: false, httpStatus: 503, ...cloudHttpErrorCopy(401),
    error: provider === 'cosmos'
      ? 'Needs attention: the Grolo Cloud free-endpoint key is not set on the server yet. Nothing was submitted or charged and your prompt is safe. Next: the account owner verifies and adds the key in Vercel env vars, or use the free GPU lane.'
      : 'No cloud video key is set on the server yet. Nothing was charged and your prompt is safe. Next: add REVIRAL_API_KEY in Vercel env vars, or use the free GPU lane.' };
  let r;
  if (provider === 'cosmos') {
    if (durationSeconds > 10) return { ok: false, provider, httpStatus: 400,
      status: 'Needs your input',
      error: 'The Grolo Cloud free-endpoint lane makes one clip up to about 7.9s. Nothing was submitted or charged. Pick 5s or 10s, or use the next cloud lane for longer clips.' };
    const seen = idempotencyKey && cosmosJobs.get(`cloud-${idempotencyKey}`);
    if (seen) return seen.result;
    if (cosmosDay.date !== agnesToday()) { cosmosDay.date = agnesToday(); cosmosDay.count = 0; }
    if (cosmosDay.count >= cosmosDailyCap(env)) return { ok: false, provider, httpStatus: 429,
      status: 'Needs attention',
      error: 'The Grolo Cloud free-endpoint lane hit its daily safety cap (20 clips). Nothing was submitted or charged and your prompt is safe. Next: try again tomorrow, or use the Macher alt lane (free, slower — about 72 min). Nothing switches automatically.' };
    // Shared 40/min budget, media lane (clips/vision/judge share
    // 30; chatting keeps 10 guaranteed). Spent = honest Waiting,
    // fresh tap after the countdown — clips never auto-retry.
    const spend = tryAcquireBudget('media');
    if (!spend.ok) return { ok: false, provider, httpStatus: 429,
      status: 'Waiting', waitSeconds: spend.waitSeconds, budget: spend.budget,
      error: `${budgetWaitingCopy(spend.waitSeconds, 'Grolo clips')} Your prompt is safe — queue it again after the wait.` };
    // Synchronous hosted generator: one POST returns the MP4 as
    // b64_video. 720p/24fps; 10s request = 189 frames (~7.9s, the
    // lane max), 5s = 121 frames. No audio track is promised, so
    // send the raw prompt, not the dialogue/speech instruction.
    r = await call(fetchFn, 'https://ai.api.nvidia.com/v1/cosmos/nvidia/cosmos3-nano', key, { method: 'POST',
      signal: AbortSignal.timeout(55_000),
      body: JSON.stringify({ model_mode: 'text2video', prompt: value.rawPrompt || prompt,
        resolution: '720_16_9', num_frames: durationSeconds <= 5 ? 121 : 189,
        num_inference_steps: 35, fps: 24 }) });
    if (r.ok && typeof r.data?.b64_video === 'string' && r.data.b64_video) {
      let bytes;
      try { bytes = Buffer.from(r.data.b64_video, 'base64'); } catch { bytes = null; }
      if (!bytes || bytes.length < 12 || bytes.subarray(4, 8).toString('latin1') !== 'ftyp') {
        return { ok: false, provider, httpStatus: 502, status: 'Needs attention',
          error: 'Grolo Cloud returned a clip that could not be decoded as MP4. Nothing was charged and your prompt is safe. Next: queue it again, or use the free GPU lane.' };
      }
      cosmosDay.count += 1;
      const jobId = `cloud-${idempotencyKey || Date.now()}`;
      const result = { ok: true, provider, jobId, status: 'Done', creditsCharged: 0, estimate, budget: spend.budget,
        videoUrl: `data:video/mp4;base64,${bytes.toString('base64')}`,
        note: 'Done — Grolo Cloud free-endpoint lane, 720p, about ' + (durationSeconds <= 5 ? '5s' : '7.9s') + '. Provider watermark is burned into the file; the Grolo label shows over the player per your watermark toggle.' };
      cosmosJobs.set(jobId, { bytes, result });
      if (cosmosJobs.size > 4) cosmosJobs.delete(cosmosJobs.keys().next().value);
      return result;
    }
    if ([402, 403, 429].includes(r.httpStatus)) {
      const failure = upstreamFailure(provider, r);
      return { ...failure, httpStatus: r.httpStatus, status: 'Needs attention',
        error: `The Grolo Cloud free-endpoint trial stopped this clip (${r.httpStatus === 429 ? 'rate limit / quota' : 'trial ended or key not verified'}), so Grolo stopped instead of billing. Nothing was charged and your prompt is safe. No paid fallback exists on this lane. Next: use the Macher alt lane (free, slower — about 72 min), or try again tomorrow.${r.detail ? ` Provider detail: ${r.detail}` : ''}` };
    }
  } else if (provider === 'agnes') {
    if (durationSeconds < 4 || durationSeconds > 12) return { ok: false, provider, httpStatus: 400,
      status: 'Needs your input',
      error: 'The $0 trial lane makes 4-12s clips. Nothing was submitted or charged. Pick 5s or 10s, or use the next cloud lane for longer clips.' };
    if (idempotencyKey && agnesSeenJobs.has(idempotencyKey)) return agnesSeenJobs.get(idempotencyKey);
    if (agnesDay.date !== agnesToday()) { agnesDay.date = agnesToday(); agnesDay.count = 0; }
    if (agnesDay.count >= agnesDailyCap(env)) return { ok: false, provider, httpStatus: 429,
      status: 'Needs attention',
      error: 'The $0 trial lane hit its daily safety cap. Nothing was submitted or charged and your prompt is safe. Next: try again tomorrow, or use the Macher alt lane (free, slower — about 72 min). Nothing switches automatically.' };
    r = await call(fetchFn, 'https://apihub.agnes-ai.com/v1/videos', key, { method: 'POST',
      body: JSON.stringify({ model: MODELS.agnes, prompt, mode: 'text',
        seconds: String(durationSeconds), size: '720P', aspect_ratio: '16:9', n: 1 }) });
    if (r.ok && r.data?.video_id) {
      agnesDay.count += 1;
      const done = { ok: true, provider, jobId: r.data.video_id, creditsCharged: 0, estimate };
      if (idempotencyKey) agnesSeenJobs.set(idempotencyKey, done);
      return done;
    }
    if (r.httpStatus === 402) {
      const failure = upstreamFailure(provider, r);
      return { ...failure, httpStatus: 402, status: 'Needs attention',
        error: `The $0 free trial on this lane has ended, so Grolo stopped instead of billing. Nothing was charged and your prompt is safe. Next: use the Macher alt lane (free, slower — about 72 min), or check the next cloud lane estimate. Nothing switches automatically.${r.detail ? ` Provider detail: ${r.detail}` : ''}` };
    }
  } else if (provider === 'seedance') {
    const long = durationSeconds > 15;
    r = await call(fetchFn, `https://seedanceapi.org/${long ? 'v3' : 'v2'}/generate`, key, { method: 'POST',
      body: JSON.stringify({ model: long ? 'seedance-2.5-flash' : 'seedance-2-mini', prompt,
        duration: durationSeconds, resolution: '480p', aspect_ratio: '16:9', generate_audio: true }) });
    if (r.ok && r.data?.data?.task_id) return { ok: true, provider, jobId: r.data.data.task_id,
      statusUrl: `/${long ? 'v3' : 'v2'}/status?task_id=${encodeURIComponent(r.data.data.task_id)}`,
      creditsCharged: r.data.data.consumed_credits ?? estimate.credits, estimate };
  } else if (provider === 'reviral' || provider === 'reviral-veo') {
    r = await call(fetchFn, 'https://reviral.ai/api/v1/generate-media', key, { method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ model: MODELS[provider], prompt,
        durationSec: provider === 'reviral-veo' ? 8 : durationSeconds,
        resolution: '720p', aspectRatio: '16:9',
        generateAudio: provider !== 'reviral-veo', maxCredits: estimate.credits }) });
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
  return upstreamFailure(provider, r, 'submit');
}

function safePollUrl(provider, jobId, statusUrl) {
  if (provider === 'agnes') {
    return `https://apihub.agnes-ai.com/agnesapi?video_id=${encodeURIComponent(jobId)}&model_name=agnes-video-2.5-flash`;
  }
  if (provider === 'seedance') {
    if (statusUrl && /^\/v[23]\/status\?task_id=[A-Za-z0-9_-]+$/.test(statusUrl)) return `https://seedanceapi.org${statusUrl}`;
    return `https://seedanceapi.org/v2/status?task_id=${encodeURIComponent(jobId)}`;
  }
  if (provider === 'reviral' || provider === 'reviral-veo') {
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
  if (provider === 'cosmos') {
    const hit = cosmosJobs.get(jobId);
    if (hit) return { ok: true, provider, jobId, status: 'Done', note: hit.result.note,
      videoUrl: `__proxy__:${jobId}` };
    return { ok: true, provider, jobId, status: 'Needs attention',
      error: 'That Grolo Cloud clip is no longer held on the server (free-endpoint clips return directly on submit). Your prompt is safe — queue it again.' };
  }
  const key = env[ENV_KEYS[provider]];
  if (!key) return { ok: false, httpStatus: 503, ...cloudHttpErrorCopy(401) };
  const r = await call(fetchFn, safePollUrl(provider, jobId, statusUrl), key, { method: 'GET' });
  if (!r.ok) return upstreamFailure(provider, r, 'poll');
  const d = r.data?.data && ['reviral', 'reviral-veo', 'seedance'].includes(provider) ? r.data.data : r.data;
  const raw = d?.status || '';
  const copy = cloudStatusCopy(raw === 'SUCCESS' ? 'completed' : raw === 'FAILED' ? 'failed' : raw === 'IN_PROGRESS' ? 'running' : raw, d?.error_message || d?.error?.message || d?.error || '');
  let videoUrl = null;
  if (copy.status === 'Done') {
    videoUrl = d.outputUrl || d.output_url || d.url || (Array.isArray(d.response) ? d.response[0] : null) || d.result?.data?.[0]?.url || d.urls?.[0] || null;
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
export async function downloadCloudContent(jobId, env = process.env, fetchFn = fetch, provider = null) {
  if (provider === 'cosmos') return cosmosJobs.get(jobId)?.bytes || null;
  const key = env.OPENROUTER_API_KEY;
  if (!key || !/^[A-Za-z0-9_-]+$/.test(jobId)) return null;
  const res = await fetchFn(`https://openrouter.ai/api/v1/videos/${encodeURIComponent(jobId)}/content?index=0`,
    { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}
