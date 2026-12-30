// Multi-provider AI fallback for Axlion chat + Arkons.
//
// Groq stays primary in Afraz's fixed model order. When Groq is out of
// quota (429), down (5xx), unreachable, or its key is rejected, the same
// OpenAI-compatible request falls through free providers in ranked order.
// Only providers whose env key is set are tried, so adding a key in
// Vercel env vars is the whole setup. Keys live in server env only —
// never in code, repo, chat, or the browser.
//
// Ranked by Dec 2026 research (free, no card):
//   1. Gemini AI Studio — best quality, no card. Free tier prompts may
//      be used to improve Google products / human-reviewed.
//   2. Cloudflare Workers AI — 10,000 Neurons/day, no card, gpt-oss.
//   3. OpenRouter :free — 20 RPM, 50 req/day without a purchase.
//   4. SambaNova — 20 req/day/model, no card, preview models.
//   5. NVIDIA NIM — up to ~40 RPM, no card, but trial/eval terms
//      only (not production); key signup needs SMS phone verify.
//   6. Mistral — free tier disputed/phone-gated Dec 2026; tried only
//      if a key is set. Free data may train Mistral models.
//   7. Cerebras — no permanent free tier Dec 2026 ($5 trial needs a
//      verified payment method); tried only if a key is set.
// GitHub Models retired 2026-07-30 — deliberately not included.

import { tryAcquireBudget, budgetSnapshot } from './nvidiaBudget.mjs';

export const GROQ_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
];

// Kobi variants (renamed 2026-12-26): exact Gemini model ids, free tier.
// Picking one routes Gemini FIRST with that exact id (never the tier
// map / AXLION_GEMINI_MODEL override); only on failure does the chain
// fall back, and the reply labels the real provider/model that answered.
export const GEMINI_KOBI_MODELS = ['gemini-helium', 'gemini-4-hydrogen'];
export const CHAT_MODELS = [...GROQ_MODELS, ...GEMINI_KOBI_MODELS];

// Tier = which Groq model was requested; each provider maps it to its
// closest free model. Env override per provider: AXLION_<ID>_MODEL.
const PROVIDERS = [
  {
    id: 'groq',
    label: 'Groq',
    envKey: 'GROQ_API_KEY',
    baseUrl: () => 'https://api.groq.com/openai/v1',
    models: {
      'qwen/qwen3.8-27b': 'qwen/qwen3.8-27b',
      'openai/gpt-oss-120b': 'openai/gpt-oss-120b',
      'openai/gpt-oss-20b': 'openai/gpt-oss-20b',
    },
  },
  {
    id: 'gemini',
    label: 'Gemini',
    envKey: 'GEMINI_API_KEY',
    baseUrl: () => 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: {
      'qwen/qwen3.8-27b': 'gemini-3.8-flash',
      'openai/gpt-oss-120b': 'gemini-3.8-flash',
      'openai/gpt-oss-20b': 'gemini-3.5-flash-lite',
    },
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    // Dedicated Workers AI token preferred: the Pages token Afraz made
    // has only Cloudflare Pages: Edit, which Workers AI rejects
    // (needs Account > Workers AI > Read). Fall back to the shared
    // token so adding that permission to it also works.
    envKey: 'CLOUDFLARE_WORKERS_AI_TOKEN',
    envKeyFallback: 'CLOUDFLARE_API_TOKEN',
    alsoNeeds: 'CLOUDFLARE_ACCOUNT_ID',
    baseUrl: (env) =>
      `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/v1`,
    models: {
      'qwen/qwen3.8-27b': '@cf/openai/gpt-oss-120b',
      'openai/gpt-oss-120b': '@cf/openai/gpt-oss-120b',
      'openai/gpt-oss-20b': '@cf/openai/gpt-oss-20b',
    },
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (free)',
    envKey: 'OPENROUTER_API_KEY',
    baseUrl: () => 'https://openrouter.ai/api/v1',
    // openrouter/free is the free-models router: picks an available
    // :free model per request, so rotating free lineups don't break us.
    models: {
      'qwen/qwen3.8-27b': 'openrouter/free',
      'openai/gpt-oss-120b': 'openrouter/free',
      'openai/gpt-oss-20b': 'openrouter/free',
    },
    extraHeaders: { 'x-title': 'Axlion', 'http-referer': 'https://axlion.vercel.app' },
  },
  {
    id: 'sambanova',
    label: 'SambaNova',
    envKey: 'SAMBANOVA_API_KEY',
    baseUrl: () => 'https://api.sambanova.ai/v1',
    models: {
      'qwen/qwen3.8-27b': 'gpt-oss-120b',
      'openai/gpt-oss-120b': 'gpt-oss-120b',
      'openai/gpt-oss-20b': 'gemma-4-31B-it',
    },
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM (trial)',
    envKey: 'NVIDIA_API_KEY',
    baseUrl: () => 'https://integrate.api.nvidia.com/v1',
    models: {
      'qwen/qwen3.8-27b': 'meta/llama-3.3-70b-instruct',
      'openai/gpt-oss-120b': 'meta/llama-3.3-70b-instruct',
      'openai/gpt-oss-20b': 'meta/llama-3.1-8b-instruct',
    },
  },
  {
    id: 'mistral',
    label: 'Mistral',
    envKey: 'MISTRAL_API_KEY',
    baseUrl: () => 'https://api.mistral.ai/v1',
    models: {
      'qwen/qwen3.8-27b': 'mistral-large-latest',
      'openai/gpt-oss-120b': 'mistral-large-latest',
      'openai/gpt-oss-20b': 'mistral-small-latest',
    },
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    envKey: 'CEREBRAS_API_KEY',
    baseUrl: () => 'https://api.cerebras.ai/v1',
    models: {
      'qwen/qwen3.8-27b': 'qwen-3.8-27b',
      'openai/gpt-oss-120b': 'gpt-oss-120b',
      'openai/gpt-oss-20b': 'gpt-oss-120b',
    },
  },
];

