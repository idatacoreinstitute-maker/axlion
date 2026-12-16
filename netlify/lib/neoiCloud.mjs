// Neoi shared cloud family computer — server side (route 1).
//
// Home/files/queue/audit live in Supabase normalized tables
// (neois, neoi_files, neoi_jobs, neoi_drafts, neoi_audit) with
// RLS owner-only. The browser sends its Supabase session JWT in
// x-supabase-access-token; this function forwards it to
// PostgREST with the anon key, so RLS — not this code — scopes
// every row to the signed-in owner. No service-role key is used
// for UI actions. When Supabase env or sign-in is missing, the
// endpoint honestly reports local-fallback mode and the UI
// keeps state on-device with the same allowlisted executor.
//
// Longer jobs: lane 'runner' waits approved in the queue until
// the Render free runner claims it with NEOI_RUNNER_TOKEN (the
// only secret the runner holds). Claim/complete need server-side
// access to the one family owner's rows, so they additionally
// require SUPABASE_SERVICE_ROLE_KEY + NEOI_OWNER_USER_ID in the
// Vercel env (server-side only, never frontend/repo/runner).
// Without them the runner lane is honestly unavailable and jobs
// stay approved-queued. Approving a runner job pings
// NEOI_RUNNER_URL/healthz to wake the sleeping free service
// (~1 min cold start, 512MB reality).
//
// Every UI action sits behind the Axlion security-code gate
// (accessGate in the function wrapper). Runner actions use the
// runner token instead — the runner never knows Afraz's code.
import { json, parseBody, codesEqual } from './shared.mjs';
import { emailSendConfig, sendNeoiEmail } from './emailSend.mjs';
import {
  NEOI_CLOUD_NOTE,
  NEOI_CLOUD_PROFILE,
  NEOI_CLOUD_TOOLS,
  approveJob,
  claimHeavyJob, checkpointHeavyJob, requestHeavyCheckpoint, completeHeavyJob, failHeavyJob, requeueHeavyJob,
  claimRunnerJob,
  completeRunnerJob,
  createSharedComputer,
  executeApprovedJob,
  executeToolCall,
  failRunnerJob,
  proposeJob,
  registerNeois,
  rejectJob,
  rowsToState,
  stateToRows,
} from '../../shared/neoiCloud.mjs';

export const NEOI_CLOUD_TABLES = [
  'neois', 'neoi_files', 'neoi_jobs', 'neoi_drafts', 'neoi_audit',
];

export function neoiCloudConfig(env = process.env) {
  return {
    // The public Supabase URL + anon/publishable key already live
    // in Vercel as VITE_* for the browser; reuse them server-side
    // so nobody has to paste the same values twice. The
    // service-role key has no VITE_ twin and never gets one.
    supabaseUrl: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '')
      .replace(/\/$/, ''),
    supabaseAnonKey: env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '',
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
    ownerUserId: env.NEOI_OWNER_USER_ID || '',
    runnerToken: env.NEOI_RUNNER_TOKEN || '',
    runnerUrl: (env.NEOI_RUNNER_URL || '').replace(/\/$/, ''),
  };
}

/** Env names still missing for the runner lane (names only). */
export function runnerMissingEnv(cfg) {
  const missing = [];
  if (!cfg.supabaseUrl) missing.push('SUPABASE_URL');
  if (!cfg.supabaseAnonKey) missing.push('SUPABASE_ANON_KEY');
  if (!cfg.serviceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!cfg.ownerUserId) missing.push('NEOI_OWNER_USER_ID');
  if (!cfg.runnerToken) missing.push('NEOI_RUNNER_TOKEN');
  return missing;
}

export function cloudConfigured(cfg) {
  return Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey);
}
export function runnerConfigured(cfg) {
  return Boolean(
    cloudConfigured(cfg) && cfg.serviceRoleKey &&
    cfg.ownerUserId && cfg.runnerToken,
  );
}

function pgHeaders(cfg, authToken, extra = {}) {
  return {
    apikey: cfg.supabaseAnonKey,
    authorization: `Bearer ${authToken}`,
    'content-type': 'application/json',
    ...extra,
  };
}

async function pg(cfg, fetchImpl, path, { method = 'GET', authToken, body, prefer } = {}) {
  const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: pgHeaders(cfg, authToken, prefer ? { prefer } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const detail = data?.message || data?.hint || text.slice(0, 300);
    throw new Error(
      `Supabase ${method} ${path.split('?')[0]} failed (${res.status}): ${detail}. ` +
      'Did supabase/schema.sql run in the SQL editor?',
    );
  }
  return data;
}

