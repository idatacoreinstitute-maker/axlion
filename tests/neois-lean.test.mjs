// Lean Arkons completions: the full chat payload (system prompt + all
// tool definitions, ~7.8k input tokens) blew Qwen's free-tier 7000
// ITPM limit with a Groq 413. Lean mode must stay small, gated, and
// resilient. Mocked fetch only — no Groq spend, no secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NEOIS_CALL_TYPES,
  NEOIS_SYSTEM_PROMPT,
  buildNeoisRequest,
  estimateTokens,
  handler,
  plainGroqError,
  trimNeoisPrompt,
} from '../netlify/functions/chat.mjs';
import {
  NEOI_PROMPT_CAPS,
  estimateNeoiTokens,
  leadPlanPrompt,
  neoiBlueprintPrompt,
  parseLeadPlanDetailed,
  starterNeois,
  synthesisPrompt,
  trimNeoiText,
  workerPrompt,
} from '../src/neois.ts';

const OWNER = 'local:test-owner';

function neoisEvent(body, headers = { 'x-axlion-access-code': 'test-code' }) {
  return { httpMethod: 'POST', headers, body: JSON.stringify(body) };
}

async function withGroqMock(responses, fn) {
  const calls = [];
  const realFetch = globalThis.fetch;
  const saved = { ...process.env };
  process.env.GROQ_API_KEY = 'test-key-not-real';
  process.env.AXLION_ACCESS_CODE = 'test-code';
  globalThis.fetch = async (url, init) => {
    calls.push({ url, payload: JSON.parse(init.body) });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: async () => next.body,
    };
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = realFetch;
    process.env = saved;
  }
}

const okReply = (content) => ({
  status: 200,
  body: { choices: [{ message: { role: 'assistant', content } }] },
});
const errReply = (status, message) => ({ status, body: { error: { message } } });

test('lean request: short system, one prompt, no tools, capped output', () => {
  for (const [callType, spec] of Object.entries(NEOIS_CALL_TYPES)) {
    const payload = buildNeoisRequest({
      model: 'qwen/qwen3.8-27b',
      prompt: 'x'.repeat(50000),
      callType,
    });
    assert.equal(payload.tools, undefined);
    assert.equal(payload.tool_choice, undefined);
    assert.equal(payload.messages.length, 2);
    if (callType === 'animatus') assert.match(payload.messages[0].content, /Animatus/);
    else assert.equal(payload.messages[0].content, NEOIS_SYSTEM_PROMPT);
    assert.ok(NEOIS_SYSTEM_PROMPT.length < 500);
    assert.ok(payload.messages[1].content.length <= spec.maxPromptChars);
    assert.match(payload.messages[1].content, /Trimmed to fit/);
    assert.equal(payload.max_tokens, spec.maxTokens);
    const inputTokens = estimateTokens(
      payload.messages.map((m) => m.content).join(''),
    );
    assert.ok(inputTokens < 3500, `${callType} est ${inputTokens} tokens`);
  }
  assert.equal(NEOIS_CALL_TYPES.plan.maxTokens, 700);
  assert.equal(NEOIS_CALL_TYPES.worker.maxTokens, 900);
  assert.equal(NEOIS_CALL_TYPES.synthesis.maxTokens, 900);
  assert.equal(NEOIS_CALL_TYPES.blueprint.maxTokens, 1600);
  assert.equal(trimNeoisPrompt('short', 100), 'short');
});

test('plainGroqError keeps limit numbers, never headlines the org id', () => {
  const detail =
    "Request too large for model `qwen/qwen3.8-27b` in organization `org_01ksecret` service tier `on_demand` on input tokens per minute (ITPM): Limit 7000, Requested 7817";
  const plain = plainGroqError(413, detail, 'qwen/qwen3.8-27b');
  assert.match(plain, /Limit 7000/);
  assert.match(plain, /requested 7817/);
  assert.doesNotMatch(plain, /org_/);
  assert.match(plainGroqError(429, 'slow down', 'm'), /rate limit/);
});

test('lean handler: gate enforced before any Groq call', async () => {
  await withGroqMock([okReply('hi')], async (calls) => {
    const res = await handler(
      neoisEvent(
        { mode: 'neois', callType: 'plan', model: 'qwen/qwen3.8-27b', prompt: 'plan' },
        {},
      ),
    );
    assert.equal(res.statusCode, 401);
    assert.equal(calls.length, 0);
  });
});

