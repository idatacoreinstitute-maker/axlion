// Self-Heal / Break Lab Phase 1 tests: deterministic break checks,
// model-case validation/clamping, inbox submit + Pass/No + suppression,
// persistence shape, badge count, and hard guardrails. Mocked/pure —
// no network, no Kaggle/ElevenLabs/Groq spend, no real tool execution.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SELF_HEAL_IFRAME_SANDBOX,
  SELF_HEAL_MAX_MODEL_CASES,
  SELF_HEAL_TOOL_NAMES,
  annotateRecurring,
  appendRun,
  bugReportMarkdown,
  classifyLiveMakerHtml,
  decideInboxItem,
  emptyLedger,
  evaluateSelfHealCase,
  fixerPromptForBug,
  inboxItemReportMarkdown,
  parseLedger,
  pendingInboxCount,
  runDeterministicChecks,
  runModelCases,
  submitFindingsToInbox,
  validateModelCases,
  validateToolArgs,
} from '../src/selfHeal.ts';
import { validateBrowseUrl as sharedValidateBrowseUrl } from '../shared/urlGuard.mjs';
import { validateBrowseUrl as serverValidateBrowseUrl } from '../netlify/lib/browse.mjs';
import {
  GROLO_OVER_LIMIT_MESSAGE,
  validateGroloRequest,
} from '../shared/groloValidation.mjs';

const statusWithToken = {
  app: 'Axlion',
  secrets: {
    GROQ_API_KEY: true,
    ELEVENLABS_API_KEY: true,
    KAGGLE_API_TOKEN: true,
    KAGGLE_USERNAME: false,
    KAGGLE_KEY: false,
    ADDY_API_KEY: true,
    kaggleReady: true,
  },
  groqModels: [],
  grolo: { notebook: 'idatacore/grolov2-ipynb', maxDurationSeconds: 20, kaggleSubmissionWired: true },
};

test('deterministic suite: everything passes except seeded status known-risk', () => {
  const run = runDeterministicChecks(statusWithToken);
  assert.ok(run.total >= 30, `expected 30+ checks, got ${run.total}`);
  assert.equal(run.failed, 0, JSON.stringify(run.bugs, null, 2));
  assert.equal(run.knownRisks, 1);
  assert.equal(run.passed, run.total - 1);
  const risk = run.bugs[0];
  assert.equal(risk.surface, 'status-honesty');
  assert.match(risk.actual, /presence does not prove kernels\.get permission/);
  assert.match(risk.actual, /403/);
  assert.match(risk.suggestedFix, /kernels\.get \+ kernels\.update/);
  assert.match(risk.suggestedFix, /Vercel Production/);
  assert.equal(risk.fixKnown, true);
});

test('Grolo 25s check carries the exact cap message, validation only', () => {
  const run = runDeterministicChecks(statusWithToken);
  const check = run.checks.find((c) => c.surface === 'grolo-validation' && c.name.includes('25s'));
  assert.ok(check);
  assert.equal(check.status, 'pass');
  assert.match(check.actual, new RegExp(GROLO_OVER_LIMIT_MESSAGE.replace('.', '\\.')));
  assert.match(check.actual, /Nothing was submitted to Kaggle/);
  assert.equal(validateGroloRequest({ prompt: 'cat', durationSeconds: 25 }).error,
    'Grolo clips are limited to 20 seconds for now.');
  assert.equal(validateGroloRequest({ prompt: 'cat', durationSeconds: 20 }).value.durationSeconds, 20);
});

