// Shared Arkon family computer panel (cloud route 1 + Render
// runner lane + local fallback). ONE shared headless computer
// for all Arkons (max 12): each Arkon has its own home folder,
// plus a shared folder. Jobs are allowlisted tool calls only —
// no raw shell — and every job needs Afraz Approve/Reject.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Arkon } from './neois';
import {
  NEOI_CLOUD_MAX_NEOS,
  NEOI_CLOUD_NOTE,
  NEOI_CLOUD_PROFILE,
  NEOI_CLOUD_TOOLS,
  TEXT_TRANSFORM_OPS,
  approveFamilyJob,
  fetchNeoiCloudStatus,
  loadFamilyComputer,
  proposeFamilyJob,
  rejectFamilyJob,
  requestFamilyCheckpoint,
  type NeoiCloudMode,
  type NeoiCloudStatus,
  type SharedComputerState,
} from './neoiCloud';
import LightningRestart from './LightningRestart';
import LightningDeployButton from './LightningDeployButton';

interface Props {
  ownerId: string;
  neois: Arkon[];
  onNotice: (notice: string) => void;
}

export default function NeoiFamilyComputer({ ownerId, neois, onNotice }: Props) {
  const [mode, setMode] = useState<NeoiCloudMode>('local-fallback');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<NeoiCloudStatus | null>(null);
  const [state, setState] = useState<SharedComputerState | null>(null);
  const [busy, setBusy] = useState(false);
  const [neoiId, setNeoiId] = useState('');
  const [tool, setTool] = useState('computer.status');
  const [lane, setLane] = useState('route1');
  const [scope, setScope] = useState('home');
  const [path, setPath] = useState('notes.txt');
  const [content, setContent] = useState('');
  const [query, setQuery] = useState('');
  const [url, setUrl] = useState('');
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [op, setOp] = useState('word-count');
  const [text, setText] = useState('');
  const [jobReason, setJobReason] = useState('');
  const [heavyTitle,setHeavyTitle]=useState(''); const [heavyPrompt,setHeavyPrompt]=useState('');

  const roster = useMemo(
    () => neois.slice(0, NEOI_CLOUD_MAX_NEOS).map((n) => ({
      id: n.id, name: n.name, specialty: n.specialty ?? '',
    })),
    [neois],
  );
  const rosterKey = roster.map((r) => r.id).join(',');

  const refresh = useCallback(async () => {
    const [loaded, cloudStatus] = await Promise.all([
      loadFamilyComputer(ownerId, roster),
      fetchNeoiCloudStatus().catch(() => null),
    ]);
    setMode(loaded.mode);
    setReason(loaded.reason ?? '');
    setState(loaded.state);
    setStatus(cloudStatus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, rosterKey]);

  useEffect(() => { void refresh(); }, [refresh]);

  const selectedNeoi = neois.find((n) => n.id === neoiId) ?? neois[0] ?? null;
  const pending = state?.jobs.filter((j) => j.status === 'pending-approval') ?? [];

  function argsForTool(): Record<string, unknown> {
    switch (tool) {
      case 'files.list': return { scope, path: path === 'notes.txt' ? '' : path };
      case 'files.read':
      case 'files.delete': return { scope, path };
      case 'files.write': return { scope, path, content };
      case 'web.search': return { query };
      case 'web.fetch': return { url };
      case 'email.draft':
      case 'email.send': return { to, subject, body };
      case 'text.transform': return { op, text };
      case 'heavy.task': return { title: heavyTitle, prompt: heavyPrompt, maxMinutes: 240, checkpointEveryMinutes: 15 };
      default: return {};
    }
  }

  async function propose() {
    if (!state || !selectedNeoi) return;
    setBusy(true);
    try {
      const result = await proposeFamilyJob(mode, ownerId, state, {
        neoiId: selectedNeoi.id, tool, args: argsForTool(),
        reason: jobReason, lane, roster,
      });
      setState(result.state);
      onNotice(
        `${NEOI_CLOUD_TOOLS[tool]?.label ?? tool} proposed for ${selectedNeoi.name} — ` +
        'approve it below before anything runs.',
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function decide(jobId: string, approve: boolean) {
    if (!state) return;
    setBusy(true);
    try {
      const result = approve
        ? await approveFamilyJob(mode, ownerId, state, jobId)
        : await rejectFamilyJob(mode, ownerId, state, jobId);
      setState(result.state);
      onNotice(
        approve
          ? `Job ${result.job.status}: ${result.job.tool}` +
            ('wakeNote' in result && result.wakeNote ? ` ${result.wakeNote}` : '')
          : `Rejected ${result.job.tool}.`,
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function checkpoint(jobId: string) {
    if (!state) return;
    setBusy(true);
    try {
      const result = await requestFamilyCheckpoint(mode, ownerId, state, jobId);
      setState(result.state);
    } finally { setBusy(false); }
  }

  return (
    <section className="panel">
      <h2>Shared family computer (cloud)</h2>
      <p className="muted">{NEOI_CLOUD_NOTE}</p>
      <LightningDeployButton onNotice={onNotice} />
      <p className="muted small">
        {NEOI_CLOUD_PROFILE.label} · mode:{' '}
        <strong>{mode === 'cloud' ? 'Cloud (Supabase home/files/queue)' : 'Local fallback (this device)'}</strong>
        {' '}· {state ? `${state.neois.length}/${NEOI_CLOUD_MAX_NEOS} Arkons` : 'loading…'}
        {status
          ? ` · Render runner ${status.runnerConfigured ? 'configured' : 'not configured yet'}`
          : ''}
      </p>
      {status && !status.runnerConfigured && status.runnerMissingEnv?.length ? (
        <p className="muted small">
          Runner lane still missing in Vercel env: {status.runnerMissingEnv.join(', ')}
          {status.runnerMissingEnv.includes('NEOI_OWNER_USER_ID')
            ? ' — that one is your Supabase user id, it exists after you sign in under Settings.'
            : ''}
        </p>
      ) : null}
      {status && (
        <p className="muted small">
          Real email send: {status.emailConfigured
            ? `configured via ${status.emailProvider} (approved email.send jobs really send)`
            : `not configured yet — approved email.send saves a draft instead. Missing Vercel env: ${(status.emailMissingEnv ?? []).join(', ')}`}
        </p>
      )}
      {mode === 'local-fallback' && reason && <p className="muted small">{reason}</p>}
      {status && <p className="muted small">{status.runnerWakeNote}</p>}

      {!selectedNeoi ? (
        <p className="muted">
          Create an Arkon first — Webi is first. The family computer starts
          empty, builds up slowly, maximum {NEOI_CLOUD_MAX_NEOS} Arkons.
        </p>
      ) : (
        <>
          <h3>Propose a job (allowlisted tools only, no raw shell)</h3>
          <div className="field-row">
            <label className="field">
              <span>Arkon</span>
              <select
                value={selectedNeoi.id}
                onChange={(e) => setNeoiId(e.target.value)}
              >
                {neois.map((n) => (
                  <option key={n.id} value={n.id}>{n.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Tool</span>
              <select value={tool} onChange={(e) => { setTool(e.target.value); setLane(e.target.value==='heavy.task'?'heavy':'route1'); }}>
                {Object.entries(NEOI_CLOUD_TOOLS).map(([name, meta]) => (
                  <option key={name} value={name}>{meta.label} ({name})</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Lane</span>
              <select value={lane} onChange={(e) => setLane(e.target.value)}>
                <option value="route1">Route 1 (Vercel + Supabase)</option>
                <option value="runner" disabled={!NEOI_CLOUD_TOOLS[tool]?.runner}>
                  Render runner (longer jobs)
                </option>
                <option value="heavy" disabled={tool!=='heavy.task'}>
                  Heavy: Render → Lightning Studio (checkpoint/4h restart)
                </option>
              </select>
            </label>
          </div>

          {tool.startsWith('files.') && (
            <div className="field-row">
              <label className="field">
                <span>Folder</span>
                <select value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="home">{selectedNeoi.name}&rsquo;s home</option>
                  <option value="shared">Shared folder</option>
                </select>
              </label>
              <label className="field">
                <span>Path inside folder</span>
                <input value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} />
              </label>
            </div>
          )}
          {tool === 'files.write' && (
            <label className="field">
              <span>Content</span>
              <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={4} spellCheck={false} />
            </label>
          )}
          {tool === 'web.search' && (
            <label className="field">
              <span>Search query</span>
              <input value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
          )}
          {tool === 'web.fetch' && (
            <label className="field">
              <span>URL (text only, SSRF-guarded)</span>
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.org" spellCheck={false} />
            </label>
          )}
          {(tool === 'email.draft' || tool === 'email.send') && (
            <>
              <div className="field-row">
                <label className="field">
                  <span>To</span>
                  <input value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} />
                </label>
                <label className="field">
                  <span>Subject</span>
                  <input value={subject} onChange={(e) => setSubject(e.target.value)} />
                </label>
              </div>
              <label className="field">
                <span>{tool === 'email.send' ? 'Body (really sends after you Approve)' : 'Body (draft only — send via Alta with your confirmation)'}</span>
                <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} />
              </label>
            </>
          )}
          {tool === 'heavy.task' && (<>
            <label className="field"><span>Heavy title</span><input value={heavyTitle} onChange={(e)=>setHeavyTitle(e.target.value)} /></label>
            <label className="field"><span>Heavy prompt (checkpoints survive 4h Lightning restart; not verified live)</span><textarea value={heavyPrompt} onChange={(e)=>setHeavyPrompt(e.target.value)} rows={4} /></label>
          </>)}
          {tool === 'text.transform' && (
            <>
              <label className="field">
                <span>Operation</span>
                <select value={op} onChange={(e) => setOp(e.target.value)}>
                  {TEXT_TRANSFORM_OPS.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Text</span>
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} />
              </label>
            </>
          )}
          <label className="field">
            <span>Reason (shown in queue + audit)</span>
            <input value={jobReason} onChange={(e) => setJobReason(e.target.value)} />
          </label>
          <div className="export-actions">
            <button className="primary-button" disabled={busy || !state} onClick={() => void propose()}>
              Propose job (needs your approval)
            </button>
            <button className="ghost-button" disabled={busy} onClick={() => void refresh()}>
              Refresh
            </button>
          </div>
        </>
      )}

      <h3>Job queue {pending.length ? `(${pending.length} waiting for you)` : ''}</h3>
      {!state || state.jobs.length === 0 ? (
        <p className="muted">No jobs yet. Arkons propose allowlisted tool calls here.</p>
      ) : (
        <ul className="job-list">
          {[...state.jobs].reverse().map((job) => (
            <li key={job.id} className="job-card">
              <div className="job-head">
                <code style={{ wordBreak: 'break-all' }}>
                  {job.tool} · {state.neois.find((n) => n.id === job.neoiId)?.name ?? job.neoiId}
                  {' '}· {job.lane}
                </code>
                <span className="badge">{job.status}</span>
              </div>
              <p className="muted small">
                {JSON.stringify(job.args).slice(0, 300)}
                {job.reason ? ` · ${job.reason}` : ''}
              </p>
              {job.checkpoint && <p className="muted small">Checkpoint #{job.checkpoint.seq} · attempt {job.attempts??0} · {job.checkpoint.step}: {job.checkpoint.summary}</p>}
              {job.lane === 'heavy' && (
                <LightningRestart job={job} busy={busy}
                  onCheckpoint={checkpoint} onRefresh={refresh} onNotice={onNotice} />
              )}
              {job.error && <p className="error-note">{job.error}</p>}
              {job.output && <pre className="file-content">{job.output}</pre>}
              {job.status === 'pending-approval' && (
                <div className="export-actions">
                  <button
                    className="primary-button" disabled={busy}
                    onClick={() => void decide(job.id, true)}
                  >
                    Approve{job.lane === 'runner' ? ' (Render runner)' : job.lane==='heavy' ? ' (Heavy → Lightning)' : ' + run'}
                  </button>
                  <button
                    className="ghost-button danger" disabled={busy}
                    onClick={() => void decide(job.id, false)}
                  >
                    Reject
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {state && Object.keys(state.files).length > 0 && (
        <>
          <h3>Files on the family computer</h3>
          <pre className="file-content">
            {Object.entries(state.files)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([path, f]) => `${path} (${f.content.length} chars, by ${f.updatedBy || 'unknown'})`)
              .join('\n')}
          </pre>
        </>
      )}
      {state && state.drafts.length > 0 && (
        <>
          <h3>Email drafts (Alta — nothing sent)</h3>
          <ul className="job-list">
            {[...state.drafts].reverse().map((draft) => (
              <li key={draft.id} className="job-card">
                <div className="job-head">
                  <span>{draft.subject} → {draft.to}</span>
                  <span className="badge">{draft.status}</span>
                </div>
                <pre className="file-content">{draft.body}</pre>
              </li>
            ))}
          </ul>
        </>
      )}
      {state && state.audit.length > 0 && (
        <>
          <h3>Audit log</h3>
          <pre className="file-content">
            {state.audit.slice(-15)
              .map((e) => `${new Date(e.at).toLocaleTimeString()} ${e.actor} ${e.action} — ${e.detail}`)
              .join('\n')}
          </pre>
        </>
      )}
    </section>
  );
}
