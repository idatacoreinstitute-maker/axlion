// Arkon shared cloud family computer tests: one shared headless
// computer, max 12 Arkons, Webi first, allowlisted tools only,
// Approve/Reject per job, jail, SSRF, audit, Supabase row
// mapping, server handler (fake PostgREST), Render runner cycle.
// Fake secrets only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  NEOI_CLOUD_MAX_NEOS,
  NEOI_CLOUD_TOOLS,
  approveJob,
  claimRunnerJob,
  completeRunnerJob,
  createSharedComputer,
  executeApprovedJob,
  executeToolCall,
  parseSearchResults,
  parseSharedComputer,
  proposeJob,
  registerNeois,
  rejectJob,
  rowsToState,
  stateToRows,
  validateJailPath,
  validateToolCall,
} from '../shared/neoiCloud.mjs';
import { handleNeoiCloud } from '../netlify/lib/neoiCloud.mjs';
import { runOneJob } from '../runner/neoi-runner/server.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

function familyWithWebi() {
  const base = createSharedComputer('owner-1');
  const synced = registerNeois(base, [
    { id: 'webi', name: 'Webi', specialty: 'web search + Alta emails' },
  ]);
  assert.ok(!synced.error);
  return synced.state;
}

test('shared computer: empty roster, Webi first, max 12 enforced', () => {
  const empty = createSharedComputer('owner-1');
  assert.equal(empty.neois.length, 0);
  assert.equal(empty.display, 'headless');
  assert.equal(empty.profile.ramProfileGB, 4);
  assert.equal(empty.profile.graphics, 'none');
  const state = familyWithWebi();
  assert.equal(state.neois[0].name, 'Webi');
  assert.equal(state.neois[0].home, 'neois/webi');
  const thirteen = Array.from({ length: 13 }, (_, i) => ({
    id: `n${i}`, name: `N${i}`,
  }));
  assert.match(registerNeois(state, thirteen).error, /Maximum 12/);
  assert.equal(NEOI_CLOUD_MAX_NEOS, 12);
});

test('allowlist only: raw shell and unknown tools rejected exactly', () => {
  for (const tool of ['shell', 'exec', 'bash', 'code.run', 'email.blast']) {
    assert.match(validateToolCall('webi', tool, {}).error, /not allowlisted/);
  }
  assert.deepEqual(Object.keys(NEOI_CLOUD_TOOLS).sort(), [
    'computer.status', 'email.draft', 'email.send', 'files.delete', 'files.list',
    'files.read', 'files.write', 'heavy.task', 'text.transform', 'web.fetch', 'web.search',
  ]);
});

test('path jail: home/shared only, traversal and secrets blocked', () => {
  assert.equal(validateJailPath('webi', 'notes.txt').path, 'neois/webi/notes.txt');
  assert.equal(validateJailPath('webi', 'team.txt', 'shared').path, 'shared/team.txt');
  for (const bad of ['../other/x.txt', '/etc/passwd', 'a/../../b', '.env', 'keys/id_rsa', 'a//b']) {
    assert.ok(validateJailPath('webi', bad).error, bad);
  }
  assert.ok(validateJailPath('webi', 'x.txt', 'elsewhere').error);
});

test('queue: propose waits, approve+execute runs, reject never runs', async () => {
  let state = familyWithWebi();
  const proposed = proposeJob(state, {
    neoiId: 'webi', tool: 'files.write',
    args: { path: 'notes.txt', content: 'hello family' },
    reason: 'first note',
  });
  assert.ok(!proposed.error);
  state = proposed.state;
  assert.equal(proposed.job.status, 'pending-approval');
  assert.equal(state.files['neois/webi/notes.txt'], undefined);
  // Cannot execute before approval.
  assert.match((await executeApprovedJob(state, proposed.job.id)).error, /only approved/);
  const approved = approveJob(state, proposed.job.id);
  const executed = await executeApprovedJob(approved.state, proposed.job.id);
  assert.equal(executed.job.status, 'done');
  assert.match(executed.job.output, /Wrote neois\/webi\/notes\.txt/);
  assert.equal(executed.state.files['neois/webi/notes.txt'].content, 'hello family');
  assert.ok(executed.job.outputHash);
  assert.ok(executed.state.audit.some((e) => e.action === 'job.done'));

  const p2 = proposeJob(executed.state, {
    neoiId: 'webi', tool: 'files.delete', args: { path: 'notes.txt' },
  });
  const rejected = rejectJob(p2.state, p2.job.id, 'keep it');
  assert.equal(rejected.job.status, 'rejected');
  assert.ok(rejected.state.files['neois/webi/notes.txt']);
  assert.ok(rejected.state.audit.some((e) => e.action === 'job.rejected'));
});

