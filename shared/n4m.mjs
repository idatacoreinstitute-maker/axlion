// n4m — personal agent (all lowercase, everywhere).
// Honest scope: memory is local to this device/browser profile,
// tools listed here describe real Axlion surfaces, and approvals
// only record Afraz's decision — approving never silently runs an
// external action, sends anything, or spends quota/money.

export const n4mLabel = 'n4m';
export const n4mVersion = '1.1';
export const n4mHonestNote =
  'n4m memory lives on this device only (browser local storage, owner-scoped). ' +
  'It is not cloud memory and does not sync unless a future sync is wired and labelled. ' +
  'Approving an item records your decision only — nothing external runs, sends, or spends from approval alone.';

export const n4mTools = [
  { id: 'chat.reply', label: 'chat reply', scope: 'axlion', approval: 'none',
    note: 'Real textbox chat with n4m. Replies use your device memories below as context; no reply is faked if the backend is down.' },
  { id: 'approval.propose', label: 'propose approval', scope: 'local', approval: 'none',
    note: 'Creates a pending approval request in the approvals list. Proposing runs nothing.' },
  { id: 'memory.search', label: 'memory search', scope: 'local', approval: 'none',
    note: 'Searches n4m memories saved on this device.' },
  { id: 'memory.save', label: 'memory save', scope: 'local', approval: 'none',
    note: 'Saves a note you type into n4m memory on this device.' },
  { id: 'memory.forget', label: 'memory forget', scope: 'local', approval: 'confirm',
    note: 'Deletes one n4m memory from this device.' },
  { id: 'chat.open', label: 'open chat', scope: 'axlion', approval: 'none',
    note: 'Opens Axlion chat; the chat model is whichever branded model is selected.' },
  { id: 'apps.open', label: 'open apps', scope: 'axlion', approval: 'none',
    note: 'Opens real Axlion apps from the sidebar (Browser, AstraOS, Arkons, Files…).' },
  { id: 'external.action', label: 'external action', scope: 'external', approval: 'required',
    note: 'Anything outside Axlion (send, post, buy, deploy, burn GPU) needs your explicit approval first, and approval alone does not execute it.' },
];

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

export function createMemory({ id, text, tag = '', now = Date.now() } = {}) {
  const body = clean(text, 2000);
  if (!body) return { error: 'Memory text is empty.' };
  return { memory: { id: clean(id, 80) || `m${now}`, text: body, tag: clean(tag, 60), createdAt: now } };
}

export function searchMemories(memories, query) {
  const q = clean(query, 200).toLowerCase();
  const list = Array.isArray(memories) ? memories : [];
  if (!q) return [...list];
  return list.filter((m) => `${m.text} ${m.tag ?? ''}`.toLowerCase().includes(q));
}

export function forgetMemory(memories, id) {
  const list = Array.isArray(memories) ? memories : [];
  return list.filter((m) => m.id !== id);
}

export function createApproval({ id, title, detail = '', tool = 'external.action', payload = null, now = Date.now() } = {}) {
  const name = clean(title, 160);
  if (!name) return { error: 'Approval title is empty.' };
  const known = n4mTools.some((t) => t.id === tool);
  return { approval: {
    id: clean(id, 80) || `a${now}`, title: name, detail: clean(detail, 1000),
    tool: known ? tool : 'external.action', payload: payload && typeof payload === 'object' ? payload : null,
    status: 'pending', createdAt: now, decidedAt: null, executedAt: null,
  } };
}

/** Decide a pending approval. Records the decision ONLY. */
export function decideApproval(approvals, id, decision, now = Date.now()) {
  if (!['approved', 'rejected'].includes(decision)) return { error: 'Decision must be approved or rejected.' };
  const list = Array.isArray(approvals) ? approvals : [];
  let found = false;
  const next = list.map((a) => {
    if (a.id !== id) return a;
    found = true;
    if (a.status !== 'pending') return a;
    return { ...a, status: decision, decidedAt: now };
  });
  if (!found) return { error: 'Approval not found.' };
  return { approvals: next, executed: false,
    note: decision === 'approved'
      ? 'Approved and recorded. Nothing ran — execution is a separate explicit step.'
      : 'Rejected and recorded. Nothing ran.' };
}

export function pendingApprovals(approvals) {
  return (Array.isArray(approvals) ? approvals : []).filter((a) => a.status === 'pending');
}


