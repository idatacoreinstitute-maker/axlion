import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VEXENO_TIERS,
  extractVexenoFinal,
  runVexeno,
  stripReasoningLeak,
  vexenoFormatOk,
  vexenoQuestion,
  vexenoStepPrompt,
  vexenoTier,
} from '../shared/vexeno.mjs';

test('Vexeno tiers: I careful 120B, II verification, III debate, IV orchestration', () => {
  assert.deepEqual(
    VEXENO_TIERS.map((t) => [t.id, t.strategy, t.calls]),
    [
      ['vexeno-i', 'careful', 1],
      ['vexeno-ii', 'verification', 3],
      ['vexeno-iii', 'debate', 4],
      ['vexeno-iv', 'orchestration', 15],
    ],
  );
  assert.deepEqual(vexenoTier('vexeno-i').steps.map((s) => s.model), ['openai/gpt-oss-120b']);
  assert.deepEqual(
    vexenoTier('vexeno-ii').steps.map((s) => s.model),
    ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'],
  );
  assert.deepEqual(
    vexenoTier('vexeno-iii').steps.map((s) => s.key),
    ['argue-120b', 'argue-qwen', 'argue-20b', 'judge'],
  );
  for (const t of VEXENO_TIERS) assert.ok(!t.oneLiner.includes('\n'), t.id);
});

test('Vexeno I: one careful 120B call decides', async () => {
  const seen = [];
  const out = await runVexeno({
    tierId: 'vexeno-i',
    question: 'Ship Friday or Monday?',
    callStep: async (step, prompt) => {
      seen.push([step.key, step.model, prompt]);
      return { output: 'Decision: Ship Monday.\nWhy: tests pass first.\nRisk: untested deploy.\nNext: freeze Friday.' };
    },
  });
  assert.equal(out.callsMade, 1);
  assert.match(out.text, /Ship Monday/);
  assert.match(seen[0][2], /Decision:/);
  assert.match(seen[0][2], /Why:/);
  assert.equal(out.steps[0].status, 'done');
  await assert.rejects(
    runVexeno({ tierId: 'vexeno-i', question: 'x', callStep: async () => { throw new Error('429'); } }),
    /Vexeno I failed: 429/,
  );
});

test('Vexeno II: decide, Qwen verifies, 120B finals with the fixes', async () => {
  const prompts = {};
  const out = await runVexeno({
    tierId: 'vexeno-ii',
    question: 'Pick a database.',
    callStep: async (step, prompt) => {
      prompts[step.key] = prompt;
      return { output: { decide: 'Decision: use X.\nWhy: draft.\nRisk: cost.\nNext: check.', verify: 'Verdict: fix needed\nFixes: X has no free tier.', final: 'Decision: use Y.\nWhy: free tier.\nRisk: limits.\nNext: ship.' }[step.key] };
    },
  });
  assert.equal(out.callsMade, 3);
  assert.match(out.text, /Decision: use Y/);
  assert.match(prompts.verify, /Decision: use X/);
  assert.match(prompts.final, /X has no free tier/);
  // Failed verifier: draft shown, degradation labelled, never faked.
  const degraded = await runVexeno({
    tierId: 'vexeno-ii',
    question: 'Pick a database.',
    callStep: async (step) => {
      if (step.key === 'verify') throw new Error('rate limit');
      return { output: 'Decision: draft.\nWhy: w.\nRisk: r.\nNext: n.' };
    },
  });
  assert.equal(degraded.callsMade, 2);
  assert.match(degraded.text, /Decision: draft/);
  assert.match(degraded.degraded, /Verification step failed/);
});

test('Vexeno III: three argue in parallel, 120B judges; failures honest', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const out = await runVexeno({
    tierId: 'vexeno-iii',
    question: 'Build or buy?',
    callStep: async (step, prompt) => {
      if (step.key.startsWith('argue-')) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight -= 1;
        return { output: `Decision: position ${step.key}.\nWhy: w.\nRisk: r.\nNext: n.` };
      }
      assert.match(prompt, /position argue-qwen/);
      return { output: 'Decision: build it.\nWhy: judged.\nRisk: time.\nNext: start.' };
    },
  });
  assert.equal(maxInFlight, 3);
  assert.equal(out.callsMade, 4);
  assert.match(out.text, /Decision: build it/);

  const judgeDown = await runVexeno({
    tierId: 'vexeno-iii',
    question: 'Build or buy?',
    callStep: async (step) => {
      if (step.key === 'judge') throw new Error('down');
      if (step.key === 'argue-20b') throw new Error('429');
      return { output: `Decision: position ${step.key}.\nWhy: w.\nRisk: r.\nNext: n.` };
    },
  });
  assert.match(judgeDown.text, /unjudged/);
  assert.match(judgeDown.text, /argue-120b/);
  assert.match(judgeDown.degraded, /Judge step failed/);
});

test('Vexeno IV never runs in the decision runner; question from history', async () => {
  await assert.rejects(
    runVexeno({ tierId: 'vexeno-iv', question: 'x', callStep: async () => ({ output: 'no' }) }),
    /full Ironits orchestration/,
  );
  assert.equal(vexenoQuestion([{ role: 'assistant', content: 'hi' }]), '');
  const q = vexenoQuestion([
    { role: 'user', content: 'We need a logo.' },
    { role: 'assistant', content: 'Two options.' },
    { role: 'user', content: 'Decide which one.' },
  ]);
  assert.match(q, /Recent context/);
  assert.match(q, /Decision needed:\nDecide which one/);
  assert.match(
    vexenoStepPrompt('vexeno-iii', vexenoTier('vexeno-iii').steps[0], 'Q?'),
    /Argue your own best decision/,
  );
});

