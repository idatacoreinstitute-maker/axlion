// Optional Supabase sync (Afraz 2026-12-13: "add supabase if needed").
//
// Yes — wired, but optional and free-tier friendly. When
// VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are set (Vercel env, then
// redeploy), Afraz can sign in with his Alta alias email (magic link or
// password) and chats/files/jobs sync per user, protected by Row Level
// Security (see supabase/schema.sql — run it once in the Supabase SQL
// editor). The anon key is browser-safe ONLY because RLS restricts
// every row to its owner; the service-role key must NEVER appear in
// frontend code, env vars prefixed VITE_, or this repo.
//
// When env is absent, Axlion stays in honest local-only mode: identity
// cookie + localStorage owner scoping, everything still works, and the
// UI says so plainly. Nothing is faked.
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { AxlionFile, Chat, GroloJob } from './lib';

// import.meta.env exists under Vite; guarded so mocked node tests can
// import the row-mapping helpers without a Vite environment.
const viteEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const url = viteEnv.VITE_SUPABASE_URL;
const anonKey = viteEnv.VITE_SUPABASE_ANON_KEY;

export const supabaseConfigured = Boolean(url && anonKey);

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!supabaseConfigured) return null;
  if (!client) {
    client = createClient(url as string, anonKey as string, {
      auth: { persistSession: true, autoRefreshToken: true },
    });
  }
  return client;
}

export interface SupabaseIdentity {
  ownerId: string;
  email: string;
}

export function identityFromUser(user: User | null): SupabaseIdentity | null {
  if (!user) return null;
  return { ownerId: user.id, email: user.email ?? '' };
}

export async function currentSupabaseIdentity(): Promise<SupabaseIdentity | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data } = await sb.auth.getUser();
  return identityFromUser(data.user);
}

/**
 * Session JWT for server functions that forward it to PostgREST
 * (RLS scopes rows to this user). Sent as a header to Axlion's
 * own gated /api/* only; never logged or stored elsewhere.
 */
export async function supabaseAccessToken(): Promise<string> {
  const sb = getSupabase();
  if (!sb) return '';
  const { data } = await sb.auth.getSession();
  return data.session?.access_token ?? '';
}

/** Magic-link sign-in to the Alta alias email (forwards to Afraz's inbox). */
export async function supabaseMagicLink(email: string): Promise<{ error?: string }> {
  const sb = getSupabase();
  if (!sb) return { error: 'Supabase is not configured (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY missing).' };
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: window.location.origin },
  });
  return error ? { error: error.message } : {};
}

export async function supabasePasswordSignIn(
  email: string,
  password: string,
): Promise<{ error?: string }> {
  const sb = getSupabase();
  if (!sb) return { error: 'Supabase is not configured (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY missing).' };
  const { error } = await sb.auth.signInWithPassword({ email, password });
  return error ? { error: error.message } : {};
}

export async function supabaseSignOut(): Promise<void> {
  await getSupabase()?.auth.signOut();
}

export function onSupabaseAuthChange(
  callback: (identity: SupabaseIdentity | null) => void,
): () => void {
  const sb = getSupabase();
  if (!sb) return () => undefined;
  const { data } = sb.auth.onAuthStateChange((_event, session) => {
    callback(identityFromUser(session?.user ?? null));
  });
  return () => data.subscription.unsubscribe();
}

// ---------- Row mapping (pure, mocked in tests) ----------
// Tables: chats, messages, files, jobs — every row carries user_id and
// RLS allows only auth.uid() = user_id. See supabase/schema.sql.

export function chatToRow(chat: Chat, ownerId: string) {
  return {
    id: chat.id,
    user_id: ownerId,
    title: chat.title,
    created_at: new Date(chat.createdAt).toISOString(),
    api: chat.api,
  };
}

export function messageToRows(chat: Chat, ownerId: string) {
  return chat.messages.map((m, i) => ({
    id: m.id,
    chat_id: chat.id,
    user_id: ownerId,
    role: m.role,
    content: m.content,
    position: i,
  }));
}

export function fileToRow(file: AxlionFile, ownerId: string) {
  return {
    id: file.id,
    user_id: ownerId,
    name: file.name,
    kind: file.kind,
    content: file.content,
    video_url: file.videoUrl ?? null,
    points: file.points ?? null,
    depth: file.depth ?? null,
    created_at: new Date(file.createdAt).toISOString(),
  };
}

export function jobToRow(job: GroloJob, ownerId: string) {
  return {
    id: job.id,
    user_id: ownerId,
    prompt: job.prompt,
    duration_seconds: job.durationSeconds,
    steps: job.steps,
    dialogue: job.dialogue,
    status: job.status,
    error: job.error ?? null,
    backend_job_id: job.backendJobId ?? null,
    video_url: job.videoUrl ?? null,
    created_at: new Date(job.createdAt).toISOString(),
  };
}

/** Minimal structural client shape, so tests can mock the delete chain. */
export interface SupabaseDeleteClient {
  from(table: string): {
    delete(): {
      eq(column: string, value: string): {
        eq(
          column: string,
          value: string,
        ): PromiseLike<{ error: { message: string } | null }>;
      };
    };
    upsert(
      rows: Record<string, unknown>[],
    ): PromiseLike<{ error: { message: string } | null }>;
  };
}

