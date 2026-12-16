// Neoi family-computer runner — Render free web service.
//
// Longer allowlisted jobs only (web.search, web.fetch,
// text.transform). The runner holds ONE secret: NEOI_RUNNER_TOKEN
// (scoped job token). It never holds Afraz's access code,
// Supabase keys, or provider keys. It polls Axlion's
// /api/neoi-cloud runner-claim, executes the claimed tool with
// the same shared allowlist executor, and posts text output
// back. No raw shell, no filesystem state (Render free has no
// persistent disk), no display — headless text only.
//
// Free-tier reality: 0.1 CPU / 512MB RAM, sleeps after 15 min
// idle, ~1 min wake. Axlion pings /healthz on approve to wake
// it. State lives in Supabase, never here.
//
// Env (names only; set values in the Render dashboard):
//   PORT                 (Render sets this)
//   AXLION_BASE_URL      e.g. https://axlion.vercel.app
//   NEOI_RUNNER_TOKEN    same value as in Vercel env
//   NEOI_RUNNER_ID       optional label (default render-runner)
//   NEOI_POLL_MS         optional poll interval (default 20000)
import { createServer } from 'node:http';
import { executeToolCall, createSharedComputer } from '../../shared/neoiCloud.mjs';

const PORT = Number(process.env.PORT || 10000);
const BASE = (process.env.AXLION_BASE_URL || '').replace(/\/$/, '');
const TOKEN = process.env.NEOI_RUNNER_TOKEN || '';
const RUNNER_ID = process.env.NEOI_RUNNER_ID || 'render-runner';
const POLL_MS = Math.max(5000, Number(process.env.NEOI_POLL_MS || 20000));
const JOB_TIMEOUT_MS = 120000;
// Heavy lane (Render -> Lightning Studio). Legitimacy: Lightning
// docs offer official SDK/CLI start/stop + service accounts for
// automation, pricing says free Studio requires restart every 4h
// and restart continues free. So restart via official API/SDK
// only -- NEVER UI auto-click. Checkpoint/resume either way.
// NOT verified live: needs LIGHTNING_WORKER_URL (worker running
// inside Studio) + LIGHTNING_WORKER_TOKEN on Render.
const LIGHTNING_WORKER_URL=(process.env.LIGHTNING_WORKER_URL||'').replace(/\/$/,'');
const LIGHTNING_WORKER_TOKEN=process.env.LIGHTNING_WORKER_TOKEN||'';
export const heavyConfigured=()=>Boolean(BASE&&TOKEN&&LIGHTNING_WORKER_URL);

let lastJob = null;
let busy = false;

