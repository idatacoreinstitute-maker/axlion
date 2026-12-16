// Model Cluster text bar + orchestration (Afraz 2026-12-15): the cluster
// was "basically useless" as separate status cards with only Grolo having
// a text bar. Now one text bar runs the models together, row by row:
// 3 rows x 5 slots (Understand -> Build -> Check + final). Honest slots:
// only three text models are wired, so slots reuse them or sit Off; each
// active slot is one real lean call and shows the model/provider that
// actually answered (the fallback chain may substitute).
import { useMemo, useRef, useState } from 'react';
import { callFunction, isAbortError, load, save } from './lib';
import {
  CLUSTER_CAPS,
  CLUSTER_HONEST_NOTE,
  CLUSTER_ROW_DEFS,
  CLUSTER_TEXT_MODELS,
  clusterCallCount,
  defaultClusterSlots,
  normalizeClusterSlots,
  runClusterOrchestration,
  type ClusterSlot,
  type ClusterSlotResult,
} from '../shared/clusterOrchestration.mjs';

interface ChatResponse {
  model: string;
  providerLabel?: string;
  message: { content: string | null };
}

const storageKey = (ownerId: string) => `clusterSlots:${ownerId}`;

function idleResults(slots: ClusterSlot[]): ClusterSlotResult[] {
  return slots.map((slot) => ({
    ...slot,
    status: slot.model === 'off' ? 'off' : 'queued',
    output: '',
    error: '',
    actualModel: '',
    providerLabel: '',
    elapsedMs: null,
  }));
}