// ---------- n4m 1.1 real textbox agent ----------
// Deterministic local tools run in code (memory/approvals/open chat).
// Open-ended chat goes to the backend chat mode; the model never
// executes tools itself and can never claim an external action ran.

export const n4mChatCap = 60;
export const n4mPromptCap = 10000;

export function createChatMessage({ id, role, text, now = Date.now() } = {}) {
  const body = clean(text, 4000);
  if (!body) return { error: 'Message is empty.' };
  if (!['user', 'assistant', 'system'].includes(role)) return { error: 'Unknown message role.' };
  return { message: { id: clean(id, 80) || `c${now}`, role, text: body, createdAt: now } };
}

export function appendChatMessage(messages, message) {
  const list = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && ['user', 'assistant', 'system'].includes(m.role) && typeof m.text === 'string' && m.text.trim());
  return [...list, message].slice(-n4mChatCap);
}

const relevantMemories = (memories, text, limit = 8) => {
  const words = clean(text, 500).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const scored = (Array.isArray(memories) ? memories : []).map((m) => {
    const hay = `${m.text} ${m.tag ?? ''}`.toLowerCase();
    return { m, score: words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0) };
  }).sort((a, b) => b.score - a.score || (b.m.createdAt ?? 0) - (a.m.createdAt ?? 0));
  const hits = scored.filter((x) => x.score > 0).slice(0, limit).map((x) => x.m);
  return hits.length ? hits : scored.slice(0, Math.min(5, scored.length)).map((x) => x.m);
};

/** Prompt for backend mode n4m: recent chat + device memory context. */
export function buildn4mPrompt({ messages = [], memories = [], approvals = [], text = '' } = {}) {
  const mem = relevantMemories(memories, text);
  const pending = pendingApprovals(approvals).slice(0, 5);
  const history = appendChatMessage(messages, { role: 'user', text: clean(text, 4000) })
    .slice(-16)
    .map((m) => `${m.role === 'user' ? 'afraz' : 'n4m'}: ${clean(m.text, 1200)}`)
    .join('\n');
  const prompt = [
    'You are n4m (all lowercase), Afraz personal agent inside Axlion. Not corporate. Be direct, warm, exact.',
    'Plain text, answer first, no markdown emphasis, no parenthetical asides.',
    'Device memories below are real local memories Afraz saved. Use them when relevant; never invent a memory that is not listed.',
    'Local tools already run in code before you: remember/search memory, forget via approval, propose/list approvals, open chat. If Afraz asks for an external action (send, post, buy, deploy, burn GPU), tell him to say "propose approval: ..." and that approval alone executes nothing. Never claim anything external ran, sent, or spent.',
    mem.length ? `device memories:\n${mem.map((m) => `- ${clean(m.text, 300)}${m.tag ? ` (${clean(m.tag, 60)})` : ''}`).join('\n')}` : 'device memories: none saved yet.',
    pending.length ? `pending approvals:\n${pending.map((a) => `- ${clean(a.title, 160)}`).join('\n')}` : 'pending approvals: none.',
    `conversation:\n${history}`,
    'Reply as n4m to the last afraz message only.',
  ].join('\n\n');
  return prompt.slice(0, n4mPromptCap);
}

/**
 * Run a deterministic local tool command, if the text is one.
 * Returns handled:false for open chat (backend model reply).
 */
