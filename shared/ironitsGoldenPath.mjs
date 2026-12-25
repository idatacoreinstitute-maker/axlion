// Ironits golden path (Afraz + Mithila's Muse spec, 2026-12-24):
// Start -> Building -> Preview -> Publish (Preparing -> Publishing ->
// Checking it's live) -> Live receipt. One status language everywhere:
// Ready / Waiting / Working / Needs your input / Needs attention / Done.
// Pure logic only: no network, no secrets. Every failure says what
// happened + your work is safe + one next action. A connection drop
// during publish checks "is it live?" before any retry, so the same
// site is never published twice by accident.

export const GOLDEN_STATUSES = [
  'Ready', 'Waiting', 'Working', 'Needs your input', 'Needs attention', 'Done',
];

export const PUBLISH_STAGES = [
  { id: 'preparing', label: 'Preparing', status: 'Working', note: 'Checking your site is real and complete before anything goes live.' },
  { id: 'publishing', label: 'Publishing', status: 'Working', note: 'Sending your site to its free pages.dev home. You can leave — we keep your place.' },
  { id: 'checking', label: "Checking it's live", status: 'Working', note: 'Opening the live link ourselves to prove your real page is there, not a placeholder.' },
  { id: 'done', label: 'Done', status: 'Done', note: 'Your site is live. The receipt below is yours to keep.' },
];

export const SITE_EXAMPLES = [
  'A one-page site for my lemonade stand with prices and a big sunny headline',
  'A portfolio page for my drawings with a gallery and an about section',
  'A fan page for my favourite game with characters, tips and a countdown',
];

/** Slug the publish route will actually use (mirrors slugifyProject in
 * shared/dextramDeploy.mjs): "Lemonade Stand" and "lemonade-stand" are
 * the same pages.dev site, so they must fingerprint the same or the
 * double-publish guard and Live/Preview label miss the match. */
export function siteSlug(name) {
  const slug = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || 'axlion-app';
}

/** Stable fingerprint of one exact publish (slug + html). Same site,
 * same fingerprint — that is what the no-double-publish guard keys on.
 * Line endings are normalized so a CRLF/LF-only change is not a fake
 * "new version"; every other byte of html still counts. */
