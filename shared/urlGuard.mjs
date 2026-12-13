// Pure browse-URL / SSRF guard shared by the server browser
// (netlify/lib/browse.mjs) and Self-Heal Break Lab (src/selfHeal.ts).
// One implementation, tested from both sides, so the in-app break tests
// attack the real guard instead of a copy that can drift. Validation
// only — this module never fetches anything.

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