test('shared folder + per-Arkon homes stay separate', async () => {
  let state = registerNeois(familyWithWebi(), [
    { id: 'webi', name: 'Webi' }, { id: 'coder', name: 'Coder' },
  ]).state;
  for (const [neoiId, scope, path, content] of [
    ['webi', 'home', 'a.txt', 'webi private'],
    ['coder', 'shared', 'team.txt', 'for everyone'],
  ]) {
    const p = proposeJob(state, {
      neoiId, tool: 'files.write', args: { scope, path, content },
    });
    const done = await executeApprovedJob(approveJob(p.state, p.job.id).state, p.job.id);
    state = done.state;
  }
  const list = await executeToolCall(state, 'coder', 'files.list', { scope: 'shared' });
  assert.match(list.output, /shared\/team\.txt/);
  assert.doesNotMatch(list.output, /a\.txt/);
  const read = await executeToolCall(state, 'webi', 'files.read', { path: 'a.txt' });
  assert.equal(read.output, 'webi private');
});

test('email draft is draft-only; text transform deterministic', async () => {
  const state = familyWithWebi();
  const draft = await executeToolCall(state, 'webi', 'email.draft', {
    to: 'someone@example.com', subject: 'Hi', body: 'Hello there',
  });
  assert.match(draft.output, /Draft only — nothing sent/);
  assert.equal(draft.state.drafts.length, 1);
  assert.equal(draft.state.drafts[0].status, 'draft');
  const counted = await executeToolCall(state, 'webi', 'text.transform', {
    op: 'word-count', text: 'one two three',
  });
  assert.match(counted.output, /3 word/);
  assert.ok(validateToolCall('webi', 'email.draft', {
    to: 'not-an-email', subject: 'x', body: 'y',
  }).error);
});

test('web fetch SSRF guard + redirect re-validation + untrusted label', async () => {
  const state = familyWithWebi();
  assert.ok(validateToolCall('webi', 'web.fetch', {
    url: 'http://169.254.169.254/latest/meta-data/',
  }).error);
  assert.ok(validateToolCall('webi', 'web.fetch', {
    url: 'http://localhost:8080/admin',
  }).error);
  const redirecting = async (url) => {
    if (url.includes('example.org')) {
      return {
        ok: false, status: 302,
        headers: { get: (h) => (h === 'location' ? 'http://127.0.0.1/secret' : null) },
        text: async () => '',
      };
    }
    throw new Error('should never fetch private redirect target');
  };
  await assert.rejects(
    executeToolCall(state, 'webi', 'web.fetch',
      { url: 'https://example.org/' }, { fetchImpl: redirecting }),
    /Blocked host/,
  );
  const okFetch = async () => ({
    ok: true, status: 200,
    headers: { get: () => 'text/html' },
    text: async () => '<html><body><h1>Hello</h1><script>evil()</script></body></html>',
  });
  const page = await executeToolCall(state, 'webi', 'web.fetch',
    { url: 'https://example.org/' }, { fetchImpl: okFetch });
  assert.match(page.output, /untrusted page text/);
  assert.match(page.output, /Hello/);
  assert.doesNotMatch(page.output, /evil/);
});