export function publishFingerprint(name, html) {
  const text = `${siteSlug(name)}\n${String(html ?? '').replace(/\r\n?/g, '\n')}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return `fp-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}-${text.length}`;
}

/** Guard: may a publish of this fingerprint start right now?
 * Blocks (a) a second tap while the same publish is in flight and
 * (b) re-publishing the exact site that already has a live receipt.
 * Editing the site changes the fingerprint, so Make-changes still works. */
export function publishGuard({ inFlightFingerprint = '', receipts = [], fingerprint = '' } = {}) {
  if (!fingerprint) return { allowed: false, reason: 'Nothing to publish yet — your site is empty.' };
  if (inFlightFingerprint && inFlightFingerprint === fingerprint) {
    return { allowed: false, reason: 'This exact site is already publishing. Wait for its receipt — publishing twice helps nobody.' };
  }
  const same = (Array.isArray(receipts) ? receipts : []).filter(
    (r) => r && r.fingerprint === fingerprint && typeof r.url === 'string' && r.url.startsWith('https://'),
  );
  const live = same.find((r) => r.verified === true);
  if (live) {
    return { allowed: false, reason: `This exact site is already live at ${live.url}. Change something first, then publish the new version.`, receipt: live };
  }
  // An unverified receipt is NOT proof the real page is live — the
  // 2026-12-21 placeholder publish produced exactly that shape, and
  // blocking on it trapped the exact same site forever ("already
  // live" while visitors saw the placeholder). Republishing the same
  // slug replaces that deployment, so allow it and say why.
  if (same.length) {
    return { allowed: true, receipt: same[0],
      reason: `Last publish of this exact site was never verified at ${same[0].url}, so publishing again is allowed — it replaces that deployment, it does not create a second site.` };
  }
  return { allowed: true, reason: '' };
}

const CONNECTION_RE = /failed to fetch|network|connection|timed? ?out|timeout|offline|load failed|backend functions|unreachable|abort/i;
const TAKEN_RE = /already exists|taken|8000002|name.*in use/i;
// Missing keys AND rejected keys: retrying either one unchanged can
// never work, so both point at the one-time host-settings fix.
const MISSING_SECRET_RE = /missing .*?(token|account|secret)|pages: edit|(token|account|secret)[^.]*\b(not set|not configured|invalid|unauthori[sz]ed|forbidden)\b|\b(401|403)\b|unauthori[sz]ed|permission denied/i;
const RATE_LIMIT_RE = /\b429\b|too many requests|rate.?limit/i;
// Narrow on purpose: a bare /empty/ matched "empty response from
// server" mid-publish and told Afraz to regenerate a real site.
const PLACEHOLDER_RE = /placeholder|hello from axlion|no complete html|nothing to publish|site is empty|empty site|html is empty|not a generated website/i;
const NOT_PUBLISHED_RE = /nothing was published|not published|refused/i;

/** Plain-English failure copy: what happened + work is safe + ONE next
 * action. `action` tells the UI which single button to offer.
 * Honesty rule: once a publish may have reached the server
 * (publishing/checking), an unknown outcome is check-live first —
 * never a blind retry dressed up as "will not duplicate". */
export function publishFailureCopy(error, stage = 'publishing') {
  const raw = String(error?.message ?? error ?? '').trim();
  const safe = 'Your site and draft are safe — nothing was lost.';
  const copy = (status, action, what, next) =>
    ({ status, action, what, workSafe: safe, next, detail: raw });

  // Checking stage: the publish itself may already have landed.
  // Whatever failed here, the next step is proving what is live —
  // not regenerating the site and not republishing blind.
  if (stage === 'checking') {
    if (PLACEHOLDER_RE.test(raw)) {
      return copy('Needs attention', 'check-live',
        'Your site was sent, but the live link is still showing a placeholder or old page — your real page is not confirmed live yet.',
        'Wait a moment, then check if it is live again. Only publish again if it is still the placeholder.');
    }
    return copy('Needs attention', 'check-live',
      'Your site was sent, but checking the live link failed, so we do not know yet whether your real page is live.',
      'Check if it is live first — that way we never publish the same site twice.');
  }
  if (MISSING_SECRET_RE.test(raw)) {
    return copy('Needs attention', 'edit',
      'Publishing is not connected on the server yet, so nothing went live.',
      'The publish keys need pasting into the host settings once, then try again.');
  }
  if (TAKEN_RE.test(raw)) {
    return copy('Needs your input', 'edit',
      'That site name is already taken, so this name cannot go live.',
      'Pick a slightly different site name and publish again.');
  }
  if (RATE_LIMIT_RE.test(raw)) {
    return stage === 'preparing'
      ? copy('Needs attention', 'retry',
          'Publishing is rate-limited right now, so nothing was sent yet.',
          'Wait a minute, then publish again.')
      : copy('Needs attention', 'check-live',
          'Publishing hit a rate limit partway, so we do not know yet whether your site went live.',
          'Wait a minute, then check if it is live before publishing again.');
  }
  if (CONNECTION_RE.test(raw)) {
    // Preparing is local validation: nothing was sent, so check-live
    // would be theatre. Publishing: outcome genuinely unknown.
    return stage === 'preparing'
      ? copy('Needs attention', 'retry',
          'The connection dropped before anything was sent, so nothing went live.',
          'Retry publish when the connection is back.')
      : copy('Needs attention', 'check-live',
          'The connection dropped while publishing, so we do not know yet whether your site went live.',
          'Check if it is live first — that way we never publish the same site twice.');
  }
  if (PLACEHOLDER_RE.test(raw) || stage === 'preparing') {
    return copy('Needs your input', 'edit',
      raw || 'Your site is not ready to publish yet.',
      'Run Ironits to generate the real site, or paste real HTML, then publish.');
  }
  if (NOT_PUBLISHED_RE.test(raw)) {
    return copy('Needs attention', 'retry',
      'Publishing was refused before anything went live. The exact step error is kept below for debugging.',
      'Fix what the exact error names, then publish again.');
  }
  // Unknown failure mid-publish (e.g. a 500 from the deployment
  // step): the deployment may exist already. Check, don't guess.
  return copy('Needs attention', 'check-live',
    'Publishing stopped partway and we do not know yet whether your site went live. The exact step error is kept below for debugging.',
    'Check if it is live first — that way we never publish the same site twice.');
}

/** Decide recovery after a connection drop, from a live check result.
 * live+matches -> receipt, never republish. Confirmed not live ->
 * safe to retry. A check that itself failed is UNKNOWN, never
 * "not live": callers pass error/status/unknown from the probe, and
 * a missing live flag is unknown too, not a licence to republish. */
export function recoveryDecision(check = {}) {
  const c = check && typeof check === 'object' ? check : {};
  if (c.live && c.matches) {
    return { outcome: 'already-live', action: 'receipt',
      note: 'Good news — your site did go live before the connection dropped. No second publish needed.' };
  }
  if (c.placeholder) {
    return { outcome: 'placeholder-live', action: 'check-live',
      note: 'The live link is still showing the placeholder page, not your site. Wait a moment and check again — only publish again if it stays the placeholder.' };
  }
  if (c.error || c.unknown || c.status === null || typeof c.live !== 'boolean') {
    return { outcome: 'unknown', action: 'check-live',
      note: 'The live check itself did not finish, so we still do not know whether your site went live. Check again before publishing — that way we never publish the same site twice.' };
  }
  if (c.live && !c.matches) {
    return { outcome: 'live-but-different', action: 'retry',
      note: 'Something is live at that link, but it is not this version of your site — it may still be updating. Give it a moment and check again; if it stays different, publishing again will replace it with yours.' };
  }
  return { outcome: 'not-live', action: 'retry',
    note: 'Your site is not live yet, so it is safe to publish again — no duplicate will be created.' };
}

export function makeReceipt({ name, url, fingerprint, version, verified, at } = {}) {
  // A receipt is proof-shaped, so only a real https link earns one:
  // http/javascript:/data: or whitespace-padded junk returns null
  // instead of a fake-live receipt the guard would then trust.
  const cleanUrl = typeof url === 'string' ? url.trim() : '';
  if (!/^https:\/\/[^\s]+$/.test(cleanUrl)) return null;
  const cleanVersion = String(version ?? '').trim().slice(0, 20);
  return {
    name: (String(name ?? '').trim() || 'My site').slice(0, 120),
    url: cleanUrl,
    fingerprint: String(fingerprint ?? '').slice(0, 120),
    version: cleanVersion || '1',
    verified: verified === true,
    at: typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : Date.now(),
  };
}

const saneCap = (cap) => {
  const n = Number(cap);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.floor(n))) : 20;
};

/** Newest-first receipts, deduped by fingerprint+url, capped. A repeat
 * publish of a changed site is a new version; the old receipt stays
 * findable below it. Corrupt entries and a corrupt cap (NaN used to
 * slice the whole list to []) degrade safely instead of wiping proof. */
export function upsertReceipt(receipts, receipt, cap = 20) {
  const list = normalizeReceipts(receipts);
  const clean = receipt ? makeReceipt(receipt) : null;
  if (!clean) return list.slice(0, saneCap(cap));
  const rest = list.filter(
    (r) => !(r.fingerprint === clean.fingerprint && r.url === clean.url),
  );
  return [clean, ...rest].slice(0, saneCap(cap));
}

export function normalizeReceipts(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const r of value) {
    const clean = r && typeof r === 'object' ? makeReceipt(r) : null;
    if (!clean) continue;
    const key = `${clean.fingerprint}\n${clean.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

/** Draft saved as you type: task + site name + html survive leaving. */
export function normalizeSiteDraft(value) {
  const v = value && typeof value === 'object' ? value : {};
  return {
    task: typeof v.task === 'string' ? v.task.slice(0, 4000) : '',
    siteName: typeof v.siteName === 'string' ? v.siteName.slice(0, 120) : '',
    siteHtml: typeof v.siteHtml === 'string' ? v.siteHtml.slice(0, 2 * 1024 * 1024) : '',
  };
}

export function receiptLine(receipt) {
  const clean = receipt && typeof receipt === 'object' ? makeReceipt(receipt) : null;
  if (!clean) return '';
  const when = Number.isFinite(receipt.at) && receipt.at > 0
    ? `live ${new Date(receipt.at).toLocaleString()}`
    : 'live time unknown';
  return `${clean.name} — ${clean.url} · version ${clean.version} · ${when}` +
    (clean.verified ? ' · verified: real page confirmed' : ' · not verified yet — open the link to confirm it is your real page');
}

/** Extra failure/status copy (Mithila's Muse batch one). Same shape:
 * what happened + work is safe + one next action. */
export const GOLDEN_COPY = {
  refreshDuringPublish: {
    status: 'Needs attention', action: 'check-live',
    what: 'You refreshed or left while this site was publishing, so we do not know yet whether it went live.',
    workSafe: 'Your site and draft are safe — nothing was lost.',
    next: 'Check if it is live first — that way we never publish the same site twice.',
  },
  previewNewerThanLive: {
    status: 'Ready', action: 'publish',
    what: 'Your preview is newer than the live site. Visitors still see the older live version.',
    workSafe: 'Both versions are safe — live stays up until you publish.',
    next: 'Publish when you are happy, and the live site becomes this preview.',
  },
  changedOnAnotherDevice: {
    status: 'Needs your input', action: 'edit',
    what: 'This draft changed on another device since you opened it here.',
    workSafe: 'Nothing was overwritten — both copies still exist.',
    next: 'Look at both, keep the one you want, then publish that one.',
  },
  sectionFailed: {
    status: 'Needs attention', action: 'retry-section',
    what: 'One section of your site did not finish building. The rest of the site is fine.',
    workSafe: 'Your finished sections and draft are safe.',
    next: 'Retry just that section, or publish knowing that part will show a gap.',
  },
};

/** Unfinished-section markers left in generated HTML. */
export function unfinishedSections(html) {
  const text = String(html ?? '');
  const hits = [];
  if (/lorem ipsum|dummy text/i.test(text)) hits.push('placeholder text (lorem ipsum)');
  if (/\bTODO\b|\bTBD\b|coming soon|under construction/i.test(text)) hits.push('an unfinished TODO / coming-soon section');
  if (/hello from axlion/i.test(text)) hits.push('the Axlion placeholder page');
  if (/\[(?:placeholder|insert|your)[^\]]{0,60}\]|your (?:headline|text|title|content) here|insert (?:text|image|headline) here/i.test(text)) {
    hits.push('a fill-in placeholder section');
  }
  return hits;
}

