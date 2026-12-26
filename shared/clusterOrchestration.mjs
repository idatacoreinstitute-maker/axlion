// Ironits orchestration (Afraz 2026-12-15): one text bar, models
// working together row by row — 3 rows x 5 slots. Honest slots: Axlion
// has exactly THREE wired text models, so the 15 slots are orchestration
// lanes that reuse those models (or sit Off). No slot pretends to be a
// distinct model, and SmolLM2 (not wired), Grolo (video) and Animatus
// (canvas) are not text slots. Every active slot is one real lean call;
// the caller reports the model/provider that actually answered, because
// the provider fallback chain may substitute.

import { stripReasoningLeak } from './vexeno.mjs';

export const CLUSTER_ROWS = 3;
export const CLUSTER_COLS = 5;
export const CLUSTER_SLOT_COUNT = CLUSTER_ROWS * CLUSTER_COLS;

export const CLUSTER_TEXT_MODELS = [
  { value: 'qwen/qwen3.8-27b', label: 'Axlion Dextram 3.2' },
  { value: 'openai/gpt-oss-120b', label: 'Kobi 1.0' },
  { value: 'openai/gpt-oss-20b', label: 'Astra 1.0' },
];
export const CLUSTER_MODEL_VALUES = CLUSTER_TEXT_MODELS.map((m) => m.value);

export const CLUSTER_ROW_DEFS = [
  {
    key: 'understand',
    label: 'Row 1 · Understand',
    job: 'Understand the task before solving it.', role: 'Scouts',
    lenses: ['Goal', 'Constraints', 'Unknowns', 'Options', 'Success test'],
  },
  {
    key: 'build',
    label: 'Row 2 · Build',
    job: 'Build the answer from Row 1.', role: 'Builders',
    lenses: ['Outline', 'Draft', 'Details', 'Edge cases', 'Next actions'],
  },
  {
    key: 'check',
    label: 'Row 3 · Check + final',
    job: 'Check Row 2, then land one final answer.', role: 'Checkers',
    lenses: ['Accuracy', 'Gaps', 'Simplify', 'Risks', 'Final answer'],
  },
];

export const CLUSTER_CAPS = {
  task: 1600,
  digest: 2400,
  digestPerSlot: 520,
  output: 4000,
};

// Orchestra roles, neat and fixed — never random: Scouts understand,
// Builders build, Checkers check, the Conductor merges one tidy final.
export const CLUSTER_CONDUCTOR = {
  label: 'Conductor',
  role: 'Merges the orchestra into one neat final answer',
  mergeRules: [
    'One final answer, in order, no slot/row/lens talk',
    'Duplicate lines removed, blank-line mess tidied',
    'Checked work wins over unchecked drafts',
  ],
};
export const CLUSTER_GROLO_CELL = {
  id: 'grolo', label: 'Grolo Macher 1.0', role: 'Video cell',
  note: 'Video, not a text slot. Queuing burns GPU time, so it needs your approval tap first, then grain preview approval before refine.',
  lengths: [5, 10, 15, 20],
};
export function planClusterGroloCell({ prompt, durationSeconds = 10, approved } = {}) {
  const clean = String(prompt ?? '').trim();
  if (!clean) return { status:'invalid', errors:['Describe the Grolo clip first.'], action:null };
  if (durationSeconds > 20) return { status:'invalid', errors:['Grolo clips are limited to 20 seconds for now.'], action:null };
  if (!CLUSTER_GROLO_CELL.lengths.includes(durationSeconds)) return { status:'invalid', errors:[`Grolo lengths are ${CLUSTER_GROLO_CELL.lengths.join(' / ')} seconds for now.`], action:null };
  if (approved !== true) return { status:'awaiting-approval', action:null,
    approvalQuestion:`Queue Grolo ${durationSeconds}s clip "${clean.slice(0,80)}"? GPU queue, grain preview stops for your approval before refine.` };
  return { status:'ready', errors:[], action:{ type:'queue-grolo', prompt:clean.slice(0,2000), durationSeconds, steps:4, preview240:true } };
}
/** Tidy merge text: trim, collapse blank mess, drop duplicate lines. */
export function tidyClusterText(text, maxChars = CLUSTER_CAPS.output) {
  const seen = new Set(); const lines = [];
  for (const raw of String(text ?? '').replace(/\r\n/g,'\n').split('\n')) {
    const line = raw.replace(/[ \t]+$/,'');
    const key = line.trim().toLowerCase();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    if (!key && (!lines.length || !lines[lines.length-1].trim())) continue;
    lines.push(line);
  }
  return trimText(lines.join('\n').trim(), maxChars);
}
export const CLUSTER_HONEST_NOTE =
  '15 slots, 3 real text models: slots are orchestration lanes that reuse ' +
  'Axlion Dextram 3.2, Kobi 1.0 and Astra 1.0. Off slots make no call. ' +
  'SmolLM2 is not wired, Grolo makes video and Animatus makes canvas ' +
  'animation, so none of them are text slots here.';