test('web search parses results, invents nothing on block', async () => {
  const html = `<a class="result__a" href="//html.duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fpage">Example &amp; Page</a>
    <a class="result__snippet">A snippet here</a>`;
  const results = parseSearchResults(html);
  assert.equal(results.length, 1);
  assert.equal(results[0].url, 'https://example.org/page');
  const state = familyWithWebi();
  const blocked = await executeToolCall(state, 'webi', 'web.search',
    { query: 'anything' },
    { fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<html>captcha</html>' }) });
  assert.match(blocked.output, /No results parsed/);
});

test('runner lane: only web/text, claim -> complete cycle', async () => {
  let state = familyWithWebi();
  assert.match(proposeJob(state, {
    neoiId: 'webi', tool: 'files.write', lane: 'runner',
    args: { path: 'x.txt', content: 'x' },
  }).error, /route 1/);
  const p = proposeJob(state, {
    neoiId: 'webi', tool: 'text.transform', lane: 'runner',
    args: { op: 'uppercase', text: 'long job' },
  });
  state = approveJob(p.state, p.job.id).state;
  // Route 1 refuses runner jobs; runner claims exactly it.
  assert.match((await executeApprovedJob(state, p.job.id)).error, /Render runner/);
  const claimed = claimRunnerJob(state, 'render-runner');
  assert.equal(claimed.job.id, p.job.id);
  assert.equal(claimed.job.status, 'running');
  const done = completeRunnerJob(claimed.state, p.job.id, { output: 'LONG JOB' });
  assert.equal(done.job.status, 'done');
  assert.equal(done.job.output, 'LONG JOB');
  assert.equal(claimRunnerJob(done.state, 'render-runner').job, null);
});

test('state parse: owner isolation, jail re-check, running -> failed', () => {
  const state = familyWithWebi();
  const raw = {
    ...state,
    files: {
      'neois/webi/ok.txt': { content: 'ok', updatedAt: 1, updatedBy: 'webi' },
      '/etc/passwd': { content: 'nope', updatedAt: 1, updatedBy: 'x' },
      'neois/webi/.env': { content: 'nope', updatedAt: 1, updatedBy: 'x' },
    },
    jobs: [{
      id: 'j1', neoiId: 'webi', tool: 'web.search', args: { query: 'x' },
      status: 'running', lane: 'runner',
    }],
  };
  const parsed = parseSharedComputer(raw, 'owner-1');
  assert.deepEqual(Object.keys(parsed.files), ['neois/webi/ok.txt']);
  assert.equal(parsed.jobs[0].status, 'failed');
  assert.equal(parseSharedComputer(raw, 'someone-else'), null);
});

test('Supabase row mapping round-trips state', async () => {
  let state = familyWithWebi();
  const p = proposeJob(state, {
    neoiId: 'webi', tool: 'files.write',
    args: { scope: 'shared', path: 'team.txt', content: 'shared!' },
  });
  state = (await executeApprovedJob(approveJob(p.state, p.job.id).state, p.job.id)).state;
  const rows = stateToRows(state, 'user-uuid');
  for (const table of ['neois', 'neoi_files', 'neoi_jobs', 'neoi_drafts', 'neoi_audit']) {
    assert.ok(Array.isArray(rows[table]), table);
    for (const row of rows[table]) assert.equal(row.user_id, 'user-uuid');
  }
  const back = rowsToState(rows, 'user-uuid');
  assert.equal(back.files['shared/team.txt'].content, 'shared!');
  assert.equal(back.neois[0].name, 'Webi');
  assert.equal(back.jobs[0].status, 'done');
});

// Fake PostgREST + auth for handler tests.
function fakeSupabase() {
  const tables = {
    neois: [], neoi_files: [], neoi_jobs: [], neoi_drafts: [], neoi_audit: [],
  };
  const keys = { neois: 'id', neoi_files: 'path', neoi_jobs: 'id', neoi_drafts: 'id', neoi_audit: 'id' };
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    const reply = (status, data) => ({
      ok: status < 300, status,
      text: async () => JSON.stringify(data),
      json: async () => data,
      headers: { get: () => null },
    });
    if (u.pathname.endsWith('/auth/v1/user')) {
      return opts.headers.authorization === 'Bearer good-jwt'
        ? reply(200, { id: 'user-uuid' })
        : reply(401, { message: 'bad jwt' });
    }
    const table = u.pathname.split('/rest/v1/')[1];
    const rows = tables[table];
    assert.ok(rows, `unknown table ${table}`);
    if ((opts.method ?? 'GET') === 'GET') return reply(200, rows);
    if (opts.method === 'POST') {
      for (const row of JSON.parse(opts.body)) {
        const i = rows.findIndex((r) => r[keys[table]] === row[keys[table]]);
        if (i >= 0) rows[i] = row; else rows.push(row);
      }
      return reply(201, null);
    }
    if (opts.method === 'DELETE') {
      const notIn = u.searchParams.get(`${keys[table]}`);
      if (notIn?.startsWith('not.in.')) {
        const keep = decodeURIComponent(notIn.slice(8, -1))
          .split(',').map((s) => s.replace(/^"|"$/g, ''));
        tables[table] = rows.filter((r) => keep.includes(String(r[keys[table]])));
      } else {
        tables[table] = [];
      }
      return reply(204, null);
    }
    return reply(405, {});
  };
  return { tables, fetchImpl };
}

const CLOUD_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'fake-anon-key',
};
const event = (body, headers = {}) => ({
  httpMethod: 'POST', headers, body: JSON.stringify(body),
});

