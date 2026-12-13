-- Axlion Supabase schema — run ONCE in the Supabase SQL editor.
-- Free project is fine. Every row carries user_id and Row Level
-- Security restricts access to auth.uid() = user_id, so the browser
-- anon key is safe to ship. NEVER put the service-role key in the
-- frontend, a VITE_ env var, or this repo.
--
-- IDs are text (not uuid) because Axlion generates local ids on device
-- before any account exists; owner scoping is by user_id + RLS.

create table if not exists public.chats (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default '',
  api jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id text primary key,
  chat_id text not null references public.chats (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'tool')),
  content text not null default '',
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.files (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null default '',
  kind text not null default 'text',
  content text not null default '',
  video_url text,
  points jsonb,
  depth integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  prompt text not null default '',
  duration_seconds integer not null default 10,
  steps integer not null default 4,
  dialogue text not null default '',
  status text not null default 'queued',
  error text,
  backend_job_id text,
  video_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chats_user_idx on public.chats (user_id);
create index if not exists messages_chat_idx on public.messages (chat_id, position);
create index if not exists messages_user_idx on public.messages (user_id);
create index if not exists files_user_idx on public.files (user_id);
create index if not exists jobs_user_idx on public.jobs (user_id);

alter table public.chats enable row level security;
alter table public.messages enable row level security;
alter table public.files enable row level security;
alter table public.jobs enable row level security;

-- Owner-only policies: a signed-in user can select/insert/update/delete
-- ONLY rows whose user_id is their own auth uid. No anon access at all.
do $$
declare
  t text;
begin
  foreach t in array array['chats', 'messages', 'files', 'jobs'] loop
    execute format('drop policy if exists %I on public.%I', t || '_owner_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_delete', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (auth.uid() = user_id)',
      t || '_owner_select', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (auth.uid() = user_id)',
      t || '_owner_insert', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)',
      t || '_owner_update', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (auth.uid() = user_id)',
      t || '_owner_delete', t);
  end loop;
end $$;