export const PROVIDER_ENV_NAMES = PROVIDERS.flatMap((p) => [
  p.envKey,
  ...(p.envKeyFallback ? [p.envKeyFallback] : []),
  ...(p.alsoNeeds ? [p.alsoNeeds] : []),
]);

// Env values pasted into Vercel often carry a trailing newline/space.
// An untrimmed key makes an invalid Authorization header, fetch throws,
// and the provider silently never works — so every read is trimmed and
// a whitespace-only value counts as missing.
const cleanEnv = (env, name) => String(env?.[name] ?? '').trim();
const providerKey = (p, env) =>
  cleanEnv(env, p.envKey) || (p.envKeyFallback ? cleanEnv(env, p.envKeyFallback) : '');
const providerUsable = (p, env) =>
  Boolean(providerKey(p, env)) && (!p.alsoNeeds || Boolean(cleanEnv(env, p.alsoNeeds)));

/** Providers usable right now (key set), in fallback order. */
export function configuredProviders(env = process.env) {
  return PROVIDERS.filter((p) => providerUsable(p, env))
    .map((p) => ({ id: p.id, label: p.label }));
}

/** Names-only provider secret status for /api/status. Never values. */
export function providerSecretStatus(env = process.env) {
  const out = {};
  for (const name of PROVIDER_ENV_NAMES) out[name] = Boolean(cleanEnv(env, name));
  return out;
}

/**
 * Names-only catalog of every provider in fallback order: configured or
 * exactly which env names Afraz must paste. Safe for the gated browser.
 */
export function providerCatalog(env = process.env) {
  return PROVIDERS.map((p, i) => {
    const missingEnv = [
      ...(providerKey(p, env) ? [] : [p.envKey]),
      ...(p.alsoNeeds && !cleanEnv(env, p.alsoNeeds) ? [p.alsoNeeds] : []),
    ];
    return {
      id: p.id, label: p.label, order: i + 1, primary: p.id === 'groq',
      configured: missingEnv.length === 0, missingEnv,
      afrazStep: missingEnv.length
        ? `Afraz step: paste ${missingEnv.join(' + ')} in Vercel Production env, then redeploy.`
        : null,
    };
  });
}

function modelFor(provider, requestedModel, env) {
  const override = cleanEnv(env, `AXLION_${provider.id.toUpperCase()}_MODEL`);
  if (override) return override;
  return provider.models[requestedModel] ?? provider.models[GROQ_MODELS[0]];
}

