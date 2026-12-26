import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CLUSTER_COLS,
  CLUSTER_HONEST_NOTE,
  CLUSTER_MODEL_VALUES,
  CLUSTER_ROWS,
  CLUSTER_SLOT_COUNT,
  clusterCallCount,
  clusterDigest,
  clusterSlotPrompt,
  defaultClusterSlots,
  finalClusterAnswer,
  normalizeClusterSlots,
  runClusterOrchestration,
} from '../shared/clusterOrchestration.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('grid is exactly 3 rows x 5 slots with only the 3 real text models', () => {
  assert.equal(CLUSTER_ROWS, 3);
  assert.equal(CLUSTER_COLS, 5);
  assert.equal(CLUSTER_SLOT_COUNT, 15);
  assert.deepEqual(CLUSTER_MODEL_VALUES, [
    'qwen/qwen3.8-27b',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
  ]);
  const full = defaultClusterSlots('full');
  assert.equal(full.length, 15);
  assert.ok(full.every((s) => CLUSTER_MODEL_VALUES.includes(s.model)));
  assert.match(CLUSTER_HONEST_NOTE, /15 slots, 3 real text models/);
  assert.match(CLUSTER_HONEST_NOTE, /SmolLM2 is not wired/);
});

test('lean default is 5 calls across all rows, full is 15, clear is 0', () => {
  assert.equal(clusterCallCount(defaultClusterSlots('lean')), 5);
  assert.equal(clusterCallCount(defaultClusterSlots('full')), 15);
  assert.equal(clusterCallCount(defaultClusterSlots('clear')), 0);
  const leanRows = new Set(
    defaultClusterSlots('lean').filter((s) => s.model !== 'off').map((s) => s.row),
  );
  assert.deepEqual([...leanRows].sort(), [0, 1, 2]);
});

test('normalize coerces garbage to 15 slots, unknown models become Off', () => {
  assert.equal(normalizeClusterSlots('junk').length, 15);
  assert.equal(clusterCallCount(normalizeClusterSlots(null)), 0);
  const slots = normalizeClusterSlots([
    { id: '0-0', model: 'qwen/qwen3.8-27b' },
    { id: '0-1', model: 'fake-model-9000' },
    { id: '9-9', model: 'qwen/qwen3.8-27b' },
  ]);
  assert.equal(slots.find((s) => s.id === '0-0').model, 'qwen/qwen3.8-27b');
  assert.equal(slots.find((s) => s.id === '0-1').model, 'off');
  assert.equal(clusterCallCount(slots), 1);
});

test('slot prompt carries task, lens and capped prior-row digest', () => {
  const slot = defaultClusterSlots('full').find((s) => s.id === '2-4');
  const prior = [
    { row: 0, col: 0, lens: 'Goal', status: 'done', output: 'x'.repeat(5000) },
    { row: 1, col: 1, lens: 'Draft', status: 'failed', output: 'must not appear' },
  ];
  const prompt = clusterSlotPrompt('Plan a rocket', slot, prior);
  assert.match(prompt, /Plan a rocket/);
  assert.match(prompt, /Final answer/);
  assert.match(prompt, /one final answer/);
  assert.ok(!prompt.includes('must not appear'));
  assert.ok(clusterDigest(prior).length <= 2400);
});

test('run goes row by row, off slots never call, final slot answers', async () => {
  const calls = [];
  const out = await runClusterOrchestration({
    task: 'Explain gravity simply',
    slots: defaultClusterSlots('lean'),
    staggerMs: 0,
    callSlot: async (slot, prompt) => {
      calls.push({ id: slot.id, row: slot.row, prompt });
      return { output: `${slot.lens} output`, actualModel: slot.model, providerLabel: 'Groq' };
    },
  });
  assert.equal(calls.length, 5);
  assert.deepEqual(calls.map((c) => c.row), [0, 1, 1, 2, 2]);
  // Row 2 prompts read Row 1 work; Row 3 prompts read Rows 1-2.
  assert.match(calls[1].prompt, /Goal output/);
  assert.match(calls[4].prompt, /Draft output/);
  assert.equal(out.callsMade, 5);
  assert.equal(out.final.text, 'Final answer output');
  assert.equal(out.final.source, 'final-slot');
  assert.equal(out.results.filter((r) => r.status === 'off').length, 10);
  assert.ok(out.results.every((r) => r.status !== 'done' || r.actualModel));
});

test('a failed slot reports exactly and the run continues', async () => {
  const out = await runClusterOrchestration({
    task: 'Task',
    slots: defaultClusterSlots('lean'),
    staggerMs: 0,
    callSlot: async (slot) => {
      if (slot.id === '1-1') throw new Error('Groq rate limit hit (429)');
      return { output: `${slot.lens} ok`, actualModel: slot.model };
    },
  });
  const failed = out.results.find((r) => r.id === '1-1');
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /429/);
  assert.equal(out.final.text, 'Final answer ok');
});

