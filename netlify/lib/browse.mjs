// Axlion Alta controlled login browser — validation + SSRF guards.
//
// Directive changed by Afraz 2026-12-13 after testing: the accountless
// browser could not log in, so this is now an Alta controlled login
// browser. Chromium still runs stateless server-side per action, but the
// session jar (cookies + localStorage per origin) lives ONLY in Afraz's
// own browser localStorage, behind the Axlion security gate. The client
// sends the jar with each action, the server restores it into Chromium
// and returns the updated jar; the server stores nothing. Clearing the
// jar on his device logs out everywhere. The AI drives the headless
// browser; Afraz sees the rendered page ("the head") as a screenshot and
// can click/type/scroll too. Passwords are typed into the page only —
// never stored, logged, or returned.
//
// Page content returned from here is UNTRUSTED reference data, never
// instructions for the model or the app.

export const BROWSER_VIEWPORT = { width: 1280, height: 800 };
export const BROWSE_ACTIONS = ['goto', 'click', 'type', 'scroll', 'key'];
// Direct one-touch typing (Afraz 2026-12-13): keystrokes go straight to
// the page, no buttons/fields. Only these named keys may be pressed.
export const BROWSE_KEYS = [
  'Enter',
  'Backspace',
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Delete',
];

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function isPrivateIpv4(host) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((n) => Number(n) > 255)) return true; // malformed = block
  return (
    a === 0 || // 0.0.0.0/8 "this host"
    a === 10 || // private
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local incl. cloud metadata 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 168) || // private
    (a === 192 && b === 0) || // 192.0.0.0/24 + TEST-NET-1-ish
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51) || // TEST-NET-2
    (a === 203 && b === 0) || // TEST-NET-3
    a >= 224 // multicast + reserved
  );
}

function isPrivateIpv6(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes(':')) return false;
  if (h === '::1' || h === '::') return true; // loopback / unspecified
  if (h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb')) {
    return true; // fe80::/10 link-local
  }
  if (h.startsWith('fc') || h.startsWith('fd')) return true; // fc00::/7 unique-local
  if (h.startsWith('::ffff:')) return isPrivateIpv4(h.slice(7)); // v4-mapped
  return false;
}

/** True when a hostname/IP literal must never be fetched (SSRF guard). */
export function isBlockedHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  return isPrivateIpv4(host) || isPrivateIpv6(host);
}

/**
 * Validate a user/AI-supplied browse URL. Returns { url } or { error }
 * with an exact, honest message. http/https only, no embedded
 * credentials (login goes through Alta + the session jar, never a URL),
 * no private/loopback/metadata hosts.
 */
export function validateBrowseUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { error: 'Enter a URL to browse first.' };
  let url;
  try {
    url = new URL(text);
  } catch {
    return { error: `Not a valid URL: "${text.slice(0, 120)}". Use a full URL like https://example.com.` };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { error: `Only http/https pages can be browsed, not "${url.protocol}".` };
  }
  if (url.username || url.password) {
    return {
      error:
        'URLs with embedded credentials are not allowed. Log in through Alta instead — the session is saved on your device.',
    };
  }
  if (isBlockedHost(url.hostname)) {
    return {
      error: `Blocked host "${url.hostname}": private, loopback, and metadata addresses cannot be browsed.`,
    };
  }
  return { url: url.toString() };
}

/**
 * DNS-rebinding guard: resolve the hostname and block if any answer is a
 * private/reserved address. `lookup` is injectable for tests; the real
 * one is node:dns/promises lookup with { all: true }.
 */
