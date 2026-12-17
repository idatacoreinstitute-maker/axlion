// Self-Heal / Break Lab window (Phase 1). Axlion attacks safe surfaces,
// submits confirmed findings to an inbox, and Afraz makes the call:
// Pass = legitimate, approve the fix (report saved to Files, ready for
// Phase 2 — nothing auto-applies or deploys). No = still working / not
// legitimate (rejected; same repro suppressed in future runs).
import { useCallback, useEffect, useRef, useState } from 'react';
import { load, save, type FileKind, type StatusResponse } from './lib';
import {
  CANNED_IFRAME_CASES,
  SELF_HEAL_IFRAME_SANDBOX,
  annotateRecurring,
  appendRun,
  bugReportMarkdown,
  decideInboxItem,
  emptyLedger,
  fixerPromptForBug,
  iframeCheck,
  inboxItemReportMarkdown,
  parseLedger,
  pendingInboxCount,
  runDeterministicChecks,
  submitFindingsToInbox,
  type SelfHealCheck,
  type SelfHealInboxItem,
  type SelfHealLedger,
  type SelfHealRun,
} from './selfHeal';

interface SelfHealProps {
  ownerId: string;
  status: StatusResponse | null;
  supabaseSync: boolean;
  externalRun: { id: string; run: SelfHealRun } | null;
  onNotice: (notice: string) => void;
  onSaveFile: (name: string, kind: FileKind, content: string) => void;
  onAskFix: (prompt: string) => void;
  onPendingCount: (count: number) => void;
}

