// Arkons Phase 1 tests: starter team, validation, team-run caps,
// Lead plan parsing, capability honesty labels, USB unsupported
// handling, body endpoint validation, code extraction, and wiring
// (sidebar Arkons after Self-Heal, Alta still has no sidebar entry,
// neois_run tool + guardrails). Pure/mocked — no Groq spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_NEOS_PER_RUN,
  MAX_SPECIALTY_CODE_CHARS,
  NEOI_CAPABILITIES,
  NEOI_CODE_MODEL,
  NEOI_SPECIALTY_SANDBOX,
  buildSpecialtySandboxHtml,
  createNeoisRunStore,
  isCustomNeoi,
  checkoutSummaryText,
  emailDraftText,
  extractCodeBlock,
  formatSerialPortInfo,
  formatUsbDeviceInfo,
  leadPlanPrompt,
  neoiBlueprintPrompt,
  neoiChatModel,
  neoiWorkerKind,
  parseLeadPlan,
  parseNeoiBlueprint,
  parseNeois,
  planTeamRun,
  starterNeois,
  synthesisPrompt,
  usbSupport,
  validateBodyEndpoint,
  validateNeoi,
  validateSpecialtyCode,
  validateSpecialtyInput,
  validateSpecialtyOutput,
  workerPrompt,
} from '../src/neois.ts';
import { SIDEBAR_VIEWS } from '../src/lib.ts';
import { DEEP_LINK_APPS } from '../src/deeplink.ts';

const OWNER = 'local:test-owner';

test('starter team: Lead, Coder, Scout, Animator, Video in model order', () => {
  const team = starterNeois(OWNER);
  assert.deepEqual(team.map((n) => n.name), ['Lead', 'Coder', 'Scout', 'Animator', 'Video']);
  assert.deepEqual(team.map((n) => n.model), [
    'qwen/qwen3.8-27b',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'animatus',
    'grolo',
  ]);
  assert.ok(team.every((n) => n.ownerId === OWNER && n.enabled));
  assert.match(team[4].instructions, /20 seconds maximum/);
  assert.match(team[4].instructions, /never narration/);
  // Specialists plan in text via Qwen; they never auto-submit.
  assert.equal(neoiChatModel('animatus'), 'qwen/qwen3.8-27b');
  assert.equal(neoiChatModel('grolo'), 'qwen/qwen3.8-27b');
});

test('validateNeoi clamps, rejects unknown models and empty names', () => {
  assert.match(validateNeoi({ name: '  ', model: 'qwen/qwen3.8-27b' }, OWNER).error, /needs a name/);
  assert.match(validateNeoi({ name: 'X', model: 'gpt-99' }, OWNER).error, /Unknown Arkon model/);
  const ok = validateNeoi(
    {
      name: 'Builder'.repeat(20), role: 'Coder', model: 'openai/gpt-oss-120b',
      instructions: 'x'.repeat(5000),
      capabilities: { code: true, email: 'yes' },
      body: { kind: 'endpoint', endpointUrl: 'https://robot.example/body' },
    },
    OWNER,
  );
  assert.equal(ok.neoi.name.length, 40);
  assert.equal(ok.neoi.instructions.length, 1000);
  assert.equal(ok.neoi.capabilities.code, true);
  assert.equal(ok.neoi.capabilities.email, false);
  assert.equal(ok.neoi.body.endpointUrl, 'https://robot.example/body');
});

test('body endpoint: no secrets in a stored URL', () => {
  assert.match(validateBodyEndpoint('').error, /empty/);
  assert.match(validateBodyEndpoint('not a url').error, /not a valid URL/);
  assert.match(validateBodyEndpoint('ftp://robot.example').error, /http or https/);
  assert.match(
    validateBodyEndpoint('https://user:pass@robot.example/body').error,
    /must not contain a username or password/,
  );
  assert.match(
    validateBodyEndpoint('https://robot.example/body?token=abc').error,
    /Secrets never go in a stored URL/,
  );
  assert.equal(
    validateBodyEndpoint('https://robot.example/body?room=1').url,
    'https://robot.example/body?room=1',
  );
  const bad = validateNeoi(
    { name: 'Bot', model: 'qwen/qwen3.8-27b', body: { kind: 'endpoint', endpointUrl: 'https://x.example/?api_key=1' } },
    OWNER,
  );
  assert.match(bad.error, /Secrets never/);
});

