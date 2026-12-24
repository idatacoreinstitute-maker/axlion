// Ironits text bar + orchestration (Afraz 2026-12-15): the cluster
// was "basically useless" as separate status cards with only Grolo having
// a text bar. Now one text bar runs the models together, row by row:
// 3 rows x 5 slots (Understand -> Build -> Check + final). Honest slots:
// only three text models are wired, so slots reuse them or sit Off; each
// active slot is one real lean call and shows the model/provider that
// actually answered (the fallback chain may substitute).
import { useEffect, useMemo, useRef, useState } from 'react';
import { callFunction, isAbortError, load, save } from './lib';
import {
  CLUSTER_CAPS,
  CLUSTER_CONDUCTOR,
  CLUSTER_GROLO_CELL,
  CLUSTER_HONEST_NOTE,
  CLUSTER_ROW_DEFS,
  CLUSTER_TEXT_MODELS,
  clusterCallCount,
  defaultClusterSlots,
  normalizeClusterSlots,
  planClusterGroloCell,
  runClusterOrchestration,
  type ClusterSlot,
  type ClusterSlotResult,
} from '../shared/clusterOrchestration.mjs';
import { planCloudflarePagesWebsite } from '../shared/cloudflarePages.mjs';
import { extractWebsiteHtml, websiteNameFromHtml } from '../shared/dextramPublish.mjs';
import { planLightningComputerLane } from '../shared/lightningRestart.mjs';
import {
  PUBLISH_STAGES, SITE_EXAMPLES, makeReceipt, normalizeReceipts,
  normalizeSiteDraft, publishFailureCopy, publishFingerprint, publishGuard,
  liveVsPreview, receiptLine, recoveryDecision, refreshRecovery,
  unfinishedSections, upsertReceipt, vaguePromptHelp, type PublishReceipt,
} from '../shared/ironitsGoldenPath.mjs';

interface ChatResponse {
  model: string;
  fallback?: boolean;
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
    fallback: false,
    elapsedMs: null,
  }));
}

