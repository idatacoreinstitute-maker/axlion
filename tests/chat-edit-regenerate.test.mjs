// Stop-generating + edit/regenerate tests.
// Mocked — no network, no keys, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  callFunction,
  dropDanglingToolCalls,
  isAbortError,
  truncateChatAfterLastUserMessage,
  truncateChatBeforeUserMessage,
} from '../src/lib.ts';

const msg = (id, role, content) => ({ id, role, content });

// Two full turns, second with a tool round in the api history and a
// tool chip in the display list (the arrays diverge on purpose).
const chat = () => ({
  id: 'c1', ownerId: 'user-1', title: 'First question', createdAt: 0,
  messages: [
    msg('m1', 'user', 'First question'),
    msg('m2', 'assistant', 'First answer'),
    msg('m3', 'user', 'Second question'),
    msg('m4', 'tool', 'browse_page → done'),
    msg('m5', 'assistant', 'Second answer'),
  ],
  api: [
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: 'First answer' },
    { role: 'user', content: 'Second question' },
    {
      role: 'assistant', content: '',
      tool_calls: [{ id: 't1', type: 'function', function: { name: 'browse_page', arguments: '{}' } }],
    },
    { role: 'tool', content: '{"ok":true}', tool_call_id: 't1', name: 'browse_page' },
    { role: 'assistant', content: 'Second answer' },
  ],
});

test('edit truncation removes the edited message and everything after, both arrays', () => {
  const original = chat();
  const truncated = truncateChatBeforeUserMessage(original, 'm3');
  assert.deepEqual(truncated.messages.map((m) => m.id), ['m1', 'm2']);
  assert.deepEqual(
    truncated.api.map((m) => `${m.role}:${m.content}`),
    ['user:First question', 'assistant:First answer'],
  );
  // Original untouched.
  assert.equal(original.messages.length, 5);
  assert.equal(original.api.length, 6);
});

test('editing the first message truncates to an empty chat', () => {
  const truncated = truncateChatBeforeUserMessage(chat(), 'm1');
  assert.deepEqual(truncated.messages, []);
  assert.deepEqual(truncated.api, []);
});

test('edit truncation rejects assistant/tool/unknown ids', () => {
  assert.equal(truncateChatBeforeUserMessage(chat(), 'm2'), null);
  assert.equal(truncateChatBeforeUserMessage(chat(), 'm4'), null);
  assert.equal(truncateChatBeforeUserMessage(chat(), 'missing'), null);
});

test('regenerate truncation keeps the last user turn, drops reply + tool round', () => {
  const truncated = truncateChatAfterLastUserMessage(chat());
  assert.deepEqual(truncated.messages.map((m) => m.id), ['m1', 'm2', 'm3']);
  assert.deepEqual(
    truncated.api.map((m) => m.role),
    ['user', 'assistant', 'user'],
  );
  assert.equal(truncated.api[2].content, 'Second question');
});

test('regenerate with no user message is null; single turn keeps just it', () => {
  const empty = { ...chat(), messages: [], api: [] };
  assert.equal(truncateChatAfterLastUserMessage(empty), null);
  const one = {
    ...chat(),
    messages: [msg('m1', 'user', 'Hi'), msg('m2', 'tool', 'Stopped — generation cancelled.')],
    api: [{ role: 'user', content: 'Hi' }],
  };
  const truncated = truncateChatAfterLastUserMessage(one);
  assert.deepEqual(truncated.messages.map((m) => m.id), ['m1']);
  assert.deepEqual(truncated.api, [{ role: 'user', content: 'Hi' }]);
});

test('mismatched legacy api counts rebuild from kept display messages', () => {
  const legacy = { ...chat(), api: [] };
  const truncated = truncateChatAfterLastUserMessage(legacy);
  assert.deepEqual(truncated.api, [
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: 'First answer' },
    { role: 'user', content: 'Second question' },
  ]);
});

