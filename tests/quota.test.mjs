// Quota endpoint: gated, usage-only, honest unknowns. Fake env/fetch.
import test from 'node:test';
import assert from 'node:assert/strict';

import { collectQuota, quotaText } from '../netlify/lib/quota.mjs';
import { handler as quotaHandler } from '../netlify/functions/quota.mjs';

const jsonRes = (status, data) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => data, text: async () => JSON.stringify(data),
});

test('quota: all seven services, unknown when nothing configured', async () => {
  const { services } = await collectQuota({}, async () => { throw new Error('no net'); });
  assert.deepEqual(services.map((s) => s.id),
    ['render', 'groq', 'ai-fallback', 'elevenlabs', 'kaggle', 'lightning', 'agentmail']);
  for (const s of services) {
    assert.equal(s.used, null); assert.equal(s.total, null);
    assert.match(s.note, /unknown/);
  }
});

test('quota: real numbers only from provider APIs', async () => {
  const env = {
    GROQ_API_KEY: 'x', ELEVENLABS_API_KEY: 'x', KAGGLE_API_TOKEN: 'x',
    AGENTMAIL_API_KEY: 'x', AGENTMAIL_INBOX_ID: 'webi@agentmail.to',
    NEOI_RUNNER_URL: 'https://runner.example',
  };
  const fetchFn = async (url) => {
    if (url.includes('elevenlabs')) return jsonRes(200, { character_count: 120, character_limit: 10000 });
    if (url.includes('kaggle')) return jsonRes(200, { result: { structuredContent: { usedSeconds: 18517.4, totalSeconds: 108000, refreshTime: '2026-12-19T00:00:00Z' } } });
    if (url.includes('agentmail')) return jsonRes(200, { inbox_id: 'webi@agentmail.to' });
    if (url.includes('healthz')) return jsonRes(200, { configured: true, busy: false });
    throw new Error(`unexpected ${url}`);
  };
  const { services } = await collectQuota(env, fetchFn);
  const by = Object.fromEntries(services.map((s) => [s.id, s]));
  assert.equal(by.elevenlabs.used, 120); assert.equal(by.elevenlabs.total, 10000);
  assert.equal(by.kaggle.used, 18517); assert.equal(by.kaggle.total, 108000);
  assert.match(by.kaggle.note, /2026-12-19/);
  assert.equal(by.groq.used, null); assert.match(by.groq.note, /no usage API/);
  assert.equal(by.render.used, null); assert.match(by.render.note, /runner configured, idle/);
  assert.equal(by.agentmail.used, null); assert.match(by.agentmail.note, /does not expose/);
  assert.equal(by.lightning.configured, false);
  // No secret values anywhere in the payload.
  assert.ok(!JSON.stringify(services).includes('"x"'));
});

test('quota: elevenlabs key without user_read is honest unknown', async () => {
  const { services } = await collectQuota(
    { ELEVENLABS_API_KEY: 'x' }, async () => jsonRes(401, {}));
  const el = services.find((s) => s.id === 'elevenlabs');
  assert.equal(el.used, null); assert.match(el.note, /user_read/);
});

test('quota: text format for tiny-os Quota app', async () => {
  const q = await collectQuota({ ELEVENLABS_API_KEY: 'x' },
    async () => jsonRes(200, { character_count: 5, character_limit: 10 }));
  const lines = quotaText(q).trim().split('\n');
  assert.equal(lines.length, 7);
  assert.match(lines[3], /^ElevenLabs\|5\|10\|characters\|/);
  assert.match(lines[1], /^Groq\|\|\|\|unknown/);
});

test('quota handler: gated fail-closed, 405 on POST', async () => {
  delete process.env.AXLION_ACCESS_CODE;
  const noCode = await quotaHandler({ httpMethod: 'GET', headers: {} });
  assert.equal(noCode.statusCode, 503);
  process.env.AXLION_ACCESS_CODE = 'test-code';
  const wrong = await quotaHandler({ httpMethod: 'GET', headers: {} });
  assert.equal(wrong.statusCode, 401);
  const post = await quotaHandler({ httpMethod: 'POST', headers: {} });
  assert.equal(post.statusCode, 405);
  delete process.env.AXLION_ACCESS_CODE;
});
