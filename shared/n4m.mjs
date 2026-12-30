// n4m — personal agent (all lowercase, everywhere).
// Honest scope: memory is local to this device/browser profile,
// tools listed here describe real Axlion surfaces, and approvals
// only record Afraz's decision — approving never silently runs an
// external action, sends anything, or spends quota/money.

import { n4mToolPromptNote } from './n4mTools.mjs';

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

// Corrupt local storage must degrade, never crash the panel: every
// list entry point filters to well-formed entries first. A null or
// half-written memory/approval/message used to throw on .text/.status
// and take the whole n4m surface (and its reply path) down with it.
const asList = (v) => (Array.isArray(v) ? v : []);
const validMemories = (v) => asList(v).filter(
  (m) => m && typeof m === 'object' && typeof m.text === 'string' && m.text.trim());
const validApprovals = (v) => asList(v).filter(
  (a) => a && typeof a === 'object' && typeof a.id === 'string' && a.id
    && typeof a.status === 'string');
const validMessages = (v) => asList(v).filter(
  (m) => m && typeof m === 'object'
    && ['user', 'assistant', 'system'].includes(m.role)
    && typeof m.text === 'string' && m.text.trim());
const saneNow = (now) => (typeof now === 'number' && Number.isFinite(now) && now > 0 ? now : Date.now());
// Truncation is labelled, never silent: a reply cut at the cap says so
// instead of ending mid-sentence as if n4m just stopped thinking.
const cleanCapped = (v, max) => {
  const t = String(v ?? '').trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 15)).trimEnd()} [cut off here]`;
};

export function createMemory({ id, text, tag = '', now = Date.now() } = {}) {
  const body = cleanCapped(text, 2000);
  if (!body) return { error: 'Memory text is empty.' };
  const at = saneNow(now);
  return { memory: { id: clean(id, 80) || `m${at}`, text: body, tag: clean(tag, 60), createdAt: at } };
}

export function searchMemories(memories, query) {
  const q = clean(query, 200).toLowerCase();
  const list = validMemories(memories);
  if (!q) return [...list];
  return list.filter((m) => `${m.text} ${typeof m.tag === 'string' ? m.tag : ''}`.toLowerCase().includes(q));
}

export function forgetMemory(memories, id) {
  return validMemories(memories).filter((m) => m.id !== id);
}

export function createApproval({ id, title, detail = '', tool = 'external.action', payload = null, now = Date.now() } = {}) {
  const name = clean(title, 160);
  if (!name) return { error: 'Approval title is empty.' };
  const known = n4mTools.some((t) => t.id === tool);
  const at = saneNow(now);
  return { approval: {
    id: clean(id, 80) || `a${at}`, title: name, detail: clean(detail, 1000),
    tool: known ? tool : 'external.action', payload: payload && typeof payload === 'object' ? payload : null,
    status: 'pending', createdAt: at, decidedAt: null, executedAt: null,
  } };
}

/** Decide a pending approval. Records the decision ONLY. Deciding an
 * already-decided approval is an honest error, not a fresh "Approved
 * and recorded" note over a rejection (double-tap / stale UI). */
export function decideApproval(approvals, id, decision, now = Date.now()) {
  if (!['approved', 'rejected'].includes(decision)) return { error: 'Decision must be approved or rejected.' };
  const list = validApprovals(approvals);
  const target = list.find((a) => a.id === id);
  if (!target) return { error: 'Approval not found.' };
  if (target.status !== 'pending') {
    return { error: `Approval already ${target.status}. Nothing changed.`, approvals: list, executed: false };
  }
  const next = list.map((a) => (a.id === id ? { ...a, status: decision, decidedAt: saneNow(now) } : a));
  return { approvals: next, executed: false,
    note: decision === 'approved'
      ? 'Approved and recorded. Nothing ran — execution is a separate explicit step.'
      : 'Rejected and recorded. Nothing ran.' };
}

export function pendingApprovals(approvals) {
  return validApprovals(approvals).filter((a) => a.status === 'pending');
}


// ---------- n4m 1.1 real textbox agent ----------
// Deterministic local tools run in code (memory/approvals/open chat).
// Open-ended chat goes to the backend chat mode; the model never
// executes tools itself and can never claim an external action ran.

export const n4mChatCap = 60;
export const n4mPromptCap = 6000; // speed: recent+relevant first, less prefill

export function createChatMessage({ id, role, text, now = Date.now() } = {}) {
  const body = cleanCapped(text, 4000);
  if (!body) return { error: 'Message is empty.' };
  if (!['user', 'assistant', 'system'].includes(role)) return { error: 'Unknown message role.' };
  const at = saneNow(now);
  return { message: { id: clean(id, 80) || `c${at}`, role, text: body, createdAt: at } };
}

/** Append one message, validating the NEW message too. Before this,
 * an empty/undefined assistant reply (createChatMessage error path)
 * was appended as a blank bubble / undefined entry that crashed
 * rendering — the empty-reply bug wearing a different hat. A repeat
 * append of the same id (double-tap, retry) is a no-op. */
export function appendChatMessage(messages, message) {
  const list = validMessages(messages);
  const [cleanMessage] = validMessages([message]);
  if (!cleanMessage) return list.slice(-n4mChatCap);
  if (cleanMessage.id && list.some((m) => m.id === cleanMessage.id)) {
    return list.slice(-n4mChatCap);
  }
  return [...list, { ...cleanMessage, text: cleanCapped(cleanMessage.text, 4000) }]
    .slice(-n4mChatCap);
}

const tokensOf = (v) => new Set(
  String(v ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));

const relevantMemories = (memories, text, limit = 8) => {
  const words = tokensOf(clean(text, 500));
  const scored = validMemories(memories).map((m) => {
    const hay = tokensOf(`${m.text} ${typeof m.tag === 'string' ? m.tag : ''}`);
    // Whole-token match: substring scoring counted "art" inside
    // "party" as relevant and stuffed the prompt with noise.
    return { m, score: [...words].reduce((n, w) => n + (hay.has(w) ? 1 : 0), 0) };
  }).sort((a, b) => b.score - a.score || (b.m.createdAt ?? 0) - (a.m.createdAt ?? 0));
  const hits = scored.filter((x) => x.score > 0).slice(0, limit).map((x) => x.m);
  return hits.length ? hits : scored.slice(0, Math.min(3, scored.length)).map((x) => x.m);
};

/** Prompt for backend mode n4m: recent chat + device memory context.
 * Budgeted, never tail-sliced: the old slice(0, cap) cut the END of
 * the prompt, which is exactly where the newest messages and the
 * reply instruction live — long history silently deleted Afraz's
 * actual question and n4m answered nothing (or the wrong thing).
 * Priority under the cap: instructions + last user message first,
 * then memories/approvals, then older history newest-first. */
export function buildn4mPrompt({ messages = [], memories = [], approvals = [], text = '' } = {}) {
  const lastText = cleanCapped(text, 4000);
  const historyAll = validMessages(messages).slice(-16);
  // A retry that already saved the user message must not duplicate it.
  const last = historyAll[historyAll.length - 1];
  const prior = last && last.role === 'user' && last.text.trim() === lastText
    ? historyAll.slice(0, -1)
    : historyAll;
  const mem = relevantMemories(memories, text);
  const pending = pendingApprovals(approvals).slice(0, 5);
  const head = [
    'You are n4m (all lowercase), Afraz personal agent inside Axlion. Not corporate. Be direct, warm, exact.',
    'Plain text, answer first, no markdown emphasis, no parenthetical asides.',
    'Device memories below are real local memories Afraz saved. Use them when relevant; never invent a memory that is not listed.',
    n4mToolPromptNote,
    'Local tools already run in code before you: remember/search memory, forget via approval, propose/list approvals, open chat. If Afraz asks for an external action (send, post, buy, deploy, burn GPU), tell him to say "propose approval: ..." and that approval alone executes nothing. Never claim anything external ran, sent, or spent.',
  ].join('\n\n');
  const memSection = mem.length
    ? `device memories:\n${mem.map((m) => `- ${clean(m.text, 300)}${m.tag ? ` (${clean(m.tag, 60)})` : ''}`).join('\n')}`
    : 'device memories: none saved yet.';
  const pendingSection = pending.length
    ? `pending approvals:\n${pending.map((a) => `- ${clean(a.title, 160)}`).join('\n')}`
    : 'pending approvals: none.';
  const tail = 'Reply as n4m to the last afraz message only.';
  const lastLine = lastText ? `afraz: ${lastText}` : '';
  const line = (m) => `${m.role === 'user' ? 'afraz' : m.role === 'assistant' ? 'n4m' : 'system'}: ${clean(m.text, 1200)}`;
  // Reserve head + last message + tail; fill the rest newest-first.
  let budget = n4mPromptCap - head.length - tail.length - lastLine.length - 40;
  const extras = [];
  for (const section of [memSection, pendingSection]) {
    if (section.length + 2 <= budget) { extras.push(section); budget -= section.length + 2; }
  }
  const kept = [];
  for (let i = prior.length - 1; i >= 0; i--) {
    const entry = line(prior[i]);
    if (entry.length + 1 > budget) continue;
    kept.unshift(entry);
    budget -= entry.length + 1;
  }
  const conversation = [...kept, ...(lastLine ? [lastLine] : [])].join('\n');
  const prompt = [head, ...extras, `conversation:\n${conversation}`, tail].join('\n\n');
  // Head+last+tail are each capped well under the prompt cap, so this
  // only fires on pathological input; keep the tail if it ever does.
  return prompt.length <= n4mPromptCap
    ? prompt
    : `${prompt.slice(0, n4mPromptCap - tail.length - 2)}\n\n${tail}`;
}

/** Extract reply text from a backend payload, whatever shape it
 * arrived in: plain string, content-parts array, or nested
 * message/choices. Returns '' for empty/whitespace/non-text so the
 * caller shows the honest empty-reply error instead of crashing on
 * `.trim is not a function` or rendering a blank bubble. */
export function extractn4mReply(data) {
  const fromContent = (content) => {
    if (typeof content === 'string') return content.trim();
    if (Array.isArray(content)) {
      return content
        .map((part) => (typeof part === 'string' ? part
          : typeof part?.text === 'string' ? part.text
          : typeof part?.content === 'string' ? part.content : ''))
        .join('').trim();
    }
    return '';
  };
  if (!data || typeof data !== 'object') return fromContent(data);
  return fromContent(data.message?.content)
    || fromContent(data.choices?.[0]?.message?.content)
    || fromContent(data.content)
    || fromContent(data.reply)
    || fromContent(data.text)
    || '';
}

/** Resolve a backend payload to a reply or an honest failure. An
 * empty reply is never faked and never a blank bubble: the user
 * message stays saved and the one next action is sending again. */
export function resolven4mReply(data) {
  const text = extractn4mReply(data);
  if (text) return { ok: true, text, error: '' };
  return { ok: false, text: '',
    error: 'n4m backend returned an empty reply. No reply was faked. Your message is saved above — send it again.' };
}

/**
 * Run a deterministic local tool command, if the text is one.
 * Returns handled:false for open chat (backend model reply).
 */
export function runn4mLocalCommand({ text = '', memories = [], approvals = [], makeId = () => `x${Date.now()}`, now = Date.now() } = {}) {
  const raw = clean(text, 4000);
  const lower = raw.toLowerCase();
  const memList = validMemories(memories);
  const apprList = validApprovals(approvals);
  const base = { handled: false, reply: '', memories: memList, approvals: apprList, action: null };
  if (!raw) return { ...base, handled: true, reply: 'type something first, bro.' };

  let m;
  // "remember when/what/how…?" is a question for the brain, not a save
  // command — it used to be stored as a memory and never answered.
  const rememberQuestion = /^remember\s+(?:when|what|where|who|how|why|did|do|does)\b/i.test(raw);
  if (!rememberQuestion &&
      ((m = raw.match(/^(?:please\s+)?remember(?:\s+that)?[:\s]+(.+)$/i)) ||
      (m = raw.match(/^save\s+(?:this\s+)?(?:to\s+)?memory[:\s]+(.+)$/i)))) {
    const r = createMemory({ id: makeId(), text: m[1], now });
    if (r.error) return { ...base, handled: true, reply: r.error };
    // Double-send / retry of the same save must not duplicate memory.
    const dupe = memList.find(
      (x) => x.text.trim().toLowerCase() === r.memory.text.trim().toLowerCase());
    if (dupe) return { ...base, handled: true,
      reply: `already saved in n4m memory on this device: ${dupe.text}` };
    return { ...base, handled: true, memories: [r.memory, ...memList],
      reply: `saved to n4m memory on this device: ${r.memory.text}` };
  }
  // Memory search must say "memory": bare "find me a recipe" /
  // "recall the…" is open chat and used to be hijacked into a
  // no-match memory search that never reached the brain.
  if ((m = raw.match(/^(?:search|find|recall)\s+(?:memory|memories)(?:\s+for)?[:\s]+(.+)$/i)) ||
      (m = raw.match(/^what do you remember about[:\s]+(.+?)\??$/i))) {
    const query = m[1].replace(/\?$/, '').trim();
    const hits = searchMemories(memList, query);
    return { ...base, handled: true,
      reply: hits.length
        ? `found ${hits.length} ${hits.length === 1 ? 'memory' : 'memories'}:\n${hits.slice(0, 10).map((x) => `- ${x.text}`).join('\n')}`
        : `no device memory matches "${query}".` };
  }
  if (/^(?:what do you remember|list memories|show memories|search memory|search memories)\??$/i.test(raw)) {
    return { ...base, handled: true,
      reply: memList.length
        ? `device memories (${memList.length}):\n${memList.slice(0, 10).map((x) => `- ${x.text}`).join('\n')}`
        : 'no device memories saved yet. say "remember ..." and i will save it here.' };
  }
  // "forget it / forget about it" is conversation, not a delete order.
  if (!/^forget\s+(?:it|about it|that|about that)[.!]?$/i.test(raw) &&
      (m = raw.match(/^forget(?:\s+memory)?[:\s]+(.+)$/i))) {
    const hits = searchMemories(memList, m[1]);
    if (!hits.length) return { ...base, handled: true, reply: `no device memory matches "${m[1]}", nothing forgotten.` };
    if (hits.length > 1) return { ...base, handled: true,
      reply: `${hits.length} memories match, be exact:\n${hits.slice(0, 10).map((x) => `- ${x.text}`).join('\n')}` };
    const dupe = apprList.find((a) => a.status === 'pending'
      && a.tool === 'memory.forget' && a.payload?.memoryId === hits[0].id);
    if (dupe) return { ...base, handled: true,
      reply: `approval already pending to forget: ${hits[0].text}\napprove it in approvals below and only then it deletes from this device.` };
    const r = createApproval({ id: makeId(), title: `forget memory: ${hits[0].text}`.slice(0, 160),
      detail: 'Local device memory delete. Executes only after you approve below.',
      tool: 'memory.forget', payload: { memoryId: hits[0].id }, now });
    if (r.error || !r.approval) return { ...base, handled: true, reply: r.error ?? 'Could not create approval.' };
    return { ...base, handled: true, approvals: [r.approval, ...apprList],
      reply: `approval created to forget: ${hits[0].text}\napprove it in approvals below and only then it deletes from this device.` };
  }
  if ((m = raw.match(/^(?:propose approval|ask approval|approval)[:\s]+(.+)$/i))) {
    const r = createApproval({ id: makeId(), title: m[1], now });
    if (r.error) return { ...base, handled: true, reply: r.error };
    const dupe = apprList.find((a) => a.status === 'pending'
      && String(a.title ?? '').trim().toLowerCase() === r.approval.title.trim().toLowerCase());
    if (dupe) return { ...base, handled: true,
      reply: `approval already pending: ${dupe.title}\napproving records your decision only, nothing external runs.` };
    return { ...base, handled: true, approvals: [r.approval, ...apprList],
      reply: `approval proposed: ${r.approval.title}\npending below. approving records your decision only, nothing external runs.` };
  }
  if (/^(?:list|show|pending)\s+approvals\??$/i.test(raw) || lower === 'approvals') {
    const pending = pendingApprovals(apprList);
    return { ...base, handled: true,
      reply: pending.length
        ? `pending approvals (${pending.length}):\n${pending.slice(0, 10).map((a) => `- ${a.title}`).join('\n')}`
        : 'no pending approvals.' };
  }
  if (/^(?:please\s+)?open\s+(?:the\s+)?chat(?:\s+please)?[.!]?$/i.test(raw)) {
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
  const apprList = validApprovals(approvals);
  const memList = validMemories(memories);
  const a = apprList.find((x) => x.id === id);
  if (!a) return { error: 'Approval not found.' };
  if (a.status !== 'approved') return { approvals: apprList, memories: memList, executed: false, note: 'Not approved, nothing ran.' };
  if (a.tool === 'memory.forget' && !a.payload?.memoryId) {
    return { approvals: apprList, memories: memList, executed: false,
      note: 'Approved, but this forget approval does not name a memory, so nothing was deleted. Propose it again with "forget ...".' };
  }
  if (a.tool !== 'memory.forget') {
    return { approvals: apprList, memories: memList, executed: false,
      note: 'Approved and recorded. Nothing ran — execution is a separate explicit step.' };
  }
  const nextMemories = forgetMemory(memList, a.payload.memoryId);
  const removed = nextMemories.length !== memList.length;
  const nextApprovals = apprList.map((x) => x.id === id
    ? { ...x, status: 'executed', executedAt: saneNow(now) } : x);
  return { approvals: nextApprovals, memories: nextMemories, executed: removed,
    note: removed ? 'Approved and executed locally: memory forgotten from this device.'
      : 'Approved. That memory was already gone from this device.' };
}
