-- Candidate CRM: schema + roles + Row Level Security + resume storage policies.
-- Run in the Supabase SQL Editor. Safe to run again, and it upgrades an older install in place:
-- everything is "if not exists" / "or replace", and old admin rows are carried over.
--
-- Access model:
--   public.app_users lists who may use the CRM: role 'admin' or 'recruiter', and a disabled flag.
--   Every active user (admin or recruiter) can read and write candidates, jobs, links and resumes.
--   Only admins can manage users, and only through the admin-users Edge Function (service role, server side).
--   Logged-out visitors, unlisted accounts and disabled users get nothing.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- users + roles
create table if not exists public.app_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'recruiter' check (role in ('admin', 'recruiter')),
  disabled boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
alter table public.app_users enable row level security;

-- Upgrade from the first version (admin-only table): carry every old admin over, then drop the old table.
do $$
begin
  if to_regclass('public.app_admins') is not null then
    insert into public.app_users (user_id, role)
      select user_id, 'admin' from public.app_admins
      on conflict (user_id) do nothing;
  end if;
end $$;

create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.app_users where user_id = auth.uid() and not disabled);
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.app_users where user_id = auth.uid() and not disabled and role = 'admin');
$$;

-- The caller's own role, or null when not allowed (not listed, or disabled). Used by the website.
create or replace function public.my_role()
returns text language sql stable security definer set search_path = public
as $$
  select role from public.app_users where user_id = auth.uid() and not disabled;
$$;

revoke all on function public.is_member(), public.is_admin(), public.my_role() from public;
revoke execute on function public.is_member(), public.is_admin(), public.my_role() from anon;
grant execute on function public.is_member(), public.is_admin(), public.my_role() to authenticated;

drop table if exists public.app_admins;

-- Never leave the CRM without an active admin (also covers deleting the auth user, via the cascade).
create or replace function public.keep_one_admin()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('crm_app_users_admins'));
  if old.role = 'admin' and not old.disabled
     and (tg_op = 'DELETE' or new.role <> 'admin' or new.disabled) then
    if not exists (select 1 from public.app_users
                   where role = 'admin' and not disabled and user_id <> old.user_id) then
      raise exception 'At least one active admin must remain.' using errcode = 'P0001', hint = 'last_admin';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists app_users_keep_admin on public.app_users;
create trigger app_users_keep_admin before update or delete on public.app_users
  for each row execute function public.keep_one_admin();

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
revoke all on public.app_users, public.candidates, public.jobs, public.candidate_jobs from anon;
revoke all on public.app_users from authenticated;
grant select on public.app_users to authenticated; -- RLS below: own row only; no writes through the API
grant select, insert, update, delete on public.candidates, public.jobs, public.candidate_jobs to authenticated;

alter table public.candidates enable row level security;
alter table public.jobs enable row level security;
alter table public.candidate_jobs enable row level security;

drop policy if exists own_row on public.app_users;
create policy own_row on public.app_users for select to authenticated
  using (user_id = auth.uid());

-- first-version policy names, replaced by member_all
drop policy if exists admin_all on public.candidates;
drop policy if exists admin_all on public.jobs;
drop policy if exists admin_all on public.candidate_jobs;

drop policy if exists member_all on public.candidates;
create policy member_all on public.candidates for all to authenticated
  using (public.is_member()) with check (public.is_member());
drop policy if exists member_all on public.jobs;
create policy member_all on public.jobs for all to authenticated
  using (public.is_member()) with check (public.is_member());
drop policy if exists member_all on public.candidate_jobs;
create policy member_all on public.candidate_jobs for all to authenticated
  using (public.is_member()) with check (public.is_member());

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

-- first-version policy names, replaced by resumes_member_*
drop policy if exists resumes_admin_select on storage.objects;
drop policy if exists resumes_admin_insert on storage.objects;
drop policy if exists resumes_admin_update on storage.objects;
drop policy if exists resumes_admin_delete on storage.objects;

drop policy if exists resumes_member_select on storage.objects;
create policy resumes_member_select on storage.objects for select to authenticated
  using (bucket_id = 'resumes' and public.is_member());
drop policy if exists resumes_member_insert on storage.objects;
create policy resumes_member_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'resumes' and public.is_member());
drop policy if exists resumes_member_update on storage.objects;
create policy resumes_member_update on storage.objects for update to authenticated
  using (bucket_id = 'resumes' and public.is_member())
  with check (bucket_id = 'resumes' and public.is_member());
drop policy if exists resumes_member_delete on storage.objects;
create policy resumes_member_delete on storage.objects for delete to authenticated
  using (bucket_id = 'resumes' and public.is_member());

-- Older projects: a foreign key from storage.objects.owner to auth.users blocks removing a user who uploaded a
-- resume. Drop it if it exists (the file stays; only the "uploaded by" link goes). This never fails the script:
-- if the SQL role may not change storage.objects, it only prints a notice.
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'objects_owner_fkey'
             and conrelid = 'storage.objects'::regclass) then
    alter table storage.objects drop constraint objects_owner_fkey;
    raise notice 'Removed the old uploaded-by link on stored files.';
  end if;
exception when others then
  raise notice 'Could not change the stored-files table; this is fine. If removing a user fails later, disable the user instead.';
end $$;