export default function ClusterOrchestration({ ownerId }: { ownerId: string }) {
  const [task, setTask] = useState('');
  const [slots, setSlots] = useState<ClusterSlot[]>(() =>
    normalizeClusterSlots(load(storageKey(ownerId), defaultClusterSlots('lean'))),
  );
  const [results, setResults] = useState<ClusterSlotResult[]>(() => idleResults(slots));
  const [running, setRunning] = useState(false);
  const [finalText, setFinalText] = useState('');
  const [runNote, setRunNote] = useState('');
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const calls = useMemo(() => clusterCallCount(slots), [slots]);
  const resultById = useMemo(
    () => new Map(results.map((r) => [r.id, r])),
    [results],
  );

  function applySlots(next: ClusterSlot[]) {
    const normalized = normalizeClusterSlots(next);
    setSlots(normalized);
    save(storageKey(ownerId), normalized);
    if (!running) setResults(idleResults(normalized));
  }

  function setSlotModel(id: string, model: string) {
    applySlots(slots.map((s) => (s.id === id ? { ...s, model } : s)));
  }

  async function run() {
    const clean = task.trim();
    if (!clean || running) return;
    if (calls === 0) {
      setRunNote('Every slot is Off. Pick the Lean or Full preset, or turn a slot on.');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setFinalText('');
    setCopied(false);
    setRunNote(
      `Running ${calls} real model call${calls === 1 ? '' : 's'}, row by row. ` +
        'Free-tier limits apply; a failed slot shows its exact error.',
    );
    try {
      const out = await runClusterOrchestration({
        task: clean,
        slots,
        signal: controller.signal,
        onUpdate: setResults,
        callSlot: async (slot, prompt, signal) => {
          const data = await callFunction<ChatResponse>('chat', {
            body: {
              mode: 'neois',
              callType: slot.row === 2 ? 'synthesis' : 'worker',
              model: slot.model,
              prompt,
            },
            signal,
          });
          return {
            output: data.message.content ?? '',
            actualModel: data.model,
            providerLabel: data.providerLabel ?? '',
          };
        },
      });
      setResults(out.results);
      if (out.stopped) {
        setRunNote(`Stopped. ${out.callsMade} call${out.callsMade === 1 ? '' : 's'} finished before the stop; nothing else was started.`);
      } else if (out.final) {
        setFinalText(out.final.text);
        setRunNote(
          `Done: ${out.callsMade} real call${out.callsMade === 1 ? '' : 's'}. ` +
            (out.final.source === 'final-slot'
              ? 'Final answer came from the Row 3 Final answer slot.'
              : 'Final answer combined from the last finished row, no extra call.'),
        );
      } else {
        setRunNote('No slot produced output. The exact errors are on the slots below; nothing was faked.');
      }
    } catch (err) {
      if (!isAbortError(err)) {
        setRunNote(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setRunning(false);
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  async function copyFinal() {
    try {
      await navigator.clipboard.writeText(finalText);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="panel cluster-orchestration">
      <div className="panel-head">
        <div>
          <h2>Cluster text bar</h2>
          <p className="muted">
            One task, models orchestrated row by row: 3 rows × 5 slots.
            Row 1 understands, Row 2 builds from it, Row 3 checks and lands
            the final answer.
          </p>
        </div>
      </div>

      <div className="cluster-textbar">
        <textarea
          value={task}
          onChange={(e) => setTask(e.target.value.slice(0, CLUSTER_CAPS.task))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void run();
            }
          }}
          placeholder="Give the cluster a task… (Enter runs it, Shift+Enter for a new line)"
          rows={2}
          aria-label="Cluster task"
        />
        {running ? (
          <button className="primary-button" onClick={stop}>
            ■ Stop
          </button>
        ) : (
          <button
            className="primary-button"
            onClick={() => void run()}
            disabled={!task.trim() || calls === 0}
          >
            Run cluster
          </button>
        )}
      </div>

      <div className="cluster-presets">
        <button
          className="ghost-button"
          disabled={running}
          onClick={() => applySlots(defaultClusterSlots('lean'))}
        >
          Lean · 5 calls
        </button>
        <button
          className="ghost-button"
          disabled={running}
          onClick={() => applySlots(defaultClusterSlots('full'))}
        >
          Full · 15 calls
        </button>
        <button
          className="ghost-button"
          disabled={running}
          onClick={() => applySlots(defaultClusterSlots('clear'))}
        >
          All off
        </button>
        <span className="muted small">
          Next run: {calls} real call{calls === 1 ? '' : 's'}. {CLUSTER_HONEST_NOTE}
        </span>
      </div>

      {runNote && <p className="honest-note">{runNote}</p>}

      {CLUSTER_ROW_DEFS.map((rowDef, row) => (
        <div key={rowDef.key} className="cluster-row">
          <h3>
            {rowDef.label} <span className="muted small">— {rowDef.job}</span>
          </h3>
          <div className="cluster-grid">
            {slots
              .filter((s) => s.row === row)
              .map((slot) => {
                const result = resultById.get(slot.id);
                const status = result?.status ?? (slot.model === 'off' ? 'off' : 'queued');
                return (
                  <article
                    key={slot.id}
                    className={`cluster-slot cluster-slot-${status}`}
                  >
                    <div className="cluster-slot-head">
                      <strong>{slot.lens}</strong>
                      <span className={`badge badge-${status === 'done' ? 'done' : status === 'failed' ? 'failed' : status === 'running' ? 'running' : 'unknown'}`}>
                        {status}
                      </span>
                    </div>
                    <select
                      value={slot.model}
                      disabled={running}
                      onChange={(e) => setSlotModel(slot.id, e.target.value)}
                      aria-label={`${rowDef.label} ${slot.lens} model`}
                    >
                      <option value="off">Off · no call</option>
                      {CLUSTER_TEXT_MODELS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    {result?.output && (
                      <p className="cluster-slot-output">{result.output}</p>
                    )}
                    {result?.error && <p className="error-note">{result.error}</p>}
                    {(result?.actualModel || result?.elapsedMs != null) && (
                      <p className="muted small">
                        {result.actualModel &&
                          `Answered by ${result.actualModel}${result.providerLabel ? ` via ${result.providerLabel}` : ''}`}
                        {result.elapsedMs != null &&
                          ` · ${(result.elapsedMs / 1000).toFixed(1)}s`}
                      </p>
                    )}
                  </article>
                );
              })}
          </div>
        </div>
      ))}

      {finalText && (
        <div className="cluster-final">
          <div className="panel-head">
            <h3>Final answer</h3>
            <button className="ghost-button" onClick={() => void copyFinal()}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="cluster-final-text">{finalText}</p>
        </div>
      )}
    </section>
  );
}
