import { useEffect, useRef, useState } from 'react';
import { callFunction, isAbortError, loadArray, save, uid } from './lib';
import {
  n4mHonestNote, n4mLabel, n4mTools, n4mVersion,
  appendChatMessage, buildn4mPrompt, createApproval, createChatMessage,
  createMemory, decideApproval, executeApprovedLocal, forgetMemory,
  pendingApprovals, resolven4mReply, runn4mLocalCommand, searchMemories,
  type n4mApproval, type n4mChatMessage, type n4mMemory,
} from '../shared/n4m.mjs';

// n4m — personal agent panel (all lowercase, everywhere).
// Real textbox chat: local tool commands execute deterministically in
// code; open chat calls backend mode n4m with device-memory context.
// Memory: local device only, owner-scoped. External approvals record
// the decision only and never auto-execute; only an approved local
// memory-forget executes, in code, after Afraz taps approve.
export default function AgentPanel({ ownerId, onOpenChat }: { ownerId: string; onOpenChat: () => void }) {
  const memKey = `n4mMemories:${ownerId}`;
  const appKey = `n4mApprovals:${ownerId}`;
  const chatKey = `n4mChat:${ownerId}`;
  const [memories, setMemories] = useState<n4mMemory[]>(() => loadArray<n4mMemory>(memKey));
  const [approvals, setApprovals] = useState<n4mApproval[]>(() => loadArray<n4mApproval>(appKey));
  const [draft, setDraft] = useState('');
  const [tag, setTag] = useState('');
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [chat, setChat] = useState<n4mChatMessage[]>(() => loadArray<n4mChatMessage>(chatKey));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  // Bloat lives behind this one settings icon; chat is the only
  // thing on the page until Afraz opens it.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { save(memKey, memories); }, [memKey, memories]);
  useEffect(() => { save(appKey, approvals); }, [appKey, approvals]);
  useEffect(() => { save(chatKey, chat); }, [chatKey, chat]);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ block: 'nearest' }); }, [chat, busy]);
  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSettingsOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen]);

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
    if (decision === 'approved') {
      const ex = executeApprovedLocal({ approvals: r.approvals, memories, id });
      if (!ex.error && ex.approvals && ex.memories) {
        setApprovals(ex.approvals); setMemories(ex.memories);
        setNotice(ex.note ?? r.note ?? 'Recorded.'); return;
      }
    }
    setApprovals(r.approvals); setNotice(r.note ?? 'Recorded.');
  }

  async function sendChat() {
    const text = input.trim();
    if (!text || busy) return;
    const userMsg = createChatMessage({ id: uid(), role: 'user', text }).message!;
    const history = appendChatMessage(chat, userMsg);
    setChat(history); setInput(''); setNotice(null);
    // Deterministic local tools first: memory / approvals / open chat.
    const local = runn4mLocalCommand({ text, memories, approvals, makeId: uid });
    if (local.handled) {
      setMemories(local.memories); setApprovals(local.approvals);
      const reply = createChatMessage({ id: uid(), role: 'assistant', text: local.reply }).message!;
      setChat((c) => appendChatMessage(c, reply));
      if (local.action === 'open-chat') onOpenChat();
      return;
    }
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const data = await callFunction<{ message?: { content?: string } }>('chat', {
        signal: controller.signal,
        body: {
          mode: 'n4m',
          // No model sent: n4m has one brain pinned server-side,
          // internal only. This panel shows only n4m.
          prompt: buildn4mPrompt({ messages: chat, memories, approvals, text }),
        },
      });
      const resolved = resolven4mReply(data);
      if (!resolved.ok) throw new Error(`${resolved.error} No reply was faked.`);
      const content = resolved.text;
      const reply = createChatMessage({ id: uid(), role: 'assistant', text: content }).message!;
      setChat((c) => appendChatMessage(c, reply));
    } catch (err) {
      setNotice(isAbortError(err)
        ? 'Stopped. Your message is saved above; no reply was faked.'
        : `n4m could not reply: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false); abortRef.current = null;
    }
  }

  // n4m is the only thing here: title, chat, composer, one
  // settings icon. Memory / tools / approvals / stats / notes /
  // clear-chat / open-chat all live inside that settings drawer.
  return (
    <div className="panel-scroll n4m-panel">
      <div className="n4m-clean">
        <div className="n4m-top">
          <h2 className="n4m-title">{n4mLabel}</h2>
          <button type="button" className="n4m-gear" aria-label="n4m settings"
            aria-expanded={settingsOpen} aria-controls="n4m-settings"
            onClick={() => setSettingsOpen((o) => !o)}>
            <span aria-hidden="true">⚙</span>
            {pending.length > 0 && (
              <span className="n4m-badge" aria-label={`${pending.length} approvals pending`}>{pending.length}</span>
            )}
          </button>
        </div>

        <div className="n4m-chat" aria-live="polite" aria-label="n4m chat">
          {chat.length === 0 && <p className="n4m-empty">no messages yet. type below, bro.</p>}
          {chat.map((msg) => (
            <div key={msg.id} className={`n4m-bubble ${msg.role === 'user' ? 'n4m-bubble-user' : 'n4m-bubble-agent'}`}>
              <strong>{msg.role === 'user' ? 'afraz' : 'n4m'}</strong>
              <p>{msg.text}</p>
            </div>
          ))}
          {busy && <p className="muted small">n4m is thinking…</p>}
          <div ref={chatEndRef} />
        </div>

        {notice && !settingsOpen && <p className="notice" role="status">{notice}</p>}
        <div className="n4m-row n4m-composer">
          <textarea value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="message n4m…" aria-label="message n4m" rows={2} className="n4m-textbox"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendChat(); } }} />
          {busy
            ? <button type="button" className="ghost-button" onClick={() => abortRef.current?.abort()}>stop</button>
            : <button type="button" className="primary-button" onClick={() => void sendChat()} disabled={!input.trim()}>send</button>}
        </div>

        {settingsOpen && (
          <section id="n4m-settings" className="n4m-settings" aria-label="n4m settings">
            <div className="n4m-top">
              <h3>{n4mLabel} {n4mVersion} settings</h3>
              <button type="button" className="n4m-gear" aria-label="close n4m settings"
                onClick={() => setSettingsOpen(false)}>
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <p className="muted small">your personal agent in axlion — chat, memory, tools, approvals.</p>
            <p className="honest-note">{n4mHonestNote}</p>
            {notice && <p className="notice" role="status">{notice}</p>}
            <div className="settings-stats" aria-label="n4m stats">
              <span>{memories.length} memories (this device)</span>
              <span>{pending.length} approvals pending</span>
              <span>{n4mTools.length} tools</span>
              <span>{chat.length} chat messages (this device)</span>
            </div>
            <p className="muted small">chat commands: remember i like phonk · search memory phonk · forget phonk · propose approval: post this · list approvals · open chat</p>
            <div className="n4m-row">
              <button type="button" className="ghost-button" onClick={onOpenChat}>open chat</button>
              {chat.length > 0 && !busy && (
                <button type="button" className="ghost-button"
                  onClick={() => { setChat([]); setNotice('n4m chat cleared from this device. Memories kept.'); }}>clear chat</button>
              )}
            </div>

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

            <h3>tools</h3>
            <ul className="n4m-list">
              {n4mTools.map((t) => (
                <li key={t.id}>
                  <span><strong>{t.label}</strong> · {t.scope} · approval: {t.approval}<br />
                    <span className="muted small">{t.note}</span></span>
                </li>
              ))}
            </ul>

            <h3>approvals</h3>
            <p className="muted small">external approve = decision recorded only, nothing runs. approved local forget executes that delete only.</p>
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
        )}
      </div>
    </div>
  );
}