/** Live v1 vs Preview v2 labelling for the site box. Null-safe against
 * corrupt stored receipts (a missing name used to crash the panel),
 * and an unverified receipt never earns a plain "Live" label. */
export function liveVsPreview({ receipts = [], siteName = '', siteHtml = '' } = {}) {
  const list = normalizeReceipts(receipts);
  const fp = publishFingerprint(siteName, siteHtml);
  const same = list.find((r) => r.fingerprint === fp);
  if (same && same.verified) {
    return { state: 'live-current', label: `Live — this exact version is published at ${same.url}`, receipt: same };
  }
  if (same) {
    return { state: 'live-unverified', receipt: same,
      label: `Published but not verified at ${same.url} — open it to confirm your real page is there, not a placeholder. Publishing again is allowed.` };
  }
  const slug = siteSlug(siteName);
  const older = list
    .filter((r) => siteSlug(r.name) === slug)
    .sort((a, b) => (b.at - a.at) || ((Number(b.version) || 0) - (Number(a.version) || 0)))[0];
  if (older && String(siteHtml ?? '').trim()) {
    return { state: 'preview-newer', label: `Live v${older.version} at ${older.url} · Preview is newer — not published yet`, receipt: older };
  }
  if (older) {
    return { state: 'live-preview-empty', receipt: older,
      label: `Live v${older.version} at ${older.url} · Preview is empty — the live site stays up until you publish a new one` };
  }
  return { state: 'unpublished', label: 'Preview — not published yet' };
}

