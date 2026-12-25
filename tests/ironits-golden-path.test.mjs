import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GOLDEN_COPY, GOLDEN_STATUSES, PUBLISH_STAGES, SITE_EXAMPLES,
  liveVsPreview, makeReceipt, normalizeReceipts, normalizeSiteDraft,
  publishFailureCopy, publishFingerprint, publishGuard, receiptLine,
  recoveryDecision, refreshRecovery, siteSlug, unfinishedSections, upsertReceipt,
  vaguePromptHelp,
} from '../shared/ironitsGoldenPath.mjs';
import { checkPagesLive } from '../netlify/lib/cloudflarePages.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const html = '<title>Lemonade</title><h1>Sunny Lemonade</h1>';
const fp = publishFingerprint('Lemonade', html);
const receipt = makeReceipt({ name: 'Lemonade', url: 'https://lemonade.pages.dev', fingerprint: fp, version: '1', verified: true, at: 1766600000000 });

test('status language + staged publish Preparing/Publishing/Checking/Done', () => {
  assert.deepEqual(GOLDEN_STATUSES, ['Ready', 'Waiting', 'Working', 'Needs your input', 'Needs attention', 'Done']);
  assert.deepEqual(PUBLISH_STAGES.map((s) => s.label), ['Preparing', 'Publishing', 'Checking it\'s live', 'Done']);
  assert.ok(SITE_EXAMPLES.length >= 3);
});

test('run 6 double-tap: exactly one publish, one receipt; edit re-allows', () => {
  // Second tap while first in flight: blocked.
  assert.equal(publishGuard({ inFlightFingerprint: fp, fingerprint: fp }).allowed, false);
  // Same exact site already live: blocked, points at receipt.
  const again = publishGuard({ receipts: [receipt], fingerprint: fp });
  assert.equal(again.allowed, false);
  assert.match(again.reason, /already live/);
  // Edited site = new fingerprint = allowed (Make changes path).
  const fp2 = publishFingerprint('Lemonade', html + '<p>New price</p>');
  assert.notEqual(fp2, fp);
  assert.equal(publishGuard({ receipts: [receipt], fingerprint: fp2 }).allowed, true);
  // Receipt dedupe: same publish recorded twice stays one receipt.
  assert.equal(upsertReceipt([receipt], receipt).length, 1);
});

test('run 3 connection drop: check-live before retry, never twice', () => {
  const copy = publishFailureCopy(new Error('Failed to fetch'), 'publishing');
  assert.equal(copy.status, 'Needs attention');
  assert.equal(copy.action, 'check-live');
  assert.match(copy.what, /connection dropped/);
  assert.match(copy.workSafe, /safe/);
  assert.match(copy.next, /never publish the same site twice/);
  assert.equal(recoveryDecision({ live: true, matches: true }).action, 'receipt');
  assert.equal(recoveryDecision({ live: false, matches: false }).action, 'retry');
  assert.equal(recoveryDecision({ live: true, matches: false }).outcome, 'live-but-different');
});