test('handler: status + local fallback honesty without env/sign-in', async () => {
  const status = await handleNeoiCloud(event({ action: 'status' }), {});
  assert.equal(JSON.parse(status.body).mode, 'local-fallback');
  assert.deepEqual(JSON.parse(status.body).runnerMissingEnv, [
    'SUPABASE_URL (or VITE_SUPABASE_URL)', 'SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY)', 'SUPABASE_SERVICE_ROLE_KEY',
    'NEOI_OWNER_USER_ID', 'NEOI_RUNNER_TOKEN',
  ]);
  // Public VITE_* Supabase values count server-side, so the only
  // names left are the genuinely server-only ones.
  const viteOnly = await handleNeoiCloud(event({ action: 'status' }), {
    VITE_SUPABASE_URL: 'https://example.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'fake-publishable-key',
  });
  const viteBody = JSON.parse(viteOnly.body);
  assert.equal(viteBody.cloudConfigured, true);
  assert.deepEqual(viteBody.runnerMissingEnv, [
    'SUPABASE_SERVICE_ROLE_KEY', 'NEOI_OWNER_USER_ID', 'NEOI_RUNNER_TOKEN',
  ]);
  const noEnv = await handleNeoiCloud(event({ action: 'state' }), {});
  assert.equal(JSON.parse(noEnv.body).mode, 'local-fallback');
  assert.match(JSON.parse(noEnv.body).reason, /SUPABASE_URL/);
  const signedOut = await handleNeoiCloud(
    event({ action: 'state' }), CLOUD_ENV, { fetchImpl: fakeSupabase().fetchImpl });
  assert.match(JSON.parse(signedOut.body).reason, /Not signed in/);
});

test('handler: cloud propose -> approve -> execute -> persisted rows', async () => {
  const fake = fakeSupabase();
  const headers = { 'x-supabase-access-token': 'good-jwt' };
  const proposed = await handleNeoiCloud(event({
    action: 'propose', neoiId: 'webi', tool: 'files.write',
    args: { path: 'notes.txt', content: 'cloud hello' },
    roster: [{ id: 'webi', name: 'Webi' }],
  }, headers), CLOUD_ENV, { fetchImpl: fake.fetchImpl });
  const pBody = JSON.parse(proposed.body);
  assert.equal(pBody.mode, 'cloud');
  assert.equal(pBody.job.status, 'pending-approval');
  const approved = await handleNeoiCloud(event({
    action: 'approve', jobId: pBody.job.id,
  }, headers), CLOUD_ENV, { fetchImpl: fake.fetchImpl });
  const aBody = JSON.parse(approved.body);
  assert.equal(aBody.job.status, 'done');
  assert.equal(fake.tables.neoi_files[0].path, 'neois/webi/notes.txt');
  assert.equal(fake.tables.neoi_files[0].content, 'cloud hello');
  assert.ok(fake.tables.neoi_audit.length >= 3);
});

