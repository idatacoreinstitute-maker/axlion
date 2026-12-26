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

import { providerCatalog } from '../netlify/lib/providers.mjs';

test('pasted keys with whitespace work; whitespace-only counts missing', async () => {
  let auth = '';
  const fetchImpl = async (url, init) => {
    if (url.includes('groq.com')) return err(429, 'quota');
    auth = init.headers.authorization;
    return ok('gemini hi');
  };
  const out = await runProviderChain({
    env: { GROQ_API_KEY: ' x\n', GEMINI_API_KEY: '  y-key\n' },
    fetchImpl, buildBody: body,
  });
  assert.equal(out.provider, 'gemini');
  assert.equal(auth, 'Bearer y-key');
  assert.deepEqual(configuredProviders({ GEMINI_API_KEY: '   ' }), []);
});

test('groq 401 dead key skips other groq models straight to alt', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return url.includes('groq.com') ? err(401, 'invalid api key') : ok('alt hi');
  };
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', OPENROUTER_API_KEY: 'w' },
    fetchImpl, buildBody: body,
  });
  assert.equal(out.provider, 'openrouter');
  assert.equal(urls.filter((u) => u.includes('groq.com')).length, 1);
});

test('empty 200 reply falls through instead of blank success', async () => {
  const fetchImpl = async (url) => url.includes('groq.com')
    ? { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: '' } }] }) }
    : ok('real reply');
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', SAMBANOVA_API_KEY: 'y' },
    fetchImpl, buildBody: body,
  });
  assert.equal(out.provider, 'sambanova');
  assert.equal(out.message.content, 'real reply');
  assert.equal(out.fallback, true);
});

test('groq-only failure says no alt key set + exact env names', async () => {
  await assert.rejects(
    runProviderChain({
      env: { GROQ_API_KEY: 'x' },
      fetchImpl: async () => err(429, 'quota'), buildBody: body,
    }),
    (e) => {
      assert.equal(e.noAltProvider, true);
      assert.match(e.message, /No alt provider key is set/);
      assert.match(e.message, /GEMINI_API_KEY/);
      return true;
    },
  );
});

test('chain budget stops attempts instead of eating the function', async () => {
  let t = 0;
  const fetchImpl = async () => { t += 40_000; return err(429, 'quota'); };
  await assert.rejects(
    runProviderChain({
      env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y', OPENROUTER_API_KEY: 'w' },
      fetchImpl, buildBody: body, totalBudgetMs: 50_000, nowImpl: () => t,
    }),
    (e) => /time budget/.test(e.message),
  );
});

test('no-tools retry converts tool history to plain text', async () => {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    if (url.includes('groq.com')) return err(429, 'quota');
    const parsed = JSON.parse(init.body);
    bodies.push(parsed);
    return parsed.tools ? err(422, 'tools unsupported') : ok('plain hi');
  };
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y' },
    fetchImpl,
    buildBody: (model, { withTools }) => ({
      model,
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: '', tool_calls: [{ id: '1' }] },
        { role: 'tool', tool_call_id: '1', name: 'x', content: 'result' },
      ],
      ...(withTools ? { tools: [{ type: 'function' }] } : {}),
    }),
  });
  assert.equal(out.message.content, 'plain hi');
  const retry = bodies[1];
  assert.equal(retry.tools, undefined);
  assert.ok(retry.messages.every((m) => m.role !== 'tool' && !m.tool_calls && !m.name));
  assert.match(retry.messages.at(-1).content, /tool result/);
});

test('catalog names missing env per provider, cloudflare needs both', () => {
  const catalog = providerCatalog({ GROQ_API_KEY: 'x', CLOUDFLARE_API_TOKEN: 'z' });
  const byId = Object.fromEntries(catalog.map((c) => [c.id, c]));
  assert.equal(byId.groq.configured, true);
  assert.equal(byId.gemini.configured, false);
  assert.deepEqual(byId.gemini.missingEnv, ['GEMINI_API_KEY']);
  assert.deepEqual(byId.cloudflare.missingEnv, ['CLOUDFLARE_ACCOUNT_ID']);
  assert.match(byId.gemini.afrazStep, /Vercel Production/);
});

