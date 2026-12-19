// Chat-basics tests: rename chat, search chats, copy message.
// Mocked — no network, no keys, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renameChatById, searchChats, sortChatsPinnedFirst, togglePinChatById } from '../src/lib.ts';

const chat = (id, title, texts = []) => ({
  id, ownerId: 'user-1', title, createdAt: 0,
  messages: texts.map((content, i) => ({ id: `${id}-m${i}`, role: 'user', content })),
  api: [],
});

test('rename changes only the target chat and keeps its messages', () => {
  const chats = [chat('c1', 'Old name', ['hi']), chat('c2', 'Other')];
  const renamed = renameChatById(chats, 'c1', 'New name');
  assert.deepEqual(renamed.map((c) => c.title), ['New name', 'Other']);
  assert.equal(renamed[0].messages, chats[0].messages);
  assert.equal(chats[0].title, 'Old name'); // original untouched
});

test('rename trims, caps length, and blank keeps the old title', () => {
  const chats = [chat('c1', 'Keep me')];
  assert.equal(renameChatById(chats, 'c1', '  Spaced  ')[0].title, 'Spaced');
  assert.equal(renameChatById(chats, 'c1', 'x'.repeat(200))[0].title.length, 120);
  assert.equal(renameChatById(chats, 'c1', '   '), chats);
  assert.equal(renameChatById(chats, 'c1', ''), chats);
  assert.deepEqual(
    renameChatById(chats, 'missing', 'Nope').map((c) => c.title),
    ['Keep me'],
  );
});

test('search matches title case-insensitively, blank shows all', () => {
  const chats = [chat('c1', 'Grolo cat clip'), chat('c2', 'Homework help')];
  assert.deepEqual(searchChats(chats, 'grolo').map((c) => c.id), ['c1']);
  assert.deepEqual(searchChats(chats, 'HOMEWORK').map((c) => c.id), ['c2']);
  assert.deepEqual(searchChats(chats, '').map((c) => c.id), ['c1', 'c2']);
  assert.deepEqual(searchChats(chats, '   ').map((c) => c.id), ['c1', 'c2']);
  assert.deepEqual(searchChats(chats, 'zzz'), []);
});

test('search also matches message text', () => {
  const chats = [
    chat('c1', 'Untitled', ['tell me about volcanoes']),
    chat('c2', 'Untitled', ['tell me about oceans']),
  ];
  assert.deepEqual(searchChats(chats, 'Volcano').map((c) => c.id), ['c1']);
  assert.deepEqual(searchChats(chats, 'tell me').map((c) => c.id), ['c1', 'c2']);
});

test('UI: rename + search in the chat list, copy on each message, gate untouched', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  // Rename: button + inline input, persisted through setChats like
  // every other chat mutation (local save + Supabase sync follow).
  assert.match(app, /aria-label=\{`Rename chat \$\{c\.title\}`\}/);
  assert.match(app, /setChats\(\(prev\) => renameChatById\(prev, id, renameDraft\)\)/);
  assert.match(app, /e\.key === 'Enter'/);
  assert.match(app, /e\.key === 'Escape'/);
  // Search: input filtering the visible list, honest no-match state.
  assert.match(app, /placeholder="Search chats and apps"/);
  assert.match(app, /const filteredChats = sortChatsPinnedFirst\(searchChats\(visibleChats, chatSearch\)\)/);
  assert.match(app, /No chats match/);
  // Copy: per-message button via navigator.clipboard, Copied feedback,
  // honest failure notice instead of faking success.
  assert.match(app, /aria-label="Copy message"/);
  assert.match(app, /await navigator\.clipboard\.writeText\(message\.content\)/);
  assert.match(app, /copiedMessageId === m\.id \? 'Copied' : 'Copy'/);
  assert.match(app, /Copy failed/);
  // Gate-always still locks on every fresh load.
  assert.match(app, /useState<'locked' \| 'unlocked'>\('locked'\)/);
});

test('pin toggles only the target chat, unknown id is a no-op', () => {
  const chats = [chat('c1', 'One'), chat('c2', 'Two')];
  const pinned = togglePinChatById(chats, 'c2');
  assert.deepEqual(pinned.map((c) => !!c.pinned), [false, true]);
  assert.deepEqual(togglePinChatById(pinned, 'c2').map((c) => !!c.pinned), [false, false]);
  assert.equal(togglePinChatById(chats, 'missing'), chats);
  assert.equal(chats[1].pinned, undefined); // original untouched
});

test('pinned chats sort first, order kept inside each group', () => {
  const chats = [
    { ...chat('c1', 'One') },
    { ...chat('c2', 'Two'), pinned: true },
    { ...chat('c3', 'Three') },
    { ...chat('c4', 'Four'), pinned: true },
  ];
  assert.deepEqual(sortChatsPinnedFirst(chats).map((c) => c.id), ['c2', 'c4', 'c1', 'c3']);
  assert.deepEqual(sortChatsPinnedFirst([]), []);
});

test('UI: pin button toggles through setChats, pinned state visible', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /aria-label=\{`\$\{c\.pinned \? 'Unpin' : 'Pin'\} chat \$\{c\.title\}`\}/);
  assert.match(app, /setChats\(\(prev\) => togglePinChatById\(prev, c\.id\)\)/);
  assert.match(app, /aria-pressed=\{!!c\.pinned\}/);
});
