// Supabase row mapping tests. Mocked — no network, no keys, no spend.
// The client itself is optional: without VITE_ env, Axlion is local-only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  chatToRow,
  fileToRow,
  jobToRow,
  messageToRows,
  supabaseConfigured,
} from '../src/supabase.ts';

test('supabase is optional: unconfigured in tests, local-only mode', () => {
  assert.equal(supabaseConfigured, false);
});

test('rows carry user_id owner on chats/messages/files/jobs', () => {
  const chat = {
    id: 'c1', ownerId: 'user-1', title: 'Hi', createdAt: 0,
    messages: [{ id: 'm1', role: 'user', content: 'hello' }],
    api: [{ role: 'user', content: 'hello' }],
  };
  assert.equal(chatToRow(chat, 'user-1').user_id, 'user-1');
  const messages = messageToRows(chat, 'user-1');
  assert.equal(messages[0].user_id, 'user-1');
  assert.equal(messages[0].chat_id, 'c1');
  assert.equal(messages[0].position, 0);
  const file = {
    id: 'f1', ownerId: 'user-1', name: 'App', kind: 'app',
    content: '<html></html>', createdAt: 0,
  };
  assert.equal(fileToRow(file, 'user-1').user_id, 'user-1');
  const job = {
    id: 'j1', ownerId: 'user-1', prompt: 'cat', durationSeconds: 5,
    steps: 4, dialogue: '', status: 'queued', createdAt: 0,
  };
  const jobRow = jobToRow(job, 'user-1');
  assert.equal(jobRow.user_id, 'user-1');
  assert.equal(jobRow.duration_seconds, 5);
});

test('schema.sql: RLS owner-only on every table, no service role', () => {
  const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  for (const table of ['chats', 'messages', 'files', 'jobs']) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(sql, /auth\.uid\(\) = user_id/);
  assert.match(sql, /user_id uuid not null references auth\.users/);
  assert.equal(/service_role/i.test(sql.replace(/--.*$/gm, '')), false);
});
