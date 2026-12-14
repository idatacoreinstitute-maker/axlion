// Shared helpers for Axlion Netlify Functions.
// Secrets are read from the server environment only. Names may be reported;
// values never leave the function.

export const GROQ_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
];

export const ELEVENLABS_VOICE_ID = 'onwK4e9ZLuTAKqWW03F9'; // Daniel
export const ELEVENLABS_MODEL_ID = 'eleven_turbo_v2_5';

export {
  GROLO_MAX_DURATION_SECONDS,
  GROLO_OVER_LIMIT_MESSAGE,
} from '../../shared/groloValidation.mjs';
export const GROLO_NOTEBOOK = 'idatacore/grolov2-ipynb';

export function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export function parseBody(event) {
  if (!event.body) return {};
  try {
    return JSON.parse(event.body);
  } catch {
    return null;
  }
}

/** Names-only secret status. Never returns values. */
export function secretStatus(env = process.env) {
  const kaggleToken = Boolean(env.KAGGLE_API_TOKEN);
  const kagglePair = Boolean(env.KAGGLE_USERNAME && env.KAGGLE_KEY);
  return {
    GROQ_API_KEY: Boolean(env.GROQ_API_KEY),
    // Free fallback providers (names only; see lib/providers.mjs).
    GEMINI_API_KEY: Boolean(env.GEMINI_API_KEY),
    CLOUDFLARE_API_TOKEN: Boolean(env.CLOUDFLARE_API_TOKEN),
    CLOUDFLARE_ACCOUNT_ID: Boolean(env.CLOUDFLARE_ACCOUNT_ID),
    OPENROUTER_API_KEY: Boolean(env.OPENROUTER_API_KEY),
    SAMBANOVA_API_KEY: Boolean(env.SAMBANOVA_API_KEY),
    MISTRAL_API_KEY: Boolean(env.MISTRAL_API_KEY),
    CEREBRAS_API_KEY: Boolean(env.CEREBRAS_API_KEY),
    ELEVENLABS_API_KEY: Boolean(env.ELEVENLABS_API_KEY),
    KAGGLE_API_TOKEN: kaggleToken,
    KAGGLE_USERNAME: Boolean(env.KAGGLE_USERNAME),
    KAGGLE_KEY: Boolean(env.KAGGLE_KEY),
    ADDY_API_KEY: Boolean(env.ADDY_API_KEY),
    kaggleReady: kaggleToken || kagglePair,
  };
}

export const SECURITY_CODE_NOT_SET_MESSAGE =
  'Security code not set yet — add AXLION_ACCESS_CODE in Vercel env vars and redeploy.';

/** Constant-time code comparison (hash first so lengths never leak). */
export async function codesEqual(sent, expected) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(sent ?? ''))),
    crypto.subtle.digest('SHA-256', enc.encode(String(expected ?? ''))),
  ]);
  const av = new Uint8Array(a);
  const bv = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < av.length; i++) diff |= av[i] ^ bv[i];
  return diff === 0;
}

/**
 * Security-code gate for credit-spending endpoints. Axlion is for
 * authorized people only: the app shows a lock screen before the first
 * message, and chat/voice/Grolo require the code as the
 * x-axlion-access-code header. Fail-closed: if AXLION_ACCESS_CODE is not
 * set on the server, endpoints stay locked with an exact setup message —
 * the app never silently opens.
 * Returns a json response when blocked, or null when allowed.
 * Note: async (constant-time compare) — callers must await.
 */
export async function accessGate(event, env = process.env) {
  const code = env.AXLION_ACCESS_CODE;
  if (!code) {
    return json(503, {
      error: SECURITY_CODE_NOT_SET_MESSAGE,
      codeRequired: true,
      codeConfigured: false,
    });
  }
  const headers = event.headers || {};
  const sent = headers['x-axlion-access-code'] || headers['X-Axlion-Access-Code'];
  if (sent && (await codesEqual(sent, code))) return null;
  return json(401, {
    error: 'Wrong security code.',
    codeRequired: true,
    codeConfigured: true,
  });
}

export function missingSecret(name) {
  return json(503, {
    error: `Missing server secret: ${name}. Add ${name} in the host environment variables (Netlify Site settings or Vercel Project settings), then redeploy.`,
    missingSecret: name,
  });
}

/**
 * ElevenLabs text-to-speech, server-side only.
 * Speech is always a character speaking in character (or a spoken reply the
 * user asked for) — there is NO narrator anywhere in Axlion, and no other
 * TTS engine is used.
 * Returns { base64, contentType } or throws an Error with an exact message.
 */
export async function elevenLabsSpeech(text, env = process.env) {
  const key = env.ELEVENLABS_API_KEY;
  if (!key) {
    const err = new Error(
      'Missing server secret: ELEVENLABS_API_KEY. Add ELEVENLABS_API_KEY in the host environment variables (Vercel Project settings or Netlify Site settings), then redeploy.',
    );
    err.missingSecret = 'ELEVENLABS_API_KEY';
    throw err;
  }
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: ELEVENLABS_MODEL_ID,
        voice_settings: { stability: 0.5, similarity_boost: 0.75 },
      }),
    },
  );
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 500);
    throw new Error(`ElevenLabs request failed (${res.status}): ${detail}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return { base64: buf.toString('base64'), contentType: 'audio/mpeg' };
}
