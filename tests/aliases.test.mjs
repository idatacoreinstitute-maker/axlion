// Alta alias tests. Mocked fetch, fake key only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aliasesHandler, pickAlias } from '../netlify/lib/aliases.mjs';
import { handler as aliasesFn } from '../netlify/functions/aliases.mjs';

const env = { ADDY_API_KEY: 'fake-test-key' };
const raw = { id: '1', email: 'abc@axlionbot.anonaddy.me', active: true, description: 'Example', emails_forwarded: 2, user_id: 'secret-ish', local_part: 'abc' };

test('missing ADDY_API_KEY -> exact 503 naming it', async () => {
  const res = await aliasesHandler({ httpMethod: 'GET', headers: {} }, {}, async () => { throw new Error('no call'); });
  assert.equal(res.statusCode, 503);
  assert.match(JSON.parse(res.body).error, /ADDY_API_KEY/);
  assert.match(JSON.parse(res.body).error, /Vercel/);
});

test('list returns only picked fields, key never in body', async () => {
  let seen;
  const res = await aliasesHandler({ httpMethod: 'GET', headers: {} }, env, async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 200, json: async () => ({ data: [raw] }) };
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body).aliases, [pickAlias(raw)]);
  assert.equal(seen.opts.headers.Authorization, 'Bearer fake-test-key');
  assert.ok(!res.body.includes('fake-test-key') && !res.body.includes('user_id'));
});

test('create posts anonaddy.me domain + description', async () => {
  let payload;
  const res = await aliasesHandler(
    { httpMethod: 'POST', headers: {}, body: JSON.stringify({ description: 'Example site' }) },
    env,
    async (url, opts) => { payload = JSON.parse(opts.body); return { ok: true, status: 201, json: async () => ({ data: raw }) }; },
  );
  assert.equal(res.statusCode, 201);
  assert.deepEqual(payload, { domain: 'anonaddy.me', description: 'Example site' });
  assert.equal(JSON.parse(res.body).alias.email, raw.email);
});

test('gate: no security code -> blocked before addy', async () => {
  process.env.AXLION_ACCESS_CODE = 'test-code';
  delete process.env.ADDY_API_KEY;
  const res = await aliasesFn({ httpMethod: 'GET', headers: {} });
  assert.equal(res.statusCode, 401);
  delete process.env.AXLION_ACCESS_CODE;
});
