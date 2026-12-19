create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text,
  role text not null default 'user' check (role in ('user', 'admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.detection_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  source_type text not null check (source_type in ('upload', 'batch', 'sample', 'camera_capture', 'live_scan')),
  source_name text not null,
  model_ids text[] not null default '{}',
  primary_model text,
  confidence_threshold real not null check (confidence_threshold >= 0 and confidence_threshold <= 1),
  object_count integer not null default 0 check (object_count >= 0),
  inference_ms real not null default 0 check (inference_ms >= 0),
  avg_confidence real check (avg_confidence is null or (avg_confidence >= 0 and avg_confidence <= 1)),
  boxes jsonb not null default '[]'::jsonb,
  no_object_detected boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.detection_feedback (
  id uuid primary key default gen_random_uuid(),
  detection_run_id uuid not null references public.detection_runs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  feedback_type text not null check (feedback_type in ('false_positive', 'false_negative', 'wrong_label', 'bad_box')),
  expected_label text,
  notes text,
  status text not null default 'open' check (status in ('open', 'reviewed', 'resolved')),
  created_at timestamptz not null default now()
);

create index if not exists idx_runs_user_created on public.detection_runs(user_id, created_at desc);
create index if not exists idx_runs_source on public.detection_runs(source_type);
create index if not exists idx_runs_primary_model on public.detection_runs(primary_model);
create index if not exists idx_runs_boxes_gin on public.detection_runs using gin (boxes);
create index if not exists idx_feedback_run on public.detection_feedback(detection_run_id);
create index if not exists idx_feedback_status on public.detection_feedback(status);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    'user'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and is_active = true
  );
$$;

alter table public.profiles enable row level security;
alter table public.detection_runs enable row level security;
alter table public.detection_feedback enable row level security;

drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin" on public.profiles
  for select using (auth.uid() = id or public.is_admin());

drop policy if exists "profiles_update_admin" on public.profiles;
create policy "profiles_update_admin" on public.profiles
  for update using (public.is_admin());

drop policy if exists "runs_select_own_or_admin" on public.detection_runs;
create policy "runs_select_own_or_admin" on public.detection_runs
  for select using (auth.uid() = user_id or public.is_admin());

drop policy if exists "runs_insert_own" on public.detection_runs;
create policy "runs_insert_own" on public.detection_runs
  for insert with check (auth.uid() = user_id);

drop policy if exists "runs_delete_own_or_admin" on public.detection_runs;
create policy "runs_delete_own_or_admin" on public.detection_runs
  for delete using (auth.uid() = user_id or public.is_admin());

drop policy if exists "feedback_select_own_or_admin" on public.detection_feedback;
create policy "feedback_select_own_or_admin" on public.detection_feedback
  for select using (auth.uid() = user_id or public.is_admin());

drop policy if exists "feedback_insert_own" on public.detection_feedback;
create policy "feedback_insert_own" on public.detection_feedback
  for insert with check (auth.uid() = user_id);

drop policy if exists "feedback_update_admin" on public.detection_feedback;
create policy "feedback_update_admin" on public.detection_feedback
  for update using (public.is_admin());

create or replace view public.model_performance_summary
with (security_invoker = true) as
select
  coalesce(primary_model, 'multi-model') as model_id,
  count(*) as run_count,
  coalesce(sum(object_count), 0) as total_objects,
  round(avg(inference_ms)::numeric, 2) as avg_inference_ms,
  round(avg(avg_confidence)::numeric, 4) as avg_confidence,
  count(*) filter (where no_object_detected) as zero_detection_runs
from public.detection_runs
group by coalesce(primary_model, 'multi-model');
