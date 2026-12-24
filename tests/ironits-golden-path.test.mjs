import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GOLDEN_COPY, GOLDEN_STATUSES, PUBLISH_STAGES, SITE_EXAMPLES,
  liveVsPreview, makeReceipt, normalizeReceipts, normalizeSiteDraft,
  publishFailureCopy, publishFingerprint, publishGuard, receiptLine,
  recoveryDecision, refreshRecovery, unfinishedSections, upsertReceipt,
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
  const generic = publishFailureCopy(new Error('Cloudflare Pages POST deployments: boom'));
  assert.equal(generic.action, 'retry');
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
