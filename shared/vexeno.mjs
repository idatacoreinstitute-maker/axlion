// Vexeno decides (Afraz 2026-12-16): decision tiers, not new models.
//   Vexeno I   careful 120B: one GPT-OSS-120B call, decide carefully.
//   Vexeno II  verification: 120B decides, Qwen verifies, 120B finals.
//   Vexeno III Ironits debate: 120B + Qwen + 20B argue positions in
//              parallel, 120B judges one decision.
//   Vexeno IV  full orchestration: Ironits Full preset, 3 rows
//              x 5 slots = 15 real calls (opens Ironits).
// Every step is a real call on an existing Groq engine; the trace
// names the model/provider that actually answered. Decision tiers
// run without Axlion tools: they decide, they do not act.

import { sanitizeProviderText } from './providerLabel.mjs';

export const VEXENO_MODELS = {
  careful: 'openai/gpt-oss-120b',
  verifier: 'qwen/qwen3.8-27b',
  fast: 'openai/gpt-oss-20b',
};

export const VEXENO_CAPS = { question: 6000, prior: 2400, output: 6000 };

export const VEXENO_TIERS = [
  {
    id: 'vexeno-i',
    label: 'Vexeno I',
    strategy: 'careful',
    oneLiner: 'Decides careful · one Nemo call',
    calls: 1,
    steps: [
      { key: 'decide', label: 'Decide (careful)', model: VEXENO_MODELS.careful },
    ],
  },
  {
    id: 'vexeno-ii',
    label: 'Vexeno II',
    strategy: 'verification',
    oneLiner: 'Decides + verification · Nemo → Dextram checks → Nemo final (3 calls)',
    calls: 3,
    steps: [
      { key: 'decide', label: 'Decide', model: VEXENO_MODELS.careful },
      { key: 'verify', label: 'Verify (Dextram)', model: VEXENO_MODELS.verifier },
      { key: 'final', label: 'Final decision', model: VEXENO_MODELS.careful },
    ],
  },
  {
    id: 'vexeno-iii',
    label: 'Vexeno III',
    strategy: 'debate',
    oneLiner: 'Ironits debate · Nemo vs Dextram vs Spark, Nemo judges (4 calls)',
    calls: 4,
    steps: [
      { key: 'argue-120b', label: 'Argue · Nemo', model: VEXENO_MODELS.careful, parallel: 'debate' },
      { key: 'argue-qwen', label: 'Argue · Dextram', model: VEXENO_MODELS.verifier, parallel: 'debate' },
      { key: 'argue-20b', label: 'Argue · Spark', model: VEXENO_MODELS.fast, parallel: 'debate' },
      { key: 'judge', label: 'Judge · Nemo', model: VEXENO_MODELS.careful },
    ],
  },
  {
    id: 'vexeno-iv',
    label: 'Vexeno IV',
    strategy: 'orchestration',
    oneLiner: 'Full orchestration · Ironits 3×5 Full (15 calls)',
    calls: 15,
    steps: [],
  },
];

export function vexenoTier(id) {
  return VEXENO_TIERS.find((t) => t.id === id) ?? null;
}

/** Strip leaked model thinking from a step reply (GPT-OSS/Qwen style
 * reasoning inlined into content by some providers): harmony analysis
 * channel, <think>/<thinking>/<reasoning>/<analysis> blocks (closed or
 * unclosed), and a leading Thinking:/Reasoning: section that ends at a
 * Final/Decision/Answer label. Only the final decision survives; a
 * reply that is all thinking becomes empty and fails honestly. */