test('handler: runner lane auth + claim/complete via service role scope', async () => {
  const fake = fakeSupabase();
  const env = {
    ...CLOUD_ENV,
    SUPABASE_SERVICE_ROLE_KEY: 'fake-service-key',
    NEOI_OWNER_USER_ID: 'user-uuid',
    NEOI_RUNNER_TOKEN: 'fake-runner-token',
  };
  // Seed an approved runner job through the cloud UI actions.
  const headers = { 'x-supabase-access-token': 'good-jwt' };
  const proposed = await handleNeoiCloud(event({
    action: 'propose', neoiId: 'webi', tool: 'text.transform', lane: 'runner',
    args: { op: 'uppercase', text: 'hi' },
    roster: [{ id: 'webi', name: 'Webi' }],
  }, headers), env, { fetchImpl: fake.fetchImpl });
  const jobId = JSON.parse(proposed.body).job.id;
  await handleNeoiCloud(event({ action: 'approve', jobId }, headers),
    env, { fetchImpl: fake.fetchImpl });
  const wrong = await handleNeoiCloud(event({ action: 'runner-claim' },
    { 'x-neoi-runner-token': 'wrong' }), env, { fetchImpl: fake.fetchImpl });
  assert.equal(wrong.statusCode, 401);
  const claimed = await handleNeoiCloud(event({ action: 'runner-claim' },
    { 'x-neoi-runner-token': 'fake-runner-token' }), env, { fetchImpl: fake.fetchImpl });
  assert.equal(JSON.parse(claimed.body).job.id, jobId);
  const done = await handleNeoiCloud(event({
    action: 'runner-complete', jobId, output: 'HI',
  }, { 'x-neoi-runner-token': 'fake-runner-token' }), env, { fetchImpl: fake.fetchImpl });
  assert.equal(JSON.parse(done.body).job.status, 'done');
  // Unconfigured runner lane is honest, never faked.
  const unconfigured = await handleNeoiCloud(
    event({ action: 'runner-claim' }), CLOUD_ENV, { fetchImpl: fake.fetchImpl });
  assert.equal(unconfigured.statusCode, 503);
});

test('runner service: claims, executes allowlist, posts output', async () => {
  const calls = [];
  const result = await runOneJob({
    cloud: async (action, body) => {
      calls.push([action, body]);
      if (action === 'runner-claim') {
        return {
          job: {
            id: 'job-1', neoiId: 'webi', tool: 'text.transform',
            args: { op: 'uppercase', text: 'family' },
          },
        };
      }
      return {};
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls.map(([a]) => a), ['runner-claim', 'runner-complete']);
  assert.equal(calls[1][1].output, 'FAMILY');
  const idle = await runOneJob({ cloud: async () => ({ job: null }) });
  assert.equal(idle.ran, false);
});

test('schema + UI + deploy config carry the contract, no secrets', () => {
  const schema = read('../supabase/schema.sql');
  for (const table of ['neois', 'neoi_files', 'neoi_jobs', 'neoi_drafts', 'neoi_audit']) {
    assert.match(schema, new RegExp(`create table if not exists public\\.${table}`));
    assert.match(schema, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(schema, /Maximum 12 Arkons/);
  assert.doesNotMatch(schema, /service_role/i);
  const ui = read('../src/NeoiCloud.tsx');
  assert.match(ui, /Shared family computer \(cloud\)/);
  assert.match(ui, /Approve/);
  assert.match(ui, /Reject/);
  assert.doesNotMatch(ui, /<canvas|<img|screenshot/i);
  const neois = read('../src/Neois.tsx');
  assert.match(neois, /NeoiFamilyComputer/);
  assert.match(neois, /NeoiComputers/); // personal VM panel stays
  const render = read('../render.yaml');
  assert.match(render, /plan: free/);
  assert.match(render, /healthCheckPath: \/healthz/);
  assert.match(render, /NEOI_RUNNER_TOKEN/);
  const runner = read('../runner/neoi-runner/server.mjs');
  assert.match(runner, /\/healthz/);
  assert.doesNotMatch(runner, /child_process|exec\(|spawn\(/);
  const envExample = read('../.env.example');
  for (const name of [
    'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
    'NEOI_OWNER_USER_ID', 'NEOI_RUNNER_TOKEN', 'NEOI_RUNNER_URL',
  ]) {
    assert.match(envExample, new RegExp(`# ${name}=`));
  }
  // Service-role never reaches frontend code.
  for (const rel of ['../src/NeoiCloud.tsx', '../src/neoiCloud.ts', '../src/supabase.ts']) {
    assert.doesNotMatch(read(rel), /SERVICE_ROLE|service_role/);
  }
});