async function cloud(action, body = {}) {
  const res = await fetch(`${BASE}/api/neoi-cloud`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-neoi-runner-token': TOKEN,
    },
    body: JSON.stringify({ action, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Axlion neoi-cloud ${action} failed (${res.status}).`);
  }
  return data;
}

/** Claim and run one job. Exported shape kept testable. */
export async function runOneJob(deps = {}) {
  const cloudFn = deps.cloud ?? cloud;
  const execute = deps.execute ?? executeToolCall;
  const { job } = await cloudFn('runner-claim', { runnerId: RUNNER_ID });
  if (!job) return { ran: false };
  try {
    // Runner tools never touch shared files; empty state by design.
    const empty = createSharedComputer('runner');
    const result = await execute(empty, job.neoiId, job.tool, job.args, {
      timeoutMs: JOB_TIMEOUT_MS,
    });
    await cloudFn('runner-complete', { jobId: job.id, output: result.output });
    lastJob = { id: job.id, tool: job.tool, status: 'done', at: Date.now() };
    return { ran: true, job, ok: true };
  } catch (err) {
    const message = err?.message || String(err);
    await cloudFn('runner-fail', { jobId: job.id, error: message })
      .catch(() => undefined);
    lastJob = { id: job.id, tool: job.tool, status: 'failed', at: Date.now() };
    return { ran: true, job, ok: false, error: message };
  }
}


/** One heavy dispatch: claim -> Lightning worker -> checkpoint/
 * complete/requeue. Worker reply: {status:'done'|'checkpoint'|
 * 'restart'|'failed', checkpoint?, output?, error?}. On restart
 * (4h boundary) job requeues WITH checkpoint; next claim resumes. */
export async function runOneHeavyJob(deps={}) {
  const cloudFn=deps.cloud??cloud;
  const dispatch=deps.dispatch??(async(job)=>{
    const res=await fetch(`${LIGHTNING_WORKER_URL}/heavy`,{method:'POST',
      headers:{'content-type':'application/json',...(LIGHTNING_WORKER_TOKEN?{authorization:`Bearer ${LIGHTNING_WORKER_TOKEN}`}:{})},
      body:JSON.stringify({job,checkpoint:job.checkpoint??null,sessionDeadlineAt:job.sessionDeadlineAt})});
    const data=await res.json().catch(()=>({}));
    if(!res.ok) throw new Error(data.error||`Lightning worker failed (${res.status}).`);
    return data;
  });
  if(!deps.dispatch && !heavyConfigured()) return {ran:false,reason:'heavy not configured'};
  const {job}=await cloudFn('heavy-claim',{workerId:RUNNER_ID});
  if(!job) return {ran:false};
  try{
    const r=await dispatch(job);
    if(r.checkpoint) await cloudFn('heavy-checkpoint',{jobId:job.id,workerId:RUNNER_ID,checkpoint:r.checkpoint});
    if(r.status==='done') await cloudFn('heavy-complete',{jobId:job.id,workerId:RUNNER_ID,output:r.output??''});
    else if(r.status==='restart') await cloudFn('heavy-requeue',{jobId:job.id,workerId:RUNNER_ID,reason:'lightning-4h-session-restart'});
    else if(r.status==='failed') await cloudFn('heavy-fail',{jobId:job.id,workerId:RUNNER_ID,error:r.error??'Lightning worker failed.'});
    else if(r.status!=='checkpoint') throw new Error(`Lightning worker returned unknown status "${r.status}".`);
    // 'checkpoint' alone: lease renewed by checkpoint; next poll re-dispatches/resumes.
    lastJob={id:job.id,tool:job.tool,status:r.status,at:Date.now()};
    return {ran:true,job,status:r.status};
  }catch(err){
    // Dispatch failure: requeue with checkpoint intact, never lose work.
    await cloudFn('heavy-requeue',{jobId:job.id,workerId:RUNNER_ID,reason:`dispatch-failed: ${err?.message||err}`}).catch(()=>undefined);
    return {ran:true,job,ok:false,error:err?.message||String(err)};
  }
}
async function poll() {
  if (busy || !BASE || !TOKEN) return;
  busy = true;
  try {
    // Drain a small burst, then sleep until the next poll.
    await runOneHeavyJob().catch(()=>undefined);
    for (let i = 0; i < 3; i++) {
      const result = await runOneJob();
      if (!result.ran) break;
    }
  } catch (err) {
    console.error(`[neoi-runner] poll failed: ${err?.message || err}`);
  } finally {
    busy = false;
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/healthz' || url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      service: 'neoi-runner',
      headless: true,
      display: 'none',
      tools: ['web.search', 'web.fetch', 'text.transform'],
      configured: Boolean(BASE && TOKEN), heavyConfigured: heavyConfigured(), heavyVerified: false,
      busy,
      lastJob,
      note: 'Render free: 512MB, sleeps after 15 min idle, ~1 min wake. State lives in Supabase.',
    }));
    // A wake ping is also a good moment to check for work.
    void poll();
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found. GET /healthz only; jobs are pulled, never pushed.' }));
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(PORT, () => {
    console.log(`[neoi-runner] listening on ${PORT}, configured=${Boolean(BASE && TOKEN)}`);
    void poll();
    setInterval(() => void poll(), POLL_MS);
  });
}

export { server };
