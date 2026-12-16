// quota.txt writer (pure logic): Axlion fetches gated
// GET /api/quota?format=text after unlock and drops the result on
// the virtual SSD as quota.txt. In tiny-os the SSD mounts at
// /root, so the Quota app reads it as /root/quota.txt; in the
// Alpine guest it lands at ~/ssd/quota.txt and LinuxApp copies it
// to /root/quota.txt too. The guest never holds the access code.

export const QUOTA_SSD_PATH = 'quota.txt';
export const QUOTA_GUEST_PATH = '/root/quota.txt';
export const QUOTA_MAX_BYTES = 16 * 1024;
export const QUOTA_REFRESH_MS = 60_000;
export const QUOTA_COPY_COMMAND =
  "cp '/home/axlion/ssd/quota.txt' /root/quota.txt 2>/dev/null";

/** Fetch init for the gated text endpoint. Code in header only,
 * never in the URL (URLs get logged/shared). */
export function quotaFetchInit(code) {
  return {
    method: 'GET',
    headers: code ? { 'x-axlion-access-code': code } : {},
  };
}

export function shouldRefreshQuota(lastOkAt, now = Date.now()) {
  return !lastOkAt || now - lastOkAt >= QUOTA_REFRESH_MS;
}

/** Accept only real Label|used|total|unit|note lines. An error
 * page/JSON/HTML must never overwrite a good quota.txt. */
export function validateQuotaText(raw) {
  const text = String(raw ?? '');
  const bytes = new TextEncoder().encode(text).byteLength;
  if (!text.trim()) return { ok: false, error: 'empty quota text' };
  if (bytes > QUOTA_MAX_BYTES) return { ok: false, error: 'quota text too large' };
  if (/[\0-\x08\x0b-\x1f\x7f]/.test(text)) {
    return { ok: false, error: 'quota text has control characters' };
  }
  const lines = text.trim().split(/\r?\n/);
  const valid = lines.filter((l) => l.split('|').length >= 5 && l.split('|')[0].trim());
  if (!valid.length || valid.length !== lines.length) {
    return { ok: false, error: 'not Label|used|total|unit|note lines' };
  }
  return { ok: true, text: `${lines.join('\n')}\n`, bytes, lines: lines.length };
}
