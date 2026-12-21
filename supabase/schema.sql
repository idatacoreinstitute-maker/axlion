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

-- Arkon shared cloud family computer (route 1): ONE shared
-- workspace for max 12 Arkons. Homes are path prefixes inside
-- neoi_files (neois/<slug>/... plus shared/...), enforced by the
-- jail in shared/neoiCloud.mjs. Jobs are allowlisted tool calls
-- only — no raw shell column exists by design. RLS owner-only.
create table if not exists public.neois (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null default '',
  specialty text not null default '',
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.neoi_files (
  user_id uuid not null references auth.users (id) on delete cascade,
  path text not null,
  content text not null default '',
  chars integer not null default 0,
  updated_by text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, path)
);

create table if not exists public.neoi_jobs (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  neoi_id text not null,
  tool text not null check (tool in (
    'files.list', 'files.read', 'files.write', 'files.delete',
    'web.search', 'web.fetch', 'email.draft', 'email.send', 'text.transform',
    'computer.status', 'heavy.task')),
  args jsonb not null default '{}'::jsonb,
  reason text not null default '',
  lane text not null default 'route1' check (lane in ('route1', 'runner', 'heavy')),
  status text not null default 'pending-approval' check (status in (
    'pending-approval', 'approved', 'running', 'done',
    'rejected', 'failed')),
  output text not null default '',
  error text not null default '',
  output_hash text not null default '',
  claimed_by text not null default '',
  checkpoint jsonb,
  attempts int not null default 0,
  lease_expires_at timestamptz,
  session_deadline_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
-- Heavy lane migration for existing installs (idempotent):
alter table public.neoi_jobs add column if not exists checkpoint jsonb;
alter table public.neoi_jobs add column if not exists attempts int not null default 0;
alter table public.neoi_jobs add column if not exists lease_expires_at timestamptz;
alter table public.neoi_jobs add column if not exists session_deadline_at timestamptz;
alter table public.neoi_jobs drop constraint if exists neoi_jobs_lane_check;
alter table public.neoi_jobs add constraint neoi_jobs_lane_check check (lane in ('route1','runner','heavy'));
alter table public.neoi_jobs drop constraint if exists neoi_jobs_tool_check;
alter table public.neoi_jobs add constraint neoi_jobs_tool_check check (tool in ('files.list','files.read','files.write','files.delete','web.search','web.fetch','email.draft','email.send','text.transform','computer.status','heavy.task'));

create table if not exists public.neoi_drafts (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  neoi_id text not null,
  to_addr text not null,
  subject text not null default '',
  body text not null default '',
  status text not null default 'draft' check (status in ('draft')),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.neoi_audit (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  actor text not null default '',
  action text not null,
  detail text not null default '',
  at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists neois_user_idx on public.neois (user_id);
create index if not exists neoi_files_user_idx on public.neoi_files (user_id);
create index if not exists neoi_jobs_user_status_idx
  on public.neoi_jobs (user_id, status, lane);
create index if not exists neoi_drafts_user_idx on public.neoi_drafts (user_id);
create index if not exists neoi_audit_user_at_idx
  on public.neoi_audit (user_id, at);

-- Maximum 12 Arkons per owner, enforced in the database too.
create or replace function public.neois_max_12()
returns trigger
language plpgsql
as $$
begin
  if (select count(*) from public.neois where user_id = new.user_id) >= 12
     and not exists (
       select 1 from public.neois
       where user_id = new.user_id and id = new.id) then
    raise exception 'Maximum 12 Arkons on the family computer.';
  end if;
  return new;
end;
$$;

drop trigger if exists neois_max_12_trigger on public.neois;
create trigger neois_max_12_trigger
  before insert on public.neois
  for each row execute function public.neois_max_12();

alter table public.neois enable row level security;
alter table public.neoi_files enable row level security;
alter table public.neoi_jobs enable row level security;
alter table public.neoi_drafts enable row level security;
alter table public.neoi_audit enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array[
    'neois', 'neoi_files', 'neoi_jobs', 'neoi_drafts', 'neoi_audit'
  ] loop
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
