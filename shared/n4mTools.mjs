// n4m tool proposals (Afraz 2026-12-30): n4m may propose using
// Arkons, Grolo, the family computer, and its own Chromium browser.
// A proposal NEVER executes by itself: the client shows an approval
// card (exact action / will touch / will not touch / reversible)
// and only Afraz's Approve tap runs the existing surface.
export const n4mToolNames = ['browser.read', 'grolo.clip', 'flow.clip', 'arkon.task', 'computer.tool', 'status.read'];
const COMPUTER_TOOLS = ['files.list', 'files.read', 'files.write', 'files.delete',
  'web.search', 'web.fetch', 'email.draft', 'text.transform', 'computer.status'];
const clean = (v, n) => String(v ?? '').trim().slice(0, n);

export function validaten4mTool(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'Tool proposal was not an object.' };
  const tool = clean(raw.tool, 40);
  if (!n4mToolNames.includes(tool)) return { error: `Unknown n4m tool: ${tool || '(none)'}` };
  if (tool === 'browser.read') {
    const target = clean(raw.target || raw.url || raw.query, 500);
    if (!target) return { error: 'browser.read needs a URL or search words.' };
    return { proposal: { tool, target, why: clean(raw.why, 200),
      action: `Open and read: ${target}`,
      willTouch: 'n4m own Chromium browser session (read-only page load)',
      willNotTouch: 'No sign-in, no typing, no sending, no downloads',
      reversible: 'Yes — reading a page changes nothing' } };
  }
  if (tool === 'status.read') {
    return { proposal: { tool, why: clean(raw.why, 200),
      action: 'Read Axlion status: free quota + Grolo Cloud quote',
      willTouch: 'Read-only status endpoints behind the gate',
      willNotTouch: 'No spending, no generating, no sending, nothing changes',
      reversible: 'Yes — reading status changes nothing' } };
  }
  if (tool === 'grolo.clip') {
    const prompt = clean(raw.prompt, 600);
    if (!prompt) return { error: 'grolo.clip needs a prompt.' };
    const seconds = Math.min(20, Math.max(5, Math.round(Number(raw.seconds) || 10)));
    return { proposal: { tool, prompt, seconds, why: clean(raw.why, 200),
      action: `Make a Grolo clip (${seconds}s): ${prompt}`,
      willTouch: 'Grolo GPU lane — this approval IS the GPU-burn tap; 240p preview first, refine stops for another approval',
      willNotTouch: 'No spending, no publishing, no refine without a second approval',
      reversible: 'The burn is not reversible; the clip can be deleted' } };
  }
  if (tool === 'flow.clip') {
    const prompt = clean(raw.prompt, 600);
    if (!prompt) return { error: 'flow.clip needs a prompt.' };
    return { proposal: { tool, prompt, credits: 10, why: clean(raw.why, 200),
      action: `Semi-auto Flow clip (8s, 720p, 10 Flow credits): ${prompt}`,
      willTouch: 'Opens Flow in a new tab and copies the prompt; YOU paste and tap Generate yourself, then bring the clip back in Grolo',
      willNotTouch: 'No auto-generate, no credentials, no account reuse, nothing spends from this card',
      reversible: 'Yes until you tap Generate in Flow; credits spend only on your Generate tap' } };
  }
  if (tool === 'arkon.task') {
    const task = clean(raw.task, 500);
    if (!task) return { error: 'arkon.task needs a task.' };
    return { proposal: { tool, task, why: clean(raw.why, 200),
      action: `Hand to Webi the Arkon: ${task}`,
      willTouch: 'Arkon family computer queue (job proposed there; its own Approve/Reject still applies before anything runs)',
      willNotTouch: 'Nothing runs from this card alone; no email/send/sign-in',
      reversible: 'Yes — reject the job on the family computer' } };
  }
  const computerTool = clean(raw.computerTool || raw.name, 40);
  if (!COMPUTER_TOOLS.includes(computerTool)) {
    return { error: `computer.tool must be one of: ${COMPUTER_TOOLS.join(', ')}` };
  }
  const args = raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args) ? raw.args : {};
  return { proposal: { tool, computerTool, args, why: clean(raw.why, 200),
    action: `Family computer: ${computerTool} ${JSON.stringify(args).slice(0, 200)}`,
    willTouch: 'Arkon family computer queue (allowlisted tool only, no raw shell; its Approve/Reject still applies)',
    willNotTouch: 'No raw shell, no email send, no sign-in, nothing outside the family computer',
    reversible: computerTool === 'files.delete' || computerTool === 'files.write'
      ? 'Not fully — file changes on the family computer stick' : 'Yes' } };
}

/** Extract [[n4m-tool]]{json}[[/n4m-tool]] from a reply. Returns
 * { text, proposal, error } — text has the block removed. */
export function parsen4mToolProposal(reply) {
  const text = String(reply ?? '');
  const m = text.match(/\[\[n4m-tool\]\]([\s\S]*?)\[\[\/n4m-tool\]\]/);
  if (!m) return { text: text.trim(), proposal: null, error: null };
  const rest = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim();
  let parsed;
  try { parsed = JSON.parse(m[1].trim()); } catch {
    return { text: rest, proposal: null, error: 'n4m tool proposal was not valid JSON — nothing ran.' };
  }
  const v = validaten4mTool(parsed);
  return { text: rest, proposal: v.proposal ?? null, error: v.error ?? null };
}

export const n4mToolPromptNote =
  'Tools: when Afraz asks you to browse/read a page, make a Grolo clip, hand work to an Arkon, or use the family computer, ' +
  'end your reply with exactly one block [[n4m-tool]]{"tool":"browser.read","target":"...","why":"..."}[[/n4m-tool]] ' +
  '(tools: browser.read {target}, grolo.clip {prompt,seconds}, flow.clip {prompt} semi-auto Flow lane his tap per clip, arkon.task {task}, computer.tool {computerTool,args}, status.read {} read-only quota/Grolo quote). ' +
  'The block only PROPOSES; Afraz approves on a card before anything runs. Never claim a tool already ran.';
