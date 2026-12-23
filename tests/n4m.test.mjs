import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { n4mLabel, n4mVersion, n4mTools, n4mHonestNote, createMemory, searchMemories, forgetMemory, createApproval, decideApproval, pendingApprovals, createChatMessage, appendChatMessage, buildn4mPrompt, runn4mLocalCommand, executeApprovedLocal } from '../shared/n4m.mjs';
import { buildn4mRequest, n4mBrainModel, n4mSystemPrompt } from '../netlify/functions/chat.mjs';
import { SIDEBAR_VIEWS } from '../src/lib.ts';
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/n4m.tsx', import.meta.url), 'utf8');

test('n4m lowercase everywhere + sidebar entry', () => {
  assert.equal(n4mLabel, 'n4m');
  assert.ok(SIDEBAR_VIEWS.includes('n4m'));
  assert.match(app, /n4m: 'n4m 1\.1'/);
  assert.equal(n4mVersion, '1.1');
  assert.doesNotMatch(app + panel, /N4M|N4m/);
});
test('memory: save/search/forget, empty rejected', () => {
  const a = createMemory({ id: '1', text: 'likes phonk', tag: 'music' }).memory;
  const b = createMemory({ id: '2', text: 'builds axlion' }).memory;
  assert.ok(createMemory({ text: '  ' }).error);
  assert.deepEqual(searchMemories([a, b], 'PHONK').map((m) => m.id), ['1']);
  assert.deepEqual(forgetMemory([a, b], '1').map((m) => m.id), ['2']);
});
test('approvals: pending -> decided, never executed', () => {
  const a = createApproval({ id: 'a1', title: 'post somewhere' }).approval;
  assert.equal(pendingApprovals([a]).length, 1);
  const r = decideApproval([a], 'a1', 'approved');
  assert.equal(r.approvals[0].status, 'approved');
  assert.equal(r.executed, false);
  assert.match(r.note, /Nothing ran/);
  assert.ok(decideApproval([a], 'nope', 'approved').error);
});
test('honest labels: local memory, external needs approval', () => {
  assert.match(n4mHonestNote, /this device only/);
  assert.match(n4mHonestNote, /does not sync/);
  const ext = n4mTools.find((t) => t.id === 'external.action');
  assert.equal(ext.approval, 'required');
});

test('n4m 1.1 textbox chat: panel sends real backend mode, no fake reply', () => {
  assert.match(panel, /aria-label="message n4m"/);
  assert.match(panel, /mode: 'n4m'/);
  assert.match(panel, /buildn4mPrompt/);
  assert.match(panel, /No reply was faked/);
  assert.match(panel, /n4mChat:/);
  assert.ok(n4mTools.some((t) => t.id === 'chat.reply'));
  const req = buildn4mRequest({ prompt: 'hi' });
  assert.equal(req.messages[0].content, n4mSystemPrompt);
  assert.match(n4mSystemPrompt, /all lowercase/);
  assert.equal(req.tools, undefined);
});
test('local tools execute in code: remember/search/propose/list/open/help', () => {
  let n = 0; const makeId = () => `id${++n}`;
  let r = runn4mLocalCommand({ text: 'remember i like phonk', memories: [], approvals: [], makeId });
  assert.equal(r.handled, true); assert.equal(r.memories[0].text, 'i like phonk');
  r = runn4mLocalCommand({ text: 'search memory phonk', memories: r.memories, approvals: [], makeId });
  assert.match(r.reply, /found 1 memory/);
  r = runn4mLocalCommand({ text: 'propose approval: post this', memories: [], approvals: [], makeId });
  assert.equal(pendingApprovals(r.approvals).length, 1);
  assert.match(r.reply, /nothing external runs/);
  const listed = runn4mLocalCommand({ text: 'list approvals', memories: [], approvals: r.approvals, makeId });
  assert.match(listed.reply, /post this/);
  assert.equal(runn4mLocalCommand({ text: 'open chat', memories: [], approvals: [], makeId }).action, 'open-chat');
  assert.match(runn4mLocalCommand({ text: 'help', memories: [], approvals: [], makeId }).reply, /remember/);
  assert.equal(runn4mLocalCommand({ text: 'why is the sky blue?', memories: [], approvals: [], makeId }).handled, false);
});
test('forget needs approval, approved local forget executes, external never does', () => {
  let n = 0; const makeId = () => `id${++n}`;
  const mem = createMemory({ id: 'm1', text: 'likes phonk' }).memory;
  const r = runn4mLocalCommand({ text: 'forget phonk', memories: [mem], approvals: [], makeId });
  assert.equal(r.memories.length, 1); // not deleted yet
  const pending = r.approvals[0];
  assert.equal(executeApprovedLocal({ approvals: r.approvals, memories: r.memories, id: pending.id }).executed, false);
  const decided = decideApproval(r.approvals, pending.id, 'approved');
  const ex = executeApprovedLocal({ approvals: decided.approvals, memories: r.memories, id: pending.id });
  assert.equal(ex.executed, true); assert.equal(ex.memories.length, 0);
  assert.equal(ex.approvals[0].status, 'executed');
  const ext = createApproval({ id: 'e1', title: 'send email' }).approval;
  const extDecided = decideApproval([ext], 'e1', 'approved');
  const extEx = executeApprovedLocal({ approvals: extDecided.approvals, memories: [mem], id: 'e1' });
  assert.equal(extEx.executed, false); assert.equal(extEx.memories.length, 1);
  assert.match(extEx.note, /Nothing ran/);
});
test('chat history caps and prompt carries memory + pending approvals', () => {
  let msgs = [];
  for (let i = 0; i < 70; i++) msgs = appendChatMessage(msgs, createChatMessage({ id: `${i}`, role: 'user', text: `msg ${i}` }).message);
  assert.equal(msgs.length, 60);
  const mem = createMemory({ id: 'm1', text: 'likes phonk music' }).memory;
  const appr = createApproval({ id: 'a1', title: 'post somewhere' }).approval;
  const prompt = buildn4mPrompt({ messages: msgs, memories: [mem], approvals: [appr], text: 'what music do i like?' });
  assert.match(prompt, /likes phonk music/);
  assert.match(prompt, /post somewhere/);
  assert.match(prompt, /never invent a memory/i);
  assert.ok(prompt.length <= 10000);
});