test('a row that produces nothing skips later rows instead of faking', async () => {
  const out = await runClusterOrchestration({
    task: 'Task',
    slots: defaultClusterSlots('lean'),
    staggerMs: 0,
    callSlot: async () => {
      throw new Error('backend down');
    },
  });
  assert.equal(out.results.find((r) => r.id === '0-0').status, 'failed');
  assert.equal(out.results.find((r) => r.id === '1-0').status, 'skipped');
  assert.equal(out.results.find((r) => r.id === '2-4').status, 'skipped');
  assert.equal(out.final, null);
  assert.equal(out.callsMade, 1);
});

test('stop aborts in-flight work and marks the rest stopped', async () => {
  const controller = new AbortController();
  const out = await runClusterOrchestration({
    task: 'Task',
    slots: defaultClusterSlots('full'),
    staggerMs: 0,
    signal: controller.signal,
    callSlot: async (slot, prompt, signal) => {
      if (slot.row === 0 && slot.col === 0) controller.abort();
      if (signal.aborted) {
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        throw err;
      }
      return { output: 'ok', actualModel: slot.model };
    },
  });
  assert.equal(out.stopped, true);
  assert.equal(out.final, null);
  assert.ok(out.results.some((r) => r.status === 'stopped'));
  assert.ok(out.results.filter((r) => r.row === 2).every((r) => r.status === 'stopped'));
});

test('empty task and all-off grid are exact errors, no calls', async () => {
  let calls = 0;
  const callSlot = async () => {
    calls++;
    return { output: 'ok' };
  };
  await assert.rejects(
    runClusterOrchestration({ task: '  ', slots: defaultClusterSlots('lean'), callSlot }),
    /text bar/,
  );
  await assert.rejects(
    runClusterOrchestration({ task: 'Task', slots: defaultClusterSlots('clear'), callSlot }),
    /Every slot is Off/,
  );
  assert.equal(calls, 0);
});

test('final answer falls back to combined last row with a label', () => {
  const final = finalClusterAnswer([
    { row: 1, col: 0, lens: 'Outline', status: 'done', output: 'A' },
    { row: 1, col: 1, lens: 'Draft', status: 'done', output: 'B' },
  ]);
  assert.equal(final.source, 'combined-row');
  assert.match(final.text, /Final answer slot was off or failed/);
  assert.equal(finalClusterAnswer([]), null);
});

test('Ironits (internal cluster view) wires the text bar above the node cards', () => {
  const app = read('../src/App.tsx');
  const component = read('../src/ClusterOrchestration.tsx');
  const styles = read('../src/styles.css');
  assert.match(app, /const ClusterOrchestration = lazy\(\(\) => import\('\.\/ClusterOrchestration'\)\)/);
  assert.match(app, /<ClusterOrchestration ownerId=\{profile\.ownerId\} onQueueGrolo=/);
  assert.ok(
    app.indexOf('<ClusterOrchestration') < app.indexOf('Ironits Studio'),
    'text bar renders before the status cards',
  );
  assert.match(component, /Ironits text bar/);
  // Afraz 2026-12-21: Model Cluster renamed Ironits in UI; internal
  // view/route/storage ids stay 'cluster' so nothing breaks.
  assert.match(app + readFileSync(new URL('../shared/axlionApps.mjs', import.meta.url), 'utf8'), /label: '(?:Ironits|Arkons|AstraOS|Animatus 2\.1|n4m 1\.1)'/);
  assert.match(readFileSync(new URL('../shared/axlionApps.mjs', import.meta.url), 'utf8'), /view: 'cluster'.*Agents make websites & previews/s);
  assert.doesNotMatch(app + component, /Model Cluster/);
  assert.match(component, /3 rows × 5 slots/);
  assert.match(component, /mode: 'neois'/);
  assert.match(component, /Answered · \$\{result\.actualModel\}/);
  assert.match(styles, /\.cluster-grid \{[^}]*repeat\(5,/);
});

test('Ironits IV stripping: slot reasoning never reaches final', async () => {
  const { runClusterOrchestration: run, defaultClusterSlots: slots } =
    await import('../shared/clusterOrchestration.mjs');
  const out = await run({
    task: 'Decide ship day', slots: slots('full'), staggerMs: 0,
    callSlot: async (slot) => ({ output:
      `We need to decide.\nThe user is asking.\nLet me weigh options.\nDecision: ship Monday (${slot.lens}).\nWhy: tests.\nRisk: deploy.\nNext: freeze.` }),
  });
  assert.doesNotMatch(out.final.text, /We need|user is asking|Let me weigh/);
  assert.match(out.final.text, /Decision: ship Monday/);
  for (const r of out.results.filter((x) => x.status === 'done')) {
    assert.doesNotMatch(r.output, /We need|Let me weigh/);
  }
});
