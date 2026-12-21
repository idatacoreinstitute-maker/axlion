// Axlion OAuth 2.1 authorization server for MCP clients (ChatGPT,
// Claude, ...). Authorization-code + PKCE (S256 only), dynamic client
// registration (RFC 7591), Client ID Metadata Documents, protected
// resource metadata (RFC 9728), AS metadata (RFC 8414), issuer
// identification (RFC 9207 `iss` on every authorization response).
//
// Stateless by design: client_ids, authorization codes, access and
// refresh tokens are HMAC-SHA256-signed payloads keyed from the Axlion
// security code (AXLION_ACCESS_CODE). The code itself is never put in
// a token, URL, or log; rotating the code revokes every OAuth token.
// The existing bearer gate is untouched: Authorization: Bearer <code>
// and x-axlion-code still work on /api/mcp exactly as before. OAuth
// simply mints a scoped, expiring bearer token after the user types
// the same code on the authorize page.
import { codesEqual, SECURITY_CODE_NOT_SET_MESSAGE } from './shared.mjs';
import { isBlockedHost } from '../../shared/urlGuard.mjs';

export const OAUTH_SCOPE = 'mcp';
const CODE_TTL_S = 300;
const ACCESS_TTL_S = 7 * 24 * 3600;
const REFRESH_TTL_S = 30 * 24 * 3600;
const MAX_BODY = 65_536;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization, mcp-protocol-version',
  'access-control-max-age': '86400',
};

const b64u = (bytes) =>
  Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uJson = (obj) => b64u(new TextEncoder().encode(JSON.stringify(obj)));
function unb64uJson(text) {
  const pad = text.length % 4 ? '='.repeat(4 - (text.length % 4)) : '';
  return JSON.parse(Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8'));
}
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function requestOrigin(event, env = process.env) {
  if (env.AXLION_PUBLIC_ORIGIN) return String(env.AXLION_PUBLIC_ORIGIN).replace(/\/+$/, '');
  const headers = {};
  for (const [k, v] of Object.entries(event?.headers ?? {})) headers[k.toLowerCase()] = v;
  const host = String(headers['x-forwarded-host'] || headers.host || 'axlion.vercel.app').split(',')[0].trim();
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return 'https://axlion.vercel.app';
  const proto =
    String(headers['x-forwarded-proto'] || '').split(',')[0].trim() ||
    (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

async function signingKey(accessCode) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`axlion-oauth-v1:${accessCode}`),
  );
  return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function sign(accessCode, payload) {
  const body = `axl1.${b64uJson(payload)}`;
  const sig = await crypto.subtle.sign('HMAC', await signingKey(accessCode), new TextEncoder().encode(body));
  return `${body}.${b64u(new Uint8Array(sig))}`;
}

async function verify(accessCode, token, typ) {
  if (!accessCode || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'axl1') return null;
  let payload;
  try {
    payload = unb64uJson(parts[1]);
  } catch {
    return null;
  }
  if (!payload || payload.typ !== typ) return null;
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
  const pad = parts[2].length % 4 ? '='.repeat(4 - (parts[2].length % 4)) : '';
  const sig = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
  const ok = await crypto.subtle.verify(
    'HMAC',
    await signingKey(accessCode),
    sig,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  return ok ? payload : null;
}

/** True when `token` is a live OAuth access token for this MCP resource. */
export async function verifyOAuthAccessToken(token, accessCode, resource) {
  const payload = await verify(accessCode, token, 'access');
  if (!payload) return false;
  if (resource && payload.aud && payload.aud !== resource) return false;
  return true;
}

const nowS = () => Math.floor(Date.now() / 1000);
const jti = () => b64u(crypto.getRandomValues(new Uint8Array(16)));

function json(statusCode, body, extra = {}) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS, ...extra },
    body: JSON.stringify(body),
  };
}
const oauthError = (statusCode, error, description) =>
  json(statusCode, { error, error_description: description });

function validRedirectUri(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.hash || url.username || url.password) return null;
  if (url.protocol === 'https:') return url.toString();
  if (url.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)) {
    return url.toString();
  }
  return null;
}

/**
 * Resolve a client_id to its allowed redirect URIs.
 * - DCR: signed client_id minted by /oauth/register (payload carries URIs).
 * - CIMD: client_id is an https metadata-document URL; fetch + validate.
 * Returns { redirectUris, name } or null.
 */