test('dropDanglingToolCalls removes unanswered calls, keeps text and valid rounds', () => {
  const calls = [{ id: 't1', type: 'function', function: { name: 'x', arguments: '{}' } }];
  // Dangling at the end, no text.
  assert.deepEqual(
    dropDanglingToolCalls([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: '', tool_calls: calls },
    ]),
    [{ role: 'user', content: 'Hi' }],
  );
  // Dangling with text: text survives as a plain assistant entry.
  assert.deepEqual(
    dropDanglingToolCalls([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Checking…', tool_calls: calls },
    ]),
    [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Checking…' },
    ],
  );
  // Partial results (2 calls, 1 result) are dangling too.
  const twoCalls = [...calls, { ...calls[0], id: 't2' }];
  assert.deepEqual(
    dropDanglingToolCalls([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: '', tool_calls: twoCalls },
      { role: 'tool', content: '{}', tool_call_id: 't1', name: 'x' },
    ]),
    [{ role: 'user', content: 'Hi' }],
  );
  // A complete round is left exactly as-is.
  const valid = [
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: '', tool_calls: calls },
    { role: 'tool', content: '{}', tool_call_id: 't1', name: 'x' },
  ];
  assert.equal(dropDanglingToolCalls(valid), valid);
  const plain = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Yo' }];
  assert.equal(dropDanglingToolCalls(plain), plain);
});

test('isAbortError only matches aborts', () => {
  const abort = new Error('The operation was aborted.');
  abort.name = 'AbortError';
  assert.equal(isAbortError(abort), true);
  assert.equal(isAbortError(new DOMException('Aborted', 'AbortError')), true);
  assert.equal(isAbortError(new Error('boom')), false);
  assert.equal(isAbortError('AbortError'), false);
});

test('callFunction passes the abort signal and rethrows aborts honestly', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let seenSignal = null;
    globalThis.fetch = async (_url, init) => {
      seenSignal = init.signal;
      return { ok: true, status: 200, text: async () => '{"ok":true}' };
    };
    const controller = new AbortController();
    const data = await callFunction('chat', { body: {}, signal: controller.signal });
    assert.deepEqual(data, { ok: true });
    assert.equal(seenSignal, controller.signal);

    // Aborted fetch: AbortError, never "backend unreachable".
    globalThis.fetch = async () => {
      throw new DOMException('Aborted', 'AbortError');
    };
    await assert.rejects(
      callFunction('chat', { body: {}, signal: controller.signal }),
      (err) => isAbortError(err),
    );

    // Ordinary network failure still reports unreachable.
    globalThis.fetch = async () => { throw new Error('socket gone'); };
    await assert.rejects(
      callFunction('chat', { body: {} }),
      /Could not reach the Axlion backend/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('UI: stop button, edit editor, regenerate, gate untouched', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  // Stop: composer swaps send for Stop while sending, aborts the
  // controller the chat fetch carries.
  assert.match(app, /aria-label="Stop generating"/);
  assert.match(app, /onClick=\{stopGenerating\}/);
  assert.match(app, /sendAbortRef\.current\?\.abort\(\)/);
  assert.match(app, /signal: controller\.signal/);
  assert.match(app, /Stopped — generation cancelled\./);
  assert.match(app, /dropDanglingToolCalls\(\[\.\.\.chat\.api, \.\.\.pendingToolResults\]\)/);
  // Edit: user messages only, inline editor, honest truncation note,
  // Save & resend truncates through the lib helper.
  assert.match(app, /aria-label="Edit message"/);
  assert.match(app, /Later messages in this chat will be removed\./);
  assert.match(app, /Save &amp; resend/);
  assert.match(app, /truncateChatBeforeUserMessage\(activeChat, editingMessageId\)/);
  // Regenerate: last assistant message + after a stopped/error chip.
  assert.match(app, /aria-label="Regenerate response"/);
  assert.match(app, /truncateChatAfterLastUserMessage\(activeChat\)/);
  // Gate-always still locks on every fresh load.
  assert.match(app, /useState<'locked' \| 'unlocked'>\('locked'\)/);
});
