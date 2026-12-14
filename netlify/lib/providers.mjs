// Multi-provider AI fallback for Axlion chat + Neois.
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
//   5. Mistral — free tier disputed/phone-gated Dec 2026; tried only
//      if a key is set. Free data may train Mistral models.
//   6. Cerebras — no permanent free tier Dec 2026 ($5 trial needs a
//      verified payment method); tried only if a key is set.
// GitHub Models retired 2026-07-30 — deliberately not included.

export const GROQ_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
];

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
    envKey: 'CLOUDFLARE_API_TOKEN',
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
    extraHeaders: { 'x-title': 'Axlion' },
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

export const PROVIDER_ENV_NAMES = PROVIDERS.flatMap((p) =>
  p.alsoNeeds ? [p.envKey, p.alsoNeeds] : [p.envKey],
);

/** Providers usable right now (key set), in fallback order. */
export function configuredProviders(env = process.env) {
  return PROVIDERS.filter(
    (p) => env[p.envKey] && (!p.alsoNeeds || env[p.alsoNeeds]),
  ).map((p) => ({ id: p.id, label: p.label }));
}

/** Names-only provider secret status for /api/status. Never values. */
export function providerSecretStatus(env = process.env) {
  const out = {};
  for (const name of PROVIDER_ENV_NAMES) out[name] = Boolean(env[name]);
  return out;
}

function modelFor(provider, requestedModel, env) {
  const override = env[`AXLION_${provider.id.toUpperCase()}_MODEL`];
  if (override) return override;
  return provider.models[requestedModel] ?? provider.models[GROQ_MODELS[0]];
}

/** Strip anything secret-shaped from a provider error before showing it. */
export function sanitizeProviderError(detail) {
  return String(detail ?? '')
    .replace(/organization\s+`[^`]+`/gi, 'the organization')
    .replace(/\borg_[a-z0-9]+\b/gi, 'the organization')
    .replace(/\b(sk|gsk|AIza)[-_A-Za-z0-9]{8,}\b/g, '[key]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [key]')
    .slice(0, 400);
}

const FALLBACK_STATUSES = new Set([400, 401, 403, 404, 408, 409, 413, 429]);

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
  timeoutMs = 45_000,
  onAttemptError,
  shouldRetrySameModel,
  formatAttempt,
} = {}) {
  const usable = PROVIDERS.filter(
    (p) => env[p.envKey] && (!p.alsoNeeds || env[p.alsoNeeds]),
  );
  if (usable.length === 0) {
    const err = new Error(
      `No AI provider key is set. Add one of ${PROVIDER_ENV_NAMES.join(', ')} in Vercel env vars, then redeploy.`,
    );
    err.noProvider = true;
    err.attempts = [];
    throw err;
  }

  const attempts = [];
  for (const provider of usable) {
    // Groq: requested model first, then the rest of the fixed order.
    const models =
      provider.id === 'groq' && !env.AXLION_GROQ_MODEL
        ? [requestedModel, ...GROQ_MODELS.filter((m) => m !== requestedModel)]
        : [modelFor(provider, requestedModel, env)];

    for (const model of models) {
      let withTools = true;
      let sameModelRetried = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        let res;
        try {
          res = await fetchImpl(`${provider.baseUrl(env)}/chat/completions`, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${env[provider.envKey]}`,
              'content-type': 'application/json',
              ...(provider.extraHeaders ?? {}),
            },
            body: JSON.stringify(buildBody(model, { withTools, provider: provider.id })),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (err) {
          const why =
            err?.name === 'TimeoutError' || err?.name === 'AbortError'
              ? `timed out after ${Math.round(timeoutMs / 1000)}s`
              : `could not reach ${provider.label} (${sanitizeProviderError(err?.message)})`;
          attempts.push(`${provider.label} ${model}: ${why}`);
          break; // next model/provider
        }
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          const detail = sanitizeProviderError(
            data?.error?.message || data?.error || `request failed with status ${res.status}.`,
          );
          // Tools unsupported on this free model: one retry without.
          const body = buildBody(model, { withTools: true, provider: provider.id });
          if (
            provider.id !== 'groq' &&
            res.status === 400 &&
            withTools &&
            Array.isArray(body.tools) &&
            body.tools.length > 0
          ) {
            attempts.push(
              `${provider.label} ${model}: tools rejected (400), retrying without tools.`,
            );
            withTools = false;
            continue;
          }
          // Caller hook (e.g. Neois 413: halve the prompt, same model).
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
          attempts.push(
            formatAttempt?.(provider.id, model, res.status, detail) ??
              `${provider.label} ${model} (${res.status}): ${detail}`,
          );
          if (onAttemptError) onAttemptError(provider.id, model, res.status, detail);
          if (FALLBACK_STATUSES.has(res.status) || res.status >= 500) break;
          const err = new Error(`${provider.label} error (${res.status}) for ${model}: ${detail}`);
          err.attempts = attempts;
          err.status = res.status;
          throw err;
        }
        const message = data?.choices?.[0]?.message;
        if (!message) {
          attempts.push(`${provider.label} ${model}: returned no message.`);
          break;
        }
        return {
          provider: provider.id,
          providerLabel: provider.label,
          model,
          message,
          attempts,
        };
      }
    }
  }
  const err = new Error(
    `All AI providers failed (${usable.map((p) => p.label).join(' → ')}). ${attempts.join(' | ')}`,
  );
  err.attempts = attempts;
  throw err;
}