export function stripReasoningLeak(text) {
  let out = String(text ?? '');
  // Harmony format: keep only the final channel, drop analysis.
  const finalChannel = out.split(/<\|channel\|>\s*final\s*(?:<\|message\|>)?/i);
  if (finalChannel.length > 1) out = finalChannel[finalChannel.length - 1];
  out = out
    .replace(/<\|channel\|>\s*analysis[\s\S]*?(?=<\|channel\|>|<\|start\|>|$)/gi, '')
    .replace(/<\|(?:start|end|message|channel|return)\|>/gi, '')
    .replace(/<(think|thinking|reasoning|analysis|reflection)>[\s\S]*?<\/\1>/gi, '')
    // Unclosed thinking block: everything from the opener is thinking.
    .replace(/<(?:think|thinking|reasoning|analysis|reflection)>[\s\S]*$/i, '')
    // Leading labelled thinking section ending at a final label.
    .replace(
      /^\s*(?:thinking|reasoning|analysis|chain of thought)\s*:[\s\S]*?\n\s*(?:final answer|final decision|decision|answer)\s*:\s*/i,
      '',
    );
  return out.trim();
}

function trimText(text, maxChars) {
  const value = String(text ?? '').trim();
  if (value.length <= maxChars) return value;
  const note = ' [trimmed]';
  return value.slice(0, Math.max(0, maxChars - note.length)).trimEnd() + note;
}

/** Decision question from chat history: last user turn, with capped
 * recent context so follow-ups ("decide that one") still work. */
export function vexenoQuestion(messages) {
  const clean = (Array.isArray(messages) ? messages : []).filter(
    (m) => m && ['user', 'assistant'].includes(m.role) && String(m.content ?? '').trim(),
  );
  const lastUser = [...clean].reverse().find((m) => m.role === 'user');
  if (!lastUser) return '';
  const prior = clean.slice(0, clean.lastIndexOf(lastUser)).slice(-6);
  if (!prior.length) return trimText(lastUser.content, VEXENO_CAPS.question);
  const context = prior
    .map((m) => `${m.role === 'user' ? 'User' : 'Axlion'}: ${trimText(m.content, 600)}`)
    .join('\n');
  return trimText(
    `Recent context:\n${context}\n\nDecision needed:\n${lastUser.content}`,
    VEXENO_CAPS.question,
  );
}

const STEP_JOBS = {
  decide:
    'Decide carefully. Weigh the real options, name the main risk, then give one clear decision and the next action. If a fact is unknown, say so instead of inventing it.',
  verify:
    'You are the verifier. Check the draft decision below for wrong facts, missed options, hidden risks and logic gaps. Reply with: verdict (sound / fix needed), the exact fixes, and anything unverifiable. Do not rewrite the whole answer.',
  final:
    'Give the final decision now. Use the draft and the verification below: keep what survived checking, apply the fixes, drop what was wrong. One decision, main risk, next action. Do not mention drafts or verification.',
  judge:
    'You are the judge. Three models argued positions below. Pick the strongest decision, steal any better point from the losers, name the main risk and the next action. One decision only. Do not mention the debate unless a position failed.',
};

export function vexenoStepPrompt(tierId, step, question, prior = []) {
  const tier = vexenoTier(tierId);
  const lines = [
    `You are ${tier?.label ?? 'Vexeno'} in Axlion, a decision tier. Plain text, answer first, no markdown emphasis, no parenthetical asides. Output only the final decision: never output thinking, reasoning, analysis, chain-of-thought, or think blocks.`,
    '',
    `Question:\n${trimText(question, VEXENO_CAPS.question)}`,
  ];
  for (const p of prior) {
    if (p.status === 'done' && String(p.output ?? '').trim()) {
      lines.push('', `${p.label}:\n${trimText(p.output, VEXENO_CAPS.prior)}`);
    } else if (p.status === 'error') {
      lines.push('', `${p.label}: FAILED (${trimText(p.error, 200)}). Work without it and do not invent its output.`);
    }
  }
  const job = step.key.startsWith('argue-')
    ? 'Argue your own best decision for this question. Commit to one option, give your strongest reasons, name the biggest risk of your own pick and what would change your mind. Be concrete, no hedging list of every option.'
    : STEP_JOBS[step.key] ?? STEP_JOBS.decide;
  lines.push('', job);
  return lines.join('\n');
}

/**
 * Run a Vexeno I-III decision. callStep(step, prompt) resolves to
 * { output, actualModel?, providerLabel? } or throws.
 * Degradation is honest, never faked: a failed verifier leaves the
 * draft as final (labelled in the trace); a failed debater is named
 * to the judge; a failed judge combines the surviving positions.
 * Vexeno IV is full Ironits orchestration and is not run here.
 */