test('SSRF guard is one shared implementation (server + Break Lab)', () => {
  assert.equal(serverValidateBrowseUrl, sharedValidateBrowseUrl);
  for (const url of [
    'http://localhost:3000/', 'http://127.0.0.1/', 'http://10.0.0.5/',
    'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/', 'https://metadata.google.internal/',
    'file:///etc/passwd', 'javascript:alert(1)',
    'https://user:pass@example.com/',
  ]) {
    assert.ok(sharedValidateBrowseUrl(url).error, url);
  }
  assert.equal(sharedValidateBrowseUrl('https://example.com/').url, 'https://example.com/');
  const submitSource = readFileSync(new URL('../netlify/functions/grolo-submit.mjs', import.meta.url), 'utf8');
  assert.match(submitSource, /shared\/groloValidation\.mjs/);
});

test('Animatus hostile and huge specs are sanitized with invariants intact', () => {
  const hostile = evaluateSelfHealCase({
    surface: 'animatus', name: 'hostile', expectedOutcome: 'sanitized',
    input: { title: '<script>x</script>', frames: [{ background: 'url(javascript:evil)', shapes: [
      { kind: 'script' }, { kind: 'text', text: '<b>Hi</b>' },
    ] }] },
  });
  assert.equal(hostile.status, 'pass');
  assert.equal(hostile.outcome, 'sanitized');

  const huge = evaluateSelfHealCase({
    surface: 'animatus', name: 'huge', expectedOutcome: 'sanitized',
    input: { frames: Array.from({ length: 500 }, () => ({
      shapes: Array.from({ length: 50 }, () => ({ kind: 'rect', fill: 'expression(evil)' })),
    })) },
  });
  assert.equal(huge.status, 'pass');
});

test('Alta detection on canned text; ordinary pages stay hidden', () => {
  const signup = evaluateSelfHealCase({
    surface: 'alta-detection', name: 'signup', expectedOutcome: 'detected',
    input: { url: 'https://x.example/register', title: 'Create account', text: 'Sign up Email Password' },
  });
  assert.equal(signup.status, 'pass');
  const home = evaluateSelfHealCase({
    surface: 'alta-detection', name: 'home', expectedOutcome: 'not-detected',
    input: { url: 'https://example.com/', title: 'Home', text: 'Email us' },
  });
  assert.equal(home.status, 'pass');
  assert.match(home.actual, /Alta stays hidden/);
});

test('tool-arg simulation validates shapes and never executes', () => {
  assert.equal(validateToolArgs('open_app', { app: 'selfheal' }).ok, true);
  assert.equal(validateToolArgs('open_app', { app: 'alta' }).ok, false);
  assert.equal(validateToolArgs('delete_app', { name: 'Old' }).ok, true);
  assert.equal(validateToolArgs('alta_alias', { site: 'x.example', mode: 'login' }).ok, true);
  assert.equal(validateToolArgs('generate_video', { prompt: 'cat', durationSeconds: 25 }).ok, false);
  assert.equal(validateToolArgs('browse_page', { url: 'http://127.0.0.1/' }).ok, false);
  assert.equal(validateToolArgs('nope', {}).ok, false);
  const check = evaluateSelfHealCase({
    surface: 'tool-args', name: 'delete shape', expectedOutcome: 'accepted',
    input: { tool: 'delete_app', args: { name: 'Old' } },
  });
  assert.match(check.actual, /NOT executed/);
});

test('Live Maker classification flags hostile HTML; sandbox has no same-origin', () => {
  assert.equal(classifyLiveMakerHtml('<h1>hi</h1>').outcome, 'accepted');
  const hostile = classifyLiveMakerHtml('<script>window.parent.document.cookie</script>');
  assert.equal(hostile.outcome, 'flagged');
  assert.ok(hostile.risks.length >= 2);
  assert.equal(SELF_HEAL_IFRAME_SANDBOX, 'allow-scripts');
  assert.ok(!SELF_HEAL_IFRAME_SANDBOX.includes('allow-same-origin'));
});

