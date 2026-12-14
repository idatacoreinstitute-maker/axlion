// Multi-provider fallback chain. Mocked fetch only — no spend, no keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runProviderChain,
  configuredProviders,
  sanitizeProviderError,
} from '../netlify/lib/providers.mjs';

const ok = (content) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { role: 'assistant', content } }] }),
});
const err = (status, message) => ({
  ok: false,
  status,
  json: async () => ({ error: { message } }),
});
const body = (model, { withTools }) => ({
  model,
  messages: [{ role: 'user', content: 'hi' }],
  ...(withTools ? { tools: [{ type: 'function' }] } : {}),
});

test('groq 429 on all models falls to gemini with mapped model + label', async () => {
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push([url, JSON.parse(init.body).model]);
    if (url.includes('groq.com')) return err(429, 'rate limit');
    return ok('gemini hi');
  };
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y' },
    fetchImpl,
    requestedModel: 'openai/gpt-oss-20b',
    buildBody: body,
  });
  assert.equal(out.provider, 'gemini');
  assert.equal(out.providerLabel, 'Gemini');
  assert.equal(out.model, 'gemini-3.5-flash-lite');
  assert.equal(out.message.content, 'gemini hi');
  // Groq fixed order: requested first, then the rest.
  assert.deepEqual(
    urls.slice(0, 3).map((u) => u[1]),
    ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'],
  );
  assert.equal(out.attempts.length, 3);
});

test('chain continues past gemini 5xx to cloudflare, then openrouter', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('groq.com')) return err(429, 'quota');
    if (url.includes('googleapis')) return err(503, 'down');
    if (url.includes('cloudflare')) return err(429, 'neurons out');
    return ok('openrouter hi');
  };
  const out = await runProviderChain({
    env: {
      GROQ_API_KEY: 'x',
      GEMINI_API_KEY: 'y',
      CLOUDFLARE_API_TOKEN: 'z',
      CLOUDFLARE_ACCOUNT_ID: 'acct',
      OPENROUTER_API_KEY: 'w',
    },
    fetchImpl,
    buildBody: body,
  });
  assert.equal(out.provider, 'openrouter');
  assert.equal(out.model, 'openrouter/free');
});

test('cloudflare skipped without account id; no keys = noProvider', async () => {
  assert.deepEqual(
    configuredProviders({ CLOUDFLARE_API_TOKEN: 'z' }),
    [],
  );
  await assert.rejects(
    runProviderChain({ env: {}, fetchImpl: async () => ok('x'), buildBody: body }),
    (e) => e.noProvider === true,
  );
});

test('fallback 400 on tools retries once without tools', async () => {
  let calls = 0;
  const fetchImpl = async (url, init) => {
    if (url.includes('groq.com')) return err(429, 'quota');
    calls++;
    return JSON.parse(init.body).tools ? err(400, 'tools unsupported') : ok('no-tools hi');
  };
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', SAMBANOVA_API_KEY: 'y' },
    fetchImpl,
    buildBody: body,
  });
  assert.equal(out.provider, 'sambanova');
  assert.equal(calls, 2);
});

test('all fail: error names providers, secrets sanitized', async () => {
  const fetchImpl = async () =>
    err(401, 'bad key gsk_1234567890abcdef organization `org_secret`');
  await assert.rejects(
    runProviderChain({
      env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y' },
      fetchImpl,
      buildBody: body,
    }),
    (e) => {
      assert.match(e.message, /All AI providers failed \(Groq → Gemini\)/);
      assert.doesNotMatch(e.message, /gsk_|org_secret/);
      return true;
    },
  );
  assert.equal(sanitizeProviderError('Bearer abc123'), 'Bearer [key]');
});

test('env model override wins', async () => {
  const fetchImpl = async (url, init) =>
    url.includes('groq.com') ? err(429, 'quota') : ok(JSON.parse(init.body).model);
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y', AXLION_GEMINI_MODEL: 'gemini-custom' },
    fetchImpl,
    buildBody: body,
  });
  assert.equal(out.model, 'gemini-custom');
});
