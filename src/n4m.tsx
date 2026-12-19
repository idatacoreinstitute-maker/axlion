import { useEffect, useState } from 'react';
import { loadArray, save, uid } from './lib';
import {
  n4mHonestNote, n4mLabel, n4mTools, n4mVersion,
  createApproval, createMemory, decideApproval, forgetMemory,
  pendingApprovals, searchMemories,
  type n4mApproval, type n4mMemory,
} from '../shared/n4m.mjs';

// n4m — personal agent panel (all lowercase, everywhere).
// Memory: local device only, owner-scoped. Tools: honest labels.
// Approvals: decision recorded only, never auto-executed.
export default function AgentPanel({ ownerId, onOpenChat }: { ownerId: string; onOpenChat: () => void }) {
  const memKey = `n4mMemories:${ownerId}`;
  const appKey = `n4mApprovals:${ownerId}`;
  const [memories, setMemories] = useState<n4mMemory[]>(() => loadArray<n4mMemory>(memKey));
  const [approvals, setApprovals] = useState<n4mApproval[]>(() => loadArray<n4mApproval>(appKey));
  const [draft, setDraft] = useState('');
  const [tag, setTag] = useState('');
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { save(memKey, memories); }, [memKey, memories]);
  useEffect(() => { save(appKey, approvals); }, [appKey, approvals]);

  const visible = searchMemories(memories, query);
  const pending = pendingApprovals(approvals);

  function addMemory() {
    const r = createMemory({ id: uid(), text: draft, tag });
    if (r.error || !r.memory) { setNotice(r.error ?? 'Could not save memory.'); return; }
    setMemories((m) => [r.memory!, ...m]); setDraft(''); setTag('');
    setNotice('Saved to n4m memory on this device.');
  }
  function addApproval() {
    const r = createApproval({ id: uid(), title, detail });
    if (r.error || !r.approval) { setNotice(r.error ?? 'Could not create approval.'); return; }
    setApprovals((a) => [r.approval!, ...a]); setTitle(''); setDetail('');
    setNotice('Approval request saved. Nothing ran.');
  }
  function decide(id: string, decision: 'approved' | 'rejected') {
    const r = decideApproval(approvals, id, decision);
    if (r.error || !r.approvals) { setNotice(r.error ?? 'Could not decide.'); return; }
    setApprovals(r.approvals); setNotice(r.note ?? 'Recorded.');
  }

  return (
    <div className="panel-scroll n4m-panel">
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>{n4mLabel} {n4mVersion}</h2>
            <p className="muted">your personal agent in axlion — memory, tools, approvals.</p>
          </div>
          <button type="button" className="ghost-button" onClick={onOpenChat}>open chat</button>
        </div>
        <p className="honest-note">{n4mHonestNote}</p>
        {notice && <p className="notice" role="status">{notice}</p>}
        <div className="settings-stats" aria-label="n4m stats">
          <span>{memories.length} memories (this device)</span>
          <span>{pending.length} approvals pending</span>
          <span>{n4mTools.length} tools labelled</span>
        </div>
      </section>

      <section className="panel" aria-label="n4m memory">
        <h3>memory</h3>
        <p className="muted small">local only · owner-scoped · forget deletes from this device</p>
        <div className="n4m-row">
          <input value={draft} onChange={(e) => setDraft(e.target.value)}
            placeholder="remember this…" aria-label="new n4m memory"
            onKeyDown={(e) => { if (e.key === 'Enter') addMemory(); }} />
          <input value={tag} onChange={(e) => setTag(e.target.value)}
            placeholder="tag (optional)" aria-label="memory tag" />
          <button type="button" className="primary-button" onClick={addMemory}>save</button>
        </div>
        <input value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="search memory" aria-label="search n4m memory" className="n4m-search" />
        {visible.length === 0 && <p className="side-empty">no memories match.</p>}
        <ul className="n4m-list">
          {visible.map((m) => (
            <li key={m.id}>
              <span>{m.text}{m.tag ? <em> · {m.tag}</em> : null}</span>
              <button type="button" className="ghost-button"
                aria-label={`forget memory ${m.text}`}
                onClick={() => { setMemories((x) => forgetMemory(x, m.id)); setNotice('Forgotten from this device.'); }}>
                forget
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel" aria-label="n4m tools">
        <h3>tools</h3>
        <ul className="n4m-list">
          {n4mTools.map((t) => (
            <li key={t.id}>
              <span><strong>{t.label}</strong> · {t.scope} · approval: {t.approval}<br />
                <span className="muted small">{t.note}</span></span>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel" aria-label="n4m approvals">
        <h3>approvals</h3>
        <p className="muted small">approve = decision recorded only. execution is always a separate explicit step.</p>
        <div className="n4m-row">
          <input value={title} onChange={(e) => setTitle(e.target.value)}
            placeholder="propose an action…" aria-label="approval title" />
          <input value={detail} onChange={(e) => setDetail(e.target.value)}
            placeholder="detail (optional)" aria-label="approval detail" />
          <button type="button" className="primary-button" onClick={addApproval}>propose</button>
        </div>
        {approvals.length === 0 && <p className="side-empty">no approval requests yet.</p>}
        <ul className="n4m-list">
          {approvals.map((a) => (
            <li key={a.id}>
              <span><strong>{a.title}</strong> · {a.status}
                {a.detail ? <><br /><span className="muted small">{a.detail}</span></> : null}</span>
              {a.status === 'pending' && (
                <span className="n4m-actions">
                  <button type="button" className="primary-button" onClick={() => decide(a.id, 'approved')}>approve</button>
                  <button type="button" className="ghost-button" onClick={() => decide(a.id, 'rejected')}>reject</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
