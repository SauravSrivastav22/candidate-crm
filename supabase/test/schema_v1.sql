-- FIXTURE: the first released schema (admin-only), kept to test the in-place upgrade. Do not run on a real project.
-- Candidate CRM: schema + Row Level Security + resume storage policies.
-- Run once in the Supabase SQL Editor (safe to run again: everything is "if not exists" / "or replace").
-- Only a user listed in public.app_admins can read or write anything. Logged-out visitors get nothing.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- admins
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
-- No policies on app_admins: nobody can read or change it through the API.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public;
revoke execute on function public.is_admin() from anon;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------- helpers
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------- candidates
create table if not exists public.candidates (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(full_name) between 1 and 200),
  phone text check (char_length(phone) <= 40),
  email text check (char_length(email) <= 200),
  location text check (char_length(location) <= 120),
  job_title text check (char_length(job_title) <= 160),
  current_company text check (char_length(current_company) <= 160),
  skills text[] not null default '{}',
  total_exp_years numeric(4,1) check (total_exp_years >= 0 and total_exp_years <= 60),
  current_ctc_lpa numeric(8,2) check (current_ctc_lpa >= 0),
  expected_ctc_lpa numeric(8,2) check (expected_ctc_lpa >= 0),
  notice_days integer check (notice_days >= 0 and notice_days <= 365),
  source text check (char_length(source) <= 120),
  stage text not null default 'new'
    check (stage in ('new','screening','interview','offer','joined','rejected')),
  resume_path text check (char_length(resume_path) <= 500),
  resume_name text check (char_length(resume_name) <= 255),
  notes text check (char_length(notes) <= 20000),
  next_follow_up date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists candidates_skills_gin on public.candidates using gin (skills);
create index if not exists candidates_stage_idx on public.candidates (stage);
create index if not exists candidates_follow_idx on public.candidates (next_follow_up);
create index if not exists candidates_created_idx on public.candidates (created_at desc);
drop trigger if exists candidates_touch on public.candidates;
create trigger candidates_touch before update on public.candidates
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- jobs
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  client_name text not null check (char_length(client_name) between 1 and 200),
  title text not null check (char_length(title) between 1 and 200),
  location text check (char_length(location) <= 120),
  openings integer not null default 1 check (openings >= 0 and openings <= 10000),
  status text not null default 'open' check (status in ('open','on_hold','closed')),
  notes text check (char_length(notes) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists jobs_touch on public.jobs;
create trigger jobs_touch before update on public.jobs
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- candidate <-> job
create table if not exists public.candidate_jobs (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidates (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  stage text not null default 'new'
    check (stage in ('new','screening','interview','offer','joined','rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (candidate_id, job_id)
);
create index if not exists candidate_jobs_job_idx on public.candidate_jobs (job_id);
drop trigger if exists candidate_jobs_touch on public.candidate_jobs;
create trigger candidate_jobs_touch before update on public.candidate_jobs
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- grants + RLS
revoke all on public.app_admins, public.candidates, public.jobs, public.candidate_jobs from anon;
revoke all on public.app_admins from authenticated;
grant select, insert, update, delete on public.candidates, public.jobs, public.candidate_jobs to authenticated;

alter table public.candidates enable row level security;
alter table public.jobs enable row level security;
alter table public.candidate_jobs enable row level security;

drop policy if exists admin_all on public.candidates;
create policy admin_all on public.candidates for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_all on public.jobs;
create policy admin_all on public.jobs for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_all on public.candidate_jobs;
create policy admin_all on public.candidate_jobs for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------- resume storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resumes', 'resumes', false, 5242880, array[
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists resumes_admin_select on storage.objects;
create policy resumes_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'resumes' and public.is_admin());
drop policy if exists resumes_admin_insert on storage.objects;
create policy resumes_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'resumes' and public.is_admin());
drop policy if exists resumes_admin_update on storage.objects;
create policy resumes_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'resumes' and public.is_admin())
  with check (bucket_id = 'resumes' and public.is_admin());
drop policy if exists resumes_admin_delete on storage.objects;
create policy resumes_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'resumes' and public.is_admin());