export function runn4mLocalCommand({ text = '', memories = [], approvals = [], makeId = () => `x${Date.now()}`, now = Date.now() } = {}) {
  const raw = clean(text, 4000);
  const lower = raw.toLowerCase();
  const base = { handled: false, reply: '', memories, approvals, action: null };
  if (!raw) return { ...base, handled: true, reply: 'type something first, bro.' };

  let m;
  if ((m = raw.match(/^(?:please\s+)?remember(?:\s+that)?[:\s]+(.+)$/i)) ||
      (m = raw.match(/^save\s+(?:this\s+)?(?:to\s+)?memory[:\s]+(.+)$/i))) {
    const r = createMemory({ id: makeId(), text: m[1], now });
    if (r.error) return { ...base, handled: true, reply: r.error };
    return { ...base, handled: true, memories: [r.memory, ...memories],
      reply: `saved to n4m memory on this device: ${r.memory.text}` };
  }
  if ((m = raw.match(/^(?:search|find|recall)(?:\s+memory)?(?:\s+for)?[:\s]+(.+)$/i)) ||
      (m = raw.match(/^what do you remember about[:\s]+(.+?)\??$/i))) {
    const hits = searchMemories(memories, m[1].replace(/\?$/, ''));
    return { ...base, handled: true,
      reply: hits.length
        ? `found ${hits.length} ${hits.length === 1 ? 'memory' : 'memories'}:\n${hits.slice(0, 10).map((x) => `- ${x.text}`).join('\n')}`
        : `no device memory matches "${m[1].replace(/\?$/, '')}".` };
  }
  if (/^(?:what do you remember|list memories|show memories)\??$/i.test(raw)) {
    return { ...base, handled: true,
      reply: memories.length
        ? `device memories (${memories.length}):\n${memories.slice(0, 10).map((x) => `- ${x.text}`).join('\n')}`
        : 'no device memories saved yet. say "remember ..." and i will save it here.' };
  }
  if ((m = raw.match(/^forget(?:\s+memory)?[:\s]+(.+)$/i))) {
    const hits = searchMemories(memories, m[1]);
    if (!hits.length) return { ...base, handled: true, reply: `no device memory matches "${m[1]}", nothing forgotten.` };
    if (hits.length > 1) return { ...base, handled: true,
      reply: `${hits.length} memories match, be exact:\n${hits.slice(0, 10).map((x) => `- ${x.text}`).join('\n')}` };
    const r = createApproval({ id: makeId(), title: `forget memory: ${hits[0].text}`.slice(0, 160),
      detail: 'Local device memory delete. Executes only after you approve below.',
      tool: 'memory.forget', payload: { memoryId: hits[0].id }, now });
    return { ...base, handled: true, approvals: [r.approval, ...approvals],
      reply: `approval created to forget: ${hits[0].text}\napprove it in approvals below and only then it deletes from this device.` };
  }
  if ((m = raw.match(/^(?:propose approval|ask approval|approval)[:\s]+(.+)$/i))) {
    const r = createApproval({ id: makeId(), title: m[1], now });
    if (r.error) return { ...base, handled: true, reply: r.error };
    return { ...base, handled: true, approvals: [r.approval, ...approvals],
      reply: `approval proposed: ${r.approval.title}\npending below. approving records your decision only, nothing external runs.` };
  }
  if (/^(?:list|show|pending)\s+approvals\??$/i.test(raw) || lower === 'approvals') {
    const pending = pendingApprovals(approvals);
    return { ...base, handled: true,
      reply: pending.length
        ? `pending approvals (${pending.length}):\n${pending.slice(0, 10).map((a) => `- ${a.title}`).join('\n')}`
        : 'no pending approvals.' };
  }
  if (/^open\s+chat$/i.test(raw)) {
    return { ...base, handled: true, action: 'open-chat', reply: 'opening axlion chat.' };
  }
  if (/^(?:help|tools|what can you do)\??$/i.test(raw)) {
    return { ...base, handled: true,
      reply: 'real n4m tools here: chat with me, "remember ...", "search memory ...", "forget ...", "propose approval: ...", "list approvals", "open chat". external actions stay approval-only and never auto-run.' };
  }
  return base;
}

/**
 * Execute an APPROVED local approval. Only memory.forget executes;
 * external.action and everything else stay recorded-only forever here.
 */
export function executeApprovedLocal({ approvals = [], memories = [], id, now = Date.now() } = {}) {
  const a = (Array.isArray(approvals) ? approvals : []).find((x) => x.id === id);
  if (!a) return { error: 'Approval not found.' };
  if (a.status !== 'approved') return { approvals, memories, executed: false, note: 'Not approved, nothing ran.' };
  if (a.tool !== 'memory.forget' || !a.payload?.memoryId) {
    return { approvals, memories, executed: false,
      note: 'Approved and recorded. Nothing ran — execution is a separate explicit step.' };
  }
  const nextMemories = forgetMemory(memories, a.payload.memoryId);
  const removed = nextMemories.length !== memories.length;
  const nextApprovals = approvals.map((x) => x.id === id
    ? { ...x, status: 'executed', executedAt: now } : x);
  return { approvals: nextApprovals, memories: nextMemories, executed: removed,
    note: removed ? 'Approved and executed locally: memory forgotten from this device.'
      : 'Approved. That memory was already gone from this device.' };
}