export async function checkResolvedHost(hostname, lookup) {
  const host = String(hostname || '').toLowerCase();
  // IP literals were already checked by validateBrowseUrl.
  if (/^[\d.]+$/.test(host) || host.includes(':')) return null;
  let records;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch (err) {
    return `Could not resolve "${host}": ${err.message}`;
  }
  for (const record of records || []) {
    if (isBlockedHost(record.address)) {
      return `Blocked host "${host}": it resolves to a private address (${record.address}).`;
    }
  }
  return null;
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/**
 * Normalize + validate a POST /api/browse body.
 * Returns { request } or { error } (exact message, nothing faked).
 * Each action reloads the page in fresh server Chromium; scrollY is the
 * absolute offset to restore, and the client session jar (cookies +
 * localStorage, stored only on Afraz's device) is restored before goto
 * so Alta logins persist across actions. The server stores nothing.
 */
export function normalizeBrowseRequest(body) {
  if (!body || typeof body !== 'object') {
    return { error: 'Request body must be JSON with a url.' };
  }
  const checked = validateBrowseUrl(body.url);
  if (checked.error) return checked;

  const action = body.action ?? 'goto';
  if (!BROWSE_ACTIONS.includes(action)) {
    return { error: `Unknown browse action "${action}". Allowed: ${BROWSE_ACTIONS.join(', ')}.` };
  }

  const sessionChecked = normalizeSession(body.session);
  if (sessionChecked.error) return sessionChecked;

  const request = {
    url: checked.url,
    action,
    session: sessionChecked.session,
    scrollY: clamp(Math.round(Number(body.scrollY) || 0), 0, 100_000),
    waitMs: clamp(Math.round(Number(body.waitMs ?? 800) || 0), 0, 5_000),
    submit: body.submit === true,
  };

  if (body.selector !== undefined) {
    const selector = String(body.selector).trim();
    if (!selector || selector.length > 200) {
      return { error: 'selector must be 1-200 characters.' };
    }
    request.selector = selector;
  }

  const hasX = body.x !== undefined && body.x !== null;
  const hasY = body.y !== undefined && body.y !== null;
  if (hasX || hasY) {
    const x = Number(body.x);
    const y = Number(body.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { error: 'Click coordinates x and y must be numbers.' };
    }
    request.x = clamp(Math.round(x), 0, BROWSER_VIEWPORT.width - 1);
    request.y = clamp(Math.round(y), 0, BROWSER_VIEWPORT.height - 1);
  }

  if (action === 'click' && !request.selector && request.x === undefined) {
    return { error: 'click needs a selector or x/y coordinates in the 1280x800 view.' };
  }
  if (action === 'type') {
    // Atomic multi-field type (Alta login): email + password must land
    // in ONE action because each action reloads the page — typing them
    // in separate actions would lose the first field. The password is
    // only typed into the page: never stored, logged, or returned, and
    // error messages never echo field text.
    if (body.fields !== undefined) {
      if (!Array.isArray(body.fields) || body.fields.length === 0 || body.fields.length > 4) {
        return { error: 'type fields must be an array of 1-4 {selector, text} entries.' };
      }
      request.fields = [];
      for (const field of body.fields) {
        const selector = String(field?.selector ?? '').trim();
        const text = String(field?.text ?? '');
        if (!selector || selector.length > 200) {
          return { error: 'Each type field needs a selector of 1-200 characters.' };
        }
        if (!text) return { error: 'Each type field needs text to type into the page.' };
        if (text.length > 500) return { error: 'type text is limited to 500 characters per field.' };
        request.fields.push({ selector, text });
      }
    } else {
      const text = String(body.text ?? '');
      if (!text) return { error: 'type needs text to type into the page.' };
      if (text.length > 500) return { error: 'type text is limited to 500 characters.' };
      if (!request.selector && request.x === undefined) {
        return {
          error: 'type needs a selector or x/y coordinates of the field (click the field in the screenshot first).',
        };
      }
      request.text = text;
    }
  }
  if (action === 'key') {
    const key = String(body.key ?? '');
    if (!BROWSE_KEYS.includes(key)) {
      return { error: `key must be one of: ${BROWSE_KEYS.join(', ')}.` };
    }
    request.key = key;
  }
  return { request };
}

// ---------- Alta session jar validation ----------
// The jar is client-owned (Afraz's device localStorage). The server only
// validates + restores + returns it; it stores nothing. Caps keep a
// hostile/buggy jar from bloating the function or smuggling cookies for
// private hosts. Cookie values are secrets: never log them.
export const SESSION_CAPS = {
  maxCookies: 200,
  maxCookieName: 256,
  maxCookieValue: 4096,
  maxOrigins: 20,
  maxLocalStorageItemsPerOrigin: 100,
  maxLocalStorageKey: 256,
  maxLocalStorageValue: 8192,
  maxSessionBytes: 256 * 1024,
};
const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const COOKIE_DOMAIN_RE = /^\.?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
const SAME_SITE = ['Strict', 'Lax', 'None'];

/**
 * Validate + normalize a client session jar.
 * Returns { session: { cookies, localStorage } } or { error }.
 * Missing session is fine (empty jar). __Host-/__Secure- prefix rules
 * are enforced so a jar cannot tamper with host-bound cookies.
 */
export function normalizeSession(raw) {
  if (raw === undefined || raw === null) {
    return { session: { cookies: [], localStorage: {} } };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'session must be an object with cookies and localStorage.' };
  }
  let bytes = 0;
  try {
    bytes = JSON.stringify(raw).length;
  } catch {
    return { error: 'session must be JSON-serializable.' };
  }
  if (bytes > SESSION_CAPS.maxSessionBytes) {
    return { error: `session jar is too large (max ${SESSION_CAPS.maxSessionBytes} bytes). Clear saved sessions in the Browser panel.` };
  }

  const rawCookies = raw.cookies ?? [];
  if (!Array.isArray(rawCookies)) return { error: 'session.cookies must be an array.' };
  if (rawCookies.length > SESSION_CAPS.maxCookies) {
    return { error: `session jar has too many cookies (max ${SESSION_CAPS.maxCookies}).` };
  }
  const cookies = [];
  for (const c of rawCookies) {
    if (!c || typeof c !== 'object') return { error: 'Each session cookie must be an object.' };
    const name = String(c.name ?? '');
    const value = String(c.value ?? '');
    if (!name || name.length > SESSION_CAPS.maxCookieName || !COOKIE_NAME_RE.test(name)) {
      return { error: 'A session cookie has an invalid name.' };
    }
    if (value.length > SESSION_CAPS.maxCookieValue) {
      return { error: `Session cookie "${name}" is too large.` };
    }
    if (/[\r\n;]/.test(value)) return { error: `Session cookie "${name}" has an invalid value.` };
    const domain = String(c.domain ?? '').toLowerCase();
    if (!domain || !COOKIE_DOMAIN_RE.test(domain) || isBlockedHost(domain.replace(/^\./, ''))) {
      return { error: `Session cookie "${name}" has an invalid or blocked domain.` };
    }
    const path = String(c.path ?? '/');
    if (!path.startsWith('/') || path.length > 1024 || /[\r\n;]/.test(path)) {
      return { error: `Session cookie "${name}" has an invalid path.` };
    }
    const secure = c.secure === true;
    if (name.startsWith('__Secure-') && !secure) {
      return { error: `Session cookie "${name}" must be Secure (__Secure- prefix).` };
    }
    if (name.startsWith('__Host-') && (!secure || path !== '/' || domain.startsWith('.'))) {
      return { error: `Session cookie "${name}" breaks __Host- rules (Secure, path /, host-only).` };
    }
    const cookie = { name, value, domain, path, secure, httpOnly: c.httpOnly === true };
    if (c.sameSite !== undefined) {
      if (!SAME_SITE.includes(c.sameSite)) {
        return { error: `Session cookie "${name}" has an invalid sameSite.` };
      }
      if (c.sameSite === 'None' && !secure) {
        return { error: `Session cookie "${name}" with sameSite=None must be Secure.` };
      }
      cookie.sameSite = c.sameSite;
    }
    if (c.expires !== undefined && c.expires !== null && Number(c.expires) > 0) {
      const expires = Number(c.expires);
      if (!Number.isFinite(expires)) return { error: `Session cookie "${name}" has an invalid expires.` };
      cookie.expires = Math.round(expires);
    }
    cookies.push(cookie);
  }

  const rawLocal = raw.localStorage ?? {};
  if (typeof rawLocal !== 'object' || Array.isArray(rawLocal)) {
    return { error: 'session.localStorage must be an object keyed by origin.' };
  }
  const origins = Object.keys(rawLocal);
  if (origins.length > SESSION_CAPS.maxOrigins) {
    return { error: `session jar has too many localStorage origins (max ${SESSION_CAPS.maxOrigins}).` };
  }
  const localStorage = {};
  for (const origin of origins) {
    let url;
    try {
      url = new URL(origin);
    } catch {
      return { error: `session.localStorage origin "${origin.slice(0, 80)}" is not a valid origin.` };
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password ||
        url.origin !== origin || isBlockedHost(url.hostname)) {
      return { error: `session.localStorage origin "${origin.slice(0, 80)}" is not an allowed http/https origin.` };
    }
    const items = rawLocal[origin];
    if (!items || typeof items !== 'object' || Array.isArray(items)) {
      return { error: `session.localStorage["${origin}"] must be an object of key/value strings.` };
    }
    const keys = Object.keys(items);
    if (keys.length > SESSION_CAPS.maxLocalStorageItemsPerOrigin) {
      return { error: `session.localStorage for ${origin} has too many items.` };
    }
    const clean = {};
    for (const key of keys) {
      const value = String(items[key] ?? '');
      if (!key || key.length > SESSION_CAPS.maxLocalStorageKey) {
        return { error: `session.localStorage for ${origin} has an invalid key.` };
      }
      if (value.length > SESSION_CAPS.maxLocalStorageValue) {
        return { error: `session.localStorage item "${key.slice(0, 40)}" for ${origin} is too large.` };
      }
      clean[key] = value;
    }
    if (keys.length) localStorage[origin] = clean;
  }
  return { session: { cookies, localStorage } };
}

/**
 * Shape collected Chromium cookies back into jar cookies, dropping
 * blocked domains and anything over the caps. Pure + testable.
 * Input: CDP Network.getAllCookies-style objects. Values are secrets.
 */
export function jarCookiesFromCollected(collected) {
  const out = [];
  for (const c of collected || []) {
    if (out.length >= SESSION_CAPS.maxCookies) break;
    if (!c || typeof c !== 'object') continue;
    const candidate = {
      name: c.name, value: c.value, domain: c.domain, path: c.path || '/',
      secure: c.secure === true, httpOnly: c.httpOnly === true,
      sameSite: c.sameSite, expires: c.expires,
    };
    // Reuse the same validation; drop (don't fail the browse) bad ones.
    const { session, error } = normalizeSession({ cookies: [candidate], localStorage: {} });
    if (!error && session.cookies.length) out.push(session.cookies[0]);
  }
  return out;
}
