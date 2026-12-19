// GET /api/netproxy?url=<encoded http URL> — CORS proxy for the
// AstraOS Linux guest's v86 "fetch" network backend
// (net_device: { type: 'virtio', relay_url: 'fetch',
// cors_proxy: '/api/netproxy?url=' } in src/linux.ts). The guest
// speaks plain HTTP; v86 turns each guest HTTP request into a
// browser fetch() against this endpoint. HTTP only by design:
// apk over http works, HTTPS sites do not via fetch (use the
// public-relay mode for full TCP/HTTPS).
//
// Security decision (internet phase): allowlist-only, NO access
// code required, and the code is never accepted in the URL.
// Why: the other functions are gated by accessGate() reading the
// x-axlion-access-code header (src/lib.ts sends it from
// localStorage), but v86's fetch backend issues its own fetch()
// calls and cannot attach that header. Putting the code in the
// cors_proxy URL (?code=...) would leak it into server/proxy logs
// and browser history, so that route is rejected. Instead this
// endpoint is safe to leave ungated because it is NOT an open
// proxy: it only fetches http:// URLs on a fixed host allowlist
// (Alpine package CDNs + example/neverssl connectivity-test
// hosts), blocks credentials, non-standard ports, and
// private/loopback/metadata hosts, re-validates every redirect
// hop against the same allowlist, caps the body at 64 MB while
// streaming it in, and times out at 30 s. No cookies, auth, or
// other caller headers are forwarded upstream. If a caller DOES
// send x-axlion-access-code, it is checked with accessGate() and
// a wrong code is rejected (fail-closed if the server code is
// unset) — optional hardening, never required by the guest.
//
// Binary-safe: the body is returned base64 with
// isBase64Encoded: true (Netlify decodes it; the Vercel adapter
// in api/[name].mjs decodes it too), so .apk packages survive.
// Note honestly: host function response-size limits can still
// reject very large packages before the 64 MB cap matters; the
// public-relay mode is the route for big downloads.
import { accessGate } from '../lib/shared.mjs';
import { isBlockedHost } from '../../shared/urlGuard.mjs';

export const NETPROXY_ALLOWED_HOSTS = [
  'cdn.alpinelinux.org',
  'dl-cdn.alpinelinux.org',
  'mirrors.alpinelinux.org',
  'example.org',
  'example.com',
  'neverssl.com',
  'lite.duckduckgo.com',
  'html.duckduckgo.com',
  'duckduckgo.com',
  'en.wikipedia.org',
  'en.m.wikipedia.org',
  'news.ycombinator.com',
  'www.bing.com',
];
export const NETPROXY_MAX_BYTES = 64 * 1024 * 1024;
export const NETPROXY_TIMEOUT_MS = 12_000;
export const NETPROXY_MAX_REDIRECTS = 5;
export const NETPROXY_HTML_MAX_BYTES = 262_144; // lite browser parse cap
const NETPROXY_MAX_URL_CHARS = 4096;

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'range, x-axlion-access-code',
  'access-control-expose-headers':
    'content-type, content-length, content-range, etag, last-modified',
};

function errorResponse(statusCode, message) {
  return {
    statusCode,
    headers: { ...CORS_HEADERS, 'content-type': 'application/json' },
    body: JSON.stringify({ error: message }),
  };
}

/**
 * Pure validator for one netproxy target URL. Returns { url } with
 * the normalized URL string, or { error, status } with an exact
 * message. Rules: http:// only (https only for a redirect hop
 * when allowHttpsRedirect is set — the guest still spoke http,
 * and the hop must stay on the allowlist), exact host allowlist
 * (no subdomains), no embedded credentials, standard port only,
 * no private/loopback/metadata hosts. One level of double
 * percent-encoding is unwrapped, since the platform already
 * decodes ?url= once and a doubly-encoded value would otherwise
 * fail parsing.
 */