export async function runVexeno({ tierId, question, callStep } = {}) {
  const tier = vexenoTier(tierId);
  if (!tier) throw new Error(`Unknown Vexeno tier "${tierId}".`);
  if (tier.strategy === 'orchestration') {
    throw new Error('Vexeno IV is full Ironits orchestration: open Ironits on the Full preset (15 calls).');
  }
  const cleanQuestion = trimText(question, VEXENO_CAPS.question);
  if (!cleanQuestion) throw new Error('Vexeno needs a question to decide.');
  if (typeof callStep !== 'function') throw new Error('Vexeno runner needs a callStep function.');

  const trace = [];
  let callsMade = 0;
  const runStep = async (step, prior) => {
    callsMade += 1;
    try {
      const out = await callStep(step, vexenoStepPrompt(tierId, step, cleanQuestion, prior));
      const output = trimText(stripReasoningLeak(out?.output), VEXENO_CAPS.output);
      if (!output) throw new Error('empty reply');
      const done = {
        key: step.key, label: step.label, requestedModel: step.model,
        actualModel: out.actualModel ?? step.model,
        providerLabel: out.providerLabel ?? '', status: 'done', output,
      };
      trace.push(done);
      return done;
    } catch (err) {
      const failed = {
        key: step.key, label: step.label, requestedModel: step.model,
        actualModel: '', providerLabel: '', status: 'error',
        error: sanitizeProviderText(err?.message ?? err), output: '',
      };
      trace.push(failed);
      return failed;
    }
  };

  let text = '';
  let degraded = '';
  if (tier.strategy === 'careful') {
    const only = await runStep(tier.steps[0], []);
    if (only.status !== 'done') throw new Error(`Vexeno I failed: ${only.error}`);
    text = only.output;
  } else if (tier.strategy === 'verification') {
    const draft = await runStep(tier.steps[0], []);
    if (draft.status !== 'done') throw new Error(`Vexeno II decide step failed: ${draft.error}`);
    const verify = await runStep(tier.steps[1], [draft]);
    if (verify.status !== 'done') {
      text = draft.output;
      degraded = `Verification step failed (${verify.error}); showing the unverified 120B decision.`;
    } else {
      const final = await runStep(tier.steps[2], [draft, verify]);
      if (final.status === 'done') text = final.output;
      else {
        text = draft.output;
        degraded = `Final step failed (${final.error}); showing the draft decision. Verification said: ${trimText(verify.output, 600)}`;
      }
    }
  } else {
    // Debate: three positions in parallel, then the judge.
    const debaters = tier.steps.filter((s) => s.parallel === 'debate');
    const positions = await Promise.all(debaters.map((s) => runStep(s, [])));
    const alive = positions.filter((p) => p.status === 'done');
    if (!alive.length) {
      throw new Error(`Vexeno III debate failed: every debater errored (${positions.map((p) => p.error).join('; ')}).`);
    }
    const judge = await runStep(tier.steps[tier.steps.length - 1], positions);
    if (judge.status === 'done') {
      text = judge.output;
      const lost = positions.filter((p) => p.status !== 'done');
      if (lost.length) degraded = `${lost.map((p) => p.label).join(', ')} failed; the judge decided from the surviving positions.`;
    } else {
      text =
        'The judge step failed, so here are the surviving debate positions, unjudged:\n\n' +
        alive.map((p) => `${p.label}: ${trimText(p.output, 1500)}`).join('\n\n');
      degraded = `Judge step failed (${judge.error}).`;
    }
  }

  const lastDone = [...trace].reverse().find((s) => s.status === 'done');
  return {
    tier: tier.id, label: tier.label, strategy: tier.strategy,
    text, degraded, callsMade,
    model: lastDone?.actualModel ?? tier.steps[0].model,
    providerLabel: lastDone?.providerLabel ?? '',
    steps: trace.map(({ output, ...rest }) => rest),
  };
}
