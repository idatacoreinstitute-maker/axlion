// Central server config + env fallback for Axlion.
//
// One place resolves every env name/fallback so cluster, picker,
// status, quota, Arkon cloud, email, and Grolo/Stillmin all agree.
// Secrets are server-only: resolveConfig returns values for server
// code; configStatus/brandedConfigStatus return NAMES ONLY
// (present/missing + Afraz's next step) and are safe to send to the
// gated browser. The only browser-visible env names are
// VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY (publishable, RLS) —
// a secret never gets a VITE_ twin or fallback.
import { BRANDED_MODELS } from '../../shared/modelPicker.mjs';
import { emailSendConfig } from './emailSend.mjs';
import { configuredProviders, providerCatalog, providerSecretStatus } from './providers.mjs';

const clean = (v) => String(v ?? '').trim();

/** First non-empty env value among names (fallback chain). */
export function firstEnv(env, names) {
  for (const name of names) {
    const value = clean(env?.[name]);
    if (value) return { name, value };
  }
  return { name: null, value: '' };
}

export function resolveConfig(env = process.env) {
  const supabaseUrl = firstEnv(env, ['SUPABASE_URL', 'VITE_SUPABASE_URL']);
  const supabaseAnonKey = firstEnv(env, ['SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY']);
  const elasticKey = firstEnv(env, ['ELASTICEMAIL_API_KEY', 'ELASTIC_EMAIL_API_KEY']);
  const baseUrl = clean(env.AXLION_BASE_URL).replace(/\/$/, '')
    || (clean(env.VERCEL_URL) ? `https://${clean(env.VERCEL_URL).replace(/\/$/, '')}` : '')
    || 'https://axlion.vercel.app';
  return {
    accessCode: clean(env.AXLION_ACCESS_CODE),
    groqApiKey: clean(env.GROQ_API_KEY),
    aiProviders: configuredProviders(env),
    aiProviderCatalog: providerCatalog(env),
    elevenLabsApiKey: clean(env.ELEVENLABS_API_KEY),
    vonoRunnerUrl: clean(env.VONO_RUNNER_URL).replace(/\/$/, ''),
    vonoRunnerToken: clean(env.VONO_RUNNER_TOKEN),
    addyApiKey: clean(env.ADDY_API_KEY),
    githubRepoToken: clean(env.AXLION_GITHUB_TOKEN),
    kaggleApiToken: clean(env.KAGGLE_API_TOKEN),
    kaggleUsername: clean(env.KAGGLE_USERNAME),
    kaggleKey: clean(env.KAGGLE_KEY),
    kaggleReady: Boolean(clean(env.KAGGLE_API_TOKEN)
      || (clean(env.KAGGLE_USERNAME) && clean(env.KAGGLE_KEY))),
    supabaseUrl: supabaseUrl.value.replace(/\/$/, ''),
    supabaseUrlSource: supabaseUrl.name,
    supabaseAnonKey: supabaseAnonKey.value,
    supabaseAnonKeySource: supabaseAnonKey.name,
    // Server-only, deliberately NO VITE_ fallback.
    supabaseServiceRoleKey: clean(env.SUPABASE_SERVICE_ROLE_KEY),
    neoiOwnerUserId: clean(env.NEOI_OWNER_USER_ID),
    neoiRunnerToken: clean(env.NEOI_RUNNER_TOKEN),
    neoiRunnerUrl: clean(env.NEOI_RUNNER_URL).replace(/\/$/, ''),
    lightningWorkerUrl: clean(env.LIGHTNING_WORKER_URL).replace(/\/$/, ''),
    lightningWorkerToken: clean(env.LIGHTNING_WORKER_TOKEN),
    lightningApiKey: clean(env.LIGHTNING_API_KEY),
    renderApiKey: clean(env.RENDER_API_KEY),
    elasticApiKey: elasticKey.value,
    elasticApiKeySource: elasticKey.name,
    baseUrl,
    email: emailSendConfig(env),
  };
}

const pasteStep = (names, where = 'Vercel Production env') =>
  `Afraz step: paste ${names.join(' + ')} in ${where}, then redeploy. Values are entered by Afraz only — never in chat/code.`;