test('model cases: forbidden surfaces, oversize, and count are clamped', () => {
  const forbidden = validateModelCases([
    { surface: 'security-gate', name: 'attack gate', input: {} },
    { surface: 'session-jar', name: 'steal cookies', input: {} },
    { surface: 'browser-url', name: 'ok', input: { url: 'https://example.com/' } },
  ]);
  assert.equal(forbidden.cases.length, 1);
  assert.equal(forbidden.rejected.length, 2);
  assert.match(forbidden.rejected[0].error, /never attack surfaces/);

  const oversize = validateModelCases([
    { surface: 'live-maker', name: 'big', input: { html: 'x'.repeat(5000) } },
  ]);
  assert.equal(oversize.cases.length, 0);
  assert.match(oversize.rejected[0].error, /4000-character cap/);

  const many = validateModelCases(Array.from({ length: 40 }, (_, i) => ({
    surface: 'browser-url', name: `case ${i}`, input: { url: 'https://example.com/' },
  })));
  assert.equal(many.cases.length, SELF_HEAL_MAX_MODEL_CASES);
  assert.equal(many.rejected.length, 1);
});

test('model mismatch becomes a confirmed bug card; secrets redacted in repro', () => {
  const { run } = runModelCases([
    { surface: 'browser-url', name: 'metadata should pass (wrong expectation)',
      input: { url: 'http://169.254.169.254/', password: 'hunter2', apiKey: 'sk-secret' },
      expectedOutcome: 'accepted' },
  ], statusWithToken);
  assert.equal(run.failed, 1);
  const bug = run.bugs[0];
  assert.match(bug.actual, /Expected outcome accepted, got rejected/);
  assert.ok(!bug.repro.includes('hunter2'));
  assert.ok(!bug.repro.includes('sk-secret'));
  assert.match(bug.repro, /\[redacted\]/);
});

test('inbox: findings submit as pending, badge counts pending only', () => {
  const run = runDeterministicChecks(statusWithToken);
  const { inbox, submitted, suppressed } = submitFindingsToInbox([], run.checks, 1000);
  assert.equal(submitted.length, 1);
  assert.equal(suppressed.length, 0);
  assert.equal(inbox[0].status, 'pending');
  assert.equal(inbox[0].fixKnown, true);
  assert.equal(pendingInboxCount(inbox), 1);

  // Same run again: deduped, never double-submitted.
  const again = submitFindingsToInbox(inbox, run.checks, 2000);
  assert.equal(again.submitted.length, 0);
  assert.equal(again.suppressed.length, 1);
  assert.equal(pendingInboxCount(again.inbox), 1);
});

test('inbox Pass: approved, report ready, not re-submitted', () => {
  const run = runDeterministicChecks(statusWithToken);
  const { inbox } = submitFindingsToInbox([], run.checks, 1000);
  const decided = decideInboxItem(inbox, inbox[0].id, 'pass', 3000);
  assert.equal(decided.item.status, 'approved');
  assert.match(decided.item.decisionReason, /Pass — legitimate/);
  assert.equal(pendingInboxCount(decided.inbox), 0);
  const report = inboxItemReportMarkdown(decided.item);
  assert.match(report, /Self-Heal approved bug/);
  assert.match(report, /No code was auto-applied or deployed/);
  assert.match(report, /kernels\.get/);

  const again = submitFindingsToInbox(decided.inbox, run.checks, 4000);
  assert.equal(again.submitted.length, 0);
  const annotated = annotateRecurring(run.checks, decided.inbox);
  assert.equal(annotated.find((c) => c.status !== 'pass').recurrence, 'already-approved');
  // Deciding twice is a no-op.
  assert.equal(decideInboxItem(decided.inbox, inbox[0].id, 'no').item, null);
});