export default function ClusterOrchestration({ ownerId, onQueueGrolo }: {
  ownerId: string;
  onQueueGrolo?: (prompt: string, durationSeconds: number) => { deduped: boolean };
}) {
  const draftKey = `ironitsDraft:${ownerId}`;
  const receiptsKey = `ironitsReceipts:${ownerId}`;
  const [draft0] = useState(() => normalizeSiteDraft(load(draftKey, null)));
  const [task, setTask] = useState(draft0.task);
  const [slots, setSlots] = useState<ClusterSlot[]>(() =>
    normalizeClusterSlots(load(storageKey(ownerId), defaultClusterSlots('lean'))),
  );
  const [results, setResults] = useState<ClusterSlotResult[]>(() => idleResults(slots));
  const [running, setRunning] = useState(false);
  const [finalText, setFinalText] = useState('');
  const [runNote, setRunNote] = useState('');
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const [groloSeconds, setGroloSeconds] = useState(10);
  const [groloAsk, setGroloAsk] = useState('');
  const [groloNote, setGroloNote] = useState('');
  const [siteName, setSiteName] = useState(draft0.siteName);
  const [siteHtml, setSiteHtml] = useState(draft0.siteHtml);
  const [receipts, setReceipts] = useState<PublishReceipt[]>(() =>
    normalizeReceipts(load(receiptsKey, [])));
  const [publishStage, setPublishStage] = useState('');
  const [publishFailure, setPublishFailure] = useState<ReturnType<typeof publishFailureCopy> | null>(null);
  const inFlightRef = useRef('');
  const attemptKey = `ironitsPublishAttempt:${ownerId}`;
  const [recovered] = useState(() => refreshRecovery({
    attempt: load(attemptKey, null),
    receipts: normalizeReceipts(load(receiptsKey, [])),
  }));
  const [siteAsk, setSiteAsk] = useState('');
  const [siteNote, setSiteNote] = useState('');
  const [siteBusy, setSiteBusy] = useState(false);
  const [lightAsk, setLightAsk] = useState('');
  const [lightNote, setLightNote] = useState('');

  const calls = useMemo(() => clusterCallCount(slots), [slots]);
  // Draft saved as you type: leaving and coming back loses nothing.
  useEffect(() => {
    save(draftKey, { task, siteName, siteHtml });
  }, [draftKey, task, siteName, siteHtml]);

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
            fallback: data.fallback === true,
          };
        },
      });
      setResults(out.results);
      if (out.stopped) {
        setRunNote(`Stopped. ${out.callsMade} call${out.callsMade === 1 ? '' : 's'} finished before the stop; nothing else was started.`);
      } else if (out.final) {
        setFinalText(out.final.text);
        // Load the GENERATED site into the publish box (bug 2026-12-21:
        // box kept its placeholder, so publish shipped "Hello from
        // Axlion"). Final answer first, else largest HTML in any slot.
        const generated = [out.final.text, ...out.results.map((r) => r.output)]
          .map((t) => extractWebsiteHtml(t))
          .filter((h): h is string => Boolean(h))
          .sort((a, b) => b.length - a.length)[0];
        if (generated) {
          setSiteHtml(generated);
          setSiteName((prev) => prev || websiteNameFromHtml(generated));
          setSiteAsk('');
          setSiteNote(`Generated website loaded into the publish box (${generated.length} bytes). Review it, then Publish website…`);
        } else {
          setSiteNote('No complete HTML website in the Ironits result yet — ask for one self-contained HTML page, or paste HTML below.');
        }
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

  function askGrolo() {
    const plan = planClusterGroloCell({ prompt: task, durationSeconds: groloSeconds });
    if (plan.status === 'invalid') { setGroloNote(plan.errors[0]); setGroloAsk(''); return; }
    setGroloAsk(plan.approvalQuestion); setGroloNote('');
  }
  function approveGrolo() {
    const plan = planClusterGroloCell({ prompt: task, durationSeconds: groloSeconds, approved: true });
    setGroloAsk('');
    if (plan.status !== 'ready' || !onQueueGrolo) { setGroloNote('Grolo queue is not wired here.'); return; }
    try {
      const { deduped } = onQueueGrolo(plan.action.prompt, plan.action.durationSeconds);
      setGroloNote(deduped ? 'That exact clip is already queued.' : 'Grolo clip queued below — grain preview will stop for your approval.');
    } catch (err) { setGroloNote(err instanceof Error ? err.message : String(err)); }
  }
  const siteFingerprint = publishFingerprint(siteName, siteHtml);
  const liveState = liveVsPreview({ receipts, siteName, siteHtml });
  const gaps = unfinishedSections(siteHtml);
  const vague = vaguePromptHelp(task);

  function askSite() {
    if (!siteHtml.trim()) {
      setPublishFailure(publishFailureCopy('Your site is empty — nothing to publish yet.', 'preparing'));
      return;
    }
    const guard = publishGuard({ inFlightFingerprint: inFlightRef.current, receipts, fingerprint: siteFingerprint });
    if (!guard.allowed) { setSiteNote(guard.reason); setSiteAsk(''); return; }
    const plan = planCloudflarePagesWebsite({ name: siteName, html: siteHtml });
    if (plan.status === 'invalid') {
      setPublishFailure(publishFailureCopy(plan.errors.join(' '), 'preparing'));
      setSiteAsk(''); return;
    }
    setPublishFailure(null);
    setSiteAsk(plan.approvalQuestion + ' Free pages.dev website, real HTTPS.' +
      (gaps.length ? ` Warning: this site still has ${gaps.join(' and ')} — publishing will show that gap to visitors.` : ''));
    setSiteNote('');
  }

  function recordReceipt(url: string, verified: boolean, version: string) {
    const receipt = makeReceipt({ name: siteName, url, fingerprint: siteFingerprint, version, verified });
    if (!receipt) return;
    setReceipts((prev) => {
      const next = upsertReceipt(prev, receipt);
      save(receiptsKey, next);
      return next;
    });
    save(attemptKey, null);
  }

  async function checkLiveAndRecover() {
    setSiteBusy(true); setPublishStage('checking');
    try {
      const data = await callFunction<{ live?: boolean; matches?: boolean; url?: string }>('cloudflare-pages', {
        body: { action: 'check-live', name: siteName, html: siteHtml },
      });
      const decision = recoveryDecision({ live: data.live === true, matches: data.matches === true });
      if (decision.action === 'receipt' && data.url) {
        recordReceipt(data.url, true, String(receipts.length + 1));
        setPublishFailure(null); setPublishStage('done');
        setSiteNote(`${decision.note} Receipt saved below.`);
      } else {
        setPublishFailure(null); setPublishStage('');
        setSiteNote(`${decision.note} Tap Publish website… when ready.`);
      }
    } catch (err) {
      setPublishFailure(publishFailureCopy(err, 'checking'));
    } finally { setSiteBusy(false); }
  }

  async function approveSite() {
    // Double-tap guard: exactly one publish per fingerprint in flight.
    const guard = publishGuard({ inFlightFingerprint: inFlightRef.current, receipts, fingerprint: siteFingerprint });
    if (!guard.allowed) { setSiteNote(guard.reason); return; }
    inFlightRef.current = siteFingerprint;
    setSiteAsk(''); setSiteBusy(true); setPublishFailure(null);
    setPublishStage('preparing');
    // Persisted attempt: refresh mid-publish lands back on true status.
    save(attemptKey, { fingerprint: siteFingerprint, name: siteName, stage: 'publishing', at: Date.now() });
    try {
      setPublishStage('publishing');
      const data = await callFunction<{ url?: string; note?: string; error?: string; verified?: boolean; deploymentId?: string }>('cloudflare-pages', {
        body: { name: siteName, html: siteHtml, approved: true },
      });
      if (!data.url) throw new Error(data.error ?? 'Publish failed.');
      setPublishStage('checking');
      recordReceipt(data.url, data.verified === true, String(receipts.length + 1));
      setPublishStage('done');
      setSiteNote(`Done — live at ${data.url}. ${data.note ?? ''} Receipt saved below; find it here any time.`);
    } catch (err) {
      // Failure copy: what happened + work safe + one next action.
      // Connection drop -> Check if it's live before any retry.
      setPublishStage('');
      setPublishFailure(publishFailureCopy(err, 'publishing'));
    } finally {
      inFlightRef.current = '';
      setSiteBusy(false);
    }
  }

  function askLightning() { setLightAsk(planLightningComputerLane({ task }).approvalQuestion); setLightNote(''); }
  function approveLightning() {
    const plan = planLightningComputerLane({ task, approved: true }); setLightAsk('');
    window.open(plan.action.url, '_blank', 'noopener');
    setLightNote('Lightning Studios open — click Restart/start yourself. Heavy jobs: Arkons heavy lane, checkpoint/resume, approval per job.');
  }
  return (
    <section className="panel cluster-orchestration">
      <div className="panel-head">
        <div>
          <h2>Ironits text bar</h2>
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
          placeholder="Give Ironits a task… (Enter runs it, Shift+Enter for a new line)"
          rows={2}
          aria-label="Ironits task"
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
            Run Ironits
          </button>
        )}
      </div>

      <div className="cluster-presets" aria-label="Site examples">
        <span className="muted small">What site do you want to make? Try:</span>
        {SITE_EXAMPLES.map((ex) => (
          <button key={ex} className="ghost-button" disabled={running}
            onClick={() => setTask(ex)}>{ex.split(' with ')[0]}</button>
        ))}
      </div>
      {vague && task.trim() && (
        <p className="honest-note">Needs your input — {vague.question} {vague.assumptions}</p>
      )}
      {running && (
        <p className="honest-note">Working — Ironits is building row by row. You can leave and come back; your draft and task are saved on this device.</p>
      )}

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
            {rowDef.label} · {rowDef.role} <span className="muted small">— {rowDef.job}</span>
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
                          `Answered · ${result.actualModel}${result.fallback ? ' · backup route' : ''}`}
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

      <div className="cluster-conductor">
        <strong>{CLUSTER_CONDUCTOR.label}</strong>
        <span className="muted small">{CLUSTER_CONDUCTOR.role}. {CLUSTER_CONDUCTOR.mergeRules.join(' · ')}</span>
      </div>
      <div className="cluster-cells">
        <article className="cluster-cell">
          <strong>{CLUSTER_GROLO_CELL.label}</strong>
          <span className="muted small">{CLUSTER_GROLO_CELL.role} — uses the Ironits task above as the clip prompt. {CLUSTER_GROLO_CELL.note}</span>
          <label className="muted small">Length{' '}
            <select value={groloSeconds} onChange={(e) => setGroloSeconds(Number(e.target.value))} aria-label="Grolo length">
              {CLUSTER_GROLO_CELL.lengths.map((n) => <option key={n} value={n}>{n}s</option>)}
            </select>
          </label>
          {!groloAsk
            ? <button className="ghost-button" onClick={askGrolo}>Queue Grolo clip…</button>
            : <><p className="honest-note">{groloAsk}</p>
                <button className="primary-button" onClick={approveGrolo}>Approve — queue it</button>
                <button className="ghost-button" onClick={() => setGroloAsk('')}>Cancel</button></>}
          {groloNote && <p className="muted small">{groloNote}</p>}
        </article>
        <article className="cluster-cell">
          <strong>Ironits website</strong>
          <span className="muted small">Real free website on pages.dev with HTTPS. Approval first, nothing publishes without it. Draft saves as you type on this device.</span>
          <span className="badge badge-unknown">{liveState.label}</span>
          <input value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="Site name (becomes name.pages.dev)" aria-label="Site name" />
          <textarea value={siteHtml} onChange={(e) => setSiteHtml(e.target.value)} rows={4} aria-label="Site HTML" placeholder="Generated HTML loads here after an Ironits website run — or paste HTML" />
          {siteHtml.trim() && (
            <>
              <span className="muted small">Preview — tap inside to try it. Edit above, Publish when ready, or Start over.</span>
              <iframe title="Site preview" sandbox="" srcDoc={siteHtml}
                style={{ width: '100%', height: 220, border: '1px solid #ddd', borderRadius: 12, background: '#fff' }} />
              {gaps.length > 0 && (
                <p className="error-note">Needs attention — this preview still has {gaps.join(' and ')}. Retry that section in Ironits, or publish knowing visitors will see the gap.</p>
              )}
              <button className="ghost-button" disabled={siteBusy}
                onClick={() => { setSiteHtml(''); setSiteAsk(''); setPublishFailure(null); setSiteNote('Started over. Your live site, if any, is untouched.'); }}>
                Start over
              </button>
            </>
          )}
          {recovered && !publishFailure && publishStage !== 'done' && (
            <div>
              <p className="error-note">{recovered.status} — {recovered.what} {recovered.workSafe} {recovered.next}</p>
              <button className="primary-button" disabled={siteBusy} onClick={() => void checkLiveAndRecover()}>
                Check if it&apos;s live
              </button>
            </div>
          )}
          {publishStage && publishStage !== 'done' && (
            <p className="honest-note">
              Working — {PUBLISH_STAGES.find((st) => st.id === publishStage)?.label}: {PUBLISH_STAGES.find((st) => st.id === publishStage)?.note}
            </p>
          )}
          {publishFailure && (
            <div>
              <p className="error-note">
                {publishFailure.status} — {publishFailure.what} {publishFailure.workSafe} {publishFailure.next}
                {publishFailure.detail && publishFailure.detail !== publishFailure.what
                  ? ` (Exact error: ${publishFailure.detail})` : ''}
              </p>
              {publishFailure.action === 'check-live' && (
                <button className="primary-button" disabled={siteBusy} onClick={() => void checkLiveAndRecover()}>
                  Check if it&apos;s live
                </button>
              )}
              {publishFailure.action === 'retry' && (
                <button className="primary-button" disabled={siteBusy} onClick={() => void approveSite()}>
                  Retry publish
                </button>
              )}
            </div>
          )}
          {!siteAsk
            ? <button className="ghost-button" disabled={siteBusy} onClick={askSite}>Publish website…</button>
            : <><p className="honest-note">{siteAsk}</p>
                <button className="primary-button" disabled={siteBusy} onClick={() => void approveSite()}>Approve — publish free</button>
                <button className="ghost-button" onClick={() => setSiteAsk('')}>Cancel</button></>}
          {siteNote && <p className="muted small">{siteNote}</p>}
          {receipts.length > 0 && (
            <div>
              <strong>Live receipts</strong>
              {receipts.map((r) => (
                <p key={`${r.fingerprint}-${r.at}`} className="muted small">
                  {receiptLine(r)}{' '}
                  <a href={r.url} target="_blank" rel="noreferrer">Open</a>{' '}
                  <button className="ghost-button"
                    onClick={() => void navigator.clipboard?.writeText(r.url)}>Copy link</button>{' '}
                  <button className="ghost-button"
                    onClick={() => setSiteNote('Make your changes in the preview above — publishing creates the next version, live stays up until then.')}>
                    Make changes
                  </button>
                </p>
              ))}
            </div>
          )}
        </article>
        <article className="cluster-cell">
          <strong>Lightning computer lane</strong>
          <span className="muted small">Free Studio computer, 4h sessions, checkpoint/resume heavy jobs. Manual Restart only — Axlion never auto-clicks Lightning.</span>
          {!lightAsk
            ? <button className="ghost-button" onClick={askLightning}>Open Lightning lane…</button>
            : <><p className="honest-note">{lightAsk}</p>
                <button className="primary-button" onClick={approveLightning}>Approve — open Lightning (I click Restart)</button>
                <button className="ghost-button" onClick={() => setLightAsk('')}>Cancel</button></>}
          {lightNote && <p className="muted small">{lightNote}</p>}
        </article>
      </div>
      {finalText && (
        <div className="cluster-final">
          <div className="panel-head">
            <h3>Conductor — final answer</h3>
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
