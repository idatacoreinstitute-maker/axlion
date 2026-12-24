import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planGithubRepo, GITHUB_REPO_SETUP_STEP } from '../shared/githubRepo.mjs';
import { createGithubRepo } from '../netlify/lib/githubRepo.mjs';
import { handler } from '../netlify/functions/github-repo.mjs';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('planner: approval gated, private only, name validated', () => {
  const ask = planGithubRepo({ name: 'axmigrate-incinerate-test' });
  assert.equal(ask.status, 'awaiting-approval'); assert.equal(ask.action, null);
  assert.match(ask.approvalQuestion, /private GitHub repo/);
  const ok = planGithubRepo({ name: 'new-home', description: 'x', approved: true });
  assert.equal(ok.status, 'ready'); assert.equal(ok.action.private, true); assert.equal(ok.action.autoInit, false);
  for (const bad of ['', 'has space', 'a/b', '..', 'x.git', 'x'.repeat(101)]) {
    assert.equal(planGithubRepo({ name: bad, approved: true }).status, 'invalid', bad);
  }
});

test('create mocked: POST /user/repos private, token header only', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = [url, init];
    return { ok: true, status: 201, json: async () => ({ full_name: 'idatacoreinstitute-maker/new-home', html_url: 'https://github.com/idatacoreinstitute-maker/new-home', private: true, default_branch: 'main' }) };
  };
  const out = await createGithubRepo({ name: 'new-home', env: { AXLION_GITHUB_TOKEN: 'tok-test' }, fetchImpl });
  assert.equal(out.private, true); assert.match(out.htmlUrl, /new-home/);
  assert.equal(seen[0], 'https://api.github.com/user/repos');
  assert.equal(seen[1].headers.authorization, 'Bearer tok-test');
  const body = JSON.parse(seen[1].body);
  assert.deepEqual([body.name, body.private, body.auto_init], ['new-home', true, false]);
});

test('missing token and 403 give exact setup, create nothing', async () => {
  await assert.rejects(createGithubRepo({ name: 'x', env: {}, fetchImpl: async () => { throw new Error('must not call'); } }),
    (e) => e.missingSecret === 'AXLION_GITHUB_TOKEN' && /Administration: Read and write/.test(e.message));
  const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({ message: 'Resource not accessible by integration' }) });
  await assert.rejects(createGithubRepo({ name: 'x', env: { AXLION_GITHUB_TOKEN: 't' }, fetchImpl }), /403.*Administration: Read and write/s);
  assert.match(GITHUB_REPO_SETUP_STEP, /Vercel.*AXLION_GITHUB_TOKEN/s);
});

test('handler: gate 401, unapproved creates nothing, setup state honest', async () => {
  const oldCode = process.env.AXLION_ACCESS_CODE; const oldTok = process.env.AXLION_GITHUB_TOKEN;
  process.env.AXLION_ACCESS_CODE = 'test-code'; delete process.env.AXLION_GITHUB_TOKEN;
  try {
    const ev = (body, headers = {}) => ({ httpMethod: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await handler(ev({ name: 'x', approved: true }))).statusCode, 401);
    const gate = { 'x-axlion-access-code': 'test-code' };
    const ask = await handler(ev({ name: 'new-home' }, gate));
    assert.equal(ask.statusCode, 200);
    const askBody = JSON.parse(ask.body);
    assert.equal(askBody.status, 'awaiting-approval'); assert.equal(askBody.configured, false);
    assert.equal(askBody.setup.missingSecret, 'AXLION_GITHUB_TOKEN');
    const approved = await handler(ev({ name: 'new-home', approved: true }, gate));
    assert.equal(approved.statusCode, 503);
    assert.match(JSON.parse(approved.body).setupStep, /Fine-grained/);
  } finally {
    if (oldCode === undefined) delete process.env.AXLION_ACCESS_CODE; else process.env.AXLION_ACCESS_CODE = oldCode;
    if (oldTok === undefined) delete process.env.AXLION_GITHUB_TOKEN; else process.env.AXLION_GITHUB_TOKEN = oldTok;
  }
});

test('ui + router wiring, no token in frontend', () => {
  const app = read('../src/App.tsx');
  assert.match(app, /GitHub repos/); assert.match(app, /Approve — create private repo/);
  assert.match(app, /'github-repo'/);
  assert.doesNotMatch(app, /github_pat_|ghp_[A-Za-z0-9]/);
  assert.match(read('../api/[name].mjs'), /'github-repo': githubRepo/);
  assert.match(read('../netlify/lib/config.mjs'), /github-repos/);
});