test('check-live server probe: content match, placeholder is not live', async () => {
  const ok = await checkPagesLive({ slug: 'lemonade', html,
    fetchImpl: async () => ({ status: 200, text: async () => html }) });
  assert.deepEqual([ok.live, ok.matches, ok.url], [true, true, 'https://lemonade.pages.dev']);
  const placeholder = await checkPagesLive({ slug: 'lemonade', html,
    fetchImpl: async () => ({ status: 200, text: async () => '<h1>Hello from Axlion</h1>' }) });
  assert.equal(placeholder.live, false);
  const down = await checkPagesLive({ slug: 'lemonade', html,
    fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(down.live, false);
});

test('run 7 refresh mid-publish lands on true status; landed attempt clears', () => {
  const attempt = { fingerprint: fp, name: 'Lemonade', stage: 'publishing', at: 1 };
  const rec = refreshRecovery({ attempt, receipts: [] });
  assert.equal(rec.action, 'check-live');
  assert.match(rec.what, /refreshed or left/);
  assert.equal(refreshRecovery({ attempt, receipts: [receipt] }), null);
  assert.equal(refreshRecovery({ attempt: null, receipts: [] }), null);
});

test('edit after publish: Live v1 / Preview newer labelling', () => {
  assert.equal(liveVsPreview({ receipts: [receipt], siteName: 'Lemonade', siteHtml: html }).state, 'live-current');
  const newer = liveVsPreview({ receipts: [receipt], siteName: 'Lemonade', siteHtml: html + '<p>v2</p>' });
  assert.equal(newer.state, 'preview-newer');
  assert.match(newer.label, /Live v1 .* Preview is newer — not published yet/);
  assert.equal(liveVsPreview({ receipts: [], siteName: 'X', siteHtml: html }).state, 'unpublished');
  assert.match(GOLDEN_COPY.previewNewerThanLive.what, /newer than the live site/);
});

test('failure copy matrix: taken name, missing keys, placeholder, generic', () => {
  assert.equal(publishFailureCopy('name already exists').status, 'Needs your input');
  assert.match(publishFailureCopy('Missing CLOUDFLARE_API_TOKEN (token needs Cloudflare Pages: Edit)').next, /host settings/);
  assert.equal(publishFailureCopy('That is the Axlion placeholder page', 'preparing').action, 'edit');
  // Unknown failure mid-publish: the deployment may already exist,
  // so check-live first — a blind "retry, will not duplicate" was
  // a guess dressed as a promise.
  const generic = publishFailureCopy(new Error('Cloudflare Pages POST deployments: boom'));
  assert.equal(generic.action, 'check-live');
  assert.match(generic.detail, /boom/);
  for (const c of [generic, GOLDEN_COPY.changedOnAnotherDevice, GOLDEN_COPY.sectionFailed]) {
    assert.ok(c.what && c.workSafe && c.next, 'what + safe + one next action');
  }
});

test('broken section labelled; vague prompt asks + states assumptions', () => {
  assert.ok(unfinishedSections('<p>Lorem ipsum</p>').length);
  assert.ok(unfinishedSections('<section>TODO gallery</section>').length);
  assert.deepEqual(unfinishedSections(html), []);
  const vague = vaguePromptHelp('make site');
  assert.equal(vague.status, 'Needs your input');
  assert.match(vague.assumptions, /assume/);
  assert.equal(vaguePromptHelp('A one-page lemonade stand site with prices, photos and a map for neighbours'), null);
});

test('draft + receipts persist shapes; corrupt storage degrades safely', () => {
  assert.deepEqual(normalizeSiteDraft({ task: 't', siteName: 'n', siteHtml: html }),
    { task: 't', siteName: 'n', siteHtml: html });
  assert.deepEqual(normalizeSiteDraft('junk'), { task: '', siteName: '', siteHtml: '' });
  assert.equal(normalizeReceipts([receipt, { url: 'http://bad' }, null]).length, 1);
  assert.deepEqual(normalizeReceipts('junk'), []);
  assert.match(receiptLine(receipt), /lemonade\.pages\.dev · version 1 · live/);
  const many = Array.from({ length: 25 }, (_, i) =>
    makeReceipt({ name: 'S' + i, url: `https://s${i}.pages.dev`, fingerprint: 'fp' + i }));
  assert.equal(many.reduce((acc, r) => upsertReceipt(acc, r), []).length, 20);
});

test('UI wiring: stages, guard, attempt persistence, receipts, preview, examples', () => {
  const ui = read('../src/ClusterOrchestration.tsx');
  for (const needle of [
    'What site do you want to make?', 'SITE_EXAMPLES', 'PUBLISH_STAGES',
    'publishGuard', 'inFlightRef', 'ironitsPublishAttempt', 'refreshRecovery',
    "action: 'check-live'", 'Check if it', 'Live receipts', 'receiptLine',
    'srcDoc={siteHtml}', 'Start over', 'unfinishedSections', 'vaguePromptHelp',
    'ironitsDraft', 'ironitsReceipts', 'liveVsPreview',
  ]) assert.ok(ui.includes(needle), `UI missing ${needle}`);
  const fn = read('../netlify/functions/cloudflare-pages.mjs');
  assert.ok(fn.includes("body.action === 'check-live'"));
  assert.ok(fn.indexOf('accessGate') < fn.indexOf('check-live'), 'check-live stays behind gate');
});

test('unverified receipt never blocks republish or earns plain Live label', () => {
  // 2026-12-21 placeholder shape: deployment created, content not verified.
  const unv = makeReceipt({ name: 'Lemonade', url: 'https://lemonade.pages.dev', fingerprint: fp, verified: false, at: 1766600000000 });
  const guard = publishGuard({ receipts: [unv], fingerprint: fp });
  assert.equal(guard.allowed, true);
  assert.match(guard.reason, /never verified/);
  const label = liveVsPreview({ receipts: [unv], siteName: 'Lemonade', siteHtml: html });
  assert.equal(label.state, 'live-unverified');
  assert.match(label.label, /not verified/);
  assert.match(receiptLine(unv), /not verified yet/);
  // Verified receipt still blocks the exact same site.
  assert.equal(publishGuard({ receipts: [receipt], fingerprint: fp }).allowed, false);
  // Refresh recovery is not cleared by an unverified receipt either.
  const attempt = { fingerprint: fp, name: 'Lemonade', stage: 'publishing', at: 1 };
  assert.equal(refreshRecovery({ attempt, receipts: [unv] }).action, 'check-live');
  assert.equal(refreshRecovery({ attempt, receipts: [receipt] }), null);
});

test('checking-stage and unknown-outcome failures check live, never blind retry or regenerate', () => {
  const placeholder = publishFailureCopy('placeholder still serving', 'checking');
  assert.equal(placeholder.action, 'check-live');
  assert.doesNotMatch(placeholder.next, /generate the real site/);
  assert.equal(publishFailureCopy(new Error('HTTP 500'), 'checking').action, 'check-live');
  assert.equal(publishFailureCopy(new Error('HTTP 500'), 'publishing').action, 'check-live');
  // Empty server response mid-publish is not an empty site.
  assert.equal(publishFailureCopy(new Error('empty response from server'), 'publishing').action, 'check-live');
  // Connection drop before anything was sent: safe plain retry.
  assert.equal(publishFailureCopy(new Error('Failed to fetch'), 'preparing').action, 'retry');
  // Rejected keys / rate limit get their real next action, not retry-unchanged.
  const auth = publishFailureCopy(new Error('HTTP 401 Unauthorized: invalid API token'), 'publishing');
  assert.equal(auth.action, 'edit');
  assert.match(auth.next, /host settings/);
  const limited = publishFailureCopy(new Error('HTTP 429 too many requests'), 'publishing');
  assert.equal(limited.action, 'check-live');
  assert.match(limited.next, /Wait a minute/);
  assert.equal(publishFailureCopy('Nothing was published. Refused.', 'publishing').action, 'retry');
});

test('recovery: failed live check is unknown, placeholder is not not-live', () => {
  assert.equal(recoveryDecision({ live: false, matches: false, status: null }).outcome, 'unknown');
  assert.equal(recoveryDecision({ error: 'probe failed' }).action, 'check-live');
  assert.equal(recoveryDecision({}).outcome, 'unknown');
  assert.equal(recoveryDecision(null).outcome, 'unknown');
  const ph = recoveryDecision({ live: false, matches: false, placeholder: true });
  assert.equal(ph.outcome, 'placeholder-live');
  assert.equal(ph.action, 'check-live');
  // Confirmed answers keep their old meaning.
  assert.equal(recoveryDecision({ live: false, matches: false, status: 404 }).action, 'retry');
  assert.equal(recoveryDecision({ live: true, matches: true, status: 200 }).action, 'receipt');
});

test('fingerprint keys on the real slug; CRLF-only change is not a new version', () => {
  assert.equal(siteSlug('Lemonade Stand!'), 'lemonade-stand');
  assert.equal(
    publishFingerprint('Lemonade Stand', html),
    publishFingerprint('lemonade-stand', html));
  assert.equal(
    publishFingerprint('Lemonade', '<h1>a</h1>\n<p>b</p>'),
    publishFingerprint('Lemonade', '<h1>a</h1>\r\n<p>b</p>'));
  assert.notEqual(
    publishFingerprint('Lemonade', html),
    publishFingerprint('Lemonade', html + '<p>real change</p>'));
});

test('corrupt receipts degrade safely: no crash, no fake-live, no wipe', () => {
  assert.equal(makeReceipt({ name: 'x', url: 'javascript:alert(1)' }), null);
  assert.equal(makeReceipt({ name: 'x', url: 'http://lemonade.pages.dev' }), null);
  assert.equal(makeReceipt({ name: 'x', url: ' https://lemonade.pages.dev ' }).url, 'https://lemonade.pages.dev');
  assert.doesNotMatch(receiptLine({ name: 'x', url: 'https://x.pages.dev', version: '1', at: NaN }), /Invalid Date/);
  // Missing name used to crash liveVsPreview (r.name.trim).
  const corrupt = [{ url: 'https://x.pages.dev', fingerprint: 'zzz', version: '2', at: 5 }, null, 'junk'];
  assert.equal(liveVsPreview({ receipts: corrupt, siteName: 'Lemonade', siteHtml: html }).state, 'unpublished');
  // NaN cap used to slice the receipt list to empty.
  assert.equal(upsertReceipt([receipt], receipt, NaN).length, 1);
  // Stored duplicates collapse on normalize.
  assert.equal(normalizeReceipts([receipt, receipt, { ...receipt }]).length, 1);
  // Live site + cleared preview still says the live site exists.
  const cleared = liveVsPreview({ receipts: [receipt], siteName: 'Lemonade', siteHtml: '' });
  assert.equal(cleared.state, 'live-preview-empty');
  assert.match(cleared.label, /Live v1/);
});

test('fill-in placeholders flagged; repeated filler is still a vague prompt', () => {
  assert.ok(unfinishedSections('<h1>Your headline here</h1>').length);
  assert.ok(unfinishedSections('<p>[insert gallery]</p>').length);
  assert.ok(vaguePromptHelp('make a website please please please please please'));
});
