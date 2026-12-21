// n4m — personal agent (all lowercase, everywhere).
// Honest scope: memory is local to this device/browser profile,
// tools listed here describe real Axlion surfaces, and approvals
// only record Afraz's decision — approving never silently runs an
// external action, sends anything, or spends quota/money.

export const n4mLabel = 'n4m';
export const n4mVersion = '1.0';
export const n4mHonestNote =
  'n4m memory lives on this device only (browser local storage, owner-scoped). ' +
  'It is not cloud memory and does not sync unless a future sync is wired and labelled. ' +
  'Approving an item records your decision only — nothing external runs, sends, or spends from approval alone.';

export const n4mTools = [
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

export function createApproval({ id, title, detail = '', tool = 'external.action', now = Date.now() } = {}) {
  const name = clean(title, 160);
  if (!name) return { error: 'Approval title is empty.' };
  const known = n4mTools.some((t) => t.id === tool);
  return { approval: {
    id: clean(id, 80) || `a${now}`, title: name, detail: clean(detail, 1000),
    tool: known ? tool : 'external.action', status: 'pending', createdAt: now, decidedAt: null,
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
