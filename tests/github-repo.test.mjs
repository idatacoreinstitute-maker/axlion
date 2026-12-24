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

import { planGithubImport, isExcludedImportPath } from '../shared/githubRepo.mjs';
import { planAxlionImport, importAxlionCode } from '../netlify/lib/githubRepo.mjs';

test('import planner: exclusions, private only, overwrite gate', () => {
  for (const p of ['.env', '.env.local', 'node_modules/x.js', 'dist/a.js', 'a/key.pem', 'credentials.json', 'x/__pycache__/y.pyc'])
    assert.equal(isExcludedImportPath(p), true, p);
  for (const p of ['.env.example', 'src/App.tsx', 'package.json']) assert.equal(isExcludedImportPath(p), false, p);
  const manifest = { files: 3, bytes: 30 };
  assert.equal(planGithubImport({ name: 'axlion', manifest, target: { private: true } }).status, 'invalid');
  assert.equal(planGithubImport({ name: 'new-home', manifest, target: { private: false } }).status, 'invalid');
  const ask = planGithubImport({ name: 'new-home', manifest, target: { private: true, nonempty: true } });
  assert.equal(ask.status, 'awaiting-approval'); assert.match(ask.warning, /WARNING/);
  assert.equal(planGithubImport({ name: 'new-home', approved: true, manifest, target: { private: true, nonempty: true } }).status, 'awaiting-overwrite-approval');
  assert.equal(planGithubImport({ name: 'new-home', approved: true, overwriteApproved: true, manifest, target: { private: true, nonempty: true } }).status, 'ready');
  assert.equal(planGithubImport({ name: 'new-home', approved: true, manifest, target: { private: true, nonempty: false } }).status, 'ready');
});

function mockGithub({ nonempty = false } = {}) {
  const calls = [];
  const files = [
    { path: 'src/App.tsx', type: 'blob', mode: '100644', size: 5, sha: 'b1' },
    { path: '.env', type: 'blob', mode: '100644', size: 9, sha: 'b2' },
    { path: 'node_modules/x.js', type: 'blob', mode: '100644', size: 9, sha: 'b3' },
    { path: 'bin.dat', type: 'blob', mode: '100644', size: 3, sha: 'b4' },
  ];
  const fetchImpl = async (url, init = {}) => {
    calls.push([url, init]);
    const ok = (status, data) => ({ ok: status < 300, status, json: async () => data });
    if (url.endsWith('/repos/idatacoreinstitute-maker/axlion')) return ok(200, { default_branch: 'main' });
    if (url.includes('/axlion/git/ref/heads/main')) return ok(200, { object: { sha: 'srcsha' } });
    if (url.includes('/axlion/git/trees/srcsha')) return ok(200, { tree: files });
    if (url.includes('/axlion/git/blobs/b1')) return ok(200, { content: Buffer.from('hello').toString('base64') });
    if (url.includes('/axlion/git/blobs/b4')) return ok(200, { content: Buffer.from([1, 0, 2]).toString('base64') });
    if (url.endsWith('/repos/idatacoreinstitute-maker/new-home')) return ok(200, { full_name: 'idatacoreinstitute-maker/new-home', html_url: 'https://github.com/idatacoreinstitute-maker/new-home', private: true, default_branch: 'main' });
    if (url.includes('/new-home/git/ref/heads/main') && !init.method) return nonempty ? ok(200, { object: { sha: 'oldsha' } }) : ok(404, { message: 'Not Found' });
    if (url.endsWith('/new-home/git/blobs')) return ok(201, { sha: 'newblob' });
    if (url.endsWith('/new-home/git/trees')) return ok(201, { sha: 'newtree' });
    if (url.endsWith('/new-home/git/commits')) return ok(201, { sha: 'newcommit' });
    if (url.endsWith('/new-home/git/refs')) return ok(201, {});
    if (url.includes('/new-home/git/refs/heads/main')) return ok(200, {});
    if (url.includes('/new-home/git/trees/newcommit')) return ok(200, { tree: [{ type: 'blob' }, { type: 'blob' }] });
    throw new Error('unexpected ' + url);
  };
  return { calls, fetchImpl };
}

test('import mocked: manifest excludes secrets, one commit, verified', async () => {
  const { calls, fetchImpl } = mockGithub();
  const env = { AXLION_GITHUB_TOKEN: 'tok-test' };
  const plan = await planAxlionImport({ name: 'new-home', env, fetchImpl });
  assert.equal(plan.manifest.files, 2); assert.equal(plan.manifest.excluded, 2);
  assert.equal(plan.target.nonempty, false);
  const out = await importAxlionCode({ name: 'new-home', env, fetchImpl });
  assert.equal(out.verified, true); assert.equal(out.commit, 'newcommit'); assert.equal(out.files, 2);
  const treeCall = calls.find(([u]) => u.endsWith('/new-home/git/trees'));
  const treeBody = JSON.parse(treeCall[1].body);
  assert.deepEqual(treeBody.tree.map((e) => e.path), ['src/App.tsx', 'bin.dat']);
  assert.equal(treeBody.tree[0].content, 'hello');
  assert.equal(treeBody.tree[1].sha, 'newblob');
  const commitBody = JSON.parse(calls.find(([u]) => u.endsWith('/new-home/git/commits'))[1].body);
  assert.deepEqual(commitBody.parents, []);
  assert.ok(calls.every(([u, i]) => !u.includes('.env') && !(i.body ?? '').includes('b2')));
});

test('import mocked: non-empty refuses without overwrite, parents kept with it', async () => {
  const { calls, fetchImpl } = mockGithub({ nonempty: true });
  const env = { AXLION_GITHUB_TOKEN: 'tok-test' };
  await assert.rejects(importAxlionCode({ name: 'new-home', env, fetchImpl }), /overwrite approval/);
  const out = await importAxlionCode({ name: 'new-home', overwrite: true, env, fetchImpl });
  assert.equal(out.verified, true);
  const commitBody = JSON.parse(calls.find(([u]) => u.endsWith('/new-home/git/commits'))[1].body);
  assert.deepEqual(commitBody.parents, ['oldsha']);
  const patch = calls.find(([u, i]) => u.includes('/git/refs/heads/main') && i.method === 'PATCH');
  assert.equal(JSON.parse(patch[1].body).force, false);
});

test('import ui wiring', () => {
  const app = read('../src/App.tsx');
  assert.match(app, /Plan import Axlion code/);
  assert.match(app, /Approve — import Axlion code/);
  assert.match(app, /Approve — overwrite with Axlion code/);
  assert.match(app, /action: 'import-plan'/);
});
