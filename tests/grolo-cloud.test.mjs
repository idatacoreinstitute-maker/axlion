import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudEstimate, allCloudEstimates, validateGroloCloudRequest, cloudStatusCopy, GROLO_CLOUD_RATES } from '../shared/groloCloud.mjs';
import { submitCloudJob, pollCloudJob, pickCloudProvider, cloudQuote } from '../netlify/lib/groloCloud.mjs';
import { handler as submitHandler } from '../netlify/functions/grolo-cloud-submit.mjs';
import { handler as statusHandler } from '../netlify/functions/grolo-cloud-status.mjs';

const mockFetch = (routes) => async (url, opts = {}) => {
  const r = routes.find((x) => url.includes(x.match));
  assert.ok(r, `unexpected fetch ${url}`);
  r.seen = { url, opts };
  return { ok: r.status < 300, status: r.status, json: async () => r.body };
};
const base = { prompt: 'a cat in a sunny garden', durationSeconds: 10, idempotencyKey: 'job-12345678' };
const chosen = (env, d = 10) => { const p = pickCloudProvider(env); return p ? { provider: p.provider, estimate: p.estimateFor(d) } : null; };

test('cost math exact', () => {
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[0], 10).label, '$0 (limited-time free trial)');
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[0], 10).usd, 0);
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[2], 5).credits, 12);
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[2], 20).credits, 48); // 50 free credits cover one 20s clip
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[3], 10).credits, 24);
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[4], 4).usd, 0.32);
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[4], 10).label, '$0.80');
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[4], 20).label, '$1.60');
  assert.equal(allCloudEstimates(10).length, 6);
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[1], 10).credits, 143); // Seedance Mini 480p ceil(14.25x10)
  assert.equal(cloudEstimate(GROLO_CLOUD_RATES[1], 20).credits, 370); // Flash 480p 18.5x20
});
test('chain order free-credit first', () => {
  assert.equal(pickCloudProvider({ OPENROUTER_API_KEY: 'x', TOAPIS_API_KEY: 'y' }).provider, 'toapis');
  assert.equal(pickCloudProvider({ OPENROUTER_API_KEY: 'x', REVIRAL_API_KEY: 'y' }).provider, 'reviral');
  assert.equal(pickCloudProvider({ REVIRAL_API_KEY: 'y', SEEDANCE_API_KEY: 'z' }).provider, 'seedance');
  assert.equal(pickCloudProvider({ AGNES_API_KEY: 'a', SEEDANCE_API_KEY: 'z' }).provider, 'agnes');
  assert.equal(pickCloudProvider({ AGNES_API_KEY: 'a', SEEDANCE_API_KEY: 'z' }, 'primary', 15).provider, 'seedance'); // trial lane caps at 12s
  assert.equal(pickCloudProvider({ AGNES_API_KEY: 'a' }, 'primary', 20), null);
  assert.equal(pickCloudProvider({ REVIRAL_API_KEY: 'y' }, 'lite').provider, 'reviral-veo');
  assert.equal(pickCloudProvider({}, 'lite'), null);
  assert.equal(pickCloudProvider({}), null);
});
test('spend safety: no confirm / wrong label / no key / over cap duration', () => {
  const env = { REVIRAL_API_KEY: 'k' };
  assert.match(validateGroloCloudRequest(base, chosen(env)).error, /Confirm the exact cost first: this 10s clip costs 24 credits/);
  assert.match(validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '12 credits' }, chosen(env)).error, /Confirm the exact cost/);
  assert.match(validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '24 credits' }, null).error, /No cloud video key/);
  assert.match(validateGroloCloudRequest({ ...base, durationSeconds: 30, confirmSpend: true, confirmedLabel: '72 credits' }, chosen(env, 30)).error, /20 seconds/);
  const ok = validateGroloCloudRequest({ ...base, dialogue: 'Cat: meow. Man: Come here.', confirmSpend: true, confirmedLabel: '24 credits' }, chosen(env));
  assert.equal(ok.value.provider, 'reviral');
  assert.match(ok.value.prompt, /speaks in character.*Come here.*No narrator/);
  assert.equal(ok.value.watermark, true);
});
test('reviral submit uses maxCredits lock + idempotency, poll ready', async () => {
  const routes = [
    { match: 'generate-media', status: 202, body: { data: { jobId: 'j1', creditsCharged: 24, status: 'queued', statusUrl: '/api/v1/jobs/j1' } } },
    { match: '/api/v1/jobs/j1', status: 200, body: { data: { jobId: 'j1', status: 'ready', outputUrl: 'https://reviral.ai/signed-output' } } },
  ];
  const v = validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '24 credits' }, chosen({ REVIRAL_API_KEY: 'k' })).value;
  const sub = await submitCloudJob(v, { REVIRAL_API_KEY: 'k' }, mockFetch(routes));
  assert.equal(sub.ok, true); assert.equal(sub.creditsCharged, 24);
  const sent = JSON.parse(routes[0].seen.opts.body);
  assert.equal(sent.model, 'muse-video-2-720p'); assert.equal(sent.maxCredits, 24);
  assert.equal(routes[0].seen.opts.headers['Idempotency-Key'], 'job-12345678');
  const poll = await pollCloudJob(sub, { REVIRAL_API_KEY: 'k' }, mockFetch(routes));
  assert.equal(poll.status, 'Done'); assert.match(poll.videoUrl, /signed-output/);
});
test('402 credits exhausted + 409 price changed are honest, no charge copy', async () => {
  const v = validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '24 credits' }, chosen({ REVIRAL_API_KEY: 'k' })).value;
  for (const [code, re] of [[402, /credits are used up.*Macher alt lane.*Nothing switches automatically/], [409, /live price changed.*nothing was submitted/]]) {
    const r = await submitCloudJob(v, { REVIRAL_API_KEY: 'k' }, mockFetch([{ match: 'generate-media', status: code, body: {} }]));
    assert.equal(r.ok, false); assert.equal(r.status, 'Needs attention'); assert.match(r.error, re);
  }
});
test('openrouter submit/poll/download-url + toapis submit/poll', async () => {
  const env = { OPENROUTER_API_KEY: 'k' };
  const v = validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '$0.80' }, chosen(env)).value;
  const routes = [
    { match: 'eu.openrouter.ai', status: 200, body: { id: 'gen-vid-1', status: 'completed', urls: ['https://signed.example/v.mp4'] } },
    { match: 'openrouter.ai/api/v1/videos', status: 202, body: { id: 'gen-vid-1', polling_url: 'https://eu.openrouter.ai/api/v1/videos/gen-vid-1', status: 'pending' } },
  ];
  const sub = await submitCloudJob(v, env, mockFetch(routes));
  assert.equal(JSON.parse(routes[1].seen.opts.body).model, 'meta/muse-video-2');
  const poll = await pollCloudJob(sub, env, mockFetch(routes));
  assert.equal(poll.status, 'Done'); assert.equal(poll.videoUrl, 'https://signed.example/v.mp4');

  const v2 = validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '24 credits' }, chosen({ TOAPIS_API_KEY: 'k' })).value;
  const routes2 = [
    { match: 'generations/vid_1', status: 200, body: { status: 'completed', result: { data: [{ url: 'https://cdn.example/v.mp4' }] } } },
    { match: 'api.toapis.com/v1/videos/generations', status: 202, body: { id: 'vid_1', status: 'queued' } },
  ];
  const sub2 = await submitCloudJob(v2, { TOAPIS_API_KEY: 'k' }, mockFetch(routes2));
  const poll2 = await pollCloudJob(sub2, { TOAPIS_API_KEY: 'k' }, mockFetch(routes2));
  assert.equal(poll2.videoUrl, 'https://cdn.example/v.mp4');
});
test('status language mapping', () => {
  assert.equal(cloudStatusCopy('queued').status, 'Waiting');
  assert.equal(cloudStatusCopy('in_progress').status, 'Working');
  assert.equal(cloudStatusCopy('failed').status, 'Needs attention');
});
test('gate: 401 unauthenticated on submit + status/quote', async () => {
  process.env.AXLION_ACCESS_CODE = 'test-code';
  const a = await submitHandler({ httpMethod: 'POST', headers: {}, body: '{}' });
  const b = await statusHandler({ httpMethod: 'GET', headers: {}, queryStringParameters: { action: 'quote' } });
  assert.equal(a.statusCode, 401); assert.equal(b.statusCode, 401);
  const c = await statusHandler({ httpMethod: 'GET', headers: { 'x-axlion-access-code': 'test-code' }, queryStringParameters: { action: 'quote', durationSeconds: '10' } });
  assert.equal(c.statusCode, 200);
  delete process.env.AXLION_ACCESS_CODE;
});