function trimText(text, maxChars) {
  const value = String(text ?? '').trim();
  if (value.length <= maxChars) return value;
  const note = ' [trimmed]';
  return value.slice(0, Math.max(0, maxChars - note.length)).trimEnd() + note;
}

/** Lean default: 5 real calls forming one pipeline across all 3 rows. */
const LEAN_ACTIVE = new Set(['0-0', '1-0', '1-1', '2-0', '2-4']);

export function defaultClusterSlots(preset = 'lean') {
  const slots = [];
  for (let row = 0; row < CLUSTER_ROWS; row++) {
    for (let col = 0; col < CLUSTER_COLS; col++) {
      const id = `${row}-${col}`;
      const active =
        preset === 'full' ? true : preset === 'clear' ? false : LEAN_ACTIVE.has(id);
      slots.push({
        id,
        row,
        col,
        lens: CLUSTER_ROW_DEFS[row].lenses[col],
        model: active
          ? CLUSTER_MODEL_VALUES[(row + col) % CLUSTER_MODEL_VALUES.length]
          : 'off',
      });
    }
  }
  return slots;
}

/** Coerce stored/user config to exactly 15 honest slots. Unknown models
 * become Off — never a silently substituted fake model. */
export function normalizeClusterSlots(input) {
  const byId = new Map(
    (Array.isArray(input) ? input : [])
      .filter((s) => s && typeof s.id === 'string')
      .map((s) => [s.id, s]),
  );
  return defaultClusterSlots('clear').map((slot) => {
    const saved = byId.get(slot.id);
    const model = saved?.model;
    return {
      ...slot,
      model: CLUSTER_MODEL_VALUES.includes(model) ? model : 'off',
    };
  });
}

export function activeClusterSlots(slots) {
  return normalizeClusterSlots(slots).filter((s) => s.model !== 'off');
}

export function clusterCallCount(slots) {
  return activeClusterSlots(slots).length;
}

/** Compact, capped digest of finished slot outputs for the next row. */
export function clusterDigest(results, maxChars = CLUSTER_CAPS.digest) {
  const done = (Array.isArray(results) ? results : []).filter(
    (r) => r && r.status === 'done' && String(r.output ?? '').trim(),
  );
  if (!done.length) return '';
  const lines = done.map(
    (r) =>
      `${CLUSTER_ROW_DEFS[r.row].label.split('·')[1].trim()} / ${r.lens}: ` +
      trimText(r.output, CLUSTER_CAPS.digestPerSlot),
  );
  return trimText(lines.join('\n'), maxChars);
}

export function clusterSlotPrompt(task, slot, priorResults = []) {
  const row = CLUSTER_ROW_DEFS[slot.row];
  const digest = clusterDigest(priorResults);
  const isFinal = slot.row === 2 && slot.col === 4;
  const lines = [
    'You are one slot in Axlion Ironits, an orchestra of models working row by row.',
    `Your row: ${row.label}. ${row.job}`,
    `Your lens: ${slot.lens}. Do only this lens, briefly and concretely.`,
    '',
    `Task: ${trimText(task, CLUSTER_CAPS.task)}`,
  ];
  if (digest) {
    lines.push('', 'Work from the rows before you:', digest);
  }
  lines.push(
    '',
    isFinal
      ? 'Write the one final answer for the user now. Use the checked work above, fix what the check row flagged, and do not mention slots, rows or lenses. No preamble, no reasoning narration: final answer only.'
      : 'Reply with your lens result only. No preamble, no repeating the whole task.',
  );
  return lines.join('\n');
}

/** Final answer without an extra call: the Final-answer slot when it ran,
 * otherwise the last row that produced output, labelled as combined. */
