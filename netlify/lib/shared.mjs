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

export const GROLO_MAX_DURATION_SECONDS = 20;
export const GROLO_OVER_LIMIT_MESSAGE =
  'Grolo clips are limited to 20 seconds for now.';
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
    ELEVENLABS_API_KEY: Boolean(env.ELEVENLABS_API_KEY),
    KAGGLE_API_TOKEN: kaggleToken,
    KAGGLE_USERNAME: Boolean(env.KAGGLE_USERNAME),
    KAGGLE_KEY: Boolean(env.KAGGLE_KEY),
    kaggleReady: kaggleToken || kagglePair,
  };
}

/**
 * Optional access gate for credit-spending endpoints. The Netlify site URL
 * is public, so without this anyone who finds it could burn Groq /
 * ElevenLabs credits through chat + voice. If AXLION_ACCESS_CODE is set in
 * Netlify, requests must send it as the x-axlion-access-code header (the
 * app asks once and stores it in this browser only). If it is not set, the
 * endpoints stay open exactly as before.
 * Returns a 401 json response when blocked, or null when allowed.
 */
export function accessGate(event, env = process.env) {
  const code = env.AXLION_ACCESS_CODE;
  if (!code) return null;
  const headers = event.headers || {};
  const sent = headers['x-axlion-access-code'] || headers['X-Axlion-Access-Code'];
  if (sent === code) return null;
  return json(401, {
    error: 'Axlion access code required.',
    codeRequired: true,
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
