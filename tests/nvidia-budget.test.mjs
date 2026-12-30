import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BUDGET_LIMIT, BUDGET_MEDIA_CAP, BUDGET_RESERVE, BUDGET_WINDOW_MS,
  tryAcquireBudget, budgetSnapshot, budgetWaitSeconds,
  budgetWaitingCopy, resetBudget,
} from '../netlify/lib/nvidiaBudget.mjs';
import { runVision, runClipJudge, resetVisionDay } from '../netlify/lib/vision.mjs';
import { submitCloudJob } from '../netlify/lib/groloCloud.mjs';
import { runProviderChain } from '../netlify/lib/providers.mjs';
import { handlen4m } from '../netlify/functions/chat.mjs';

const T0 = 1_800_000_000_000;
const img = 'data:image/jpeg;base64,' + Buffer.from('fakejpegbytes').toString('base64');

test('bucket math: 40/min sliding window, denied spend records nothing', () => {
  resetBudget();
  for (let i = 0; i < BUDGET_LIMIT; i++) {
    assert.equal(tryAcquireBudget('chat', T0 + i * 100).ok, true, `spend ${i}`);
  }
  const denied = tryAcquireBudget('chat', T0 + 5_000);
  assert.equal(denied.ok, false);
  assert.equal(denied.budget.used, 40);
  assert.equal(denied.budget.remaining, 0);
  // Denied again: still 40, waiting is free.
  assert.equal(tryAcquireBudget('chat', T0 + 6_000).budget.used, 40);
  // Oldest entry (T0) ages out at T0+60s: slot opens.
  assert.equal(tryAcquireBudget('chat', T0 + BUDGET_WINDOW_MS).ok, true);
  assert.equal(budgetSnapshot(T0 + BUDGET_WINDOW_MS).used, 40);
  // Whole window slides away eventually.
  assert.equal(budgetSnapshot(T0 + BUDGET_WINDOW_MS + 10_000).used, 1);
});

test('lane reservation: media capped at 30, chat keeps guaranteed 10', () => {
  resetBudget();
  assert.equal(BUDGET_MEDIA_CAP + BUDGET_RESERVE, BUDGET_LIMIT);
  for (let i = 0; i < BUDGET_MEDIA_CAP; i++) {
    assert.equal(tryAcquireBudget('media', T0 + i * 100).ok, true, `media ${i}`);
  }
  // Clip binge cannot take the reserve…
  const mediaDenied = tryAcquireBudget('media', T0 + 5_000);
  assert.equal(mediaDenied.ok, false);
  assert.ok(mediaDenied.waitSeconds > 0);
  // …but chatting still has its slice.
  for (let i = 0; i < BUDGET_RESERVE; i++) {
    assert.equal(tryAcquireBudget('chat', T0 + 5_000 + i * 100).ok, true, `chat reserve ${i}`);
  }
  assert.equal(tryAcquireBudget('chat', T0 + 6_500).ok, false);
  const snap = budgetSnapshot(T0 + 6_500);
  assert.equal(snap.mediaUsed, 30);
  assert.equal(snap.used, 40);
});

test('countdown calc: exact seconds until the blocking entry ages out', () => {
  resetBudget();
  for (let i = 0; i < BUDGET_LIMIT; i++) tryAcquireBudget('chat', T0);
  // All spent at T0; at T0+37s a slot opens in exactly 23s.
  assert.equal(budgetWaitSeconds('chat', T0 + 37_000), 23);
  assert.equal(budgetWaitSeconds('chat', T0 + 59_500), 1);
  assert.equal(budgetWaitSeconds('chat', T0 + 60_000), 0);
  // Media cap countdown uses oldest media entry, not total.
  resetBudget();
  for (let i = 0; i < BUDGET_MEDIA_CAP; i++) tryAcquireBudget('media', T0 + i * 1000);
  // Oldest media T0 expires at T0+60s; at T0+30s wait is 30s even
  // though total (30) is under the 40 limit.
  assert.equal(budgetWaitSeconds('media', T0 + 30_000), 30);
  assert.equal(budgetWaitSeconds('chat', T0 + 30_000), 0);
  assert.match(budgetWaitingCopy(23, 'chatting'),
    /Budget used.*Wait 23s, then chatting resumes/);
});