test('seedance primary submit/poll + veo lite flat 12', async () => {
  const env = { SEEDANCE_API_KEY: 'k', REVIRAL_API_KEY: 'k' };
  const v = validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '143 credits' },
    (() => { const p = pickCloudProvider(env); return { provider: p.provider, maxCredits: p.maxCredits, estimate: p.estimateFor(10) }; })()).value;
  assert.equal(v.provider, 'seedance');
  const routes = [
    { match: 'seedanceapi.org/v2/status', status: 200, body: { code: 200, data: { task_id: 'n90x', status: 'SUCCESS', consumed_credits: 143, response: ['https://cdn.example/s.mp4'], error_message: null } } },
    { match: 'seedanceapi.org/v2/generate', status: 200, body: { code: 200, data: { task_id: 'n90x', status: 'IN_PROGRESS', consumed_credits: 143 } } },
  ];
  const sub = await submitCloudJob(v, env, mockFetch(routes));
  const sent = JSON.parse(routes[1].seen.opts.body);
  assert.equal(sent.model, 'seedance-2-mini'); assert.equal(sent.resolution, '480p');
  const poll = await pollCloudJob(sub, env, mockFetch(routes));
  assert.equal(poll.status, 'Done'); assert.equal(poll.videoUrl, 'https://cdn.example/s.mp4');

  const p2 = pickCloudProvider(env, 'lite');
  const v2 = validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '12 credits' },
    { provider: p2.provider, estimate: p2.estimateFor(10) }).value;
  const routes2 = [{ match: 'generate-media', status: 202, body: { data: { jobId: 'j9', creditsCharged: 12, status: 'queued', statusUrl: '/api/v1/jobs/j9' } } }];
  const sub2 = await submitCloudJob(v2, env, mockFetch(routes2));
  const sent2 = JSON.parse(routes2[0].seen.opts.body);
  assert.equal(sent2.model, 'veo-3.1-lite'); assert.equal(sent2.durationSec, 8);
  assert.equal(sent2.maxCredits, 12); assert.equal(sent2.generateAudio, false);
  assert.equal(sub2.creditsCharged, 12);
});