test('Vexeno wired: server mode, COMMS branch, IV opens Ironits Full', () => {
  const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  assert.match(chat, /mode === 'vexeno'/);
  assert.match(chat, /runVexeno/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /mode: 'vexeno', tier: vexenoTier/);
  assert.match(app, /defaultClusterSlots\('full'\)/);
  const picker = readFileSync(new URL('../src/ModelPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /Vexeno decides/);
});

test('thinking leak stripped: think blocks, harmony analysis, labelled reasoning', async () => {
  assert.equal(stripReasoningLeak('<think>weigh options secretly</think>Ship Monday. Risk: deploy.'), 'Ship Monday. Risk: deploy.');
  assert.equal(stripReasoningLeak('<thinking>hmm</thinking>\n<reasoning>more</reasoning>Final text.'), 'Final text.');
  assert.equal(
    stripReasoningLeak('<|channel|>analysis<|message|>secret weighing<|end|><|start|>assistant<|channel|>final<|message|>Ship Monday.'),
    'Ship Monday.',
  );
  assert.equal(stripReasoningLeak('Thinking:\nsecret weighing\n\nDecision: Ship Monday.'), 'Decision: Ship Monday.');
  assert.equal(stripReasoningLeak('<think>only thinking, no final'), '');
  assert.equal(stripReasoningLeak('Ship Monday. Risk: untested deploy.'), 'Ship Monday. Risk: untested deploy.');
  // Vexeno I end to end: leaked thinking never reaches the decision.
  const out = await runVexeno({
    tierId: 'vexeno-i',
    question: 'Ship Friday or Monday?',
    callStep: async () => ({ output: '<think>Friday is risky because tests...</think>Decision: Ship Monday.\nWhy: tests.\nRisk: untested deploy.\nNext: freeze Friday.' }),
  });
  assert.match(out.text, /^Decision: Ship Monday/);
  assert.doesNotMatch(out.text, /think|Friday is risky/);
  // All-thinking reply fails honestly instead of leaking.
  await assert.rejects(
    runVexeno({ tierId: 'vexeno-i', question: 'x', callStep: async () => ({ output: '<think>only thoughts</think>' }) }),
    /Vexeno I failed: reasoning-only/,
  );
});

test('plain-prose reasoning leak: preamble discarded, format enforced I-III', async () => {
  const leaked = 'We need to decide between Friday and Monday.\nThe user is asking about shipping.\nLet me weigh the options carefully.\n\nDecision: Ship Monday.\nWhy: tests finish first.\nRisk: untested deploy.\nNext: freeze Friday.';
  assert.equal(stripReasoningLeak(leaked).startsWith('Decision:'), true);
  assert.doesNotMatch(stripReasoningLeak(leaked), /We need|user is asking|Let me weigh/);
  assert.equal(vexenoFormatOk(leaked, 'decide'), true);
  assert.equal(vexenoFormatOk('We need to decide. The user wants an answer. Let me think.', 'decide'), false);
  assert.equal(extractVexenoFinal('reasoning only, no labels'), null);
  // I: leaked preamble never reaches user.
  const one = await runVexeno({ tierId: 'vexeno-i', question: 'Ship?', callStep: async () => ({ output: leaked }) });
  assert.doesNotMatch(one.text, /We need|Let me weigh/);
  // I: reasoning-only first, corrective retry lands proper format.
  let n = 0;
  const retried = await runVexeno({ tierId: 'vexeno-i', question: 'Ship?', callStep: async (step, prompt) => {
    n += 1;
    if (n === 1) return { output: 'We need to decide. The user is asking. Let me weigh options.' };
    assert.match(prompt, /CORRECTION/);
    return { output: 'Decision: Ship Monday.\nWhy: tests.\nRisk: deploy.\nNext: freeze.' };
  }});
  assert.equal(retried.callsMade, 2);
  assert.match(retried.text, /^Decision:/);
  // I: reasoning-only twice = honest failure, no leak shown.
  await assert.rejects(
    runVexeno({ tierId: 'vexeno-i', question: 'x', callStep: async () => ({ output: 'Let me weigh the options. We need to decide.' }) }),
    /reasoning-only/,
  );
  // II: verifier format + final extraction.
  const two = await runVexeno({ tierId: 'vexeno-ii', question: 'DB?', callStep: async (step) => ({ output: {
    decide: 'We need to decide.\nDecision: use X.\nWhy: w.\nRisk: r.\nNext: n.',
    verify: 'The user is asking.\nVerdict: fix needed\nFixes: use Y.',
    final: 'Let me weigh it.\nDecision: use Y.\nWhy: w.\nRisk: r.\nNext: n.',
  }[step.key] }) });
  assert.match(two.text, /^Decision: use Y/);
  assert.doesNotMatch(two.text, /weigh|user is/);
  // III: debate + judge preamble stripped.
  const three = await runVexeno({ tierId: 'vexeno-iii', question: 'Build?', callStep: async (step) => ({ output:
    `We need to decide.\nDecision: ${step.key}.\nWhy: w.\nRisk: r.\nNext: n.` }) });
  assert.match(three.text, /^Decision: judge/);
});
