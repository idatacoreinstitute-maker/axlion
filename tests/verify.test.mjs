// Security-code gate tests. Fake env only, no real code anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler as verify } from '../netlify/functions/verify.mjs';
import { accessGate } from '../netlify/lib/shared.mjs';

const post = (body, headers = {}) => ({
  httpMethod: 'POST',
  headers,
  body: JSON.stringify(body),
});

function setCode(value) {
  if (value) process.env.AXLION_ACCESS_CODE = value;
  else delete process.env.AXLION_ACCESS_CODE;
}

test('verify: correct code unlocks', async () => {
  setCode('test-code');
  const res = await verify(post({ code: 'test-code' }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { ok: true, codeConfigured: true });
});

test('verify: wrong code rejected exactly', async () => {
  setCode('test-code');
  const res = await verify(post({ code: 'nope' }));
  assert.equal(res.statusCode, 401);
  const data = JSON.parse(res.body);
  assert.equal(data.ok, false);
  assert.equal(data.codeConfigured, true);
  assert.equal(data.error, 'Wrong security code.');
});

test('verify: empty code rejected', async () => {
  setCode('test-code');
  const res = await verify(post({ code: '' }));
  assert.equal(res.statusCode, 401);
  assert.equal(JSON.parse(res.body).ok, false);
});

test('verify: not configured stays locked with setup message', async () => {
  setCode(null);
  const res = await verify(post({ code: 'anything' }));
  assert.equal(res.statusCode, 503);
  const data = JSON.parse(res.body);
  assert.equal(data.ok, false);
  assert.equal(data.codeConfigured, false);
  assert.equal(
    data.error,
    'Security code not set yet — add AXLION_ACCESS_CODE in Vercel env vars and redeploy.',
  );
});

test('accessGate: fail-closed when server code not set', async () => {
  const blocked = await accessGate({ headers: {} }, {});
  assert.equal(blocked.statusCode, 503);
  assert.equal(JSON.parse(blocked.body).codeConfigured, false);
});

test('accessGate: correct header passes, wrong header blocked', async () => {
  const env = { AXLION_ACCESS_CODE: 'test-code' };
  assert.equal(
    await accessGate({ headers: { 'x-axlion-access-code': 'test-code' } }, env),
    null,
  );
  const blocked = await accessGate(
    { headers: { 'x-axlion-access-code': 'wrong' } },
    env,
  );
  assert.equal(blocked.statusCode, 401);
  assert.equal(JSON.parse(blocked.body).error, 'Wrong security code.');
});