test('agnes $0 trial lane: quote, submit exact contract, poll, dedupe', async () => {
  const env = { AGNES_API_KEY: 'k', SEEDANCE_API_KEY: 'z' };
  const q = cloudQuote(env, 10);
  assert.equal(q.configured, true);
  assert.equal(q.estimate.label, '$0 (limited-time free trial)');
  assert.match(q.note, /never bills silently/);
  assert.match(cloudQuote(env, 15).note, /caps at 12s/);
  assert.equal(cloudQuote({}, 10).configured, false);
  const v = validateGroloCloudRequest({ ...base, confirmSpend: true, confirmedLabel: '$0 (limited-time free trial)' }, chosen(env)).value;
  assert.equal(v.provider, 'agnes');
  const routes = [
    { match: 'agnesapi?video_id=vid-1', status: 200, body: { status: 'completed', progress: 100, url: 'https://cdn.example/a.mp4', internal_status: 'pending' } },
    { match: 'apihub.agnes-ai.com/v1/videos', status: 200, body: { video_id: 'vid-1', task_id: 't1', status: 'pending' } },
  ];
  const fetchFn = mockFetch(routes);
  const sub = await submitCloudJob(v, env, fetchFn);
  assert.equal(sub.ok, true); assert.equal(sub.jobId, 'vid-1'); assert.equal(sub.creditsCharged, 0);
  const sent = JSON.parse(routes[1].seen.opts.body);
  assert.deepEqual(sent, { model: 'agnes-video-2.5-flash', prompt: base.prompt, mode: 'text',
    seconds: '10', size: '720P', aspect_ratio: '16:9', n: 1 });
  assert.equal(routes[1].seen.opts.headers.Authorization, 'Bearer k');
  // Same idempotency key: cached, no second provider call.
  const again = await submitCloudJob(v, env, async () => { throw new Error('must not fetch'); });
  assert.equal(again.jobId, 'vid-1');
  const poll = await pollCloudJob(sub, env, fetchFn);
  assert.equal(poll.status, 'Done'); assert.equal(poll.videoUrl, 'https://cdn.example/a.mp4');
  assert.match(routes[0].seen.url, /model_name=agnes-video-2\.5-flash/);
});
test('agnes absent key / trial ended 402 / daily cap / bad duration never bill', async () => {
  const v = validateGroloCloudRequest({ ...base, idempotencyKey: 'job-agnes-err1', confirmSpend: true,
    confirmedLabel: '$0 (limited-time free trial)' }, chosen({ AGNES_API_KEY: 'k' })).value;
  const noKey = await submitCloudJob(v, {}, mockFetch([]));
  assert.equal(noKey.ok, false); assert.equal(noKey.httpStatus, 503);
  const ended = await submitCloudJob(v, { AGNES_API_KEY: 'k' },
    mockFetch([{ match: 'apihub.agnes-ai.com/v1/videos', status: 402, body: {} }]));
  assert.equal(ended.ok, false); assert.match(ended.error, /trial.*has ended.*stopped instead of billing.*Nothing was charged/);
  const capped = await submitCloudJob({ ...v, idempotencyKey: 'job-agnes-cap1' },
    { AGNES_API_KEY: 'k', AGNES_DAILY_CLIP_CAP: '0' }, mockFetch([]));
  assert.equal(capped.ok, false); assert.match(capped.error, /daily safety cap.*Nothing switches automatically/);
  const bad = await submitCloudJob({ ...v, durationSeconds: 15, idempotencyKey: 'job-agnes-bad1' },
    { AGNES_API_KEY: 'k' }, mockFetch([]));
  assert.equal(bad.ok, false); assert.match(bad.error, /4-12s clips/);
  const pollNoKey = await pollCloudJob({ provider: 'agnes', jobId: 'vid-1' }, {}, mockFetch([]));
  assert.equal(pollNoKey.ok, false);
});