test('lean handler: model and callType validated', async () => {
  await withGroqMock([okReply('hi')], async (calls) => {
    const badModel = await handler(
      neoisEvent({ mode: 'neois', model: 'gpt-99', prompt: 'x' }),
    );
    assert.equal(badModel.statusCode, 400);
    const badType = await handler(
      neoisEvent({ mode: 'neois', callType: 'huge', prompt: 'x' }),
    );
    assert.equal(badType.statusCode, 400);
    assert.equal(calls.length, 0);
  });
});

test('lean handler: 413 retries trimmed on same model, then succeeds', async () => {
  await withGroqMock(
    [errReply(413, 'Limit 7000, Requested 7817'), okReply('{"subtasks":[]}')],
    async (calls) => {
      const res = await handler(
        neoisEvent({
          mode: 'neois',
          callType: 'plan',
          model: 'qwen/qwen3.8-27b',
          prompt: 'p'.repeat(6000),
        }),
      );
      assert.equal(res.statusCode, 200);
      assert.equal(calls.length, 2);
      assert.equal(calls[0].payload.model, 'qwen/qwen3.8-27b');
      assert.equal(calls[1].payload.model, 'qwen/qwen3.8-27b');
      assert.ok(
        calls[1].payload.messages[1].content.length <
          calls[0].payload.messages[1].content.length,
      );
      assert.equal(calls[0].payload.tools, undefined);
    },
  );
});

test('lean handler: 429 falls back in fixed model order', async () => {
  await withGroqMock(
    [errReply(429, 'rate limited'), errReply(429, 'rate limited'), okReply('done')],
    async (calls) => {
      const res = await handler(
        neoisEvent({ mode: 'neois', callType: 'worker', model: 'qwen/qwen3.8-27b', prompt: 'work' }),
      );
      assert.equal(res.statusCode, 200);
      assert.deepEqual(
        calls.map((c) => c.payload.model),
        ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
      );
      assert.equal(JSON.parse(res.body).model, 'Axlion Spark 3.1'); // branded only, raw id never in response
      assert.equal('provider' in JSON.parse(res.body), false);
    },
  );
});

test('lean handler: all models 413 gives plain final error, no org id', async () => {
  await withGroqMock(
    [errReply(413, 'organization `org_01ksecret` Limit 7000, Requested 7817')],
    async () => {
      const res = await handler(
        neoisEvent({ mode: 'neois', callType: 'synthesis', prompt: 'combine' }),
      );
      assert.equal(res.statusCode, 502);
      const body = JSON.parse(res.body);
      assert.match(body.error, /too large/);
      assert.doesNotMatch(body.error, /org_/);
      assert.ok(body.attempts.every((a) => !a.includes('org_')));
    },
  );
});

test('client prompts are capped well under the 7000 ITPM limit', () => {
  const team = starterNeois(OWNER);
  const huge = 'y'.repeat(50000);
  const prompts = [
    leadPlanPrompt(huge, team.slice(1)),
    workerPrompt({ ...team[1], instructions: huge }, huge, huge),
    synthesisPrompt(
      huge,
      team.map((n) => ({ name: n.name, role: n.role, status: 'done', output: huge })),
    ),
    neoiBlueprintPrompt(huge, huge),
  ];
  for (const prompt of prompts) {
    assert.ok(estimateNeoiTokens(prompt) < 3500, `est ${estimateNeoiTokens(prompt)}`);
    assert.match(prompt, /trimmed to fit/);
  }
  assert.equal(trimNeoiText('abc', 10), 'abc');
  assert.ok(NEOI_PROMPT_CAPS.synthesisTotalOutputs <= 6000);
});

test('lead plan fallback is labelled, real JSON is not', () => {
  const workers = starterNeois(OWNER).slice(1, 3);
  const good = parseLeadPlanDetailed(
    '{"subtasks":[{"neoi":"Coder","subtask":"Write"},{"neoi":"Scout","subtask":"Look"}]}',
    'Task',
    workers,
  );
  assert.equal(good.usedFallback, false);
  const bad = parseLeadPlanDetailed('no json', 'Task', workers);
  assert.equal(bad.usedFallback, true);
  assert.equal(bad.subtasks.length, 2);
});

test('client wiring: lean mode, stagger, coherent failures', () => {
  const source = readFileSync(new URL('../src/Neois.tsx', import.meta.url), 'utf8');
  assert.equal(source.match(/mode: 'neois'/g).length, 2);
  assert.match(source, /callType: 'blueprint'/);
  assert.match(source, /'plan'\)/);
  assert.match(source, /'synthesis',/);
  assert.match(source, /NEOI_WORKER_STAGGER_MS/);
  assert.match(source, /labelled fallback subtask/);
  assert.match(source, /Not run: the Lead plan failed/);
  assert.match(source, /Lead synthesis failed/);
  assert.doesNotMatch(source, /messages: \[\{ role: 'user'/);
});