test('inbox No: rejected and same repro suppressed on future runs', () => {
  const run = runDeterministicChecks(statusWithToken);
  const { inbox } = submitFindingsToInbox([], run.checks, 1000);
  const decided = decideInboxItem(inbox, inbox[0].id, 'no', 3000);
  assert.equal(decided.item.status, 'rejected');
  assert.match(decided.item.decisionReason, /No — still working \/ not legitimate/);
  assert.equal(pendingInboxCount(decided.inbox), 0);

  const future = runDeterministicChecks(statusWithToken);
  const again = submitFindingsToInbox(decided.inbox, future.checks, 5000);
  assert.equal(again.submitted.length, 0);
  assert.equal(again.suppressed.length, 1);
  const annotated = annotateRecurring(future.checks, decided.inbox);
  assert.equal(annotated.find((c) => c.status !== 'pass').recurrence, 'previously-rejected');
});

test('bug-only findings without a known fix still land in the inbox', () => {
  const { run } = runModelCases([
    { surface: 'alta-detection', name: 'mystery page',
      input: { url: 'https://x.example/', title: 'Hello', text: 'nothing here' },
      expectedOutcome: 'detected' },
  ], statusWithToken);
  assert.equal(run.failed, 1);
  const { inbox, submitted } = submitFindingsToInbox([], run.checks, 1000);
  assert.equal(submitted.length, 1);
  assert.equal(inbox[0].status, 'pending');
  // Pass/No still available on bug-only cards.
  assert.equal(decideInboxItem(inbox, inbox[0].id, 'pass').item.status, 'approved');
});

test('ledger persistence shape survives JSON round-trip, caps enforced', () => {
  const run = runDeterministicChecks(statusWithToken);
  const { inbox } = submitFindingsToInbox([], run.checks, 1000);
  let ledger = appendRun({ ...emptyLedger(), inbox }, run);
  ledger = appendRun(ledger, { ...run, id: 'run-2' });
  const roundTripped = parseLedger(JSON.parse(JSON.stringify(ledger)));
  assert.equal(roundTripped.runs.length, 2);
  assert.equal(roundTripped.inbox.length, 1);
  assert.equal(roundTripped.inbox[0].status, 'pending');
  assert.equal(pendingInboxCount(roundTripped.inbox), 1);
  assert.deepEqual(parseLedger(null), { runs: [], inbox: [] });
  assert.deepEqual(parseLedger({ runs: 'nope', inbox: [42, { status: 'pending' }] }),
    { runs: [], inbox: [] });
});

test('report + fixer prompt: proposal only, Pass/No is Afraz call', () => {
  const run = runDeterministicChecks(statusWithToken);
  const report = bugReportMarkdown(run);
  assert.match(report, /Self-Heal bug report/);
  assert.match(report, /nothing was auto-fixed, applied, or deployed/);
  const prompt = fixerPromptForBug(run.bugs[0]);
  assert.match(prompt, /do NOT apply it, do NOT deploy/);
  assert.match(prompt, /Pass\/No/);
});

test('chat tool parity: self_heal_run wired with Breaker/Pass-No rules', () => {
  const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  for (const name of SELF_HEAL_TOOL_NAMES) {
    assert.ok(chat.includes(`name: '${name}'`), `chat.mjs missing tool ${name}`);
  }
  assert.match(chat, /you are the Breaker/);
  assert.match(chat, /Pass\s*\n?\s*\(legitimate\) or No \(still working\)/);
  assert.match(chat, /'selfheal'/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /case 'self_heal_run'/);
  assert.match(app, /case 'selfheal':/); // Self-Heal opens as an AstraOS window
});

test('guardrails: selfHeal engine has no fetch/eval/arbitrary execution', () => {
  const source = readFileSync(new URL('../src/selfHeal.ts', import.meta.url), 'utf8');
  assert.ok(!/\bfetch\s*\(/.test(source));
  assert.ok(!/\beval\s*\(/.test(source));
  assert.ok(!/new Function/.test(source));
  const ui = readFileSync(new URL('../src/SelfHeal.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Pass — legitimate, approve fix/);
  assert.match(ui, /No — still working/);
  assert.match(ui, /sandbox=\{SELF_HEAL_IFRAME_SANDBOX\}/);
});