export default function SelfHeal({
  ownerId,
  status,
  supabaseSync,
  externalRun,
  onNotice,
  onSaveFile,
  onAskFix,
  onPendingCount,
}: SelfHealProps) {
  const ledgerKey = `selfHealLedger:${ownerId}`;
  const [ledger, setLedger] = useState<SelfHealLedger>(() =>
    parseLedger(load(ledgerKey, emptyLedger())),
  );
  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;
  const [result, setResult] = useState<SelfHealRun | null>(() => ledger.runs[0] ?? null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [iframeHtml, setIframeHtml] = useState<string | null>(null);
  const iframeResolverRef = useRef<((outcome: 'loaded' | 'timeout') => void) | null>(null);
  const seenExternalRef = useRef<string | null>(null);

  const persist = useCallback(
    (next: SelfHealLedger) => {
      ledgerRef.current = next;
      setLedger(next);
      save(ledgerKey, next);
      onPendingCount(pendingInboxCount(next.inbox));
    },
    [ledgerKey, onPendingCount],
  );

  // Owner switch: load that owner's ledger/inbox only.
  useEffect(() => {
    const loaded = parseLedger(load(ledgerKey, emptyLedger()));
    ledgerRef.current = loaded;
    setLedger(loaded);
    setResult(loaded.runs[0] ?? null);
    onPendingCount(pendingInboxCount(loaded.inbox));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledgerKey]);

  const processRun = useCallback(
    (run: SelfHealRun) => {
      const current = ledgerRef.current;
      const annotated: SelfHealRun = {
        ...run,
        checks: annotateRecurring(run.checks, current.inbox),
      };
      annotated.bugs = annotated.checks.filter((c) => c.status !== 'pass');
      const submitted = submitFindingsToInbox(current.inbox, annotated.checks);
      const next = appendRun({ ...current, inbox: submitted.inbox }, annotated);
      persist(next);
      setResult(annotated);
      const notes: string[] = [];
      if (submitted.submitted.length) {
        notes.push(
          `${submitted.submitted.length} finding(s) submitted to your Self-Heal inbox — Pass or No is your call.`,
        );
      }
      if (submitted.suppressed.length) {
        notes.push(
          `${submitted.suppressed.length} recurring finding(s) already in the inbox/ledger (rejected ones stay suppressed).`,
        );
      }
      if (!annotated.bugs.length) notes.push('Break Lab found no confirmed bugs this run.');
      onNotice(notes.join(' '));
    },
    [onNotice, persist],
  );

  // Model Breaker run staged from COMMS via self_heal_run.
  useEffect(() => {
    if (!externalRun || seenExternalRef.current === externalRun.id) return;
    seenExternalRef.current = externalRun.id;
    processRun(externalRun.run);
  }, [externalRun, processRun]);

  function runIframeCase(html: string): Promise<'loaded' | 'timeout'> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (outcome: 'loaded' | 'timeout') => {
        if (settled) return;
        settled = true;
        iframeResolverRef.current = null;
        resolve(outcome);
      };
      iframeResolverRef.current = done;
      setIframeHtml(html);
      window.setTimeout(() => done('timeout'), 1500);
    });
  }

  async function runBreakLab() {
    if (running) return;
    setRunning(true);
    try {
      const iframeChecks: SelfHealCheck[] = [];
      for (const canned of CANNED_IFRAME_CASES) {
        setProgress(`Sandbox iframe: ${canned.name}…`);
        const outcome = await runIframeCase(canned.html);
        iframeChecks.push(
          iframeCheck({
            name: canned.name,
            html: canned.html,
            outcome,
            detail:
              outcome === 'loaded'
                ? `Loaded inside sandbox="${SELF_HEAL_IFRAME_SANDBOX}" with no allow-same-origin; Axlion origin, storage and cookies unreachable from the frame.`
                : `Timed out after 1500ms inside sandbox="${SELF_HEAL_IFRAME_SANDBOX}"; frame removed. Axlion itself stayed responsive.`,
          }),
        );
      }
      setIframeHtml(null);
      setProgress('Attacking Animatus, tools, SSRF guard, Alta detection, Grolo validation, status honesty…');
      // Let the progress label paint before the synchronous suite.
      await new Promise((r) => window.setTimeout(r, 30));
      processRun(runDeterministicChecks(status, iframeChecks));
    } finally {
      setRunning(false);
      setProgress('');
    }
  }

  function passItem(item: SelfHealInboxItem) {
    const decided = decideInboxItem(ledgerRef.current.inbox, item.id, 'pass');
    if (!decided.item) return;
    const reportName = `Self-Heal approved — ${item.check.name}`.slice(0, 120);
    onSaveFile(reportName, 'text', inboxItemReportMarkdown(decided.item));
    const inbox = decided.inbox.map((i) =>
      i.id === item.id ? { ...i, reportFileName: reportName } : i,
    );
    persist({ ...ledgerRef.current, inbox });
    onNotice(
      `Passed: "${item.check.name}" approved. Report saved to Files — ready for Phase 2 or Muse on your say-so. Nothing was auto-applied.`,
    );
  }

  function rejectItem(item: SelfHealInboxItem) {
    const decided = decideInboxItem(ledgerRef.current.inbox, item.id, 'no');
    if (!decided.item) return;
    persist({ ...ledgerRef.current, inbox: decided.inbox });
    onNotice(
      `No: "${item.check.name}" rejected as still working / not legitimate. The same repro will not re-submit as pending.`,
    );
  }

  async function copyReport() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(bugReportMarkdown(result));
      onNotice('Self-Heal bug report copied.');
    } catch {
      onNotice('Copy failed in this browser — save the report to Files instead.');
    }
  }

  const pending = ledger.inbox.filter((i) => i.status === 'pending');
  const decided = ledger.inbox.filter((i) => i.status !== 'pending');

  return (
    <div className="panel-scroll">
      <section className="panel selfheal-panel">
        <div className="panel-head">
          <div>
            <h2>
              Mendex 1.0 · Self-Heal Break Lab{' '}
              {pending.length > 0 && (
                <span className="badge badge-failed">{pending.length} in inbox</span>
              )}
            </h2>
            <p className="muted">
              Axlion tries to break itself on safe surfaces, submits confirmed
              findings to your inbox, and proposes a fix when it knows one.
              <strong> Pass</strong> if it is legitimate, <strong>No</strong> if
              it is still working. Your call, every time.
            </p>
            <p className="muted small">
              Phase 1 guardrails: validation and sandbox only — no real tool
              execution, no browsing, no Alta, no Grolo/Kaggle submit, no
              deletions, and no patch is ever auto-applied or deployed. The
              security gate, Alta passwords, session jar and secrets are
              never attack surfaces. Inbox + ledger live on this device per
              owner{supabaseSync ? '; approved reports saved to Files sync to Supabase' : ''}.
            </p>
          </div>
          <button className="primary-button" onClick={() => void runBreakLab()} disabled={running}>
            {running ? 'Breaking…' : 'Run break test'}
          </button>
        </div>

        {running && <p className="muted" role="status">{progress}</p>}
        {iframeHtml !== null && (
          <div className="selfheal-iframe-wrap">
            <p className="muted small">
              Canned hostile HTML in sandbox="{SELF_HEAL_IFRAME_SANDBOX}" (no
              allow-same-origin):
            </p>
            <iframe
              title="Self-Heal sandboxed Live Maker test"
              srcDoc={iframeHtml}
              sandbox={SELF_HEAL_IFRAME_SANDBOX}
              onLoad={() => iframeResolverRef.current?.('loaded')}
            />
          </div>
        )}

        <h3 className="queue-title">
          Inbox {pending.length > 0 ? `(${pending.length} pending — your call)` : ''}
        </h3>
        {pending.length === 0 ? (
          <p className="honest-note">
            Inbox clear. Run a break test, or ask Axlion in COMMS to attack
            itself with self_heal_run — confirmed findings land here for
            your Pass/No.
          </p>
        ) : (
          <ul className="job-list">
            {pending.map((item) => (
              <li key={item.id} className="job-card selfheal-card">
                <div className="job-head">
                  <strong>{item.check.name}</strong>
                  <span className={`badge ${item.check.status === 'fail' ? 'badge-failed' : ''}`}>
                    {item.check.status} · {item.check.severity} · {item.check.surface}
                  </span>
                </div>
                <p className="muted small">Repro: {item.check.repro}</p>
                <p className="muted small">Expected: {item.check.expected}</p>
                <p className="muted small">Actual: {item.check.actual}</p>
                <p className="selfheal-fix">
                  {item.fixKnown ? (
                    <><strong>Proposed fix:</strong> {item.check.suggestedFix}</>
                  ) : (
                    <><strong>No known fix yet.</strong> {item.check.suggestedFix}</>
                  )}
                </p>
                <div className="file-actions">
                  <button className="primary-button" onClick={() => passItem(item)}>
                    Pass — legitimate, approve fix
                  </button>
                  <button className="ghost-button" onClick={() => rejectItem(item)}>
                    No — still working
                  </button>
                  <button
                    className="ghost-button"
                    onClick={() => onAskFix(fixerPromptForBug(item.check))}
                  >
                    Ask Axlion to propose a fix
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {result && (
          <>
            <h3 className="queue-title">Latest run</h3>
            <p className="muted">
              {new Date(result.startedAt).toLocaleString()} · {result.source} ·{' '}
              {result.total} checks · {result.passed} passed · {result.failed}{' '}
              failed · {result.knownRisks} known risk(s)
            </p>
            <div className="file-actions">
              <button
                className="ghost-button"
                onClick={() => {
                  onSaveFile(
                    `Self-Heal bug report ${new Date(result.startedAt).toLocaleString()}`,
                    'text',
                    bugReportMarkdown(result),
                  );
                  onNotice('Self-Heal bug report saved to Files.');
                }}
              >
                Save bug report to Files
              </button>
              <button className="ghost-button" onClick={() => void copyReport()}>
                Copy bug report
              </button>
            </div>
            {result.bugs.length > 0 && (
              <ul className="job-list">
                {result.bugs.map((bug) => (
                  <li key={bug.id} className="job-card selfheal-card">
                    <div className="job-head">
                      <strong>{bug.name}</strong>
                      <span className={`badge ${bug.status === 'fail' ? 'badge-failed' : ''}`}>
                        {bug.status} · {bug.severity}
                      </span>
                    </div>
                    <p className="muted small">Repro: {bug.repro}</p>
                    <p className="muted small">Expected: {bug.expected}</p>
                    <p className="muted small">Actual: {bug.actual}</p>
                    {bug.recurrence && (
                      <p className="muted small">
                        {bug.recurrence === 'previously-rejected'
                          ? 'Previously rejected by you (No) — suppressed from the pending inbox.'
                          : bug.recurrence === 'already-approved'
                            ? 'Already approved by you (Pass) — in the ledger, not re-submitted.'
                            : 'Already pending in your inbox — not duplicated.'}
                      </p>
                    )}
                    <p className="selfheal-fix">
                      <strong>{bug.fixKnown ? 'Proposed fix:' : 'Fix guidance:'}</strong>{' '}
                      {bug.suggestedFix}
                    </p>
                    <button
                      className="ghost-button"
                      onClick={() => onAskFix(fixerPromptForBug(bug))}
                    >
                      Ask Axlion to propose a fix
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <details className="browser-links-details">
              <summary>All {result.total} checks</summary>
              <ul className="selfheal-checks">
                {result.checks.map((check) => (
                  <li key={check.id}>
                    <span className={`badge ${check.status === 'pass' ? 'badge-ok' : check.status === 'fail' ? 'badge-failed' : ''}`}>
                      {check.status}
                    </span>{' '}
                    <strong>{check.name}</strong>
                    <span className="muted small"> — {check.actual}</span>
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}

        {decided.length > 0 && (
          <details className="browser-links-details">
            <summary>Ledger decisions ({decided.length})</summary>
            <ul className="selfheal-checks">
              {decided.map((item) => (
                <li key={item.id}>
                  <span className={`badge ${item.status === 'approved' ? 'badge-ok' : ''}`}>
                    {item.status === 'approved' ? 'Pass' : 'No'}
                  </span>{' '}
                  <strong>{item.check.name}</strong>
                  <span className="muted small">
                    {' '}— {item.decisionReason}
                    {item.reportFileName ? ` · report in Files: ${item.reportFileName}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {ledger.runs.length > 1 && (
          <p className="muted small">
            Ledger: {ledger.runs.length} run(s) kept on this device for this
            owner (newest first, capped). Decisions survive reload.
          </p>
        )}
      </section>
    </div>
  );
}