export function conductorMerge(results) {
  const done = (Array.isArray(results) ? results : []).filter(
    (r) => r && r.status === 'done' && String(r.output ?? '').trim(),
  );
  if (!done.length) return null;
  const finalSlot = done.find((r) => r.row === 2 && r.col === 4);
  if (finalSlot) {
    return { text: tidyClusterText(stripReasoningLeak(finalSlot.output)), source: 'final-slot' };
  }
  const lastRow = Math.max(...done.map((r) => r.row));
  const rowDone = done.filter((r) => r.row === lastRow);
  if (rowDone.length === 1) {
    return { text: tidyClusterText(stripReasoningLeak(rowDone[0].output)), source: 'single-slot' };
  }
  return {
    text:
      'Combined from the last finished row (the Final answer slot was off or failed):\n\n' +
      rowDone.map((r) => `${r.lens}: ${tidyClusterText(stripReasoningLeak(r.output), 1200)}`).join('\n\n'),
    source: 'combined-row',
  };
}

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    if (!ms || signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

function abortError() {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

/**
 * Run the grid row by row. Slots in a row run together, staggered to
 * respect free-tier per-minute limits; the next row reads a capped
 * digest of every finished slot before it. Off slots never call. A
 * failed slot is reported exactly and the run continues; if an active
 * row produces nothing, later active rows are skipped (no input) rather
 * than faked. Stop aborts in-flight calls and marks the rest stopped.
 *
 * callSlot(slot, prompt, signal) must resolve to
 * { output, actualModel?, fallback? } or throw.
 */
export async function runClusterOrchestration({
  task,
  slots,
  callSlot,
  signal,
  staggerMs = 500,
  onUpdate,
} = {}) {
  const cleanTask = trimText(task, CLUSTER_CAPS.task);
  if (!cleanTask) throw new Error('Type a task in the Ironits text bar first.');
  if (typeof callSlot !== 'function') throw new Error('Ironits runner needs a callSlot function.');
  const grid = normalizeClusterSlots(slots);
  if (!grid.some((s) => s.model !== 'off')) {
    throw new Error('Every slot is Off. Turn at least one slot on (Lean or Full preset).');
  }

  const results = new Map(
    grid.map((slot) => [
      slot.id,
      {
        ...slot,
        status: slot.model === 'off' ? 'off' : 'queued',
        output: '',
        error: '',
        actualModel: '',
        fallback: false,
        elapsedMs: null,
      },
    ]),
  );
  const emit = () => onUpdate?.([...results.values()]);
  emit();

  let priorResults = [];
  let sawActiveRow = false;
  let stopped = false;

  for (let row = 0; row < CLUSTER_ROWS; row++) {
    const rowSlots = grid.filter((s) => s.row === row && s.model !== 'off');
    if (!rowSlots.length) continue;
    if (stopped || signal?.aborted) {
      for (const slot of rowSlots) results.get(slot.id).status = 'stopped';
      emit();
      continue;
    }
    if (sawActiveRow && !priorResults.some((r) => r.status === 'done')) {
      for (const slot of rowSlots) {
        const result = results.get(slot.id);
        result.status = 'skipped';
        result.error = 'Skipped: the row before produced no output to work from.';
      }
      emit();
      continue;
    }
    sawActiveRow = true;

    await Promise.all(
      rowSlots.map(async (slot, index) => {
        const result = results.get(slot.id);
        if (index > 0) await sleep(staggerMs * index, signal);
        if (signal?.aborted) {
          result.status = 'stopped';
          emit();
          return;
        }
        result.status = 'running';
        emit();
        const started = Date.now();
        try {
          const out = await callSlot(
            slot,
            clusterSlotPrompt(cleanTask, slot, priorResults),
            signal,
          );
          if (signal?.aborted) throw abortError();
          const output = trimText(stripReasoningLeak(out?.output), CLUSTER_CAPS.output);
          if (!output) throw new Error(`${slot.lens} slot returned an empty reply.`);
          result.status = 'done';
          result.output = output;
          result.actualModel = String(out?.actualModel ?? '');
          result.fallback = out?.fallback === true;
        } catch (err) {
          if (signal?.aborted || err?.name === 'AbortError') {
            result.status = 'stopped';
            stopped = true;
          } else {
            result.status = 'failed';
            result.error = err instanceof Error ? err.message : String(err);
          }
        } finally {
          result.elapsedMs = Date.now() - started;
          emit();
        }
      }),
    );

    priorResults = [...results.values()].filter((r) => r.row <= row);
    if (signal?.aborted) stopped = true;
  }

  const all = [...results.values()];
  return {
    task: cleanTask,
    results: all,
    final: stopped ? null : finalClusterAnswer(all),
    callsMade: all.filter((r) => ['done', 'failed'].includes(r.status)).length,
    stopped,
  };
}

/** Back-compat name; the Conductor merge is the one final answer. */
export const finalClusterAnswer = conductorMerge;
