import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { VONO_ADAPTER, validateVonoRequest } from '../shared/vono.mjs';
import { vonoStatus, submitVono } from '../netlify/lib/vono.mjs';
import { handler } from '../netlify/functions/vono-submit.mjs';

test('registry Phase E approved adapter exact sha + samples exist', () => {
  assert.equal(VONO_ADAPTER.version, '0.2');
  assert.equal(VONO_ADAPTER.adapterSha256,
    '8e127677ee9c0ebfa517ffc582bc27fa20bc1aedd94f2d4e6868f047359648ef');
  for (const s of VONO_ADAPTER.samples) {
    assert.ok(existsSync(new URL(`../public${s.url}`, import.meta.url)), s.url);
  }
});

test('status awaiting runner honest, never ElevenLabs as Vono', () => {
  const s = vonoStatus({});
  assert.equal(s.availability, 'awaiting-runner');
  assert.deepEqual(s.missingEnv, ['VONO_RUNNER_URL', 'VONO_RUNNER_TOKEN']);
  assert.match(s.note, /not Vono/);
  assert.equal(vonoStatus({ VONO_RUNNER_URL: 'https://r', VONO_RUNNER_TOKEN: 't' }).availability, 'ready');
});

test('submit requires approval, then exact runner wire', async () => {
  await assert.rejects(() => submitVono({ text: 'hi', approved: false }, { env: {} }),
    /Approval required/);
  await assert.rejects(() => submitVono({ text: 'hi', approved: true }, { env: {} }),
    /synthesis is unavailable/);
  const calls = [];
  const out = await submitVono({ text: 'hi', approved: true }, {
    env: { VONO_RUNNER_URL: 'https://runner.example/', VONO_RUNNER_TOKEN: 'secret' },
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 202, json: async () => ({ status: 'queued', jobId: 'j1' }) };
    },
  });
  assert.equal(calls[0].url, 'https://runner.example/vono/synthesize');
  assert.equal(calls[0].init.headers.authorization, 'Bearer secret');
  assert.equal(JSON.parse(calls[0].init.body).adapter.sha256, VONO_ADAPTER.adapterSha256);
  assert.equal(out.jobId, 'j1');
});

test('handler gated, validation, approval 403, no-runner 503', async () => {
  const old = { ...process.env };
  process.env.AXLION_ACCESS_CODE = 'test-code';
  delete process.env.VONO_RUNNER_URL; delete process.env.VONO_RUNNER_TOKEN;
  try {
    assert.equal((await handler({ httpMethod: 'POST', headers: {}, body: '{"text":"hi"}' })).statusCode, 401);
    const h = { 'x-axlion-access-code': 'test-code' };
    assert.equal((await handler({ httpMethod: 'POST', headers: h, body: '{"text":"hi"}' })).statusCode, 403);
    const noRunner = await handler({ httpMethod: 'POST', headers: h, body: '{"text":"hi","approved":true}' });
    assert.equal(noRunner.statusCode, 503);
    assert.match(JSON.parse(noRunner.body).error, /not Vono|unavailable/);
    const st = await handler({ httpMethod: 'GET', headers: h });
    assert.equal(JSON.parse(st.body).label, 'Grolo Vono 0.2');
  } finally { process.env = old; }
  assert.match(readFileSync(new URL('../api/[name].mjs', import.meta.url), 'utf8'), /vono-submit/);
  assert.ok(validateVonoRequest({ text: ' x ' }).value.text === 'x');
});