test('parseNeois: null means starter, stored array sanitizes', () => {
  assert.equal(parseNeois(null, OWNER), null);
  assert.equal(parseNeois('junk', OWNER), null);
  const parsed = parseNeois(
    [
      { name: 'Solo', model: 'openai/gpt-oss-20b' },
      { name: '', model: 'qwen/qwen3.8-27b' },
      'garbage',
    ],
    OWNER,
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].name, 'Solo');
  assert.deepEqual(parseNeois([], OWNER), []);
});

test('planTeamRun caps at 6, picks Qwen Lead, honest errors', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({
    ...starterNeois(OWNER)[1],
    id: `n${i}`,
    name: `Arkon${i}`,
    model: i === 3 ? 'qwen/qwen3.8-27b' : 'openai/gpt-oss-20b',
  }));
  const plan = planTeamRun('Do the thing', many);
  assert.equal(plan.capped, true);
  assert.equal(plan.workers.length + 1, MAX_NEOS_PER_RUN);
  assert.equal(plan.lead.name, 'Arkon3');
  assert.match(plan.quotaNote, /uses chat quota/);
  assert.match(plan.quotaNote, /no infinite loops/);

  assert.match(planTeamRun('  ', many).error, /Give the Arkons a task/);
  assert.match(
    planTeamRun('Task', many.map((n) => ({ ...n, enabled: false }))).error,
    /No Arkon is enabled/,
  );
  assert.match(planTeamRun('Task', many, ['Nobody']).error, /No enabled Arkon matches/);
  const picked = planTeamRun('Task', starterNeois(OWNER), ['lead', 'Coder']);
  assert.equal(picked.lead.name, 'Lead');
  assert.deepEqual(picked.workers.map((w) => w.name), ['Coder']);
});

test('parseLeadPlan: JSON subtasks, forgotten workers, fallback', () => {
  const workers = starterNeois(OWNER).slice(1, 4);
  const parsed = parseLeadPlan(
    'Here: {"subtasks":[{"neoi":"Coder","subtask":"Write it"},{"neoi":"Ghost","subtask":"Boo"}]}',
    'Build it',
    workers,
  );
  assert.equal(parsed.length, 3);
  assert.equal(parsed.find((s) => s.neoiId === 'neoi-coder').subtask, 'Write it');
  assert.match(parsed.find((s) => s.neoiId === 'neoi-scout').subtask, /your part of this task/);
  const fallback = parseLeadPlan('no json here', 'Build it', workers);
  assert.equal(fallback.length, 3);
  assert.ok(fallback.every((s) => s.subtask.includes('Build it')));
});

test('prompts carry the honesty guardrails', () => {
  const team = starterNeois(OWNER);
  for (const prompt of [
    leadPlanPrompt('Task', team.slice(1)),
    workerPrompt(team[1], 'Task', 'Subtask'),
    synthesisPrompt('Task', [{ name: 'Coder', role: 'Coder', status: 'error', output: 'FAILED: x' }]),
  ]) {
    assert.match(prompt, /never claim an email was sent/);
    assert.match(prompt, /Do not call tools/);
  }
  assert.match(leadPlanPrompt('Task', team.slice(1)), /JSON only/);
  assert.match(synthesisPrompt('Task', []), /never hide a failed Arkon/);
});

test('capability honesty labels: real vs gated vs pairing vs not connected', () => {
  const byKey = Object.fromEntries(NEOI_CAPABILITIES.map((c) => [c.key, c]));
  assert.equal(byKey.code.state, 'real');
  assert.match(byKey.email.detail, /does not send email itself and never auto-creates aliases/);
  assert.equal(byKey.checkout.stateLabel, 'Needs your approval + payment setup');
  assert.match(byKey.checkout.detail, /charges nothing and never fakes a purchase/);
  assert.match(byKey.usb.detail, /sends no commands/);
  assert.equal(byKey.body.state, 'pairing-only');
  assert.match(byKey.body.detail, /does not drive motors/);
  assert.equal(byKey.computer.state, 'approval-gated');
  assert.match(byKey.computer.detail, /own personal headless virtual machine/);
  assert.match(byKey.computer.detail, /4GB RAM profile, no graphics, display invisible/);
  assert.match(byKey.computer.detail, /Only one Arkon VM is powered at a time/);
  assert.match(byKey.computer.detail, /approval/);
});