test('agnes 503 preserves sanitized provider detail instead of swallowing it', async () => {
  const v = validateGroloCloudRequest({ ...base, idempotencyKey: 'job-agnes-5031', confirmSpend: true,
    confirmedLabel: '$0 (limited-time free trial)' }, chosen({ AGNES_API_KEY: 'k' })).value;
  const r = await submitCloudJob(v, { AGNES_API_KEY: 'k' },
    mockFetch([{ match: 'apihub.agnes-ai.com/v1/videos', status: 503,
      body: { detail: 'Agnes Video 2.5 Flash temporarily unavailable', request_id: 'req-503' } }]));
  assert.equal(r.ok, false);
  assert.equal(r.httpStatus, 503);
  assert.equal(r.upstreamStatus, 503);
  assert.equal(r.upstreamRequestId, 'req-503');
  assert.match(r.error, /temporarily unavailable \(503\)/);
  assert.match(r.error, /Nothing switches automatically/);
  assert.match(r.error, /Provider detail: cloud lane temporarily unavailable/);
  assert.doesNotMatch(r.error, /agnes/i);
});

test('cloud network throw and accepted-but-no-job-id become honest 502s', async () => {
  const v = validateGroloCloudRequest({ ...base, idempotencyKey: 'job-agnes-net1', confirmSpend: true,
    confirmedLabel: '$0 (limited-time free trial)' }, chosen({ AGNES_API_KEY: 'k' })).value;
  const thrown = await submitCloudJob(v, { AGNES_API_KEY: 'k' },
    async () => { throw new TypeError('fetch failed'); });
  assert.equal(thrown.ok, false); assert.equal(thrown.httpStatus, 502);
  assert.match(thrown.error, /Provider detail: network error: TypeError fetch failed/);
  const noId = await submitCloudJob({ ...v, idempotencyKey: 'job-agnes-noid' }, { AGNES_API_KEY: 'k' },
    mockFetch([{ match: 'apihub.agnes-ai.com/v1/videos', status: 200, body: { status: 'pending' } }]));
  assert.equal(noId.ok, false); assert.equal(noId.httpStatus, 502); assert.equal(noId.upstreamStatus, 200);
  assert.match(noId.error, /returned no job id/);
});

