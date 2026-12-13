// Alta: addy.io alias helpers. Key server-side only, never returned/logged.
import { json } from './shared.mjs';

export const ADDY_API = 'https://app.addy.io/api/v1/aliases';
export const ADDY_MISSING_MESSAGE =
  'Missing server secret: ADDY_API_KEY. Add ADDY_API_KEY in Vercel Project settings → Environment Variables (Production), then redeploy.';

export function pickAlias(a) {
  if (!a || typeof a !== 'object') return null;
  return {
    id: a.id ?? null,
    email: a.email ?? null,
    active: Boolean(a.active),
    description: a.description ?? null,
    emails_forwarded: a.emails_forwarded ?? 0,
  };
}

export async function aliasesHandler(event, env = process.env, fetchImpl = fetch) {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed. Use GET or POST.' });
  }
  const key = env.ADDY_API_KEY;
  if (!key) return json(503, { error: ADDY_MISSING_MESSAGE, missingSecret: 'ADDY_API_KEY' });

  let body = {};
  if (event.httpMethod === 'POST' && event.body) {
    try { body = JSON.parse(event.body); } catch { return json(400, { error: 'Invalid JSON body.' }); }
  }
  const description = typeof body.description === 'string' ? body.description.slice(0, 100) : undefined;
  const payload = event.httpMethod === 'POST'
    ? { domain: 'anonaddy.me', ...(description ? { description } : {}) }
    : undefined;

  let res;
  try {
    res = await fetchImpl(ADDY_API, {
      method: event.httpMethod,
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
  } catch (err) {
    return json(502, { error: `addy.io request failed: ${err instanceof Error ? err.message : String(err)}` });
  }
  let data = null;
  try { data = await res.json(); } catch { /* handled below */ }
  if (!res.ok) {
    const msg = data?.message || `addy.io returned ${res.status}.`;
    return json(res.status === 401 || res.status === 403 ? 502 : res.status, {
      error: `addy.io alias ${event.httpMethod === 'POST' ? 'create' : 'list'} failed (${res.status}): ${msg}`,
    });
  }
  if (event.httpMethod === 'GET') {
    const list = Array.isArray(data?.data) ? data.data.map(pickAlias).filter(Boolean) : [];
    return json(200, { ok: true, aliases: list });
  }
  const alias = pickAlias(data?.data ?? data);
  if (!alias?.email) return json(502, { error: 'addy.io created an alias but returned no email address.' });
  return json(201, { ok: true, alias });
}
