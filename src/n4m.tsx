import { useEffect, useRef, useState } from 'react';
import { callFunction, isAbortError, loadArray, save, uid, type BackendError, type FreeLaneBudget } from './lib';
import {
  n4mHonestNote, n4mLabel, n4mTools, n4mVersion,
  appendChatMessage, buildn4mPrompt, createApproval, createChatMessage,
  createMemory, decideApproval, executeApprovedLocal, forgetMemory,
  pendingApprovals, resolven4mReply, runn4mLocalCommand, searchMemories,
  type n4mApproval, type n4mChatMessage, type n4mMemory,
} from '../shared/n4m.mjs';
import { parsen4mToolProposal, type n4mToolProposal } from '../shared/n4mTools.mjs';
import { loadFamilyComputer, proposeFamilyJob } from './neoiCloud';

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
  const [elapsed, setElapsed] = useState(0);
  const [failedText, setFailedText] = useState<string | null>(null);
  const [attachedImage, setAttachedImage] = useState<{ name: string; dataUrl: string } | null>(null);
  const [budget, setBudget] = useState<FreeLaneBudget | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const [toolProposal, setToolProposal] = useState<n4mToolProposal | null>(null);
  const [toolState, setToolState] = useState<'idle' | 'working' | 'done' | 'attention'>('idle');
  const [toolReceipt, setToolReceipt] = useState('');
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
    if (!busy) { setElapsed(0); return; }
    const started = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(id);
  }, [busy]);
  // Free lane budget meter: shared 40/min across clips/vision/chat.
  useEffect(() => {
    let live = true;
    callFunction<{ budget: FreeLaneBudget }>('grolo-cloud-status', { query: '?action=budget', timeoutMs: 15_000 })
      .then((d) => { if (live && d.budget) setBudget(d.budget); })
      .catch(() => { /* meter is best-effort; chat still works */ });
    return () => { live = false; };
  }, []);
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

  async function sendChat(retryText?: string, opts?: { image?: { name: string; dataUrl: string } | null; autoRetried?: boolean }) {
    const text = (retryText ?? input).trim();
    if ((!text && !attachedImage && !opts?.image) || busy) return;
    const image = opts?.image ?? attachedImage; setAttachedImage(null);
    if (!retryText) {
      const userMsg = createChatMessage({ id: uid(), role: 'user', text }).message!;
      setChat(appendChatMessage(chat, userMsg));
    }
    setInput(''); setNotice(null); setFailedText(null);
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
      const data = await callFunction<{ message?: { content?: string }; notice?: string; budget?: FreeLaneBudget }>('chat', {
        signal: controller.signal,
        timeoutMs: 55_000, // fallback chain budget server-side is 45s
        body: {
          mode: 'n4m',
          // No model sent: n4m brain chain is server-side only.
          // This panel shows only n4m.
          prompt: buildn4mPrompt({ messages: chat, memories, approvals, text: text || 'Look at this image.' }),
          ...(image ? { imageDataUrl: image.dataUrl } : {}),
        },
      });
      if (data.budget) setBudget(data.budget);
      const resolved = resolven4mReply(data);
      if (!resolved.ok) throw new Error(`${resolved.error} No reply was faked.`);
      const parsed = parsen4mToolProposal(resolved.text);
      const content = parsed.text || 'I have a tool proposal for you — check the card below.';
      if (parsed.proposal) { setToolProposal(parsed.proposal); setToolState('idle'); setToolReceipt(''); }
      else if (parsed.error) setNotice(parsed.error);
      else if (data.notice) setNotice(data.notice);
      const reply = createChatMessage({ id: uid(), role: 'assistant', text: content }).message!;
      setChat((c) => appendChatMessage(c, reply));
    } catch (err) {
      const be = err as BackendError;
      if (be?.budget) setBudget(be.budget);
      if (!opts?.autoRetried && typeof be?.waitSeconds === 'number' && be.waitSeconds > 0) {
        // Shared budget spent: honest Waiting countdown, then ONE
        // auto-retry when a slot opens. Never silent, never faked.
        let left = be.waitSeconds;
        setWaiting(left);
        setNotice(`Waiting — budget used. Chatting resumes in ${left}s; n4m will retry once automatically.`);
        const tick = setInterval(() => {
          left -= 1;
          if (left > 0) {
            setWaiting(left);
            setNotice(`Waiting — budget used. Chatting resumes in ${left}s; n4m will retry once automatically.`);
          }
        }, 1000);
        setTimeout(() => {
          clearInterval(tick); setWaiting(null);
          void sendChat(text, { image, autoRetried: true });
        }, be.waitSeconds * 1000 + 250);
      } else if (isAbortError(err)) {
        setNotice('Stopped. Your message is saved above; no reply was faked.');
      } else {
        const kind = (err as BackendError)?.kind;
        setNotice(kind === 'timeout'
          ? 'n4m timed out — that took too long. No reply was faked. Tap Retry.'
          : kind === 'network'
            ? 'n4m could not reach Axlion — check your connection. No reply was faked. Tap Retry.'
            : `n4m could not reply: ${err instanceof Error ? err.message : String(err)}`);
        setFailedText(text);
      }
    } finally {
      setBusy(false); abortRef.current = null;
    }
  }


  async function runToolProposal() {
    const prop = toolProposal;
    if (!prop || toolState === 'working') return;
    setToolState('working'); setToolReceipt('');
    try {
      let receipt = '';
      if (prop.tool === 'browser.read') {
        const target = prop.target!;
        const url = /^[a-z][a-z0-9+.-]*:/i.test(target) ? target
          : target.includes('.') && !target.includes(' ') ? `https://${target}`
          : `https://www.bing.com/search?q=${encodeURIComponent(target)}`;
        const data = await callFunction<{ url: string; title: string; text: string }>('browse', {
          body: { url, action: 'goto' }, timeoutMs: 55_000,
        });
        receipt = `Done — read ${data.title || data.url} (${data.url}). ${String(data.text ?? '').replace(/\s+/g, ' ').slice(0, 600)}`;
      } else if (prop.tool === 'status.read') {
        // Read-only: quota + Grolo Cloud quote. Nothing spends.
        const [quota, quote] = await Promise.all([
          callFunction<Record<string, unknown>>('quota', { timeoutMs: 20_000 }).catch(() => null),
          callFunction<Record<string, unknown>>('grolo-cloud-status', {
            query: '?action=quote&durationSeconds=10', timeoutMs: 20_000,
          }).catch(() => null),
        ]);
        const bits: string[] = [];
        const services = (quota as { services?: Array<Record<string, unknown>> } | null)?.services;
        if (Array.isArray(services)) {
          for (const s of services.slice(0, 8)) {
            bits.push(`${s.label ?? s.id}: ${s.used ?? '?'}${s.total ? `/${s.total}` : ''} ${s.unit ?? ''}`.trim());
          }
        }
        if (quote) bits.push(`Grolo Cloud 10s quote: ${JSON.stringify(quote).slice(0, 300)}`);
        receipt = bits.length
          ? `Done — status read (nothing spent): ${bits.join(' · ')}`
          : 'Needs attention — status endpoints gave nothing readable. Nothing was faked.';
      } else if (prop.tool === 'flow.clip') {
        // Semi-auto: approval tap opens Flow + copies prompt; Afraz
        // pastes and taps Generate himself. Nothing auto-generates.
        try { await navigator.clipboard?.writeText(prop.prompt!); } catch { /* copy button in Grolo panel */ }
        window.open('https://flow.google.com/', '_blank', 'noopener');
        receipt = `Working — Flow opened in a new tab, prompt copied: "${prop.prompt}". Check Video 16:9 8s 720p x1, paste, tap Generate yourself (10 credits), download, then bring the clip back in Grolo Cloud Flow lane. Nothing was generated or spent by n4m.`;
      } else if (prop.tool === 'grolo.clip') {
        const data = await callFunction<{ jobId: string }>('grolo-submit', {
          body: { prompt: prop.prompt, durationSeconds: prop.seconds, steps: 4, dialogue: '',
            watermark: true, preview240: true, stage: 'preview240' },
          timeoutMs: 35_000,
        });
        receipt = `Done — Grolo preview job ${data.jobId} queued. It stops at the 240p preview for your approval before any refine burn.`;
      } else {
        const roster = [{ id: 'webi', name: 'Webi', specialty: 'search + email' }];
        const fam = await loadFamilyComputer(ownerId, roster);
        const tool = prop.tool === 'arkon.task' ? 'web.search' : prop.computerTool!;
        const args = prop.tool === 'arkon.task' ? { query: prop.task } : (prop.args ?? {});
        const out = await proposeFamilyJob(fam.mode, ownerId, fam.state, {
          neoiId: 'webi', tool, args, roster,
          reason: prop.why || `n4m proposal: ${prop.action}`,
        });
        receipt = `Done — job ${out.job.id} proposed on the family computer (${fam.mode}). ` +
          `Nothing has run yet: approve or reject it in Arkons. ${fam.reason ?? ''}`.trim();
      }
      setToolState('done'); setToolReceipt(receipt);
      const reply = createChatMessage({ id: uid(), role: 'assistant', text: receipt }).message!;
      setChat((c) => appendChatMessage(c, reply));
    } catch (err) {
      setToolState('attention');
      setToolReceipt(`Needs attention — ${err instanceof Error ? err.message : String(err)} Nothing was faked.`);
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
          {busy && <p className="muted small" role="status">Working — n4m is thinking… {elapsed}s</p>}
          {waiting !== null && <p className="muted small" role="status">Waiting — budget used, chatting resumes in {waiting}s. n4m retries once automatically.</p>}
          {budget && <p className="muted small" role="status">{budget.label} · clips/vision {budget.mediaUsed}/{budget.mediaCap} · chatting keeps its slice</p>}
          <div ref={chatEndRef} />
        </div>

        {notice && !settingsOpen && (
          <p className="notice" role="status">{notice}
            {failedText && !busy && (
              <> <button type="button" className="ghost-button"
                onClick={() => void sendChat(failedText)}>Retry</button></>
            )}
          </p>
        )}
        {toolProposal && (
          <section className="notice" aria-label="n4m tool approval">
            <p><strong>n4m wants to:</strong> {toolProposal.action}</p>
            {toolProposal.why && <p className="muted small">Why: {toolProposal.why}</p>}
            <p className="muted small">Will touch: {toolProposal.willTouch}</p>
            <p className="muted small">Will not touch: {toolProposal.willNotTouch}</p>
            <p className="muted small">Reversible: {toolProposal.reversible}</p>
            <p className="muted small">Nothing happens without your tap.</p>
            {toolState === 'working' && <p role="status">Working — running the approved tool…</p>}
            {toolReceipt && <p role="status">{toolReceipt}</p>}
            <div className="n4m-row">
              <button type="button" className="primary-button" disabled={toolState === 'working'}
                onClick={() => void runToolProposal()}>Approve once</button>
              <button type="button" className="ghost-button" disabled={toolState === 'working'}
                onClick={() => { setToolProposal(null); setToolReceipt(''); setNotice('Rejected. Nothing ran.'); }}>Reject</button>
            </div>
          </section>
        )}
        {attachedImage && <p className="muted small">Ready: {attachedImage.name} — n4m will look when you send. <button type="button" className="ghost-button" onClick={() => setAttachedImage(null)}>remove</button></p>}
        <div className="n4m-row n4m-composer">
          <label className="ghost-button" title="Attach an image — n4m can see it" aria-label="Attach image to n4m">
            🖼
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
                void (async () => { try {
                  const bmp = await createImageBitmap(f);
                  const scale = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
                  const c = document.createElement('canvas');
                  c.width = Math.max(1, Math.round(bmp.width * scale));
                  c.height = Math.max(1, Math.round(bmp.height * scale));
                  c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height);
                  setAttachedImage({ name: f.name, dataUrl: c.toDataURL('image/jpeg', 0.85) });
                } catch { setNotice('Needs attention: that image could not be read. Nothing was sent.'); } })(); }} />
          </label>
          <textarea value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="message n4m…" aria-label="message n4m" rows={2} className="n4m-textbox"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendChat(); } }} />
          {busy
            ? <button type="button" className="ghost-button" onClick={() => abortRef.current?.abort()}>stop</button>
            : <button type="button" className="primary-button" onClick={() => void sendChat()} disabled={!input.trim() && !attachedImage}>send</button>}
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