/** Strip anything secret-shaped from a provider error before showing it. */
export function sanitizeProviderError(detail) {
  return String(detail ?? '')
    .replace(/organization\s+`[^`]+`/gi, 'the organization')
    .replace(/\borg_[a-z0-9]+\b/gi, 'the organization')
    .replace(/\b(sk|gsk|nvapi|AIza)[-_A-Za-z0-9]{8,}\b/g, '[key]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [key]')
    .slice(0, 400);
}

const FALLBACK_STATUSES = new Set([400, 401, 403, 404, 408, 409, 413, 429, 422]);

function errorDetail(data, status) {
  const raw = data?.error?.message || data?.errors?.[0]?.message
    || (typeof data?.error === 'string' ? data.error : null)
    || data?.message || data?.detail
    || `request failed with status ${status}.`;
  return sanitizeProviderError(raw);
}

/** Normalize a provider message; null when it carries no usable reply. */
const REASONING_PART = /reasoning|thinking|analysis|chain[_-]?of[_-]?thought/i;
function usableMessage(data) {
  const message = data?.choices?.[0]?.message;
  if (!message) return null;
  let content = message.content;
  if (Array.isArray(content)) {
    // Reasoning-typed parts are never user-visible text: drop them,
    // keep only text/output parts.
    content = content
      .filter((part) => !REASONING_PART.test(String(part?.type ?? '')))
      .map((part) => part?.text ?? '')
      .join('');
  }
  const hasTools = Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
  // Reasoning models can return 200 with empty content. That is not a
  // reply — treating it as success showed Afraz a blank answer and the
  // fallback never fired. Fall through instead.
  if (!hasTools && (typeof content !== 'string' || !content.trim())) return null;
  const { reasoning, reasoning_content, thinking, analysis, ...rest } = message;
  return { ...rest, content: typeof content === 'string' ? content : '' };
}

/**
 * Make a request body safe for a provider that rejected tools: drop
 * tools/tool_choice, strip tool_calls, and turn tool-result messages
 * into plain user text (strict validators 400 on tool role/name).
 */
function sanitizeBody(body, { withTools }) {
  if (!body || !Array.isArray(body.messages)) return body;
  const messages = body.messages.flatMap((m) => {
    if (!m || typeof m !== 'object') return [];
    if (!withTools && m.role === 'tool') {
      return [{ role: 'user', content: `[tool result] ${String(m.content ?? '')}` }];
    }
    const out = { ...m };
    delete out.name;
    if (!withTools) {
      delete out.tool_calls;
      delete out.tool_call_id;
      if (out.role === 'assistant' && !String(out.content ?? '').trim()) return [];
    }
    return [out];
  });
  const out = { ...body, messages };
  if (!withTools) { delete out.tools; delete out.tool_choice; }
  return out;
}

/**
 * Run one chat completion down the provider chain.
 *
 * buildBody(providerModel, { withTools }) must return the request body
 * object for that model. Groq is tried with every model in fixed order
 * (requested first); each fallback provider gets one mapped model.
 * Falls through on 429/quota, 5xx, auth rejection, network error, and
 * timeout. A fallback provider that 400s on tools is retried once
 * without tools (honest label kept; tools just don't fire that turn).
 *
 * Returns { provider, providerLabel, model, message, attempts }.
 * Throws an Error with .attempts when every configured provider fails,
 * or .noProvider when no key is set at all.
 */
export async function runProviderChain({
  env = process.env,
  fetchImpl = fetch,
  requestedModel = GROQ_MODELS[0],
  buildBody,
  timeoutMs = 30_000,
  // Whole-chain budget. Vercel kills the function at 60s; the old chain
  // allowed 3 Groq models x 45s before an alt provider even started, so
  // a slow Groq ate the entire function and fallback never ran. Every
  // attempt now shares one deadline and alt providers keep their slice.
  totalBudgetMs = 50_000,
  nowImpl = Date.now,
  onAttemptError,
  shouldRetrySameModel,
  formatAttempt,
  // One pinned brain (n4m): only the exact requested model on its own
  // provider may answer. No fallback model ever answers under its name;
  // failure is an honest error instead.
  exactModelOnly = false,
  // Dextram (Afraz 2026-12-21): same Cloudflare route as Ironits —
  // Cloudflare Workers AI first when configured, then the usual
  // fallback chain unchanged. Unconfigured/failed Cloudflare simply
  // falls through; it never blocks the chain.
  preferredProvider = null,
  // n4m heavy brain (Afraz 2026-12-30): Groq fast lanes first, then
  // the 120B vision model on the NVIDIA lane (smarter + can see),
  // then weaker fallbacks. Its attempt gets the larger time slice.
  heavyVision = false,
  visionOnly = false,
  // Shared free-lane budget lane for the NVIDIA-key provider:
  // 'chat' (guaranteed slice) for chatting/n4m. Media lanes spend
  // through vision/groloCloud directly, never through here.
  budgetLane = 'chat',
} = {}) {
  const kobiVariant = GEMINI_KOBI_MODELS.includes(requestedModel);
  const usableAll = PROVIDERS.filter((p) => providerUsable(p, env));
  // Kobi 1.1/1.2: Gemini first (exact id), then the usual chain.
  const usable = visionOnly
    ? usableAll.filter((p) => p.id === 'nvidia')
    : exactModelOnly
    ? usableAll.filter((p) => p.id === (kobiVariant ? 'gemini' : 'groq'))
    : heavyVision
      ? [...usableAll.filter((p) => p.id === 'groq'),
         ...usableAll.filter((p) => p.id === 'nvidia'),
         ...usableAll.filter((p) => p.id !== 'groq' && p.id !== 'nvidia')]
    : kobiVariant
      ? [...usableAll.filter((p) => p.id === 'gemini'), ...usableAll.filter((p) => p.id !== 'gemini')]
      : preferredProvider
        ? [...usableAll.filter((p) => p.id === preferredProvider),
           ...usableAll.filter((p) => p.id !== preferredProvider)]
        : usableAll;
  if (usable.length === 0) {
    const err = new Error(
      `No AI provider key is set. Add one of ${PROVIDER_ENV_NAMES.join(', ')} in Vercel Production env vars, then redeploy.`,
    );
    err.noProvider = true;
    err.attempts = [];
    throw err;
  }
  const deadline = nowImpl() + totalBudgetMs;
  const attempts = [];
  let budgetOut = false;
  // Set when the NVIDIA lane was skipped because the shared
  // 40/min free-lane budget is spent; surfaced on the final error
  // so chat/n4m can show a Waiting countdown + auto-retry once.
  let laneBudgetWait = 0;

  for (const provider of usable) {
    if (budgetOut) break;
    // Groq: requested model first, then the rest of the fixed order.
    const models = exactModelOnly
      ? [requestedModel]
      : kobiVariant && provider.id === 'gemini'
        ? [requestedModel]
        : provider.id === 'groq' && !cleanEnv(env, 'AXLION_GROQ_MODEL')
          ? kobiVariant
            ? ['openai/gpt-oss-120b', ...GROQ_MODELS.filter((m) => m !== 'openai/gpt-oss-120b')]
            : [requestedModel, ...GROQ_MODELS.filter((m) => m !== requestedModel)]
          : [(heavyVision || visionOnly) && provider.id === 'nvidia'
              ? 'nvidia/nemotron-3.5-super-vl-120b-a12b'
              : modelFor(provider, kobiVariant ? 'openai/gpt-oss-120b' : requestedModel, env)];

    let providerDead = false;
    for (const model of models) {
      if (providerDead || budgetOut) break;
      let withTools = true;
      let sameModelRetried = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const remaining = deadline - nowImpl();
        if (remaining < 1_500) {
          attempts.push('Stopped: chain time budget used up before every provider could be tried.');
          budgetOut = true;
          break;
        }
        const attemptTimeout = Math.max(1_000, Math.min((heavyVision || visionOnly) && provider.id === 'nvidia' ? 25_000 : timeoutMs, remaining));
        // Shared budget: every NVIDIA-key request (this lane, clips,
        // vision, judge) spends from one 40/min window. Spent =
        // skip this provider honestly, keep falling through.
        if (provider.id === 'nvidia') {
          const spend = tryAcquireBudget(budgetLane, nowImpl());
          if (!spend.ok) {
            laneBudgetWait = spend.waitSeconds;
            attempts.push(`Free lane budget used — wait ${spend.waitSeconds}s for a slot.`);
            providerDead = true;
            break;
          }
        }
        let res;
        try {
          res = await fetchImpl(`${provider.baseUrl(env)}/chat/completions`, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${providerKey(provider, env)}`,
              'content-type': 'application/json',
              ...(provider.extraHeaders ?? {}),
            },
            body: JSON.stringify(sanitizeBody(
              buildBody(model, { withTools, provider: provider.id }),
              { withTools },
            )),
            signal: AbortSignal.timeout(attemptTimeout),
          });
        } catch (err) {
          const why =
            err?.name === 'TimeoutError' || err?.name === 'AbortError'
              ? `timed out after ${Math.round(attemptTimeout / 1000)}s`
              : `could not reach ${provider.label} (${sanitizeProviderError(err?.message)})`;
          attempts.push(`${provider.label} ${model}: ${why}`);
          break; // next model/provider
        }
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          const detail = errorDetail(data, res.status);
          // Tools unsupported on this free model: one retry without,
          // with tool-role history converted to plain text.
          const body = buildBody(model, { withTools: true, provider: provider.id });
          if (
            provider.id !== 'groq' &&
            (res.status === 400 || res.status === 422) &&
            withTools &&
            Array.isArray(body.tools) &&
            body.tools.length > 0
          ) {
            attempts.push(
              `${provider.label} ${model}: tools rejected (${res.status}), retrying without tools.`,
            );
            withTools = false;
            continue;
          }
          // Caller hook (e.g. Arkons 413: halve the prompt, same model).
          if (
            !sameModelRetried &&
            shouldRetrySameModel?.(provider.id, model, res.status)
          ) {
            sameModelRetried = true;
            attempts.push(
              `${provider.label} ${model} (${res.status}): retrying same model adjusted.`,
            );
            continue;
          }
          const hint = provider.id === 'cloudflare' && (res.status === 401 || res.status === 403)
            ? ' Token likely lacks Workers AI permission (Pages: Edit alone is not enough): add Account > Workers AI > Read, or paste a dedicated CLOUDFLARE_WORKERS_AI_TOKEN in Vercel Production, then redeploy.'
            : provider.id === 'sambanova' && (res.status === 401 || res.status === 403)
              ? ' Check SAMBANOVA_API_KEY in Vercel Production (free tier, never link payment).'
              : provider.id === 'nvidia' && (res.status === 401 || res.status === 403)
                ? ' Check NVIDIA_API_KEY in Vercel Production (nvapi- key from build.nvidia.com; trial/eval terms, SMS phone verify at signup, no card).'
                : provider.id === 'nvidia' && res.status === 429
                  ? ' NVIDIA NIM trial rate limit (~40 RPM) hit; chain falls through to the next provider.'
                  : '';
          attempts.push(
            formatAttempt?.(provider.id, model, res.status, detail) ??
              `${provider.label} ${model} (${res.status}): ${detail}${hint}`,
          );
          if (onAttemptError) onAttemptError(provider.id, model, res.status, detail);
          // A rejected key fails identically on every model of this
          // provider — skip straight to the next provider instead of
          // burning the budget re-asking with the same dead key.
          if (res.status === 401 || res.status === 403) { providerDead = true; break; }
          if (FALLBACK_STATUSES.has(res.status) || res.status >= 500) break;
          const err = new Error(`${provider.label} error (${res.status}) for ${model}: ${detail}`);
          err.attempts = attempts;
          err.status = res.status;
          throw err;
        }
        const message = usableMessage(data);
        if (!message) {
          attempts.push(`${provider.label} ${model}: returned an empty reply, trying next provider.`);
          break;
        }
        return {
          provider: provider.id,
          providerLabel: provider.label,
          model,
          message,
          attempts,
          budget: budgetSnapshot(nowImpl()),
          fallback: kobiVariant
            ? !(provider.id === 'gemini' && model === requestedModel)
            : preferredProvider
              ? provider.id !== preferredProvider
              : provider.id !== 'groq',
        };
      }
    }
  }
  const altConfigured = usable.some((p) => p.id !== 'groq');
  const err = new Error(
    `All AI providers failed (${usable.map((p) => p.label).join(' → ')}). ${attempts.join(' | ')}`
    + (altConfigured ? '' :
      ' No alt provider key is set, so there was nothing to fall back to. '
      + 'Afraz step: paste one free fallback key in Vercel Production env, then redeploy — '
      + 'GEMINI_API_KEY (first choice), or CLOUDFLARE_WORKERS_AI_TOKEN + CLOUDFLARE_ACCOUNT_ID, '
      + 'or OPENROUTER_API_KEY, or SAMBANOVA_API_KEY, or NVIDIA_API_KEY.'),
  );
  err.attempts = attempts;
  err.noAltProvider = !altConfigured;
  err.configuredProviders = usable.map((p) => p.id);
  if (laneBudgetWait > 0) {
    err.budgetWaitSeconds = laneBudgetWait;
    err.budget = budgetSnapshot(nowImpl());
  }
  throw err;
}