/** Verify the browser Supabase JWT and return the owner user id. */
export async function supabaseUserId(cfg, fetchImpl, jwt) {
  if (!jwt) return null;
  const res = await fetchImpl(`${cfg.supabaseUrl}/auth/v1/user`, {
    headers: { apikey: cfg.supabaseAnonKey, authorization: `Bearer ${jwt}` },
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.id ?? null;
}

export async function loadCloudState(cfg, fetchImpl, authToken, userId) {
  const rows = {};
  for (const table of NEOI_CLOUD_TABLES) {
    rows[table] = await pg(
      cfg, fetchImpl,
      `${table}?user_id=eq.${encodeURIComponent(userId)}&select=*`,
      { authToken },
    ) ?? [];
  }
  if (!rows.neois.length && !rows.neoi_jobs.length && !rows.neoi_audit.length) {
    return createSharedComputer(userId);
  }
  return rowsToState(rows, userId);
}

const TABLE_KEYS = {
  neois: 'id', neoi_files: 'path', neoi_jobs: 'id', neoi_drafts: 'id',
};

export async function saveCloudState(cfg, fetchImpl, authToken, userId, state) {
  const rows = stateToRows(state, userId);
  for (const table of NEOI_CLOUD_TABLES) {
    const list = rows[table];
    if (list.length) {
      await pg(cfg, fetchImpl, table, {
        method: 'POST', authToken, body: list,
        prefer: 'resolution=merge-duplicates,return=minimal',
      });
    }
    // Delete rows that left the state (audit is append-only).
    const key = TABLE_KEYS[table];
    if (!key) continue;
    if (!list.length) {
      await pg(cfg, fetchImpl,
        `${table}?user_id=eq.${encodeURIComponent(userId)}`,
        { method: 'DELETE', authToken, prefer: 'return=minimal' });
    } else {
      const keep = list.map((r) => `"${String(r[key]).replace(/"/g, '')}"`).join(',');
      await pg(cfg, fetchImpl,
        `${table}?user_id=eq.${encodeURIComponent(userId)}&${key}=not.in.(${encodeURIComponent(keep)})`,
        { method: 'DELETE', authToken, prefer: 'return=minimal' });
    }
  }
}

/** Wake the sleeping Render runner (best effort, honest note). */
export async function wakeRunner(cfg, fetchImpl) {
  if (!cfg.runnerUrl) return 'No NEOI_RUNNER_URL set; runner wakes on its next poll after deploy.';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    await fetchImpl(`${cfg.runnerUrl}/healthz`, { signal: controller.signal })
      .finally(() => clearTimeout(timer));
    return 'Wake ping sent to the Render runner (free tier sleeps after 15 min idle; ~1 min to wake).';
  } catch {
    return 'Wake ping sent; Render free runner may take ~1 min to wake from sleep.';
  }
}

function publicState(state, mode, extra = {}) {
  return { mode, state, profile: NEOI_CLOUD_PROFILE, note: NEOI_CLOUD_NOTE, ...extra };
}

/**
 * Handle one neoi-cloud action. UI actions are gated by the
 * wrapper (access code); runner actions check the runner token
 * here. deps.fetchImpl injectable for tests.
 */
export async function handleNeoiCloud(event, env = process.env, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const cfg = neoiCloudConfig(env);
  const emailCfg = emailSendConfig(env);
  // Real email send: server env provider only. Injected
  // deps.sendEmail (tests) wins; unconfigured = undefined so
  // shared core saves an honest draft fallback, never fakes.
  const execDeps = {
    ...deps,
    sendEmail: deps.sendEmail ?? (emailCfg.configured
      ? (msg) => sendNeoiEmail(env, msg, { fetchImpl })
      : undefined),
  };
  const body = parseBody(event);
  if (body === null) return json(400, { error: 'Request body must be JSON.' });
  const action = String(body.action ?? 'status');
  const headers = event.headers || {};
  const jwt = headers['x-supabase-access-token'] || headers['X-Supabase-Access-Token'] || '';

  if (action === 'status') {
    return json(200, {
      mode: cloudConfigured(cfg) ? 'cloud-ready' : 'local-fallback',
      cloudConfigured: cloudConfigured(cfg),
      runnerConfigured: runnerConfigured(cfg),
      runnerMissingEnv: runnerMissingEnv(cfg),
      emailConfigured: emailCfg.configured,
      emailProvider: emailCfg.provider || null,
      emailMissingEnv: emailCfg.missing,
      heavyLane: { configured: runnerConfigured(cfg), verified: false,
        note: 'Heavy lane: Render orchestrator -> Lightning Studio via official SDK/API only (no UI auto-click). Checkpoint/resume across 4h free-Studio restart. NOT verified live; needs LIGHTNING_* env on Render + worker in Studio.' },
      runnerWakeNote: cfg.runnerUrl
        ? 'Render runner URL set; approving a runner job pings /healthz to wake it (~1 min from sleep).'
        : 'NEOI_RUNNER_URL not set yet; runner lane needs the Render deploy (see README).',
      tools: NEOI_CLOUD_TOOLS,
      profile: NEOI_CLOUD_PROFILE,
      note: NEOI_CLOUD_NOTE,
    });
  }

  // Stateless allowlisted tool for local-fallback mode (web/text
  // only — anything touching shared state needs the queue).
  if (action === 'tool') {
    const tool = String(body.tool ?? '');
    if (!['web.search', 'web.fetch', 'text.transform', 'email.send'].includes(tool)) {
      return json(400, {
        error: `Stateless tool route only allows web.search, web.fetch, text.transform, email.send — not "${tool}". ` +
          'Files/status go through the approval queue.',
      });
    }
    try {
      const empty = createSharedComputer('local-fallback');
      const result = await executeToolCall(empty, String(body.neoiId ?? 'neoi'), tool, body.args ?? {}, execDeps);
      return json(200, { output: result.output, sent: result.sent ?? null });
    } catch (err) {
      return json(400, { error: err?.message || String(err) });
    }
  }

  // Runner lane: token auth, service-role scoped to the owner.
  if (action.startsWith('runner-') || action.startsWith('heavy-')) {
    if (!runnerConfigured(cfg)) {
      return json(503, {
        error: 'Runner lane not configured on the server. Set SUPABASE_URL, SUPABASE_ANON_KEY, ' +
          'SUPABASE_SERVICE_ROLE_KEY, NEOI_OWNER_USER_ID and NEOI_RUNNER_TOKEN in Vercel env, then redeploy. ' +
          'Jobs stay approved-queued meanwhile; nothing was faked.',
      });
    }
    const sent = headers['x-neoi-runner-token'] || headers['X-Neoi-Runner-Token'] || '';
    if (!sent || !(await codesEqual(sent, cfg.runnerToken))) {
      return json(401, { error: 'Wrong runner token.' });
    }
    const authToken = cfg.serviceRoleKey;
    const userId = cfg.ownerUserId;
    try {
      const state = await loadCloudState(cfg, fetchImpl, authToken, userId);
      if (action.startsWith('heavy-')) {
        const workerId=String(body.workerId ?? 'render-heavy');
        let r;
        if(action==='heavy-claim') r=claimHeavyJob(state,workerId);
        else if(action==='heavy-checkpoint') r=checkpointHeavyJob(state,String(body.jobId??''),workerId,body.checkpoint??{});
        else if(action==='heavy-requeue') r=requeueHeavyJob(state,String(body.jobId??''),workerId,String(body.reason??'session-restart'));
        else if(action==='heavy-complete') r=completeHeavyJob(state,String(body.jobId??''),workerId,{output:body.output});
        else if(action==='heavy-fail') r=failHeavyJob(state,String(body.jobId??''),workerId,String(body.error??''));
        else return json(400,{error:`Unknown heavy action "${action}".`});
        if(r.error) return json(400,{error:r.error});
        if(r.job) await saveCloudState(cfg,fetchImpl,authToken,userId,r.state);
        return json(200,{job:r.job});
      }
      if (action === 'runner-claim') {
        const claimed = claimRunnerJob(state, String(body.runnerId ?? 'render-runner'));
        if (claimed.error) return json(400, { error: claimed.error });
        if (claimed.job) {
          await saveCloudState(cfg, fetchImpl, authToken, userId, claimed.state);
        }
        return json(200, { job: claimed.job });
      }
      if (action === 'runner-complete' || action === 'runner-fail') {
        const done = action === 'runner-complete'
          ? completeRunnerJob(state, String(body.jobId ?? ''), { output: body.output })
          : failRunnerJob(state, String(body.jobId ?? ''), String(body.error ?? ''));
        if (done.error) return json(400, { error: done.error });
        await saveCloudState(cfg, fetchImpl, authToken, userId, done.state);
        return json(200, { job: done.job });
      }
      return json(400, { error: `Unknown runner action "${action}".` });
    } catch (err) {
      return json(502, { error: err?.message || String(err) });
    }
  }

  // Cloud state actions need Supabase env + signed-in owner JWT.
  if (!cloudConfigured(cfg)) {
    return json(200, {
      mode: 'local-fallback',
      reason: 'SUPABASE_URL / SUPABASE_ANON_KEY are not set in the server env yet. ' +
        'The family computer keeps state on this device until they are (see README).',
      profile: NEOI_CLOUD_PROFILE,
      note: NEOI_CLOUD_NOTE,
    });
  }
  const userId = await supabaseUserId(cfg, fetchImpl, jwt);
  if (!userId) {
    return json(200, {
      mode: 'local-fallback',
      reason: 'Not signed in to Supabase. Sign in under Settings (Alta alias) to sync the ' +
        'family computer home/files/queue; until then state stays on this device.',
      profile: NEOI_CLOUD_PROFILE,
      note: NEOI_CLOUD_NOTE,
    });
  }

  try {
    let state = await loadCloudState(cfg, fetchImpl, jwt, userId);
    const save = async (next) => {
      await saveCloudState(cfg, fetchImpl, jwt, userId, next);
      return next;
    };
    switch (action) {
      case 'state':
        return json(200, publicState(state, 'cloud'));
      case 'sync-roster': {
        const synced = registerNeois(state, body.roster ?? []);
        if (synced.error) return json(400, { error: synced.error });
        state = await save(synced.state);
        return json(200, publicState(state, 'cloud'));
      }
      case 'propose': {
        if (Array.isArray(body.roster)) {
          const synced = registerNeois(state, body.roster);
          if (synced.error) return json(400, { error: synced.error });
          state = synced.state;
        }
        const proposed = proposeJob(state, {
          neoiId: String(body.neoiId ?? ''), tool: String(body.tool ?? ''),
          args: body.args ?? {}, reason: String(body.reason ?? ''),
          lane: String(body.lane ?? 'route1'),
        });
        if (proposed.error) return json(400, { error: proposed.error });
        state = await save(proposed.state);
        return json(200, publicState(state, 'cloud', { job: proposed.job }));
      }
      case 'approve': {
        const approved = approveJob(state, String(body.jobId ?? ''));
        if (approved.error) return json(400, { error: approved.error });
        state = approved.state;
        let wakeNote = '';
        if (approved.job.lane === 'runner' || approved.job.lane === 'heavy') {
          wakeNote = runnerConfigured(cfg)
            ? await wakeRunner(cfg, fetchImpl)
            : 'Runner lane is not configured on the server yet (see README); the job stays approved-queued.';
        } else {
          const executed = await executeApprovedJob(state, approved.job.id, execDeps);
          if (executed.error) return json(400, { error: executed.error });
          state = executed.state;
        }
        state = await save(state);
        return json(200, publicState(state, 'cloud', {
          job: state.jobs.find((j) => j.id === approved.job.id),
          ...(wakeNote ? { wakeNote } : {}),
        }));
      }
      case 'execute': {
        const executed = await executeApprovedJob(state, String(body.jobId ?? ''), execDeps);
        if (executed.error) return json(400, { error: executed.error });
        state = await save(executed.state);
        return json(200, publicState(state, 'cloud', { job: executed.job }));
      }
      case 'heavy-checkpoint-request': {
        const req = requestHeavyCheckpoint(state, String(body.jobId ?? ''));
        if (req.error) return json(400, { error: req.error });
        state = await save(req.state);
        return json(200, publicState(state, 'cloud', { job: req.job,
          note: 'Checkpoint requested; worker saves at next boundary. Open Lightning and click Restart yourself — no auto-click.' }));
      }
      case 'reject': {
        const rejected = rejectJob(state, String(body.jobId ?? ''), String(body.reason ?? ''));
        if (rejected.error) return json(400, { error: rejected.error });
        state = await save(rejected.state);
        return json(200, publicState(state, 'cloud', { job: rejected.job }));
      }
      default:
        return json(400, {
          error: `Unknown neoi-cloud action "${action}". Allowed: status, state, sync-roster, propose, approve, execute, reject, heavy-checkpoint-request, tool, runner-claim, runner-complete, runner-fail, heavy-claim, heavy-checkpoint, heavy-requeue, heavy-complete, heavy-fail.`,
        });
    }
  } catch (err) {
    return json(502, { error: err?.message || String(err) });
  }
}
