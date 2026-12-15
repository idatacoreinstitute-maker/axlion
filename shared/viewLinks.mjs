// Visible Axlion view links for MCP tool results (Afraz 2026-12-15:
// "expose a visible link so when Claude or whatever is done with
// MiniCAD or something I can see it directly").
//
// Every MCP tool that creates work returns viewUrl/openUrl:
//   https://axlion.vercel.app/?app=<app>&s=<base64url JSON payload>
// The payload carries the created spec/state so the app opens showing
// that exact result. The access-code gate still applies on load —
// the link contains NO security code and no secrets: sensitive keys
// are dropped, sensitive URL query params are scrubbed, and exact
// forbidden values (the server passes its access code) are removed.
// Size-capped: an oversized spec degrades to an app link flagged
// truncated instead of a multi-megabyte URL; the full spec still
// rides in the MCP structuredContent.

export const AXLION_PUBLIC_BASE_URL = 'https://axlion.vercel.app';
export const VIEW_LINK_PARAM = 's';
export const MAX_VIEW_URL_CHARS = 14_000;
export const VIEW_LINK_GATE_NOTE =
  'Open in Axlion (security code gate still applies; no code or secret is in the link).';

const SENSITIVE_KEY_RE =
  /^(code|access_?code|security_?code|secret|token|password|passwd|api_?key|authorization|auth|cookie|session|credential|private_?key)$/i;
const SENSITIVE_QUERY_RE =
  /([?&](?:code|access_code|security_code|secret|token|password|api_key|apikey|auth|key|sig|signature)=)[^&#\s"']*/gi;

const round2 = (n) => Math.round(n * 100) / 100;

/** Deep-copy a payload dropping secrets/ids/timestamps, rounding
 * numbers, and scrubbing sensitive query params + forbidden values. */
export function sanitizeViewPayload(value, forbidden = []) {
  const secrets = (Array.isArray(forbidden) ? forbidden : [forbidden])
    .filter((s) => typeof s === 'string' && s.length >= 4);
  const walk = (v, depth) => {
    if (depth > 12) return null;
    if (typeof v === 'string') {
      let out = v.replace(SENSITIVE_QUERY_RE, '$1[redacted]');
      for (const secret of secrets) out = out.split(secret).join('[redacted]');
      return out;
    }
    if (typeof v === 'number') return Number.isFinite(v) ? round2(v) : 0;
    if (typeof v === 'boolean' || v === null) return v;
    if (Array.isArray(v)) return v.slice(0, 500).map((item) => walk(item, depth + 1));
    if (v && typeof v === 'object') {
      const out = {};
      for (const [key, item] of Object.entries(v)) {
        if (SENSITIVE_KEY_RE.test(key)) continue;
        if (key === 'id' || key === 'ownerId' || key === 'createdAt' || key === 'updatedAt') continue;
        if (item === null && key === 'image') continue;
        out[key] = walk(item, depth + 1);
      }
      return out;
    }
    return null;
  };
  return walk(value, 0);
}

function utf8ToBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(encoded) {
  const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function encodeViewPayload(payload, forbidden = []) {
  return utf8ToBase64Url(JSON.stringify(sanitizeViewPayload(payload, forbidden)));
}

/** Decode an `s` param. Returns the payload object or null (never
 * throws on hostile/garbage links). */
export function decodeViewPayload(encoded) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > MAX_VIEW_URL_CHARS) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  try {
    const parsed = JSON.parse(base64UrlToUtf8(encoded));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.v !== 1 || typeof parsed.k !== 'string') return null;
    return sanitizeViewPayload(parsed);
  } catch {
    return null;
  }
}

function safeBaseUrl(baseUrl) {
  try {
    const url = new URL(baseUrl || AXLION_PUBLIC_BASE_URL);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
      return AXLION_PUBLIC_BASE_URL;
    }
    return url.origin;
  } catch {
    return AXLION_PUBLIC_BASE_URL;
  }
}

/**
 * Build { viewUrl, openUrl, viewUrlTruncated } for an app + payload.
 * `app` is the ?app= deep-link name (null = plain COMMS URL).
 * Oversized payloads fall back to a small truncated marker payload
 * (title/name kept) so the link still opens the right app honestly.
 */
export function buildViewLink(app, payload, { baseUrl, forbidden = [], maxChars = MAX_VIEW_URL_CHARS } = {}) {
  const base = safeBaseUrl(baseUrl);
  const appParam = app ? `?app=${encodeURIComponent(app)}` : '';
  const make = (p) => `${base}/${appParam}${appParam ? '&' : '?'}${VIEW_LINK_PARAM}=${encodeViewPayload(p, forbidden)}`;
  let viewUrl = make(payload);
  let truncated = false;
  if (viewUrl.length > maxChars) {
    truncated = true;
    const label =
      payload?.spec?.name || payload?.spec?.title || payload?.title || payload?.name || '';
    viewUrl = make({
      v: 1,
      k: payload?.k ?? app ?? 'axlion',
      truncated: true,
      ...(label ? { title: String(label).slice(0, 120) } : {}),
      note: 'Result was too large to carry in a link; the full spec is in the MCP result. This link opens the app.',
    });
    if (viewUrl.length > maxChars) viewUrl = `${base}/${appParam}`;
  }
  return { viewUrl, openUrl: viewUrl, viewUrlTruncated: truncated };
}