/**
 * Delete one chat row from Supabase, scoped to its owner (RLS also
 * enforces auth.uid() = user_id). Its messages go with it: the
 * messages.chat_id foreign key is ON DELETE CASCADE in schema.sql.
 * A chat that only ever existed locally deletes as a no-op success.
 * Returns exact error text, never fakes a delete.
 */
export async function deleteChatFromSupabase(
  ownerId: string,
  chatId: string,
  clientOverride?: SupabaseDeleteClient,
): Promise<{ error?: string }> {
  if (!ownerId || !chatId) return { error: 'Supabase delete needs an owner and a chat id.' };
  const sb = clientOverride ?? (getSupabase() as unknown as SupabaseDeleteClient | null);
  if (!sb) return { error: 'Supabase is not configured.' };
  const { error } = await sb
    .from('chats')
    .delete()
    .eq('id', chatId)
    .eq('user_id', ownerId);
  return error ? { error: `Supabase delete failed on chats: ${error.message}` } : {};
}

/**
 * Push the current owner's chats/files/jobs up. Upserts by id; RLS
 * rejects anything not owned by the signed-in user. Tombstoned
 * (deleted) chat ids are deleted remotely FIRST and never upserted,
 * so a deletion made while signed out — or one whose first delete
 * failed — propagates on the next sync instead of resurrecting from
 * a stale local snapshot. Returns exact error text, never fakes a sync.
 */
export async function syncToSupabase(input: {
  ownerId: string;
  chats: Chat[];
  files: AxlionFile[];
  jobs: GroloJob[];
  deletedChatIds?: string[];
}, clientOverride?: SupabaseDeleteClient): Promise<{ error?: string }> {
  const sb = clientOverride ?? (getSupabase() as unknown as SupabaseDeleteClient | null);
  if (!sb) return { error: 'Supabase is not configured.' };
  const { ownerId, files, jobs } = input;
  const deleted = new Set(input.deletedChatIds ?? []);
  for (const chatId of deleted) {
    const result = await deleteChatFromSupabase(ownerId, chatId, sb);
    if (result.error) return result;
  }
  const chats = input.chats.filter((c) => !deleted.has(c.id));
  const mine = <T extends { ownerId?: string }>(items: T[]) =>
    items.filter((i) => !i.ownerId || i.ownerId === ownerId);
  const steps: [string, Record<string, unknown>[]][] = [
    ['chats', mine(chats).map((c) => chatToRow(c, ownerId))],
    ['messages', mine(chats).flatMap((c) => messageToRows(c, ownerId))],
    ['files', mine(files).map((f) => fileToRow(f, ownerId))],
    ['jobs', mine(jobs).map((j) => jobToRow(j, ownerId))],
  ];
  for (const [table, rows] of steps) {
    if (!rows.length) continue;
    const { error } = await sb.from(table).upsert(rows);
    if (error) return { error: `Supabase sync failed on ${table}: ${error.message}` };
  }
  return {};
}

/** Pull this user's chats/files/jobs down (RLS scopes to auth.uid()). */
export async function pullFromSupabase(ownerId: string): Promise<{
  chats?: Chat[];
  files?: AxlionFile[];
  jobs?: GroloJob[];
  error?: string;
}> {
  const sb = getSupabase();
  if (!sb) return { error: 'Supabase is not configured.' };
  const [chatsRes, messagesRes, filesRes, jobsRes] = await Promise.all([
    sb.from('chats').select('*').eq('user_id', ownerId),
    sb.from('messages').select('*').eq('user_id', ownerId).order('position'),
    sb.from('files').select('*').eq('user_id', ownerId),
    sb.from('jobs').select('*').eq('user_id', ownerId),
  ]);
  for (const res of [chatsRes, messagesRes, filesRes, jobsRes]) {
    if (res.error) return { error: `Supabase pull failed: ${res.error.message}` };
  }
  const messagesByChat = new Map<string, Chat['messages']>();
  for (const m of messagesRes.data ?? []) {
    const list = messagesByChat.get(m.chat_id) ?? [];
    list.push({ id: m.id, role: m.role, content: m.content });
    messagesByChat.set(m.chat_id, list);
  }
  return {
    chats: (chatsRes.data ?? []).map((row) => ({
      id: row.id,
      ownerId,
      title: row.title,
      createdAt: Date.parse(row.created_at) || Date.now(),
      messages: messagesByChat.get(row.id) ?? [],
      api: row.api ?? [],
    })),
    files: (filesRes.data ?? []).map((row) => ({
      id: row.id,
      ownerId,
      name: row.name,
      kind: row.kind,
      content: row.content,
      videoUrl: row.video_url ?? undefined,
      points: row.points ?? undefined,
      depth: row.depth ?? undefined,
      createdAt: Date.parse(row.created_at) || Date.now(),
    })),
    jobs: (jobsRes.data ?? []).map((row) => ({
      id: row.id,
      ownerId,
      prompt: row.prompt,
      durationSeconds: row.duration_seconds,
      steps: row.steps,
      dialogue: row.dialogue,
      status: row.status,
      error: row.error ?? undefined,
      backendJobId: row.backend_job_id ?? undefined,
      videoUrl: row.video_url ?? undefined,
      createdAt: Date.parse(row.created_at) || Date.now(),
    })),
  };
}
