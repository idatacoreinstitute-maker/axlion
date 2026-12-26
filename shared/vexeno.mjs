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
    oneLiner: 'Decides careful · one Kobi call',
    calls: 1,
    steps: [
      { key: 'decide', label: 'Decide (careful)', model: VEXENO_MODELS.careful },
    ],
  },
  {
    id: 'vexeno-ii',
    label: 'Vexeno II',
    strategy: 'verification',
    oneLiner: 'Decides + verification · Kobi → Dextram checks → Kobi final (3 calls)',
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
    oneLiner: 'Ironits debate · Kobi vs Dextram vs Astra, Kobi judges (4 calls)',
    calls: 4,
    steps: [
      { key: 'argue-120b', label: 'Argue · Kobi', model: VEXENO_MODELS.careful, parallel: 'debate' },
      { key: 'argue-qwen', label: 'Argue · Dextram', model: VEXENO_MODELS.verifier, parallel: 'debate' },
      { key: 'argue-20b', label: 'Argue · Astra', model: VEXENO_MODELS.fast, parallel: 'debate' },
      { key: 'judge', label: 'Judge · Kobi', model: VEXENO_MODELS.careful },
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

/** Exact final formats. Decision steps must land all four labels;
 * the verifier must land Verdict/Fixes. Anything before the first
 * required label is preamble/reasoning and is discarded. */
export const VEXENO_DECISION_LABELS = ['Decision', 'Why', 'Risk', 'Next'];
export const VEXENO_VERIFY_LABELS = ['Verdict', 'Fixes'];

const META_LINE = /^\s*(?:we need to\b|the user (?:is|wants|asks|asked|needs)\b|let me (?:think|weigh|consider|analyze|analyse|decide)\b|i need to (?:decide|think|weigh|consider|analyze|analyse)\b|first,?\s+(?:i|we) (?:need|should|must)\b|considering (?:the|each|all) options?\b|weighing (?:the|each|all) options?\b|my reasoning\b|reasoning\s*:|thinking\s*:|analysis\s*:|chain of thought\s*:|step \d+\s*[:.]\s*(?:i|we)\b)/i;

function stripTaggedThinking(text) {
  let out = String(text ?? '');
  const finalChannel = out.split(/<\|channel\|>\s*final\s*(?:<\|message\|>)?/i);
  if (finalChannel.length > 1) out = finalChannel[finalChannel.length - 1];
  return out
    .replace(/<\|channel\|>\s*analysis[\s\S]*?(?=<\|channel\|>|<\|start\|>|$)/gi, '')
    .replace(/<\|(?:start|end|message|channel|return)\|>/gi, '')
    .replace(/<(think|thinking|reasoning|analysis|reflection)>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:think|thinking|reasoning|analysis|reflection)>[\s\S]*$/i, '');
}

function stripMetaNarration(text) {
  const kept = [];
  for (const para of String(text ?? '').split(/\n{2,}/)) {
    const lines = para.split('\n').filter((line) => !META_LINE.test(line));
    const joined = lines.join('\n').trim();
    if (joined) kept.push(joined);
  }
  return kept.join('\n\n').trim();
}

/** Extract from the first required label, discarding any preamble
 * (plain-prose reasoning included). Null when no label is present. */
export function extractVexenoFinal(text, labels = VEXENO_DECISION_LABELS) {
  const clean = stripTaggedThinking(text);
  const first = labels[0];
  const re = new RegExp(`(?:^|\\n)\\s*(?:final\\s+)?${first}\\s*:`, 'i');
  const m = clean.match(re);
  if (!m) return null;
  const start = clean.indexOf(m[0]) + (m[0].startsWith('\n') ? 1 : 0);
  let out = clean.slice(start).trim();
  // Normalize "Final decision:" to "Decision:".
  out = out.replace(/^final\s+decision\s*:/i, 'Decision:');
  out = stripMetaNarration(out);
  return out || null;
}

export function vexenoLabelsForStep(stepKey) {
  return stepKey === 'verify' ? VEXENO_VERIFY_LABELS : VEXENO_DECISION_LABELS;
}

/** True only when every required label is present, in order, with
 * non-empty content. Reasoning narration alone never passes. */
export function vexenoFormatOk(text, stepKey) {
  const labels = vexenoLabelsForStep(stepKey);
  const extracted = extractVexenoFinal(text, labels);
  if (!extracted) return false;
  let pos = -1;
  for (const label of labels) {
    const re = new RegExp(`(?:^|\\n)\\s*${label}\\s*:\\s*(\\S[\\s\\S]*?)(?=\\n\\s*(?:${labels.join('|')})\\s*:|$)`, 'i');
    const m = extracted.match(re);
    if (!m || !m[1].trim()) return false;
    const idx = extracted.indexOf(m[0]);
    if (idx < pos) return false;
    pos = idx;
  }
  return true;
}

/** Strip leaked model thinking from a step reply: tagged thinking,
 * harmony analysis, plain-prose meta-narration ("We need to decide…",
 * "The user is asking…", "Let me weigh…"), and any preamble before a
 * Decision:/Verdict: final format. A reply that is all reasoning
 * becomes empty and fails honestly. */
export function stripReasoningLeak(text) {
  const extracted = extractVexenoFinal(text, VEXENO_DECISION_LABELS)
    ?? extractVexenoFinal(text, VEXENO_VERIFY_LABELS);
  if (extracted) return extracted;
  let out = stripTaggedThinking(text)
    .replace(
      /^\s*(?:thinking|reasoning|analysis|chain of thought)\s*:[\s\S]*?\n\s*(?:final answer|final decision|decision|answer)\s*:\s*/i,
      '',
    );
  return stripMetaNarration(out);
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

const DECISION_FORMAT =
  'Reply in EXACTLY this format and nothing else, no preamble, no reasoning narration:\n' +
  'Decision: <one clear decision>\nWhy: <strongest reasons>\nRisk: <main risk>\nNext: <next action>';
const VERIFY_FORMAT =
  'Reply in EXACTLY this format and nothing else, no preamble, no reasoning narration:\n' +
  'Verdict: <sound / fix needed>\nFixes: <exact fixes, or none>\nUnverifiable: <anything unverifiable, or none>';

const STEP_JOBS = {
  decide:
    'Decide carefully and commit to one option. If a fact is unknown, say so in Risk instead of inventing it.\n' + DECISION_FORMAT,
  verify:
    'You are the verifier. Check the draft decision below for wrong facts, missed options, hidden risks and logic gaps. Do not rewrite the whole answer.\n' + VERIFY_FORMAT,
  final:
    'Give the final decision now. Use the draft and the verification below: keep what survived checking, apply the fixes, drop what was wrong. Do not mention drafts or verification.\n' + DECISION_FORMAT,
  judge:
    'You are the judge. Three positions were argued below. Pick the strongest decision, steal any better point from the losers. One decision only. Do not mention the debate unless a position failed.\n' + DECISION_FORMAT,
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
    ? 'Argue your own best decision for this question. Commit to one option, be concrete, no hedging list of every option.\n' + DECISION_FORMAT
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
    const basePrompt = vexenoStepPrompt(tierId, step, cleanQuestion, prior);
    let lastError = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      callsMade += 1;
      try {
        const prompt = attempt === 0 ? basePrompt
          : basePrompt + '\n\nCORRECTION: your previous reply explained reasoning or missed the required format, so it was discarded. Reply ONLY in the exact required format above. No preamble, no reasoning narration.';
        const out = await callStep(step, prompt);
        const labels = vexenoLabelsForStep(step.key);
        const extracted = extractVexenoFinal(out?.output, labels);
        const output = trimText(extracted ?? stripReasoningLeak(out?.output), VEXENO_CAPS.output);
        if (!output || !vexenoFormatOk(output, step.key)) {
          lastError = 'reasoning-only reply (no proper final format)';
          continue; // one corrective retry, then honest failure
        }
        const done = {
          key: step.key, label: step.label, requestedModel: step.model,
          actualModel: out.actualModel ?? step.model,
          providerLabel: out.providerLabel ?? '', status: 'done', output,
        };
        trace.push(done);
        return done;
      } catch (err) {
        lastError = sanitizeProviderText(err?.message ?? err);
        break; // provider errors are not format retries
      }
    }
    const failed = {
      key: step.key, label: step.label, requestedModel: step.model,
      actualModel: '', providerLabel: '', status: 'error',
      error: lastError || 'empty reply', output: '',
    };
    trace.push(failed);
    return failed;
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
      degraded = `Verification step failed (${verify.error}); showing the unverified draft decision.`;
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