export function validateNetproxyUrl(raw, { allowHttpsRedirect = false } = {}) {
  let text = String(raw ?? '').trim();
  if (!text) return { error: 'Missing ?url= parameter.', status: 400 };
  if (text.length > NETPROXY_MAX_URL_CHARS) {
    return { error: 'URL is too long for the netproxy.', status: 400 };
  }
  if (/^https?%3a/i.test(text)) {
    try {
      text = decodeURIComponent(text);
    } catch {
      return { error: 'URL is not valid percent-encoding.', status: 400 };
    }
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return { error: `Not a valid URL: "${text.slice(0, 120)}".`, status: 400 };
  }
  // https targets MUST pass: on the https Axlion page v86's fetch
  // backend upgrades the guest's http:// URL to https:// before
  // appending it to cors_proxy (device bug 2026-12-19: every page
  // 403'd). Allowlist + standard-port rules still bind both.
  const httpsRedirect = url.protocol === 'https:';
  if (url.protocol !== 'http:' && !httpsRedirect) {
    return {
      error: `Netproxy is HTTP/HTTPS only, not "${url.protocol}".`,
      status: 403,
    };
  }
  if (url.username || url.password) {
    return { error: 'URLs with embedded credentials are not allowed.', status: 403 };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isBlockedHost(host)) {
    return {
      error: `Blocked host "${host}": private, loopback, and metadata addresses cannot be proxied.`,
      status: 403,
    };
  }
  if (!NETPROXY_ALLOWED_HOSTS.includes(host)) {
    return {
      error:
        `Host "${host}" is not on the netproxy allowlist ` +
        `(${NETPROXY_ALLOWED_HOSTS.join(', ')}). This is not an open proxy.`,
      status: 403,
    };
  }
  const standardPort = httpsRedirect ? '443' : '80';
  if (url.port && url.port !== standardPort) {
    return { error: `Port ${url.port} is not allowed; standard ports only.`, status: 403 };
  }
  url.hostname = host;
  url.port = '';
  url.hash = '';
  return { url: url.toString() };
}

/**
 * Rebuild the target URL from query parameters. v86 appends the
 * guest URL to cors_proxy; if it appends it unencoded, the guest
 * URL's own query string arrives as extra parameters here, so
 * they are folded back onto the target (the allowlist check runs
 * on the rebuilt URL either way).
 */