test('n4m brain: one pinned model internal only, UI shows only n4m', () => {
  assert.equal(n4mBrainModel, 'gemini-helium');
  // Request builder always pins the one brain, whatever a caller passes.
  assert.equal(buildn4mRequest({ prompt: 'hi' }).model, 'gemini-helium');
  assert.equal(buildn4mRequest({ model: 'openai/gpt-oss-20b', prompt: 'hi' }).model, 'gemini-helium');
  // Thinking tokens count against the cap: high default effort with
  // a 900 cap returned empty replies. Low effort + room to answer,
  // retry minimal + larger cap.
  assert.equal(buildn4mRequest({ prompt: 'hi' }).reasoning_effort, 'low');
  assert.ok(buildn4mRequest({ prompt: 'hi' }).max_tokens >= 3000);
  assert.equal(buildn4mRequest({ prompt: 'hi', retry: true }).reasoning_effort, 'minimal');
  assert.ok(buildn4mRequest({ prompt: 'hi', retry: true }).max_tokens > buildn4mRequest({ prompt: 'hi' }).max_tokens);
  // Client sends no model and names no brain anywhere in the panel.
  assert.doesNotMatch(panel, /model:/);
  assert.doesNotMatch(panel, /helium|gpt|gemini|nemo|spark|hydrogen/i);
  const chat = readFileSync(new URL('../netlify/functions/chat.mjs', import.meta.url), 'utf8');
  assert.match(chat, /exactModelOnly: true/);
  assert.match(chat, /n4m brain is unavailable right now/);
});

test('n4m clean: only chat on page, bloat behind one settings icon', () => {
  // One gear, closed by default, controls the drawer.
  assert.match(panel, /useState\(false\)/);
  assert.match(panel, /aria-label="n4m settings"/);
  assert.match(panel, /aria-expanded=\{settingsOpen\}/);
  assert.equal((panel.match(/n4m-gear/g) || []).length >= 1, true);
  // Everything that is not chat renders only inside the drawer.
  const drawer = panel.indexOf('{settingsOpen && (');
  assert.ok(drawer > 0);
  for (const bloat of ['{n4mHonestNote}', 'settings-stats', '>memory<', '>tools<', '>approvals<', 'clear chat', '>open chat<', 'chat commands:']) {
    assert.ok(panel.indexOf(bloat) > drawer, `${bloat} must live inside settings`);
  }
  // Chat + composer stay outside (before) the drawer.
  assert.ok(panel.indexOf('aria-label="message n4m"') < drawer);
  assert.ok(panel.indexOf('n4m-bubble') < drawer);
  // Nothing deleted: every old control still exists in the drawer.
  for (const kept of ['aria-label="new n4m memory"', 'aria-label="search n4m memory"', 'aria-label="approval title"', 'approve', 'reject', 'forget']) {
    assert.ok(panel.includes(kept), `${kept} kept`);
  }
  // Pending approvals still surface as a badge on the gear.
  assert.match(panel, /n4m-badge/);
  assert.match(panel, /approvals pending/);
});
