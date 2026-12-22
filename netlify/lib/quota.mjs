// Service quota/usage for Axlion's free routes. Usage only — never keys,
// never account details. Every provider reports honestly: a real number
// only when its API actually returned one, otherwise used/total stay null
// with a plain reason. Nothing here spends quota to measure quota (no
// probe completions/emails); read-only usage/health endpoints only.
import { configStatus, resolveConfig } from './config.mjs';
import { configuredProviders } from './providers.mjs';

const TIMEOUT_MS = 4000;

function entry(id, label, patch = {}) {
  return {
    id, label,
    configured: false,
    used: null, total: null, unit: null,
    note: 'unknown', missingEnv: [], afrazStep: null,
    ...patch,
  };
}

async function getJson(fetchFn, url, headers = {}) {
  const res = await fetchFn(url, {
    headers, signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, ok: res.ok, data };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

async function renderQuota(env, fetchFn) {
  const e = entry('render', 'Render');
  const c = resolveConfig(env);
  const url = c.neoiRunnerUrl;
  e.configured = Boolean(url || c.renderApiKey);
  if (!e.configured) { e.note = 'unknown — runner not configured'; e.missingEnv = ['NEOI_RUNNER_URL']; e.afrazStep = 'Afraz step: set NEOI_RUNNER_URL in Vercel Production env (Render neoi-runner URL), then redeploy.'; return e; }
  // Render exposes no instance-hours usage API on the free plan; the
  // runner health check is status, not usage, and is labelled as such.
  if (url) {
    try {
      const { ok, data } = await getJson(fetchFn, `${url.replace(/\/$/, '')}/healthz`);
      e.note = ok
        ? `usage unknown (no Render usage API) — runner ${data?.configured ? 'configured' : 'up'}, ${data?.busy ? 'busy' : 'idle'}`
        : 'usage unknown — runner health check failed';
    } catch { e.note = 'usage unknown — runner unreachable'; }
  } else {
    e.note = 'usage unknown (no Render usage API)';
  }
  return e;
}

async function groqQuota(env) {
  const e = entry('groq', 'Groq');
  e.configured = Boolean(resolveConfig(env).groqApiKey);
  if (!e.configured) { e.missingEnv = ['GROQ_API_KEY']; e.afrazStep = 'Afraz step: paste GROQ_API_KEY in Vercel Production env, then redeploy.'; }
  // Groq has no usage endpoint; limits arrive as headers on completions,
  // and spending a completion just to read them would waste quota.
  e.note = e.configured
    ? 'unknown — Groq exposes no usage API (limits only via response headers)'
    : 'unknown — not configured';
  return e;
}

async function altProvidersQuota(env) {
  const e = entry('ai-fallback', 'Alt AI providers');
  const alts = configuredProviders(env).filter((p) => p.id !== 'groq');
  e.configured = alts.length > 0;
  e.note = e.configured
    ? `unknown usage — fallback ready: ${alts.map((p) => p.label).join(' → ')} (usage unknown — no usage API read)`
    : 'unknown — NOT configured: Groq quota-out means chat stops until a free alt key is pasted';
  if (!e.configured) {
    e.missingEnv = ['GEMINI_API_KEY (or CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID, or OPENROUTER_API_KEY, or SAMBANOVA_API_KEY, or NVIDIA_API_KEY)'];
    e.afrazStep = 'Afraz step: paste GEMINI_API_KEY (Google AI Studio, no card) in Vercel Production env, then redeploy.';
  }
  return e;
}

async function elevenLabsQuota(env, fetchFn) {
  const e = entry('elevenlabs', 'ElevenLabs');
  e.configured = Boolean(resolveConfig(env).elevenLabsApiKey);
  if (!e.configured) { e.note = 'unknown — not configured'; e.missingEnv = ['ELEVENLABS_API_KEY']; e.afrazStep = 'Afraz step: paste ELEVENLABS_API_KEY in Vercel Production env, then redeploy.'; return e; }
  try {
    const { ok, status, data } = await getJson(
      fetchFn, 'https://api.elevenlabs.io/v1/user/subscription',
      { 'xi-api-key': env.ELEVENLABS_API_KEY },
    );
    const used = num(data?.character_count);
    const total = num(data?.character_limit);
    if (ok && used !== null && total !== null) {
      e.used = used; e.total = total; e.unit = 'characters';
      e.note = data?.next_character_count_reset_unix
        ? `resets ${new Date(data.next_character_count_reset_unix * 1000).toISOString()}`
        : 'characters this period';
    } else {
      e.note = status === 401 || status === 403
        ? 'unknown — key lacks user_read permission'
        : `unknown — ElevenLabs returned ${status}`;
    }
  } catch { e.note = 'unknown — ElevenLabs unreachable'; }
  return e;
}

async function kaggleQuota(env, fetchFn) {
  const e = entry('kaggle', 'Kaggle GPU');
  e.configured = resolveConfig(env).kaggleReady;
  if (!e.configured) { e.missingEnv = ['KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY)']; e.afrazStep = 'Afraz step: paste KAGGLE_API_TOKEN in Vercel Production env, then redeploy.'; }
  if (!env.KAGGLE_API_TOKEN) {
    e.note = e.configured
      ? 'unknown — GPU quota needs the Kaggle API token (MCP), username/key cannot read it'
      : 'unknown — not configured';
    return e;
  }
  try {
    const res = await fetchFn('https://www.kaggle.com/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.KAGGLE_API_TOKEN}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'get_accelerator_quota', arguments: { request: {} } },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    // MCP may answer JSON or SSE; pull the first JSON object either way.
    const start = text.indexOf('{');
    const data = start >= 0 ? JSON.parse(text.slice(start)) : null;
    const inner = data?.result?.structuredContent
      ?? JSON.parse(data?.result?.content?.[0]?.text ?? 'null');
    const used = num(inner?.usedSeconds ?? inner?.used_seconds ?? inner?.used);
    const total = num(inner?.totalSeconds ?? inner?.total_seconds ?? inner?.total);
    if (res.ok && used !== null && total !== null) {
      e.used = Math.round(used); e.total = Math.round(total); e.unit = 'GPU seconds';
      e.note = inner?.refreshTime ?? inner?.refresh_time
        ? `refreshes ${inner.refreshTime ?? inner.refresh_time}` : 'GPU seconds this period';
    } else {
      e.note = `unknown — Kaggle quota read failed (${res.status})`;
    }
  } catch { e.note = 'unknown — Kaggle unreachable'; }
  return e;
}

async function lightningQuota(env) {
  const e = entry('lightning', 'Lightning AI');
  const c = resolveConfig(env);
  e.configured = Boolean(c.lightningApiKey || c.lightningWorkerUrl);
  if (!e.configured) { e.missingEnv = ['LIGHTNING_WORKER_URL', 'LIGHTNING_WORKER_TOKEN']; e.afrazStep = 'Afraz step: start Lightning Studio, deploy worker, set LIGHTNING_WORKER_URL + LIGHTNING_WORKER_TOKEN on Render.'; }
  e.note = e.configured
    ? 'unknown — no Lightning usage API wired'
    : 'unknown — no Lightning credential configured on the server';
  return e;
}

async function agentMailQuota(env, fetchFn) {
  const e = entry('agentmail', 'AgentMail');
  e.configured = Boolean(env.AGENTMAIL_API_KEY && env.AGENTMAIL_INBOX_ID);
  if (!e.configured) { e.note = 'unknown — not configured'; e.missingEnv = [!env.AGENTMAIL_API_KEY && 'AGENTMAIL_API_KEY', !env.AGENTMAIL_INBOX_ID && 'AGENTMAIL_INBOX_ID'].filter(Boolean); e.afrazStep = 'Afraz step: paste AGENTMAIL_API_KEY + AGENTMAIL_INBOX_ID in Vercel Production env, then redeploy.'; return e; }
  try {
    const { ok, status, data } = await getJson(
      fetchFn,
      `https://api.agentmail.to/v0/inboxes/${encodeURIComponent(env.AGENTMAIL_INBOX_ID)}`,
      { authorization: `Bearer ${env.AGENTMAIL_API_KEY}` },
    );
    const used = num(data?.message_count ?? data?.messages_count ?? data?.usage?.messages);
    if (ok && used !== null) {
      e.used = used; e.unit = 'messages';
      e.note = 'messages in inbox (send quota not exposed)';
    } else {
      e.note = ok
        ? 'unknown — AgentMail does not expose send usage'
        : `unknown — AgentMail returned ${status}`;
    }
  } catch { e.note = 'unknown — AgentMail unreachable'; }
  return e;
}

export async function collectQuota(env = process.env, fetchFn = fetch) {
  const services = await Promise.all([
    renderQuota(env, fetchFn),
    groqQuota(env),
    altProvidersQuota(env),
    elevenLabsQuota(env, fetchFn),
    kaggleQuota(env, fetchFn),
    lightningQuota(env),
    agentMailQuota(env, fetchFn),
  ]);
  return { generatedAt: new Date().toISOString(), services, configMissing: configStatus(env).missing };
}

/** Plain-text form for the tiny-os Quota app: Label|used|total|unit|note */
export function quotaText(quota) {
  const lines = quota.services.map((s) => [
    s.label,
    s.used ?? '',
    s.total ?? '',
    s.unit ?? '',
    String(s.afrazStep ? `${s.note} — ${s.afrazStep}` : s.note).replace(/[|\n]/g, ' '),
  ].join('|'));
  return `${lines.join('\n')}\n`;
}