test('cosmos free-endpoint lane: quote, request shape, b64 decode, dedupe, poll/content', async () => {
  const env = { NVIDIA_API_KEY: 'k', AGNES_API_KEY: 'k2' };
  assert.equal(pickCloudProvider(env).provider, 'cosmos'); // free endpoint first
  assert.equal(pickCloudProvider(env, 'primary', 15), null); // cosmos<=10 + agnes<=12 both skip 15s
  assert.equal(pickCloudProvider({ ...env, SEEDANCE_API_KEY: 'k' }, 'primary', 15).provider, 'seedance');
  const q = cloudQuote(env, 10);
  assert.equal(q.estimate.label, '$0 (free endpoint)');
  assert.match(q.note, /7\.9s.*fictional\/drawn prompts only.*never bills/);
  assert.doesNotMatch(q.note + q.estimate.label, /nvidia|cosmos/i);
  const mp4 = Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypisom'), Buffer.alloc(32)]);
  const v = validateGroloCloudRequest({ ...base, idempotencyKey: 'job-cosmos-001', confirmSpend: true,
    confirmedLabel: '$0 (free endpoint)' }, chosen(env)).value;
  assert.equal(v.provider, 'cosmos');
  const routes = [{ match: 'ai.api.nvidia.com/v1/cosmos/nvidia/cosmos3-nano', status: 200,
    body: { b64_video: mp4.toString('base64') } }];
  const sub = await submitCloudJob(v, env, mockFetch(routes));
  assert.equal(sub.ok, true); assert.equal(sub.status, 'Done'); assert.equal(sub.creditsCharged, 0);
  assert.match(sub.videoUrl, /^data:video\/mp4;base64,/);
  assert.match(sub.note, /Grolo Cloud free-endpoint lane.*7\.9s/);
  assert.doesNotMatch(sub.note, /nvidia|cosmos/i);
  const sent = JSON.parse(routes[0].seen.opts.body);
  assert.deepEqual(sent, { model_mode: 'text2video', prompt: base.prompt, resolution: '720_16_9',
    num_frames: 189, num_inference_steps: 35, fps: 24 });
  assert.ok(routes[0].seen.opts.signal, 'timeout signal set');
  const again = await submitCloudJob(v, env, async () => { throw new Error('must not fetch'); });
  assert.equal(again.jobId, sub.jobId);
  const poll = await pollCloudJob(sub, env, mockFetch([]));
  assert.equal(poll.status, 'Done'); assert.match(poll.videoUrl, /__proxy__:/);
});

test('cosmos missing key / 402 / 403 / 429 / daily cap / bad b64 hard-stop, no paid fallback', async () => {
  const v = validateGroloCloudRequest({ ...base, idempotencyKey: 'job-cosmos-err1', confirmSpend: true,
    confirmedLabel: '$0 (free endpoint)' }, chosen({ NVIDIA_API_KEY: 'k' })).value;
  const noKey = await submitCloudJob(v, {}, mockFetch([]));
  assert.equal(noKey.ok, false); assert.equal(noKey.httpStatus, 503);
  assert.match(noKey.error, /Needs attention.*key is not set.*Nothing was submitted/);
  for (const code of [402, 403, 429]) {
    const r = await submitCloudJob({ ...v, idempotencyKey: `job-cosmos-e${code}` },
      { NVIDIA_API_KEY: 'k' },
      mockFetch([{ match: 'ai.api.nvidia.com', status: code, body: { detail: 'NVIDIA Cosmos quota' } }]));
    assert.equal(r.ok, false); assert.equal(r.httpStatus, code);
    assert.match(r.error, /stopped instead of billing.*Nothing was charged.*No paid fallback/);
    assert.doesNotMatch(r.error, /nvidia|cosmos/i);
  }
  const capped = await submitCloudJob({ ...v, idempotencyKey: 'job-cosmos-cap1' },
    { NVIDIA_API_KEY: 'k', NVIDIA_DAILY_CLIP_CAP: '0' }, mockFetch([]));
  assert.equal(capped.ok, false); assert.match(capped.error, /daily safety cap \(20 clips\)/);
  const bad = await submitCloudJob({ ...v, idempotencyKey: 'job-cosmos-bad1' },
    { NVIDIA_API_KEY: 'k' },
    mockFetch([{ match: 'ai.api.nvidia.com', status: 200, body: { b64_video: Buffer.from('notmp4').toString('base64') } }]));
  assert.equal(bad.ok, false); assert.match(bad.error, /could not be decoded as MP4/);
  const long = await submitCloudJob({ ...v, durationSeconds: 15, idempotencyKey: 'job-cosmos-long' },
    { NVIDIA_API_KEY: 'k' }, mockFetch([]));
  assert.equal(long.ok, false); assert.match(long.error, /up to about 7\.9s/);
});