test('nemo 3.4/3.5 route Gemini first with exact id, free tier', async () => {
  for (const model of ['gemini-helium', 'gemini-4-hydrogen']) {
    const seen = [];
    const out = await runProviderChain({
      env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y', AXLION_GEMINI_MODEL: 'gemini-custom' },
      fetchImpl: async (url, init) => { seen.push([url, JSON.parse(init.body).model]); return ok('spark hi'); },
      requestedModel: model, buildBody: body,
    });
    assert.equal(out.provider, 'gemini');
    assert.equal(out.model, model);
    assert.equal(out.fallback, false);
    assert.match(seen[0][0], /googleapis/);
    assert.equal(seen.length, 1);
  }
});

test('nemo variant falls back honestly to strong backup when Gemini fails', async () => {
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y' },
    fetchImpl: async (url) => url.includes('googleapis') ? err(429, 'quota') : ok('backup hi'),
    requestedModel: 'gemini-helium', buildBody: body,
  });
  assert.equal(out.provider, 'groq');
  assert.equal(out.model, 'openai/gpt-oss-120b');
  assert.equal(out.fallback, true);
});

test('exactModelOnly: pinned brain answers alone, no fallback model swaps in', async () => {
  const seen = [];
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y', AXLION_GEMINI_MODEL: 'gemini-custom' },
    fetchImpl: async (url, init) => { seen.push([url, JSON.parse(init.body).model]); return ok('brain hi'); },
    requestedModel: 'gemini-helium', exactModelOnly: true,
    buildBody: (model) => ({ model, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(out.provider, 'gemini');
  assert.equal(out.model, 'gemini-helium');
  assert.equal(seen.length, 1);
  // Brain down: honest failure, Groq backup never answers under its name.
  const urls = [];
  await assert.rejects(
    runProviderChain({
      env: { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y' },
      fetchImpl: async (url) => { urls.push(url); return err(429, 'quota'); },
      requestedModel: 'gemini-helium', exactModelOnly: true, buildBody: body,
    }),
    /All AI providers failed \(Gemini\)/,
  );
  assert.ok(urls.every((u) => u.includes('googleapis')), urls.join(','));
  // Brain key missing: noProvider, even though another key exists.
  await assert.rejects(
    runProviderChain({
      env: { GROQ_API_KEY: 'x' },
      fetchImpl: async () => ok('should not run'),
      requestedModel: 'gemini-helium', exactModelOnly: true, buildBody: body,
    }),
    (e) => e.noProvider === true,
  );
});

test('cloudflare workers ai exact endpoint/model, dedicated token preferred', async () => {
  const seen = [];
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', CLOUDFLARE_API_TOKEN: 'pages-only', CLOUDFLARE_WORKERS_AI_TOKEN: 'ai-tok', CLOUDFLARE_ACCOUNT_ID: 'acct123' },
    fetchImpl: async (url, init) => {
      seen.push([url, init.method, init.headers.authorization, JSON.parse(init.body).model]);
      return url.includes('groq.com') ? err(429, 'quota') : ok('cf hi');
    },
    buildBody: body,
  });
  assert.equal(out.provider, 'cloudflare');
  assert.deepEqual(seen.at(-1), [
    'https://api.cloudflare.com/client/v4/accounts/acct123/ai/v1/chat/completions',
    'POST', 'Bearer ai-tok', '@cf/openai/gpt-oss-120b',
  ]);
});

test('cloudflare falls back to shared token; 403 names Workers AI permission', async () => {
  const seen = [];
  await assert.rejects(
    runProviderChain({
      env: { GROQ_API_KEY: 'x', CLOUDFLARE_API_TOKEN: 'pages-only', CLOUDFLARE_ACCOUNT_ID: 'acct' },
      fetchImpl: async (url, init) => {
        seen.push(init.headers.authorization);
        return url.includes('groq.com') ? err(429, 'quota') : err(403, 'unauthorized');
      },
      buildBody: body,
    }),
    /Workers AI permission.*CLOUDFLARE_WORKERS_AI_TOKEN/,
  );
  assert.ok(seen.includes('Bearer pages-only'));
});

test('sambanova exact endpoint/model/auth', async () => {
  const seen = [];
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', SAMBANOVA_API_KEY: 'sn-key' },
    fetchImpl: async (url, init) => {
      seen.push([url, init.method, init.headers.authorization, JSON.parse(init.body).model]);
      return url.includes('groq.com') ? err(429, 'quota') : ok('sn hi');
    },
    requestedModel: 'openai/gpt-oss-20b',
    buildBody: body,
  });
  assert.equal(out.provider, 'sambanova');
  assert.deepEqual(seen.at(-1), [
    'https://api.sambanova.ai/v1/chat/completions',
    'POST', 'Bearer sn-key', 'gemma-4-31B-it',
  ]);
  const catalog = providerCatalog({ GROQ_API_KEY: 'x' });
  assert.deepEqual(catalog.find((c) => c.id === 'sambanova').missingEnv, ['SAMBANOVA_API_KEY']);
  assert.deepEqual(catalog.find((c) => c.id === 'cloudflare').missingEnv,
    ['CLOUDFLARE_WORKERS_AI_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);
});

test('nvidia nim exact endpoint/model/auth, after sambanova, skipped without key', async () => {
  // Env-keyed skip: no NVIDIA_API_KEY = not in chain/catalog configured.
  assert.deepEqual(configuredProviders({ GROQ_API_KEY: 'x' }).map((p) => p.id), ['groq']);
  const catalog = providerCatalog({ GROQ_API_KEY: 'x' });
  const ids = catalog.map((c) => c.id);
  assert.ok(ids.indexOf('nvidia') > ids.indexOf('sambanova'));
  assert.ok(ids.indexOf('nvidia') < ids.indexOf('mistral'));
  assert.deepEqual(catalog.find((c) => c.id === 'nvidia').missingEnv, ['NVIDIA_API_KEY']);
  assert.match(catalog.find((c) => c.id === 'nvidia').label, /trial/i);

  const seen = [];
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x', SAMBANOVA_API_KEY: 'sn', NVIDIA_API_KEY: 'nvapi-testkey123' },
    fetchImpl: async (url, init) => {
      seen.push([url, init.method, init.headers.authorization, JSON.parse(init.body).model]);
      return url.includes('nvidia.com') ? ok('nim hi') : err(429, 'quota');
    },
    buildBody: body,
  });
  assert.equal(out.provider, 'nvidia');
  assert.equal(out.providerLabel, 'NVIDIA NIM (trial)');
  assert.deepEqual(seen.at(-1), [
    'https://integrate.api.nvidia.com/v1/chat/completions',
    'POST', 'Bearer nvapi-testkey123', 'meta/llama-3.3-70b-instruct',
  ]);
  // SambaNova was tried before NVIDIA.
  assert.ok(seen.some(([u]) => u.includes('sambanova.ai')));
});

