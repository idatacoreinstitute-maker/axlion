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

/** Stable fingerprint of one exact publish (name + html). Same site,
 * same fingerprint — that is what the no-double-publish guard keys on. */
export function publishFingerprint(name, html) {
  const text = `${String(name ?? '').trim().toLowerCase()}\n${String(html ?? '')}`;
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
  const live = (Array.isArray(receipts) ? receipts : []).find(
    (r) => r && r.fingerprint === fingerprint && r.url,
  );
  if (live) {
    return { allowed: false, reason: `This exact site is already live at ${live.url}. Change something first, then publish the new version.`, receipt: live };
  }
  return { allowed: true, reason: '' };
}

const CONNECTION_RE = /failed to fetch|network|connection|timed? ?out|timeout|offline|load failed|backend functions|unreachable|abort/i;
const TAKEN_RE = /already exists|taken|8000002|name.*in use/i;
const MISSING_SECRET_RE = /missing .*?(token|account|secret)|pages: edit/i;
const PLACEHOLDER_RE = /placeholder|hello from axlion|no complete html|nothing to publish|empty/i;

/** Plain-English failure copy: what happened + work is safe + ONE next
 * action. `action` tells the UI which single button to offer. */
export function publishFailureCopy(error, stage = 'publishing') {
  const raw = String(error?.message ?? error ?? '').trim();
  const safe = 'Your site and draft are safe — nothing was lost.';
  if (CONNECTION_RE.test(raw)) {
    return {
      status: 'Needs attention', action: 'check-live',
      what: 'The connection dropped while publishing, so we do not know yet whether your site went live.',
      workSafe: safe,
      next: 'Check if it is live first — that way we never publish the same site twice.',
      detail: raw,
    };
  }
  if (MISSING_SECRET_RE.test(raw)) {
    return {
      status: 'Needs attention', action: 'edit',
      what: 'Publishing is not connected on the server yet, so nothing went live.',
      workSafe: safe,
      next: 'The publish keys need pasting into the host settings once, then try again.',
      detail: raw,
    };
  }
  if (TAKEN_RE.test(raw)) {
    return {
      status: 'Needs your input', action: 'edit',
      what: 'That site name is already taken, so this name cannot go live.',
      workSafe: safe,
      next: 'Pick a slightly different site name and publish again.',
      detail: raw,
    };
  }
  if (PLACEHOLDER_RE.test(raw) || stage === 'preparing') {
    return {
      status: 'Needs your input', action: 'edit',
      what: raw || 'Your site is not ready to publish yet.',
      workSafe: safe,
      next: 'Run Ironits to generate the real site, or paste real HTML, then publish.',
      detail: raw,
    };
  }
  return {
    status: 'Needs attention', action: 'retry',
    what: 'Publishing stopped partway. The exact step error is kept below for debugging.',
    workSafe: safe,
    next: 'Retry publish — it resumes safely and will not create a duplicate site.',
    detail: raw,
  };
}

/** Decide recovery after a connection drop, from a live check result.
 * live+matches -> receipt, never republish. Not live -> safe to retry. */
export function recoveryDecision(check = {}) {
  if (check.live && check.matches) {
    return { outcome: 'already-live', action: 'receipt',
      note: 'Good news — your site did go live before the connection dropped. No second publish needed.' };
  }
  if (check.live && !check.matches) {
    return { outcome: 'live-but-different', action: 'retry',
      note: 'Something is live at that link, but it is not this version of your site. Publishing again will replace it with yours.' };
  }
  return { outcome: 'not-live', action: 'retry',
    note: 'Your site is not live yet, so it is safe to publish again — no duplicate will be created.' };
}

export function makeReceipt({ name, url, fingerprint, version, verified, at } = {}) {
  if (!url) return null;
  return {
    name: String(name ?? '').trim() || 'My site',
    url: String(url),
    fingerprint: String(fingerprint ?? ''),
    version: String(version ?? '') || '1',
    verified: verified === true,
    at: typeof at === 'number' ? at : Date.now(),
  };
}

/** Newest-first receipts, deduped by fingerprint+url, capped. A repeat
 * publish of a changed site is a new version; the old receipt stays
 * findable below it. */
export function upsertReceipt(receipts, receipt, cap = 20) {
  const list = Array.isArray(receipts) ? receipts.filter((r) => r && r.url) : [];
  if (!receipt) return list.slice(0, cap);
  const rest = list.filter(
    (r) => !(r.fingerprint === receipt.fingerprint && r.url === receipt.url),
  );
  return [receipt, ...rest].slice(0, cap);
}

export function normalizeReceipts(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((r) => r && typeof r.url === 'string' && r.url.startsWith('https://'))
    .map((r) => makeReceipt(r))
    .filter(Boolean)
    .slice(0, 20);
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
  if (!receipt) return '';
  const when = new Date(receipt.at).toLocaleString();
  return `${receipt.name} — ${receipt.url} · version ${receipt.version} · live ${when}` +
    (receipt.verified ? ' · verified: real page confirmed' : ' · open the link to confirm');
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
  if (/lorem ipsum/i.test(text)) hits.push('placeholder text (lorem ipsum)');
  if (/\bTODO\b|\bTBD\b|coming soon/i.test(text)) hits.push('an unfinished TODO / coming-soon section');
  if (/hello from axlion/i.test(text)) hits.push('the Axlion placeholder page');
  return hits;
}

/** Live v1 vs Preview v2 labelling for the site box. */
export function liveVsPreview({ receipts = [], siteName = '', siteHtml = '' } = {}) {
  const fp = publishFingerprint(siteName, siteHtml);
  const same = (Array.isArray(receipts) ? receipts : []).find((r) => r && r.fingerprint === fp);
  if (same) return { state: 'live-current', label: `Live — this exact version is published at ${same.url}` };
  const older = (Array.isArray(receipts) ? receipts : []).find(
    (r) => r && r.name.trim().toLowerCase() === String(siteName).trim().toLowerCase() && r.url,
  );
  if (older && String(siteHtml).trim()) {
    return { state: 'preview-newer', label: `Live v${older.version} at ${older.url} · Preview is newer — not published yet`, receipt: older };
  }
  return { state: 'unpublished', label: 'Preview — not published yet' };
}

/** Vague prompt help: one friendly nudge + stated assumptions, never a
 * silent guess. Short/vague tasks get an example to start from. */
export function vaguePromptHelp(task) {
  const clean = String(task ?? '').trim();
  if (clean.length >= 40) return null;
  return {
    status: 'Needs your input',
    question: 'What should your site be about, and who is it for? One sentence is plenty — or tap an example below.',
    assumptions: 'If you run it as-is, Ironits will assume: one page, friendly tone, big headline, sections it invents for you. You can change everything after.',
  };
}

/** Refresh-mid-publish recovery: a persisted attempt with no matching
 * receipt means land back on true status = check-live first. */
export function refreshRecovery({ attempt = null, receipts = [] } = {}) {
  if (!attempt || !attempt.fingerprint) return null;
  const landed = (Array.isArray(receipts) ? receipts : []).some(
    (r) => r && r.fingerprint === attempt.fingerprint && r.url,
  );
  if (landed) return null;
  return { ...GOLDEN_COPY.refreshDuringPublish, attempt };
}
