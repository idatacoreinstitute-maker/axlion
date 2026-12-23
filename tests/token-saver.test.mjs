// Token-saver + Dextram Cloudflare routes (Workers AI first for chat,
// Pages publish for websites — same routes as Ironits). Mocked only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AnswerCache, cacheableQuestion, classifyTask, compactHistory,
  maxTokensFor, messagesTokens, reasoningEffortFor, routeModel,
} from '../shared/tokenSaver.mjs';
import { extractWebsiteHtml, planDextramPublish } from '../shared/dextramPublish.mjs';
import { buildSystemPrompt, selectTools } from '../netlify/functions/chat.mjs';
import { runProviderChain } from '../netlify/lib/providers.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('compactHistory: last 12 verbatim + rolling summary, orphans dropped', () => {
  const msgs = [];
  for (let i = 0; i < 20; i++) {
    msgs.push({ role: 'user', content: `question ${i} ${'x'.repeat(200)}` });
    msgs.push({ role: 'assistant', content: `answer ${i} ${'y'.repeat(200)}` });
  }
  const out = compactHistory(msgs, { keepLast: 12 });
  assert.equal(out.messages.length, 13);
  assert.match(out.messages[0].content, /Earlier conversation summary/);
  assert.match(out.messages[0].content, /question 13/); // rolling: newest older turns kept
  assert.equal(out.messages.at(-1).content, msgs.at(-1).content);
  assert.ok(out.savedTokens > 1000, `saved ${out.savedTokens}`);
  const short = compactHistory(msgs.slice(0, 4));
  assert.equal(short.summarized, 0);
  assert.equal(short.messages.length, 4);
});

test('caps: easy small, hard larger, spark smallest; thinking low on easy', () => {
  assert.equal(classifyTask('hi'), 'easy');
  assert.equal(classifyTask('build me an app and explain how it works'), 'hard');
  // Thinking headroom (night guard): caps must exceed thinking spend
  // or replies come back empty like n4m did.
  assert.ok(maxTokensFor({ model: 'openai/gpt-oss-20b', text: 'hi' }) >= 1000);
  assert.ok(maxTokensFor({ model: 'openai/gpt-oss-120b', text: 'hi' }) >= 1600);
  assert.ok(maxTokensFor({ model: 'gemini-helium', text: 'hi' }) >= 1600);
  assert.ok(maxTokensFor({ model: 'openai/gpt-oss-120b', text: 'write code to fix this bug and explain why' }) >= 3000);
  assert.equal(reasoningEffortFor({ providerModel: '@cf/openai/gpt-oss-120b', text: 'hi' }), 'low');
  assert.equal(reasoningEffortFor({ providerModel: 'gemini-helium', text: 'hi' }), 'low');
  assert.equal(reasoningEffortFor({ providerModel: 'gemini-4-hydrogen', text: 'explain why gravity works' }), 'medium');
  assert.equal(reasoningEffortFor({ providerModel: 'qwen/qwen3.8-27b', text: 'hi' }), null);
});

test('routing: easy auto-route -> Spark only with opt-in, explicit pick kept', () => {
  assert.equal(routeModel({ requestedModel: 'openai/gpt-oss-120b', text: 'hi', autoRoute: true }), 'openai/gpt-oss-20b');
  assert.equal(routeModel({ requestedModel: 'openai/gpt-oss-120b', text: 'hi' }), 'openai/gpt-oss-120b');
  assert.equal(routeModel({ requestedModel: 'openai/gpt-oss-120b', text: 'build an app', autoRoute: true }), 'openai/gpt-oss-120b');
});

test('cache: impersonal repeats only, never personal/time/tool', () => {
  assert.equal(cacheableQuestion('what is gravity'), true);
  assert.equal(cacheableQuestion('what is my name'), false);
  assert.equal(cacheableQuestion('what is the weather today'), false);
  assert.equal(cacheableQuestion('what is gravity', [{ role: 'tool', content: 'x' }]), false);
  let now = 0;
  const cache = new AnswerCache({ ttlMs: 1000, nowImpl: () => now });
  cache.set('m', 'What is gravity', 'A force.');
  assert.equal(cache.get('m', 'what is gravity'), 'A force.');
  now = 2000;
  assert.equal(cache.get('m', 'what is gravity'), null);
});

