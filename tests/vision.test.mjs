import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateVisionRequest, buildVisionRequest, runVision, resetVisionDay, VISION_URL } from '../netlify/lib/vision.mjs';

const img = 'data:image/jpeg;base64,' + Buffer.from('fakejpegbytes').toString('base64');
const okFetch = (seen) => async (url, opts) => {
  seen.url = url; seen.opts = opts; seen.body = JSON.parse(opts.body);
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'A drawn porcupine. Nemotron NVIDIA test leak.' } }] }) };
};

test('vision payload shape: image_url data URI, branded system prompt, no-thinking', async () => {
  resetVisionDay();
  const seen = {};
  const r = await runVision({ prompt: 'What is this?', imageDataUrl: img }, { NVIDIA_API_KEY: 'k' }, okFetch(seen));
  assert.equal(seen.url, VISION_URL);
  assert.equal(seen.body.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.deepEqual(seen.body.messages[1].content[1], { type: 'image_url', image_url: { url: img } });
  assert.equal(seen.body.messages[1].content[0].text, 'What is this?');
  assert.equal(seen.body.temperature, 0.6);
  assert.equal(seen.body.chat_template_kwargs.enable_thinking, false);
  assert.match(seen.body.messages[0].content, /Never identify or name real people/);
  assert.equal(r.ok, true);
  assert.doesNotMatch(r.content + r.lane, /nvidia|nemotron/i); // scrubbed
});

test('vision missing key: honest Needs attention, no fetch, no fake look', async () => {
  resetVisionDay();
  let called = false;
  const r = await runVision({ prompt: 'x', imageDataUrl: img }, {}, async () => { called = true; });
  assert.equal(called, false);
  assert.equal(r.ok, false);
  assert.equal(r.status, 'Needs attention');
  assert.match(r.error, /not switched on yet/);
  assert.doesNotMatch(r.error, /nvidia|nemotron/i);
});

test('vision 402/403/429 hard stop, plain copy, no brand leak', async () => {
  for (const code of [402, 403, 429]) {
    resetVisionDay();
    const r = await runVision({ prompt: 'x', imageDataUrl: img }, { NVIDIA_API_KEY: 'k' },
      async () => ({ ok: false, status: code, json: async () => ({ error: 'NVIDIA Nemotron quota' }) }));
    assert.equal(r.ok, false);
    assert.equal(r.httpStatus, code);
    assert.match(r.error, /never bills silently/);
    assert.doesNotMatch(r.error, /nvidia|nemotron/i);
  }
});

test('vision daily cap + validation (type, size, default prompt)', async () => {
  resetVisionDay();
  const capped = await runVision({ prompt: 'x', imageDataUrl: img },
    { NVIDIA_API_KEY: 'k', NVIDIA_VISION_DAILY_CAP: '0' }, async () => { throw new Error('must not fetch'); });
  assert.equal(capped.httpStatus, 429);
  assert.match(capped.error, /daily free cap/);
  assert.equal(validateVisionRequest({ imageDataUrl: 'data:text/plain;base64,AAAA' }).status, 'Needs your input');
  const big = 'data:image/png;base64,' + 'A'.repeat(5_000_000);
  assert.match(validateVisionRequest({ imageDataUrl: big }).error, /too big/);
  assert.match(validateVisionRequest({ imageDataUrl: img }).value.prompt, /Describe this image/);
  assert.equal(buildVisionRequest({ prompt: 'p', imageDataUrl: img }).max_tokens, 1024);
});

test('vision UI strings branded only; endpoint registered + gated', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /Astra vision/);
  assert.match(app, /Working — Astra is looking/);
  const api = readFileSync(new URL('../api/[name].mjs', import.meta.url), 'utf8');
  assert.match(api, /vision/);
  const fn = readFileSync(new URL('../netlify/functions/vision.mjs', import.meta.url), 'utf8');
  assert.match(fn, /accessGate/);
});

import { validateJudgeRequest, buildJudgeRequest, parseJudgeScores, runClipJudge } from '../netlify/lib/vision.mjs';
import { runProviderChain } from '../netlify/lib/providers.mjs';
import { buildn4mRequest } from '../netlify/functions/chat.mjs';

test('clip judge: frames payload, rubric parse, verdict bar, estimate label', async () => {
  resetVisionDay();
  const frames = [img, img, img];
  assert.equal(validateJudgeRequest({ frames: [img] }).status, 'Needs your input');
  const req = buildJudgeRequest({ prompt: 'porcupine dash', frames });
  assert.equal(req.messages[1].content.filter((c) => c.type === 'image_url').length, 3);
  assert.match(req.messages[0].content, /identity/);
  const seen = {};
  const r = await runClipJudge({ prompt: 'porcupine dash', frames }, { NVIDIA_API_KEY: 'k' }, async (url, opts) => {
    seen.body = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"identity":4,"motion":3,"artifacts":2,"promptFit":5,"worstFrame":3,"note":"Grid on frame 3."}' } }] }) };
  });
  assert.equal(r.ok, true);
  assert.equal(r.scores.identity, 4);
  assert.match(r.verdict, /nothing-under-3/);
  assert.match(r.label, /eyeball is final/);
  assert.equal(parseJudgeScores('no json'), null);
  const noKey = await runClipJudge({ prompt: 'x', frames }, {}, async () => { throw new Error('no fetch'); });
  assert.match(noKey.error, /not switched on yet/);
  assert.doesNotMatch(noKey.error, /nvidia|nemotron/i);
});

test('n4m chain order: Groq speed, heavy vision brain, then weaker; image routes vision-only', async () => {
  const env = { GROQ_API_KEY: 'g', NVIDIA_API_KEY: 'n', GEMINI_API_KEY: 'gem', MISTRAL_API_KEY: 'm' };
  const calls = [];
  const fail = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return { ok: false, status: 429, json: async () => ({ error: { message: 'rate limit' } }) };
  };
  await assert.rejects(runProviderChain({ env, fetchImpl: fail, requestedModel: 'openai/gpt-oss-20b',
    heavyVision: true, timeoutMs: 1000, totalBudgetMs: 20000,
    buildBody: (model) => buildn4mRequest({ prompt: 'hi', model }) }));
  const hosts = calls.map((c) => new URL(c.url).host);
  assert.equal(hosts[0], 'api.groq.com');
  const nvIdx = hosts.indexOf('integrate.api.nvidia.com');
  assert.ok(nvIdx > 0 && nvIdx < hosts.indexOf('generativelanguage.googleapis.com'), hosts.join(','));
  assert.equal(calls[nvIdx].body.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  // image-carrying: only vision lane, image_url in payload
  calls.length = 0;
  const ok = async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'I see a porcupine.' } }] }) }; };
  const out = await runProviderChain({ env, fetchImpl: ok, requestedModel: 'openai/gpt-oss-20b',
    visionOnly: true, timeoutMs: 1000, totalBudgetMs: 20000,
    buildBody: (model) => buildn4mRequest({ prompt: 'what is this', model, imageDataUrl: img }) });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /integrate\.api\.nvidia\.com/);
  assert.deepEqual(calls[0].body.messages[1].content[1], { type: 'image_url', image_url: { url: img } });
  assert.match(out.message.content, /porcupine/);
});
