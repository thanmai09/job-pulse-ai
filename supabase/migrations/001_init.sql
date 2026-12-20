-- Step 2 will add: profiles, jobs, job_matches, applications, rag_chunks + pgvector
create extension if not exists vector;

-- 1. User profiles & parsed resume signals
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  timezone text not null default 'Asia/Kolkata',
  target_roles text[] not null default '{}',
  preferred_locations text[] not null default '{}',
  skills jsonb not null default '[]'::jsonb,
  resume_text text,
  resume_embedding vector(768),
  updated_at timestamptz not null default now()
);

-- 2. Ingested jobs (metadata + link + vector)
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  external_id text not null,
  url text not null unique,
  title text not null,
  company text not null,
  location text,
  is_remote boolean not null default false,
  summary text,
  skills text[] not null default '{}',
  embedding vector(768),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (source, external_id)
);

-- 3. Per-user job matches & digest tracking
create table if not exists public.job_matches (
  user_id uuid not null references public.profiles(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  score real not null default 0,
  matched_skills text[] not null default '{}',
  notified_on date,
  created_at timestamptz not null default now(),
  primary key (user_id, job_id)
);

-- 4. Application tracking (drives daily apply count)
create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  status text not null default 'applied' check (status in ('saved', 'applied', 'interview')),
  applied_at timestamptz not null default now(),
  unique (user_id, job_id)
);

-- 5. Mini-RAG chunks (global docs + user-scoped resume/matches)
create table if not exists public.rag_chunks (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('global', 'user')),
  user_id uuid references public.profiles(id) on delete cascade,
  source_ref text,
  content text not null,
  embedding vector(768),
  created_at timestamptz not null default now(),
  constraint rag_user_scope_check check (
    (scope = 'global' and user_id is null) or
    (scope = 'user' and user_id is not null)
  )
);

-- Indexes for fast lookups & vector search
create index if not exists idx_applications_user_applied_at
  on public.applications (user_id, applied_at desc);

create index if not exists idx_jobs_embedding
  on public.jobs using ivfflat (embedding vector_cosine_ops) with (lists = 50);

create index if not exists idx_rag_chunks_embedding
  on public.rag_chunks using ivfflat (embedding vector_cosine_ops) with (lists = 50);

-- Daily apply count helper (respects user's timezone)
create or replace function public.get_daily_apply_count(p_user_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*)
  from public.applications a
  join public.profiles p on p.id = a.user_id
  where a.user_id = p_user_id
    and a.status = 'applied'
    and (a.applied_at at time zone p.timezone)::date = (now() at time zone p.timezone)::date;
$$;

-- Row Level Security
alter table public.profiles enable row level security;
alter table public.jobs enable row level security;
alter table public.job_matches enable row level security;
alter table public.applications enable row level security;
alter table public.rag_chunks enable row level security;

create policy "profiles_own_select" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_own_upsert" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

create policy "jobs_authenticated_read" on public.jobs
  for select to authenticated using (true);

create policy "matches_own_read" on public.job_matches
  for select using (auth.uid() = user_id);

create policy "applications_own_all" on public.applications
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "rag_chunks_read_scoped" on public.rag_chunks
  for select using (scope = 'global' or auth.uid() = user_id);