/** Names-only config status for status/cluster/picker/quota. */
export function configStatus(env = process.env) {
  const c = resolveConfig(env);
  const group = (id, label, configured, missingEnv, afrazStep, extra = {}) => ({
    id, label, configured, missingEnv, afrazStep: configured ? null : afrazStep, ...extra,
  });
  const groups = [
    group('gate', 'Security gate', Boolean(c.accessCode),
      c.accessCode ? [] : ['AXLION_ACCESS_CODE'], pasteStep(['AXLION_ACCESS_CODE'])),
    group('groq', 'Primary chat route', Boolean(c.groqApiKey),
      c.groqApiKey ? [] : ['GROQ_API_KEY'], pasteStep(['GROQ_API_KEY'])),
    // Chat works on ANY configured provider: Groq primary, then the
    // free alt chain. This group is the honest fallback state — when
    // no alt key is set, Groq quota-out means chat is down, and the
    // step names the exact env vars that fix it.
    group('ai-fallback', 'Backup chat routes',
      c.aiProviders.some((p) => p.id !== 'groq'),
      c.aiProviders.some((p) => p.id !== 'groq') ? []
        : ['GEMINI_API_KEY (or CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID, or OPENROUTER_API_KEY, or SAMBANOVA_API_KEY, or NVIDIA_API_KEY)'],
      'Afraz step: paste ONE free fallback key in Vercel Production env, then redeploy. '
      + 'First choice GEMINI_API_KEY (no card). Alternatives: '
      + 'CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID, OPENROUTER_API_KEY, SAMBANOVA_API_KEY, NVIDIA_API_KEY. '
      + 'Until one is set, the primary route running out means chat stops — there is nothing to fall back to.',
      { providers: c.aiProviderCatalog }),
    group('elevenlabs', 'External voice (not Vono)', Boolean(c.elevenLabsApiKey),
      c.elevenLabsApiKey ? [] : ['ELEVENLABS_API_KEY'], pasteStep(['ELEVENLABS_API_KEY'])),
    group('vono', 'Grolo Vono 0.2 GPU runner', Boolean(c.vonoRunnerUrl && c.vonoRunnerToken),
      [...(c.vonoRunnerUrl ? [] : ['VONO_RUNNER_URL']), ...(c.vonoRunnerToken ? [] : ['VONO_RUNNER_TOKEN'])],
      'Afraz step: approve a GPU runner lane loading Vono 0.2 Phase E adapter, then paste VONO_RUNNER_URL + VONO_RUNNER_TOKEN in Vercel Production env and redeploy. Samples play without it; synthesis does not fake.'),
    group('kaggle', 'Kaggle GPU (Grolo/Stillmin)', c.kaggleReady,
      c.kaggleReady ? [] : ['KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY)'],
      pasteStep(['KAGGLE_API_TOKEN'])),
    group('addy', 'Alta aliases (addy)', Boolean(c.addyApiKey),
      c.addyApiKey ? [] : ['ADDY_API_KEY'], pasteStep(['ADDY_API_KEY'])),
    group('supabase', 'Supabase sync', Boolean(c.supabaseUrl && c.supabaseAnonKey),
      [
        ...(c.supabaseUrl ? [] : ['SUPABASE_URL (or VITE_SUPABASE_URL)']),
        ...(c.supabaseAnonKey ? [] : ['SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY)']),
      ],
      pasteStep(['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']),
      { sources: { url: c.supabaseUrlSource, anonKey: c.supabaseAnonKeySource } }),
    group('neoi-runner', 'Arkon family-computer runner',
      Boolean(c.supabaseUrl && c.supabaseAnonKey && c.supabaseServiceRoleKey
        && c.neoiOwnerUserId && c.neoiRunnerToken),
      [
        ...(c.supabaseServiceRoleKey ? [] : ['SUPABASE_SERVICE_ROLE_KEY']),
        ...(c.neoiOwnerUserId ? [] : ['NEOI_OWNER_USER_ID']),
        ...(c.neoiRunnerToken ? [] : ['NEOI_RUNNER_TOKEN']),
      ],
      'Afraz step: sign in to Supabase in Axlion Settings first (that creates the owner id), then paste SUPABASE_SERVICE_ROLE_KEY + NEOI_OWNER_USER_ID + NEOI_RUNNER_TOKEN in Vercel Production env and redeploy.'),
    group('lightning', 'Lightning heavy lane',
      Boolean(c.lightningWorkerUrl && c.lightningWorkerToken),
      [
        ...(c.lightningWorkerUrl ? [] : ['LIGHTNING_WORKER_URL']),
        ...(c.lightningWorkerToken ? [] : ['LIGHTNING_WORKER_TOKEN']),
      ],
      'Afraz step: start the Lightning Studio (manual Restart click), deploy the worker there, then set LIGHTNING_WORKER_URL + LIGHTNING_WORKER_TOKEN on Render.'),
    group('github-repos', 'Axlion creates private GitHub repos', Boolean(c.githubRepoToken),
      c.githubRepoToken ? [] : ['AXLION_GITHUB_TOKEN'],
      'Afraz step: GitHub fine-grained token (resource owner idatacoreinstitute-maker, All repositories, Administration: Read and write; + Contents: Read and write to push code), paste as AXLION_GITHUB_TOKEN Secret Production in Vercel, redeploy. The Muse GitHub App cannot do this (403, no Administration permission).'),
    group('email', 'Arkon real email send', c.email.configured,
      c.email.configured ? [] : c.email.missing,
      pasteStep(c.email.missing.length ? c.email.missing : ['AGENTMAIL_API_KEY', 'AGENTMAIL_INBOX_ID']),
      { provider: c.email.provider || null }),
  ];
  return {
    groups,
    missing: groups.filter((g) => !g.configured)
      .map((g) => ({ id: g.id, label: g.label, missingEnv: g.missingEnv, afrazStep: g.afrazStep })),
    // Names only, for the old secretBadge shape.
    secrets: {
      GROQ_API_KEY: Boolean(c.groqApiKey),
      ELEVENLABS_API_KEY: Boolean(c.elevenLabsApiKey),
      KAGGLE_API_TOKEN: Boolean(c.kaggleApiToken),
      KAGGLE_USERNAME: Boolean(c.kaggleUsername),
      KAGGLE_KEY: Boolean(c.kaggleKey),
      ADDY_API_KEY: Boolean(c.addyApiKey),
      kaggleReady: c.kaggleReady,
      AXLION_GITHUB_TOKEN: Boolean(c.githubRepoToken),
      ...providerSecretStatus(env),
    },
  };
}