async function resolveClient(clientId, accessCode, fetchImpl) {
  const dcr = await verify(accessCode, clientId, 'client');
  if (dcr && Array.isArray(dcr.redirect_uris)) {
    return { redirectUris: dcr.redirect_uris, name: dcr.client_name || 'MCP client' };
  }
  let url;
  try {
    url = new URL(clientId);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || isBlockedHost(url.hostname)) return null;
  try {
    const res = await fetchImpl(url.toString(), {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > MAX_BODY) return null;
    const doc = JSON.parse(text);
    if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
    const uris = doc.redirect_uris.map(validRedirectUri).filter(Boolean);
    if (!uris.length) return null;
    return { redirectUris: uris, name: String(doc.client_name || url.hostname).slice(0, 80) };
  } catch {
    return null;
  }
}

function authorizePage({ params, clientName, redirectUri, error }) {
  const hidden = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join('');
  const host = (() => { try { return new URL(redirectUri).hostname; } catch { return redirectUri; } })();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to Axlion</title>
<style>body{font-family:system-ui,sans-serif;background:#f7f7f5;color:#1c1c1e;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;border:1px solid #e5e5e0;border-radius:20px;padding:32px;max-width:380px;width:calc(100% - 48px);box-shadow:0 8px 32px rgba(0,0,0,.06)}
h1{font-size:22px;margin:0 0 8px}p{color:#555;line-height:1.5;font-size:15px}
input[type=password]{width:100%;box-sizing:border-box;padding:12px 14px;border:1px solid #d8d8d2;border-radius:12px;font-size:16px;margin:12px 0}
button{width:100%;padding:13px;border:0;border-radius:12px;background:#1c1c1e;color:#fff;font-size:16px;cursor:pointer}
.err{background:#fdf0ef;color:#9c2b1f;border-radius:12px;padding:10px 14px;font-size:14px}</style></head>
<body><main><h1>Connect ${esc(clientName)} to Axlion</h1>
<p>Enter your Axlion security code to allow <b>${esc(host)}</b> to use Axlion MCP tools (chat, Grolo, Animatus, MiniCAD, Arkons, browse). The code stays on this page — the client only receives a scoped, expiring token.</p>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<form method="post" action="/oauth/authorize">${hidden}
<label for="code">Axlion security code</label>
<input id="code" name="access_code" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Allow access</button></form></main></body></html>`;
}

export function createOAuthHandler(deps = {}) {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetch ?? fetch;

  return async function oauthHandler(event) {
    const method = event.httpMethod || 'GET';
    if (method === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
    const origin = requestOrigin(event, env);
    const resource = `${origin}/api/mcp`;
    const query = event.queryStringParameters ?? {};
    const path = String(event.path || '');
    const route =
      query.oauth_route ||
      (path.includes('oauth-protected-resource') ? 'protected-resource'
        : path.includes('oauth-authorization-server') ? 'authorization-server'
        : path.endsWith('/oauth/authorize') ? 'authorize'
        : path.endsWith('/oauth/token') ? 'token'
        : path.endsWith('/oauth/register') ? 'register'
        : '');
    const accessCode = env.AXLION_ACCESS_CODE;

    if (route === 'protected-resource' && method === 'GET') {
      return json(200, {
        resource,
        authorization_servers: [origin],
        scopes_supported: [OAUTH_SCOPE],
        bearer_methods_supported: ['header'],
        resource_name: 'Axlion MCP',
      }, { 'cache-control': 'public, max-age=3600' });
    }
    if (route === 'authorization-server' && method === 'GET') {
      return json(200, {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
        scopes_supported: [OAUTH_SCOPE],
      }, { 'cache-control': 'public, max-age=3600' });
    }

    if (!accessCode) return oauthError(503, 'temporarily_unavailable', SECURITY_CODE_NOT_SET_MESSAGE);
    if ((event.body ?? '').length > MAX_BODY) return oauthError(413, 'invalid_request', 'Request body too large.');

    if (route === 'register') {
      if (method !== 'POST') return oauthError(405, 'invalid_request', 'POST only.');
      let body;
      try { body = JSON.parse(event.body || '{}'); } catch { return oauthError(400, 'invalid_client_metadata', 'Body must be JSON.'); }
      const uris = (Array.isArray(body.redirect_uris) ? body.redirect_uris : [])
        .map(validRedirectUri).filter(Boolean);
      if (!uris.length || uris.length !== (body.redirect_uris ?? []).length) {
        return oauthError(400, 'invalid_redirect_uri', 'redirect_uris must be https URLs (http only for localhost), no fragments.');
      }
      const clientName = String(body.client_name || 'MCP client').slice(0, 80);
      const clientId = await sign(accessCode, {
        typ: 'client', redirect_uris: uris, client_name: clientName, iat: nowS(),
      });
      return json(201, {
        client_id: clientId,
        client_id_issued_at: nowS(),
        client_name: clientName,
        redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: OAUTH_SCOPE,
      });
    }

    if (route === 'authorize') {
      const params = method === 'POST'
        ? Object.fromEntries(new URLSearchParams(event.body || ''))
        : { ...query };
      delete params.oauth_route;
      const {
        response_type, client_id, redirect_uri, code_challenge,
        code_challenge_method, state, scope, resource: reqResource,
      } = params;
      const client = client_id ? await resolveClient(client_id, accessCode, fetchImpl) : null;
      const redirectOk = client && redirect_uri && client.redirectUris.includes(redirect_uri);
      // Never redirect to an unvalidated URI (open-redirect / code theft).
      if (!client || !redirectOk) {
        return {
          statusCode: 400,
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
          body: authorizePage({
            params: {}, clientName: 'this client', redirectUri: redirect_uri || '',
            error: 'Unknown client or redirect_uri does not match the registered client. Register first (dynamic client registration) or use a Client ID Metadata Document.',
          }).replace(/<form[\s\S]*<\/form>/, ''),
        };
      }
      const fail = (error, description) => {
        const url = new URL(redirect_uri);
        url.searchParams.set('error', error);
        url.searchParams.set('error_description', description);
        if (state) url.searchParams.set('state', state);
        url.searchParams.set('iss', origin);
        return { statusCode: 302, headers: { location: url.toString(), 'cache-control': 'no-store' }, body: '' };
      };
      if (response_type !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported.');
      if (!code_challenge || (code_challenge_method || 'S256') !== 'S256') {
        return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
      }
      if (reqResource && reqResource !== resource && reqResource !== origin) {
        return fail('invalid_target', `resource must be ${resource}.`);
      }
      if (scope && !scope.split(/\s+/).every((s) => s === OAUTH_SCOPE)) {
        return fail('invalid_scope', `Only scope "${OAUTH_SCOPE}" is supported.`);
      }
      const page = (error, statusCode = 200) => ({
        statusCode,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        body: authorizePage({ params, clientName: client.name, redirectUri: redirect_uri, error }),
      });
      if (method === 'GET') return page('');
      if (method !== 'POST') return oauthError(405, 'invalid_request', 'GET or POST only.');
      if (!(await codesEqual(params.access_code || '', accessCode))) {
        return page('Wrong security code. Try again.', 401);
      }
      const code = await sign(accessCode, {
        typ: 'code', client_id, redirect_uri, code_challenge,
        scope: OAUTH_SCOPE, aud: resource, iat: nowS(), exp: nowS() + CODE_TTL_S, jti: jti(),
      });
      const url = new URL(redirect_uri);
      url.searchParams.set('code', code);
      if (state) url.searchParams.set('state', state);
      url.searchParams.set('iss', origin);
      return { statusCode: 302, headers: { location: url.toString(), 'cache-control': 'no-store' }, body: '' };
    }

    if (route === 'token') {
      if (method !== 'POST') return oauthError(405, 'invalid_request', 'POST only.');
      const headers = {};
      for (const [k, v] of Object.entries(event.headers ?? {})) headers[k.toLowerCase()] = v;
      let params;
      if ((headers['content-type'] || '').includes('application/json')) {
        try { params = JSON.parse(event.body || '{}'); } catch { return oauthError(400, 'invalid_request', 'Body must be JSON or form-encoded.'); }
      } else {
        params = Object.fromEntries(new URLSearchParams(event.body || ''));
      }
      const issue = async (clientId, aud) => json(200, {
        access_token: await sign(accessCode, {
          typ: 'access', client_id: clientId, scope: OAUTH_SCOPE, aud,
          iat: nowS(), exp: nowS() + ACCESS_TTL_S, jti: jti(),
        }),
        token_type: 'Bearer',
        expires_in: ACCESS_TTL_S,
        scope: OAUTH_SCOPE,
        refresh_token: await sign(accessCode, {
          typ: 'refresh', client_id: clientId, scope: OAUTH_SCOPE, aud,
          iat: nowS(), exp: nowS() + REFRESH_TTL_S, jti: jti(),
        }),
      }, { pragma: 'no-cache' });

      if (params.grant_type === 'authorization_code') {
        const payload = await verify(accessCode, params.code, 'code');
        if (!payload) return oauthError(400, 'invalid_grant', 'Authorization code is invalid or expired.');
        if (params.client_id && params.client_id !== payload.client_id) {
          return oauthError(400, 'invalid_grant', 'client_id does not match the authorization code.');
        }
        if (params.redirect_uri !== payload.redirect_uri) {
          return oauthError(400, 'invalid_grant', 'redirect_uri does not match the authorization code.');
        }
        if (params.resource && params.resource !== payload.aud && params.resource !== origin) {
          return oauthError(400, 'invalid_target', `resource must be ${payload.aud}.`);
        }
        if (!params.code_verifier) return oauthError(400, 'invalid_request', 'code_verifier is required (PKCE).');
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(params.code_verifier));
        if (!(await codesEqual(b64u(new Uint8Array(digest)), payload.code_challenge))) {
          return oauthError(400, 'invalid_grant', 'PKCE code_verifier does not match code_challenge.');
        }
        return issue(payload.client_id, payload.aud);
      }
      if (params.grant_type === 'refresh_token') {
        const payload = await verify(accessCode, params.refresh_token, 'refresh');
        if (!payload) return oauthError(400, 'invalid_grant', 'Refresh token is invalid or expired.');
        if (params.client_id && params.client_id !== payload.client_id) {
          return oauthError(400, 'invalid_grant', 'client_id does not match the refresh token.');
        }
        return issue(payload.client_id, payload.aud);
      }
      return oauthError(400, 'unsupported_grant_type', 'Use authorization_code (with PKCE) or refresh_token.');
    }

    return oauthError(404, 'invalid_request', 'Unknown OAuth route.');
  };
}

export const handler = createOAuthHandler();
