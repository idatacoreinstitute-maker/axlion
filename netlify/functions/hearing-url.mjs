// POST /api/hearing-url {url} — fetch audio from a URL for the
// Hearing panel (direct audio, public stream, .m3u/.pls playlist,
// or page with embedded audio). Behind the security-code gate;
// SSRF-guarded; blocked platforms refused plainly. Returns base64
// audio; decoding/analysis happens on-device.
import { json, accessGate, parseBody } from '../lib/shared.mjs';
import { fetchHearingAudio } from '../lib/hearingUrl.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed. Use POST.' });
  const blocked = await accessGate(event);
  if (blocked) return blocked;
  const body = parseBody(event);
  if (!body || typeof body.url !== 'string') return json(400, { error: 'Send {url} to hear.' });
  try {
    return json(200, await fetchHearingAudio(body.url));
  } catch (err) {
    return json(err.status || 502, { error: err.message || 'Could not fetch audio from that URL.' });
  }
}