test('vision + judge + clip lanes spend media budget; Waiting when spent', async () => {
  resetBudget(); resetVisionDay();
  for (let i = 0; i < BUDGET_MEDIA_CAP; i++) tryAcquireBudget('media', Date.now());
  const noFetch = async () => { throw new Error('must not fetch when budget spent'); };
  const v = await runVision({ prompt: 'x', imageDataUrl: img }, { NVIDIA_API_KEY: 'k' }, noFetch);
  assert.equal(v.ok, false);
  assert.equal(v.status, 'Waiting');
  assert.ok(v.waitSeconds >= 1 && v.waitSeconds <= 60);
  assert.match(v.error, /Budget used — .*Wait \d+s, then Astra vision resumes/);
  const j = await runClipJudge({ prompt: 'p', frames: [img, img] }, { NVIDIA_API_KEY: 'k' }, noFetch);
  assert.equal(j.status, 'Waiting');
  assert.match(j.error, /clip judge resumes/);
  const clip = await submitCloudJob(
    { provider: 'cosmos', prompt: 'drawn porcupine', rawPrompt: 'drawn porcupine',
      durationSeconds: 10, estimate: { credits: 0 }, idempotencyKey: 'budget-test-1' },
    { NVIDIA_API_KEY: 'k' }, noFetch);
  assert.equal(clip.ok, false);
  assert.equal(clip.status, 'Waiting');
  assert.match(clip.error, /Grolo clips resumes/);
  assert.match(clip.error, /queue it again/); // fresh tap, no auto-retry
  for (const copy of [v.error, j.error, clip.error, v.budget.label]) {
    assert.doesNotMatch(copy, /nvidia|nemotron|cosmos/i);
  }
  assert.match(v.budget.label, /Free lane budget: 30\/40 this minute/);
});

test('chat chain: budget spent skips NVIDIA lane, error carries countdown', async () => {
  resetBudget();
  for (let i = 0; i < BUDGET_LIMIT; i++) tryAcquireBudget('chat', Date.now());
  let nvidiaCalled = false;
  const fetchImpl = async (url) => {
    if (String(url).includes('nvidia')) nvidiaCalled = true;
    return { ok: false, status: 429, json: async () => ({ error: { message: 'rate limit' } }) };
  };
  await assert.rejects(
    runProviderChain({ env: { GROQ_API_KEY: 'g', NVIDIA_API_KEY: 'n' }, fetchImpl,
      requestedModel: 'openai/gpt-oss-20b', heavyVision: true,
      timeoutMs: 1000, totalBudgetMs: 20_000,
      buildBody: (model) => ({ model, messages: [{ role: 'user', content: 'hi' }] }) }),
    (err) => {
      assert.ok(err.budgetWaitSeconds >= 1 && err.budgetWaitSeconds <= 60);
      assert.equal(err.budget.used, 40);
      assert.match(err.attempts.join(' '), /Free lane budget used — wait \d+s/);
      return true;
    });
  assert.equal(nvidiaCalled, false); // never burned a real request
});

test('auto-retry path: n4m Waiting response, then slot opens and reply lands', async () => {
  resetBudget();
  const now = Date.now();
  // Spend the whole window 59.2s ago: slot opens in ~1s.
  for (let i = 0; i < BUDGET_LIMIT; i++) tryAcquireBudget('chat', now - 59_200);
  const env = { AXLION_ACCESS_CODE: 'code', NVIDIA_API_KEY: 'n' };
  const event = { headers: { 'x-axlion-access-code': 'code' } };
  const okFetch = async () => ({ ok: true, status: 200,
    json: async () => ({ choices: [{ message: { content: 'back alive' } }] }) });
  // First try: budget spent -> 429 Waiting + countdown (client
  // auto-retries once after waitSeconds; simulated here).
  const first = await handlen4m(event, { prompt: 'hi', imageDataUrl: img },
    { env, fetchImpl: okFetch });
  assert.equal(first.statusCode, 429);
  const firstBody = JSON.parse(first.body);
  assert.equal(firstBody.status, 'Waiting');
  assert.ok(firstBody.waitSeconds >= 1);
  assert.match(firstBody.error, /Budget used.*chatting resumes/);
  assert.doesNotMatch(firstBody.error, /nvidia|nemotron/i);
  // Wait for the slot, retry once: reply lands, meter attached.
  await new Promise((r) => setTimeout(r, firstBody.waitSeconds * 1000 + 300));
  const second = await handlen4m(event, { prompt: 'hi', imageDataUrl: img },
    { env, fetchImpl: okFetch });
  assert.equal(second.statusCode, 200);
  const secondBody = JSON.parse(second.body);
  assert.match(secondBody.message.content, /back alive/);
  assert.match(secondBody.budget.label, /Free lane budget: \d+\/40 this minute/);
  resetBudget();
});

test('UI: budget meter in n4m + Grolo, countdown auto-retry, branded only', () => {
  const n4m = readFileSync(new URL('../src/n4m.tsx', import.meta.url), 'utf8');
  assert.match(n4m, /budget\.label/);
  assert.match(n4m, /Waiting — budget used, chatting resumes in/);
  assert.match(n4m, /autoRetried: true/);
  assert.doesNotMatch(n4m, /nvidia|nemotron|cosmos/i);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /cloudQuote\.budget\.label/);
  assert.match(app, /Waiting — clips resume in/);
  assert.match(app, /retrying once automatically/);
  const budgetSrc = readFileSync(new URL('../netlify/lib/nvidiaBudget.mjs', import.meta.url), 'utf8');
  assert.match(budgetSrc, /per-instance best-effort/);
});