test('nvidia 403 names key fix, 429 names trial rate limit, nvapi sanitized', async () => {
  await assert.rejects(
    runProviderChain({
      env: { NVIDIA_API_KEY: 'nvapi-secretsecret' },
      fetchImpl: async () => err(403, 'forbidden nvapi-secretsecret'),
      buildBody: body,
    }),
    (e) => {
      assert.match(e.message, /NVIDIA NIM \(trial\).*\(403\)/);
      assert.match(e.message, /Check NVIDIA_API_KEY in Vercel Production/);
      assert.match(e.message, /trial\/eval terms, SMS phone verify/);
      assert.doesNotMatch(e.message, /nvapi-secretsecret/);
      return true;
    },
  );
  await assert.rejects(
    runProviderChain({
      env: { NVIDIA_API_KEY: 'k', MISTRAL_API_KEY: 'm' },
      fetchImpl: async (url) => (url.includes('nvidia.com') ? err(429, 'slow down') : err(500, 'down')),
      buildBody: body,
    }),
    /NVIDIA NIM trial rate limit \(~40 RPM\) hit/,
  );
});

test('reasoning parts dropped, only final text survives usableMessage', async () => {
  const fetchImpl = async () => ({
    ok: true, status: 200,
    json: async () => ({ choices: [{ message: {
      role: 'assistant',
      reasoning: 'secret chain',
      reasoning_content: 'more secret',
      content: [
        { type: 'reasoning', text: 'We need to decide secretly. ' },
        { type: 'thinking', text: 'hidden. ' },
        { type: 'text', text: 'Decision: ship.' },
        { type: 'output_text', text: ' Next: freeze.' },
      ],
    } }] }),
  });
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'x' }, fetchImpl,
    requestedModel: 'openai/gpt-oss-120b', buildBody: body,
  });
  assert.equal(out.message.content, 'Decision: ship. Next: freeze.');
  assert.equal(out.message.reasoning, undefined);
  assert.equal(out.message.reasoning_content, undefined);
});