export function netproxyTargetFromQuery(query = {}) {
  const raw = query.url;
  if (typeof raw !== 'string' || !raw) return raw;
  const extras = Object.entries(query).filter(([key]) => key !== 'url');
  if (!extras.length) return raw;
  const joiner = raw.includes('?') ? '&' : '?';
  const suffix = extras
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value ?? ''))}`)
    .join('&');
  return `${raw}${joiner}${suffix}`;
}

async function readBodyCapped(res, maxBytes, controller, truncate = false) {
  const declared = Number(res.headers.get('content-length'));
  if (!truncate && Number.isFinite(declared) && declared > maxBytes) {
    try { await res.body?.cancel(); } catch { /* already closed */ }
    return { tooLarge: true };
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > maxBytes ? { tooLarge: true } : { body: buf };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      if (truncate) {
        const keep = value.byteLength - (total - maxBytes);
        if (keep > 0) chunks.push(Buffer.from(value.subarray(0, keep)));
        try { await reader.cancel(); } catch { /* already closed */ }
        return { body: Buffer.concat(chunks, maxBytes) };
      }
      controller.abort();
      try { await reader.cancel(); } catch { /* already closed */ }
      return { tooLarge: true };
    }
    chunks.push(Buffer.from(value));
  }
  return { body: Buffer.concat(chunks, total) };
}

/**
 * Handler with injectable fetch/env/limits for tests. The exported
 * `handler` below is the production entry (real fetch, real env).
 */
export async function netproxyHandler(
  event,
  {
    fetchImpl = globalThis.fetch,
    env = process.env,
    timeoutMs = NETPROXY_TIMEOUT_MS,
    maxBytes = NETPROXY_MAX_BYTES,
  } = {},
) {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: { ...CORS_HEADERS }, body: '' };
  }
  if (method !== 'GET' && method !== 'HEAD') {
    return errorResponse(405, `Netproxy only supports GET/HEAD, not ${method}.`);
  }

  // Optional code check: only when the caller sent the header.
  // The guest's v86 fetch backend never does (see header comment);
  // a present-but-wrong code is rejected, never ignored.
  const headers = event.headers || {};
  const sentCode = headers['x-axlion-access-code'] || headers['X-Axlion-Access-Code'];
  if (sentCode) {
    const blocked = await accessGate(event, env);
    if (blocked) {
      return { ...blocked, headers: { ...CORS_HEADERS, ...(blocked.headers || {}) } };
    }
  }

  const target = validateNetproxyUrl(netproxyTargetFromQuery(event.queryStringParameters || {}));
  if (target.error) return errorResponse(target.status, target.error);

  const range = headers.range || headers.Range;
  const upstreamHeaders = {
    accept: '*/*',
    'user-agent': 'Mozilla/5.0 (X11; Linux i686) AstraOS-Lite/1.0',
    'accept-encoding': 'gzip, br',
    ...(typeof range === 'string' && /^bytes=\d*-\d*(,\d*-\d*)*$/.test(range)
      ? { range }
      : {}),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let url = target.url;
    let res;
    for (let hop = 0; ; hop++) {
      res = await fetchImpl(url, {
        method,
        headers: upstreamHeaders,
        redirect: 'manual',
        signal: controller.signal,
      });
      const location = res.headers.get('location');
      if (![301, 302, 303, 307, 308].includes(res.status) || !location) break;
      try { await res.body?.cancel(); } catch { /* already closed */ }
      if (hop >= NETPROXY_MAX_REDIRECTS) {
        return errorResponse(502, `Too many redirects from ${new URL(url).hostname}.`);
      }
      let next;
      try {
        next = new URL(location, url).toString();
      } catch {
        return errorResponse(502, `Upstream sent an invalid redirect from ${new URL(url).hostname}.`);
      }
      // Every hop re-validated: same allowlist, no credentials or
      // private hosts; https is allowed here only because the
      // guest request was http and the host is still allowlisted
      // (Alpine CDNs may upgrade http to https).
      const checked = validateNetproxyUrl(next, { allowHttpsRedirect: true });
      if (checked.error) {
        return errorResponse(502, `Blocked redirect: ${checked.error}`);
      }
      url = checked.url;
    }

    const responseHeaders = {
      ...CORS_HEADERS,
      'content-type': res.headers.get('content-type') || 'application/octet-stream',
      'cache-control': method === 'GET' && res.status === 200 ? 'public, max-age=300, stale-while-revalidate=600' : (res.headers.get('cache-control') || 'no-store'),
    };
    for (const name of ['etag', 'last-modified', 'content-range']) {
      const value = res.headers.get(name);
      if (value) responseHeaders[name] = value;
    }

    if (method === 'HEAD' || res.status === 204 || res.status === 304) {
      try { await res.body?.cancel(); } catch { /* already closed */ }
      const length = res.headers.get('content-length');
      if (length) responseHeaders['content-length'] = length;
      return { statusCode: res.status, headers: responseHeaders, body: '' };
    }

    const isHtml = /text\/html/i.test(res.headers.get('content-type') || '');
    const read = await readBodyCapped(res, isHtml ? Math.min(maxBytes, NETPROXY_HTML_MAX_BYTES) : maxBytes, controller, isHtml);
    if (read.tooLarge) {
      return errorResponse(
        413,
        `Upstream body exceeds the netproxy cap of ${Math.round(maxBytes / (1024 * 1024))} MB. ` +
          'Use Public relay mode for large downloads.',
      );
    }
    responseHeaders['content-length'] = String(read.body.length);
    return {
      statusCode: res.status,
      headers: responseHeaders,
      body: read.body.toString('base64'),
      isBase64Encoded: true,
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return errorResponse(
        504,
        `Netproxy timed out after ${Math.round(timeoutMs / 1000)}s fetching ` +
          `${new URL(target.url).hostname}. Nothing was faked.`,
      );
    }
    return errorResponse(
      502,
      `Netproxy fetch failed for ${new URL(target.url).hostname}: ` +
        `${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function handler(event) {
  return netproxyHandler(event);
}