test('conditional system + tools: plain chat is far smaller than full', () => {
  const plain = buildSystemPrompt('hi there');
  const full = buildSystemPrompt('browse grolo animatus minicad self-heal arkon astraos');
  assert.ok(plain.length < 2200, `plain ${plain.length}`);
  assert.ok(full.length > plain.length * 3, `full ${full.length}`);
  assert.match(plain, /Obedient and creative/);
  assert.doesNotMatch(plain, /ALTA controlled login flow/);
  assert.match(buildSystemPrompt('log in to this website'), /ALTA controlled login flow/);
  const core = selectTools('hi').map((t) => t.function.name);
  assert.deepEqual(core.sort(), ['inspect_system', 'list_files', 'open_app', 'read_file', 'set_preferences']);
  assert.ok(selectTools('make a grolo video').some((t) => t.function.name === 'generate_video'));
  assert.ok(selectTools('animate a cartoon').some((t) => t.function.name === 'animatus_create'));
  // Measured sample: plain chat input vs old full prompt+tools.
  const sample = [{ role: 'user', content: 'hi' }];
  const before = messagesTokens([{ role: 'system', content: full }, ...sample])
    + Math.ceil(JSON.stringify(selectTools('browse grolo animatus minicad self-heal arkon astraos build 3d delete terminal')).length / 4);
  const after = messagesTokens([{ role: 'system', content: plain }, ...sample])
    + Math.ceil(JSON.stringify(selectTools('hi')).length / 4);
  assert.ok(after < before * 0.45, `before ${before} after ${after}`);
});

test('dextram chat route: cloudflare Workers AI first, fallback preserved', async () => {
  const urls = [];
  const ok = (c) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: c } }] }) });
  const out = await runProviderChain({
    env: { GROQ_API_KEY: 'g', CLOUDFLARE_WORKERS_AI_TOKEN: 'cf', CLOUDFLARE_ACCOUNT_ID: 'acct' },
    fetchImpl: async (url, init) => { urls.push([url, JSON.parse(init.body).model]); return ok('cf hi'); },
    requestedModel: 'qwen/qwen3.8-27b', preferredProvider: 'cloudflare',
    buildBody: (m) => ({ model: m, messages: [{ role: 'user', content: 'code' }] }),
  });
  assert.equal(out.provider, 'cloudflare');
  assert.equal(out.fallback, false);
  assert.match(urls[0][0], /api\.cloudflare\.com\/client\/v4\/accounts\/acct\/ai\/v1\/chat\/completions/);
  assert.equal(urls[0][1], '@cf/openai/gpt-oss-120b');
  // Cloudflare down -> Groq fallback still answers.
  const out2 = await runProviderChain({
    env: { GROQ_API_KEY: 'g', CLOUDFLARE_API_TOKEN: 'cf', CLOUDFLARE_ACCOUNT_ID: 'acct' },
    fetchImpl: async (url) => url.includes('cloudflare')
      ? { ok: false, status: 403, json: async () => ({ error: { message: 'no workers ai permission' } }) }
      : ok('groq hi'),
    requestedModel: 'qwen/qwen3.8-27b', preferredProvider: 'cloudflare',
    buildBody: (m) => ({ model: m, messages: [{ role: 'user', content: 'code' }] }),
  });
  assert.equal(out2.provider, 'groq');
  assert.equal(out2.fallback, true);
  assert.match(out2.attempts.join(' '), /Workers AI/);
});

test('dextram publish: extract html, approval-gated pages.dev plan', () => {
  const reply = 'Here is your site:\n```html\n<!doctype html><html><head><title>My Cool Site</title></head><body><h1>Hi</h1></body></html>\n```\nDone.';
  const html = extractWebsiteHtml(reply);
  assert.match(html, /My Cool Site/);
  assert.equal(extractWebsiteHtml('just text, no site'), null);
  const plan = planDextramPublish({ reply });
  assert.equal(plan.status, 'awaiting-approval');
  assert.equal(plan.action, null);
  assert.equal(plan.domain.host, 'my-cool-site.pages.dev');
  const ready = planDextramPublish({ reply, approved: true });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.action.url, 'https://my-cool-site.pages.dev');
  assert.equal(planDextramPublish({ reply: 'no html' }).status, 'invalid');
  const secret = planDextramPublish({ reply: '```html\n<html><body>gsk_abcdefghijklmnopqrstuvwxyz0123</body></html>\n```', approved: true });
  assert.equal(secret.status, 'invalid');
});

test('wiring: chat uses token-saver + cloudflare-first dextram; App publish button', () => {
  const chat = read('../netlify/functions/chat.mjs');
  assert.match(chat, /compactHistory\(messages, \{ keepLast: 12 \}\)/);
  assert.match(chat, /preferredProvider: 'cloudflare'/);
  assert.match(chat, /maxTokensFor/);
  const app = read('../src/App.tsx');
  assert.match(app, /planDextramPublish/);
  assert.match(app, /Publish website…/);
  assert.match(app, /Approve — publish free/);
  assert.match(app, /callFunction<[^>]+>\('cloudflare-pages'/);
  assert.match(app, /Same free publish route as Ironits/);
});