/** Vague prompt help: one friendly nudge + stated assumptions, never a
 * silent guess. Short/vague tasks get an example to start from.
 * Length alone is not specificity: 40+ chars of repeated filler
 * ("make a website please please please…") is still vague. */
export function vaguePromptHelp(task) {
  const clean = String(task ?? '').trim();
  const distinct = new Set(
    clean.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2),
  );
  if (clean.length >= 40 && distinct.size > 3) return null;
  return {
    status: 'Needs your input',
    question: 'What should your site be about, and who is it for? One sentence is plenty — or tap an example below.',
    assumptions: 'If you run it as-is, Ironits will assume: one page, friendly tone, big headline, sections it invents for you. You can change everything after.',
  };
}

/** Refresh-mid-publish recovery: a persisted attempt with no matching
 * VERIFIED receipt means land back on true status = check-live first.
 * An unverified receipt does not clear it — that is exactly the
 * placeholder shape, so the check still has to happen. */
export function refreshRecovery({ attempt = null, receipts = [] } = {}) {
  if (!attempt || typeof attempt !== 'object' || !attempt.fingerprint) return null;
  const landed = normalizeReceipts(receipts).some(
    (r) => r.fingerprint === attempt.fingerprint && r.verified,
  );
  if (landed) return null;
  return { ...GOLDEN_COPY.refreshDuringPublish, attempt };
}