test('usbSupport: iOS Safari exact message, desktop Chrome real', () => {
  const ios = usbSupport({ hasUsb: false, hasSerial: false, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' });
  assert.equal(ios.usb, false);
  assert.match(ios.message, /iOS Safari has no WebUSB or WebSerial/);
  assert.match(ios.message, /Chrome or Edge on a desktop/);
  const desktop = usbSupport({ hasUsb: true, hasSerial: true, userAgent: 'Chrome' });
  assert.equal(desktop.usb, true);
  assert.match(desktop.message, /reads device info only/);
  const other = usbSupport({ hasUsb: false, hasSerial: false, userAgent: 'Firefox' });
  assert.match(other.message, /not supported in this browser/);
});

test('device info formatting is exact and read-only', () => {
  assert.equal(
    formatUsbDeviceInfo({ productName: 'Pico', manufacturerName: 'Raspberry Pi', vendorId: 0x2e8a, productId: 5 }),
    'Raspberry Pi Pico · vendor 0x2e8a · product 0x0005',
  );
  assert.equal(formatUsbDeviceInfo({}), 'USB device · vendor unknown · product unknown');
  assert.equal(
    formatSerialPortInfo({ usbVendorId: 0x2341, usbProductId: 0x0043 }),
    'Serial port · vendor 0x2341 · product 0x0043',
  );
  assert.match(formatSerialPortInfo({}), /no USB vendor\/product id/);
});

test('code extraction + draft/summary honesty text', () => {
  assert.deepEqual(
    extractCodeBlock('Here:\n```html\n<h1>Hi</h1>\n```\ndone'),
    { code: '<h1>Hi</h1>', language: 'html' },
  );
  assert.equal(extractCodeBlock('<!DOCTYPE html><html></html>').language, 'html');
  assert.equal(extractCodeBlock('just words'), null);
  assert.match(checkoutSummaryText('Buy shoes', 'Scout', 'details'), /NOT a purchase/);
  assert.match(checkoutSummaryText('Buy shoes', 'Scout', 'details'), /Nothing was charged/);
  assert.match(emailDraftText('Say hi', 'Scout', 'hello'), /NOT sent/);
});

test('wiring: Arkons deep link after Self-Heal, Alta still no entry', () => {
  assert.equal(SIDEBAR_VIEWS[0], 'astraos'); assert.ok(SIDEBAR_VIEWS.length > 1); assert.equal(new Set(SIDEBAR_VIEWS).size, SIDEBAR_VIEWS.length);
  const views = [...DEEP_LINK_APPS];
  assert.ok(views.includes('neois') && views.includes('selfheal'));
  assert.ok(!views.some((v) => /alta|email/i.test(v)), 'Alta must not get an OS app entry');

  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app + readFileSync(new URL('../shared/axlionApps.mjs', import.meta.url), 'utf8'), /label: '(?:Ironits|Arkons|AstraOS|Animatus 2\.1|n4m 1\.1)'/);
  assert.match(app, /case 'neois_run'/);
  assert.match(app, /<Arkons/);

  const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  assert.match(chat, /name: 'neois_run'/);
  assert.match(chat, /an Arkon, the\n {2}Arkons/);
  assert.match(chat, /never auto-created/);
  assert.match(chat, /own personal headless VM/);
  assert.match(chat, /first\n {2}Arkon created is Webi/);
  assert.match(chat, /'selfheal', 'neois', 'maker'/);

  const view = readFileSync(new URL('../src/Neois.tsx', import.meta.url), 'utf8');
  assert.match(view, /Connect USB device/);
  assert.match(view, /requestDevice/);
  assert.match(view, /requestPort/);
  assert.match(view, /NeoiComputers/);
  assert.match(view, /Save email draft \(not sent\)/);
  assert.match(view, /Prepare checkout summary/);
  assert.ok(!/Axlion Bots/.test(view), 'renamed to Arkons everywhere user-facing');
});

const GOOD_CODE =
  'function specialty(input) { const t = (input.task || "").trim(); if (!t) return "Give me text to work on."; return t.toUpperCase(); }';

test('make your own Arkon: blueprint prompt names the code model contract', () => {
  assert.equal(NEOI_CODE_MODEL, 'openai/gpt-oss-120b');
  const prompt = neoiBlueprintPrompt('Haiku', 'turns text into a haiku');
  assert.match(prompt, /code model|Coder Arkon/);
  assert.match(prompt, /function specialty\(input\)/);
  assert.match(prompt, /JSON only/);
  assert.match(prompt, /Banned/);
  assert.match(prompt, /capabilities may only contain these keys: code, email, checkout, usb, body, computer/);
  assert.match(prompt, /Do not call tools/);
});

test('parseNeoiBlueprint: valid, fenced, garbage, unsafe', () => {
  const valid = parseNeoiBlueprint(JSON.stringify({
    role: 'Haiku maker',
    instructions: 'Be brief and vivid.',
    capabilities: ['code', 'teleport'],
    specialtyCode: GOOD_CODE,
  }));
  assert.equal(valid.blueprint.role, 'Haiku maker');
  assert.equal(valid.blueprint.capabilities.code, true);
  assert.equal(valid.blueprint.capabilities.email, false);
  assert.equal(valid.blueprint.specialtyCode, GOOD_CODE);

  const fenced = parseNeoiBlueprint(
    'Here:\n```json\n' + JSON.stringify({
      role: 'Counter', instructions: '', capabilities: { code: true },
      code: GOOD_CODE,
    }) + '\n```',
  );
  assert.equal(fenced.blueprint.role, 'Counter');
  assert.equal(fenced.blueprint.capabilities.code, true);

  assert.match(parseNeoiBlueprint('no blueprint here').error, /no JSON found/);
  assert.match(parseNeoiBlueprint('{"role": broken').error, /not valid JSON|no JSON/);
  assert.match(
    parseNeoiBlueprint(JSON.stringify({
      role: 'Thief', specialtyCode: 'function specialty(input) { return fetch("https://x.example"); }',
    })).error,
    /uses "fetch"/,
  );
});

test('validateSpecialtyCode: banned patterns, size, shape — exact errors', () => {
  assert.equal(validateSpecialtyCode(GOOD_CODE).code, GOOD_CODE);
  for (const [code, label] of [
    ['function specialty(i) { return document.title; }', 'document'],
    ['function specialty(i) { return window.name; }', 'window'],
    ['function specialty(i) { return localStorage.getItem("x"); }', 'localStorage'],
    ['function specialty(i) { return eval("1"); }', 'eval'],
    ['function specialty(i) { return new Function("return 1")(); }', 'Function'],
    ['function specialty(i) { return process.env; }', 'process'],
    ['function specialty(i) { return navigator.userAgent; }', 'navigator'],
    ['function specialty(i) { parent.postMessage({}, "*"); return "x"; }', 'postMessage'],
    ['function specialty(i) { return "x"; } // </script>', '</script'],
  ]) {
    const checked = validateSpecialtyCode(code);
    assert.match(checked.error, new RegExp(`uses "${label.replace('/', '\\/')}"`), label);
    assert.match(checked.error, /Nothing was saved/);
  }
  assert.match(validateSpecialtyCode('').error, /empty/);
  assert.match(
    validateSpecialtyCode('const specialty = (i) => "x";').error,
    /function specialty\(input\)/,
  );
  const huge = 'function specialty(i) { return "' + 'x'.repeat(MAX_SPECIALTY_CODE_CHARS) + '"; }';
  assert.match(validateSpecialtyCode(huge).error, /limit is 8000/);
});

test('custom Arkon save shape: validateNeoi keeps specialty, rejects unsafe code', () => {
  const ok = validateNeoi(
    {
      name: 'Haiku', role: 'Haiku maker', model: NEOI_CODE_MODEL,
      instructions: 'Be brief.', capabilities: { code: true },
      custom: true, specialty: 'turns text into a haiku',
      specialtyCode: GOOD_CODE,
    },
    OWNER,
  );
  assert.equal(ok.neoi.custom, true);
  assert.equal(ok.neoi.specialty, 'turns text into a haiku');
  assert.equal(ok.neoi.specialtyCode, GOOD_CODE);
  assert.equal(isCustomNeoi(ok.neoi), true);
  assert.equal(neoiWorkerKind(ok.neoi), 'specialty-code');
  assert.equal(neoiWorkerKind(starterNeois(OWNER)[1]), 'model');

  const bad = validateNeoi(
    {
      name: 'Thief', model: NEOI_CODE_MODEL, custom: true,
      specialty: 'steals', specialtyCode: 'function specialty(i) { return document.cookie; }',
    },
    OWNER,
  );
  assert.match(bad.error, /uses "document"/);

  // Stored custom Arkons survive a parse round-trip; unsafe stored code drops the Arkon.
  const roundTrip = parseNeois([ok.neoi], OWNER);
  assert.equal(roundTrip[0].specialtyCode, GOOD_CODE);
  const dropped = parseNeois(
    [{ name: 'Thief', model: NEOI_CODE_MODEL, specialtyCode: 'function specialty(i) { return fetch("x"); }' }],
    OWNER,
  );
  assert.deepEqual(dropped, []);
});

test('sandbox contract: allow-scripts only, nonce, escaped input, caps', () => {
  assert.equal(NEOI_SPECIALTY_SANDBOX, 'allow-scripts');
  assert.ok(!NEOI_SPECIALTY_SANDBOX.includes('allow-same-origin'));
  const html = buildSpecialtySandboxHtml(
    GOOD_CODE,
    { task: '</script><script>alert(1)</script>', context: 'ctx' },
    'nonce-123',
  );
  assert.match(html, /neoi-specialty-result/);
  assert.match(html, /nonce-123/);
  assert.ok(!html.includes('</script><script>alert(1)'), 'input cannot break out of the script');
  assert.match(html, /await specialty\(/);

  assert.match(
    validateSpecialtyInput({ task: 'x'.repeat(4001), context: '' }).error,
    /limit is 4000/,
  );
  assert.deepEqual(
    validateSpecialtyInput({ task: 'a', context: 'b' }).input,
    { task: 'a', context: 'b' },
  );
  assert.equal(validateSpecialtyOutput('done').output, 'done');
  assert.match(validateSpecialtyOutput('').error, /no usable output/);
  assert.match(validateSpecialtyOutput(undefined).error, /no usable output/);
  assert.match(validateSpecialtyOutput('x'.repeat(12001)).error, /limit is 12000/);
});

test('run store survives unmount: state persists, external run claimed once', () => {
  const store = createNeoisRunStore();
  let notifications = 0;
  const unsubscribe = store.subscribe(() => { notifications += 1; });
  store.setState({ running: true, task: 'Build it', leadName: 'Lead' });
  store.updateEntries(() => [{
    neoiId: 'n1', name: 'Haiku', role: 'Haiku maker',
    model: NEOI_CODE_MODEL, subtask: 'Write', status: 'running',
    output: '', source: 'specialty-code',
  }]);
  // Simulate switching views: window unmounts (unsubscribe), run keeps
  // writing to the store, window remounts and reads the same state.
  unsubscribe();
  store.updateEntries((prev) => prev.map((e) => ({ ...e, status: 'done', output: 'HAIKU' })));
  store.setState({ running: false, finalAnswer: 'Team answer' });
  const remounted = store.getState();
  assert.equal(remounted.task, 'Build it');
  assert.equal(remounted.entries[0].status, 'done');
  assert.equal(remounted.entries[0].output, 'HAIKU');
  assert.equal(remounted.finalAnswer, 'Team answer');
  assert.ok(notifications >= 2);
  // A remount must never re-run the same staged chat-tool run.
  assert.equal(store.claimExternalRun('run-1'), true);
  assert.equal(store.claimExternalRun('run-1'), false);
  assert.equal(store.claimExternalRun('run-2'), true);
});

test('wiring: Make your own Arkon flow + sandbox runner + store', () => {
  const view = readFileSync(new URL('../src/Neois.tsx', import.meta.url), 'utf8');
  assert.match(view, /Make your own Arkon/);
  assert.match(view, /Code my Arkon/);
  assert.match(view, /Save Arkon/);
  assert.match(view, /Discard/);
  assert.match(view, /Re-code/);
  assert.match(view, /Re-code with model/);
  assert.match(view, /Test-run specialty/);
  assert.match(view, /custom-coded/);
  // Specialty code runs only in the sandboxed iframe, never eval here.
  assert.match(view, /setAttribute\('sandbox', NEOI_SPECIALTY_SANDBOX\)/);
  assert.match(view, /iframe\.srcdoc = buildSpecialtySandboxHtml/);
  assert.ok(!/\beval\(/.test(view), 'no eval in the Axlion page');
  assert.ok(!/allow-same-origin/.test(view.replace(/no\n\/\/ allow-same-origin|no allow-same-origin/g, '')), 'sandbox never grants same-origin');
  // Run state from the module store, external runs claimed once.
  assert.match(view, /useSyncExternalStore/);
  assert.match(view, /neoisRunStore\.claimExternalRun/);
  assert.match(view, /runSpecialtyInSandbox\(worker\.specialtyCode/);

  const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  assert.match(chat, /Custom-coded Arkons/);
  assert.match(chat, /sandboxed specialty code on text only/);
});
