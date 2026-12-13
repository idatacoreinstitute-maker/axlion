// POST /.netlify/functions/voice
// Body: { text } -> { audioBase64, contentType }
// ElevenLabs spoken replies, server-side only. Daniel voice,
// eleven_turbo_v2_5. The browser never sees ELEVENLABS_API_KEY.
import { json, parseBody, elevenLabsSpeech, accessGate } from '../lib/shared.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed. Use POST.' });
  }
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body) return json(400, { error: 'Request body must be valid JSON.' });
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return json(400, { error: 'text is required.' });
  if (text.length > 2000) {
    return json(400, { error: 'text is too long for one spoken reply (max 2000 characters).' });
  }
  try {
    const audio = await elevenLabsSpeech(text);
    return json(200, { audioBase64: audio.base64, contentType: audio.contentType });
  } catch (err) {
    return json(err.missingSecret ? 503 : 502, {
      error: err.message,
      ...(err.missingSecret ? { missingSecret: err.missingSecret } : {}),
    });
  }
}
