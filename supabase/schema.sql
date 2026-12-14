-- LiftHeavy database setup.
-- Run this once in Supabase: SQL Editor, New query, paste everything, Run.
-- Every table uses row level security, so each account can only ever read and change its own rows.

create table if not exists public.days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null default 'New day',
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day_id uuid not null references public.days (id) on delete cascade,
  name text not null default 'New exercise',
  sets integer not null default 3,
  reps text not null default '10',
  rest_seconds integer not null default 90,
  target_weight text not null default '',
  video_url text not null default '',
  note text not null default '',
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day_id uuid references public.days (id) on delete set null,
  day_name text not null default '',
  performed_on date not null default current_date,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.sessions add column if not exists started_at timestamptz;
alter table public.sessions add column if not exists finished_at timestamptz;

create table if not exists public.set_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  exercise_id uuid references public.exercises (id) on delete set null,
  exercise_name text not null,
  set_number integer not null,
  weight numeric,
  reps integer,
  done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.exercise_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  exercise_id uuid references public.exercises (id) on delete set null,
  exercise_name text not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists exercises_day_idx on public.exercises (day_id);
create index if not exists sessions_user_date_idx on public.sessions (user_id, performed_on);
create index if not exists set_logs_session_idx on public.set_logs (session_id);
create index if not exists set_logs_exercise_idx on public.set_logs (exercise_id);
create index if not exists exercise_notes_session_idx on public.exercise_notes (session_id);

grant select, insert, update, delete on public.days, public.exercises, public.sessions, public.set_logs, public.exercise_notes to authenticated;

alter table public.days enable row level security;
alter table public.exercises enable row level security;
alter table public.sessions enable row level security;
alter table public.set_logs enable row level security;
alter table public.exercise_notes enable row level security;

drop policy if exists "own days" on public.days;
create policy "own days" on public.days for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own exercises" on public.exercises;
create policy "own exercises" on public.exercises for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own sessions" on public.sessions;
create policy "own sessions" on public.sessions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own set logs" on public.set_logs;
create policy "own set logs" on public.set_logs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own exercise notes" on public.exercise_notes;
create policy "own exercise notes" on public.exercise_notes for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