const anyAiProvider = (c) => (c.aiProviders.length ? [] : ['GROQ_API_KEY (or a free alt key: GEMINI_API_KEY / OPENROUTER_API_KEY / SAMBANOVA_API_KEY / NVIDIA_API_KEY)']);
const geminiKey = (c) => (c.aiProviders.some((p) => p.id === 'gemini') ? [] : ['GEMINI_API_KEY']);
const BRAND_REQUIREMENTS = {
  chat: anyAiProvider,
  'axlion-kobi-1-2': geminiKey,
  'axlion-kobi-1-1': geminiKey,
  'grolo-formian-2-0': (c) => (c.kaggleReady ? [] : ['KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY)']),
  'grolo-stillmin': (c) => (c.kaggleReady ? [] : ['KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY)']),
  'grolo-vono': (c) => [...(c.vonoRunnerUrl ? [] : ['VONO_RUNNER_URL']), ...(c.vonoRunnerToken ? [] : ['VONO_RUNNER_TOKEN'])],
  // ELEVENLABS_API_KEY is the external voice route only, never Vono.
  veyra: (c) => (c.addyApiKey ? [] : ['ADDY_API_KEY']),
  // Vexeno IV opens Model Cluster on Full; its lanes call Groq, so it needs
  // the key even though it is an app-kind brand.
  'vexeno-iv': anyAiProvider,
};

/** Per-branded-model route/config verification, names only. */
export function brandedConfigStatus(env = process.env) {
  const c = resolveConfig(env);
  return BRANDED_MODELS.map((m) => {
    const missingEnv = (BRAND_REQUIREMENTS[m.id]
      ?? (m.kind === 'chat' ? BRAND_REQUIREMENTS.chat : () => []))(c);
    const unavailable = m.availability === 'unavailable';
    return {
      id: m.id, label: m.label, kind: m.kind, role: m.role,
      route: m.route, underlyingLabel: m.underlyingLabel,
      availability: m.availability,
      configured: !unavailable && missingEnv.length === 0,
      missingEnv,
      afrazStep: unavailable || missingEnv.length ? m.afrazStep : null,
    };
  });
}
