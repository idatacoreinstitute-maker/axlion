// Axlion accountless headless browser engine — validation + SSRF guards.
//
// Accountless by design (Afraz, 2026-12-13): fresh clean Chromium profile
// on every action, no Google/account session at all, no login fields, no
// cookies stored. The AI drives the headless browser server-side; Afraz
// sees the rendered page ("the head") as a screenshot and can click/type/
// scroll too. Stateless: each action reloads the page in a new browser.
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
 * credentials (accountless engine — there is no login to use them with),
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
        'URLs with embedded credentials are not allowed. Axlion\'s browser is an accountless engine — no login, no account session.',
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
 * Stateless: scrollY is the absolute page offset to restore before the
 * action, because every action reloads the page in a fresh profile.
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

  const request = {
    url: checked.url,
    action,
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
  if (action === 'key') {
    const key = String(body.key ?? '');
    if (!BROWSE_KEYS.includes(key)) {
      return { error: `key must be one of: ${BROWSE_KEYS.join(', ')}.` };
    }
    request.key = key;
  }
  return { request };
}
