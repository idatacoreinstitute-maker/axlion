// Delete-chat tests. Mocked — no network, no keys, no spend.
// Covers: local removal, tombstones, no resurrection on pull/merge,
// owner-scoped Supabase delete, sync deleting tombstones before upsert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addDeletedChatId,
  filterDeletedById,
  mergeOwnedById,
  removeChatById,
} from '../src/lib.ts';
import { deleteChatFromSupabase, syncToSupabase } from '../src/supabase.ts';

const chat = (id, ownerId = 'user-1') => ({
  id, ownerId, title: `Chat ${id}`, createdAt: 0,
  messages: [{ id: `${id}-m1`, role: 'user', content: 'hi' }],
  api: [{ role: 'user', content: 'hi' }],
});

function mockClient({ deleteError = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      return {
        delete() {
          const filters = {};
          const chain = {
            eq(column, value) {
              filters[column] = value;
              if (Object.keys(filters).length < 2) return chain;
              calls.push({ op: 'delete', table, filters: { ...filters } });
              return Promise.resolve({ error: deleteError });
            },
          };
          return chain;
        },
        upsert(rows) {
          calls.push({ op: 'upsert', table, ids: rows.map((r) => r.id) });
          return Promise.resolve({ error: null });
        },
      };
    },
  };
}

test('local removal drops only the deleted chat', () => {
  const chats = [chat('c1'), chat('c2'), chat('c3')];
  assert.deepEqual(removeChatById(chats, 'c2').map((c) => c.id), ['c1', 'c3']);
  assert.deepEqual(removeChatById(chats, 'missing').map((c) => c.id), ['c1', 'c2', 'c3']);
});

test('tombstones dedupe, sanitize, and cap', () => {
  assert.deepEqual(addDeletedChatId([], 'c1'), ['c1']);
  assert.deepEqual(addDeletedChatId(['c1'], 'c1'), ['c1']);
  assert.deepEqual(addDeletedChatId(['c1', '', null, 7], 'c2'), ['c1', 'c2']);
  assert.deepEqual(addDeletedChatId(['a', 'b', 'c'], 'd', 2), ['c', 'd']);
  assert.deepEqual(filterDeletedById([chat('c1'), chat('c2')], ['c1']).map((c) => c.id), ['c2']);
});

test('pull merge never resurrects a tombstoned chat', () => {
  const local = [chat('c1')];
  const remote = [chat('c1'), chat('c2'), chat('c3', 'other-user')];
  // c2 was deleted locally while signed out; remote still has it.
  const merged = mergeOwnedById(local, remote, 'user-1', ['c2']);
  assert.deepEqual(merged.map((c) => c.id).sort(), ['c1', 'c3']);
  // Other owners' local rows still drop out, untagged legacy stays.
  const merged2 = mergeOwnedById(
    [chat('mine'), chat('theirs', 'other-user'), { ...chat('legacy'), ownerId: undefined }],
    [],
    'user-1',
  );
  assert.deepEqual(merged2.map((c) => c.id).sort(), ['legacy', 'mine']);
});

test('supabase delete is scoped to chat id + owner', async () => {
  const sb = mockClient();
  const result = await deleteChatFromSupabase('user-1', 'c2', sb);
  assert.deepEqual(result, {});
  assert.deepEqual(sb.calls, [
    { op: 'delete', table: 'chats', filters: { id: 'c2', user_id: 'user-1' } },
  ]);
});

test('supabase delete surfaces exact errors, never fakes success', async () => {
  const sb = mockClient({ deleteError: { message: 'rls denied' } });
  const result = await deleteChatFromSupabase('user-1', 'c2', sb);
  assert.match(result.error, /Supabase delete failed on chats: rls denied/);
  assert.match((await deleteChatFromSupabase('', 'c2', sb)).error, /needs an owner/);
  // Unconfigured (no override, no env): honest error, no throw.
  assert.match((await deleteChatFromSupabase('user-1', 'c2')).error, /not configured/);
});

test('sync deletes tombstones first and never upserts a deleted chat', async () => {
  const sb = mockClient();
  // Stale snapshot still contains the deleted chat c2.
  const result = await syncToSupabase(
    { ownerId: 'user-1', chats: [chat('c1'), chat('c2')], files: [], jobs: [], deletedChatIds: ['c2'] },
    sb,
  );
  assert.deepEqual(result, {});
  assert.deepEqual(sb.calls[0], {
    op: 'delete', table: 'chats', filters: { id: 'c2', user_id: 'user-1' },
  });
  const upserted = sb.calls.filter((c) => c.op === 'upsert').flatMap((c) => c.ids);
  assert.ok(upserted.includes('c1'));
  assert.ok(!upserted.includes('c2'));
  assert.ok(!upserted.includes('c2-m1'));
});

test('sync stops and reports when a tombstone delete fails', async () => {
  const sb = mockClient({ deleteError: { message: 'offline' } });
  const result = await syncToSupabase(
    { ownerId: 'user-1', chats: [chat('c1')], files: [], jobs: [], deletedChatIds: ['c2'] },
    sb,
  );
  assert.match(result.error, /offline/);
  assert.equal(sb.calls.filter((c) => c.op === 'upsert').length, 0);
});

test('schema: messages cascade when a chat row is deleted', () => {
  const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  assert.match(sql, /chat_id text not null references public\.chats \(id\) on delete cascade/);
  assert.match(sql, /_owner_delete/);
});

test('UI: delete button with confirm in the chat list, gate untouched', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /aria-label=\{`Delete chat \$\{c\.title\}`\}/);
  assert.match(app, /window\.confirm\(\s*`Delete chat "/);
  assert.match(app, /deleteChatFromSupabase\(supabaseIdentity\.ownerId, chat\.id\)/);
  assert.match(app, /deletedChatIds/);
  // Gate-always still locks on every fresh load.
  assert.match(app, /useState<'locked' \| 'unlocked'>\('locked'\)/);
});
