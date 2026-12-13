// POST /api/verify  Body: { code }
// Security-code check for the Axlion lock screen, shown before the first
// message. Only authorized people who know the code get in.
// - Correct code: 200 { ok: true, codeConfigured: true }
// - Wrong code:   401 { ok: false, codeConfigured: true, error: 'Wrong security code.' }
// - Not set on server: 503 { ok: false, codeConfigured: false, error: setup message }
//   Fail-closed: Axlion stays locked until AXLION_ACCESS_CODE is set in
//   the host env vars and redeployed. The code value never leaves the server.
import { json, parseBody, codesEqual, SECURITY_CODE_NOT_SET_MESSAGE } from '../lib/shared.mjs';

export async function handler(event) {
  if (event.httpMethod !== 'POST') {
    return json(405, { ok: false, error: 'Method not allowed. Use POST.' });
  }
  const expected = process.env.AXLION_ACCESS_CODE;
  if (!expected) {
    return json(503, {
      ok: false,
      codeConfigured: false,
      error: SECURITY_CODE_NOT_SET_MESSAGE,
    });
  }
  const body = parseBody(event);
  const headers = event.headers || {};
  const sent =
    (body && typeof body.code === 'string' ? body.code : '') ||
    headers['x-axlion-access-code'] ||
    headers['X-Axlion-Access-Code'] ||
    '';
  if (sent && (await codesEqual(sent, expected))) {
    return json(200, { ok: true, codeConfigured: true });
  }
  return json(401, { ok: false, codeConfigured: true, error: 'Wrong security code.' });
}
