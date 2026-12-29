-- Local RLS check. Run after stub_supabase.sql + ../schema.sql (run_rls_test.ps1 does all three).
-- Every check raises an exception on failure; psql runs with ON_ERROR_STOP, so any failure = non-zero exit.
\set ON_ERROR_STOP on

-- fake users (fake data only)
insert into auth.users values
  ('11111111-1111-1111-1111-111111111111', 'admin@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'stranger@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'recruiter@example.test'),
  ('44444444-4444-4444-4444-444444444444', 'disabled@example.test');
-- stranger = signed in but NOT listed in app_users
insert into public.app_users (user_id, role, disabled) values
  ('11111111-1111-1111-1111-111111111111', 'admin', false),
  ('33333333-3333-3333-3333-333333333333', 'recruiter', false),
  ('44444444-4444-4444-4444-444444444444', 'recruiter', true);

-- seed as the table owner
insert into public.candidates (id, full_name, skills, stage)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'Test Person One', '{SQL,React}', 'new');
insert into public.jobs (id, client_name, title)
  values ('bbbbbbbb-0000-0000-0000-000000000001', 'Acme Test Co', 'Tester');
insert into storage.objects (bucket_id, name)
  values ('resumes', 'aaaaaaaa-0000-0000-0000-000000000001/x-cv.pdf');

-- want = the exact SQLSTATE expected (42501 permission, 23505 unique, 23514 check). Any other error FAILS,
-- so a typo (42P01 undefined table) can never pass as "denied".
create or replace function pg_temp.expect_denied(sql text, label text, want text default '42501') returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if sqlstate <> want then
      raise exception 'FAIL % : got SQLSTATE % (%), want %', label, sqlstate, sqlerrm, want;
    end if;
    raise notice 'ok  % (denied: %)', label, sqlstate;
    return;
  end;
  raise exception 'FAIL % : statement was allowed', label;
end $$;
grant execute on function pg_temp.expect_denied(text, text, text) to anon, authenticated;

create or replace function pg_temp.expect_count(sql text, want int, label text) returns void language plpgsql as $$
declare got int;
begin
  execute 'select count(*) from (' || sql || ') s' into got;
  if got <> want then raise exception 'FAIL % : got % rows, want %', label, got, want; end if;
  raise notice 'ok  % (% rows)', label, got;
end $$;
grant execute on function pg_temp.expect_count(text, int, text) to anon, authenticated;

-- ---------------------------------------------------------------- 1. logged out (anon)
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_denied('select * from public.candidates', 'anon select candidates');
select pg_temp.expect_denied('select * from public.jobs', 'anon select jobs');
select pg_temp.expect_denied('select * from public.candidate_jobs', 'anon select links');
select pg_temp.expect_denied('select * from public.app_users', 'anon select app_users');
select pg_temp.expect_denied($q$insert into public.candidates (full_name) values ('Anon Insert')$q$, 'anon insert candidate');
select pg_temp.expect_denied('select public.is_admin()', 'anon rpc is_admin');
select pg_temp.expect_denied('select public.my_role()', 'anon rpc my_role');
select pg_temp.expect_denied('select public.is_member()', 'anon rpc is_member');
select pg_temp.expect_count($q$select * from storage.objects where bucket_id = 'resumes'$q$, 0, 'anon list resumes');
select pg_temp.expect_denied($q$insert into storage.objects (bucket_id, name) values ('resumes', 'evil.pdf')$q$, 'anon upload resume');
reset role;

-- ---------------------------------------------------------------- 2. signed in, NOT admin
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select pg_temp.expect_count('select * from public.candidates', 0, 'stranger select candidates');
select pg_temp.expect_count('select * from public.jobs', 0, 'stranger select jobs');
select pg_temp.expect_count('select * from public.candidate_jobs', 0, 'stranger select links');
select pg_temp.expect_count('select * from public.app_users', 0, 'stranger sees no app_users rows');
select pg_temp.expect_count('select 1 where public.my_role() is null', 1, 'stranger my_role is null');
select pg_temp.expect_denied($q$insert into public.candidates (full_name) values ('Stranger Insert')$q$, 'stranger insert candidate');
select pg_temp.expect_denied($q$insert into public.app_users (user_id, role) values ('22222222-2222-2222-2222-222222222222', 'admin')$q$, 'stranger self-promote');
select pg_temp.expect_count($q$select * from storage.objects where bucket_id = 'resumes'$q$, 0, 'stranger list resumes');
select pg_temp.expect_denied($q$insert into storage.objects (bucket_id, name) values ('resumes', 'evil.pdf')$q$, 'stranger upload resume');
do $$ declare n int; begin
  update public.candidates set full_name = 'Hacked' where true; get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL stranger update touched % rows', n; end if;
  delete from public.candidates where true; get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL stranger delete touched % rows', n; end if;
  raise notice 'ok  stranger update/delete touch 0 rows';
end $$;
select pg_temp.expect_count('select 1 where public.is_admin()', 0, 'stranger is_admin false');
reset role;

-- ---------------------------------------------------------------- 3. the admin
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select pg_temp.expect_count('select * from public.candidates', 1, 'admin select candidates');
insert into public.candidates (id, full_name, skills, total_exp_years, stage, next_follow_up)
  values ('aaaaaaaa-0000-0000-0000-000000000002', 'Test Person Two', '{Java}', 4.5, 'screening', current_date);
insert into public.candidate_jobs (candidate_id, job_id, stage)
  values ('aaaaaaaa-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 'interview');
select pg_temp.expect_denied($q$insert into public.candidate_jobs (candidate_id, job_id)
  values ('aaaaaaaa-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001')$q$, 'duplicate link rejected', '23505');
select pg_temp.expect_denied($q$update public.candidates set stage = 'hired' where full_name = 'Test Person Two'$q$, 'bad stage rejected', '23514');
select pg_temp.expect_count($q$select * from public.candidates where skills @> '{Java}'$q$, 1, 'admin skill filter');
update public.candidates set notes = 'note' where id = 'aaaaaaaa-0000-0000-0000-000000000002';
select pg_temp.expect_count($q$select * from public.candidates where updated_at > created_at$q$, 1, 'updated_at trigger');
select pg_temp.expect_count($q$select * from storage.objects where bucket_id = 'resumes'$q$, 1, 'admin list resumes');
insert into storage.objects (bucket_id, name) values ('resumes', 'aaaaaaaa-0000-0000-0000-000000000002/y-cv.pdf');
delete from public.candidates where id = 'aaaaaaaa-0000-0000-0000-000000000002';
select pg_temp.expect_count('select * from public.candidate_jobs', 0, 'link cascades on candidate delete');
select pg_temp.expect_count('select * from public.app_users', 1, 'admin sees only own app_users row via API');
select pg_temp.expect_denied($q$update public.app_users set role = 'recruiter'$q$, 'admin cannot write app_users via API');
select pg_temp.expect_count($q$select 1 where public.my_role() = 'admin'$q$, 1, 'admin my_role');
reset role;

-- ---------------------------------------------------------------- 4. a recruiter
set role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
select pg_temp.expect_count('select * from public.candidates', 1, 'recruiter select candidates');
insert into public.candidates (id, full_name) values ('aaaaaaaa-0000-0000-0000-000000000003', 'Test Person Three');
update public.candidates set stage = 'interview' where id = 'aaaaaaaa-0000-0000-0000-000000000003';
select pg_temp.expect_count('select * from public.jobs', 1, 'recruiter select jobs');
select pg_temp.expect_count($q$select * from storage.objects where bucket_id = 'resumes'$q$, 2, 'recruiter list resumes');
insert into storage.objects (bucket_id, name) values ('resumes', 'aaaaaaaa-0000-0000-0000-000000000003/z-cv.pdf');
select pg_temp.expect_count('select * from public.app_users', 1, 'recruiter sees only own app_users row');
select pg_temp.expect_count($q$select 1 where public.my_role() = 'recruiter'$q$, 1, 'recruiter my_role');
select pg_temp.expect_count('select 1 where public.is_admin()', 0, 'recruiter is_admin false');
select pg_temp.expect_denied($q$update public.app_users set role = 'admin' where user_id = auth.uid()$q$, 'recruiter self-promote (update)');
select pg_temp.expect_denied($q$insert into public.app_users (user_id, role) values ('22222222-2222-2222-2222-222222222222', 'admin')$q$, 'recruiter add user');
select pg_temp.expect_denied($q$delete from public.app_users$q$, 'recruiter delete users');
delete from public.candidates where id = 'aaaaaaaa-0000-0000-0000-000000000003';
reset role;

-- ---------------------------------------------------------------- 5. a disabled user (was a recruiter)
set role authenticated;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
select pg_temp.expect_count('select * from public.candidates', 0, 'disabled select candidates');
select pg_temp.expect_denied($q$insert into public.candidates (full_name) values ('Disabled Insert')$q$, 'disabled insert candidate');
select pg_temp.expect_count($q$select * from storage.objects where bucket_id = 'resumes'$q$, 0, 'disabled list resumes');
select pg_temp.expect_count('select 1 where public.my_role() is null', 1, 'disabled my_role is null');
reset role;

-- ---------------------------------------------------------------- 6. never zero active admins (DB trigger)
select pg_temp.expect_denied($q$update public.app_users set role = 'recruiter' where user_id = '11111111-1111-1111-1111-111111111111'$q$, 'demote last admin', 'P0001');
select pg_temp.expect_denied($q$update public.app_users set disabled = true where user_id = '11111111-1111-1111-1111-111111111111'$q$, 'disable last admin', 'P0001');
select pg_temp.expect_denied($q$delete from public.app_users where user_id = '11111111-1111-1111-1111-111111111111'$q$, 'remove last admin', 'P0001');
select pg_temp.expect_denied($q$delete from auth.users where id = '11111111-1111-1111-1111-111111111111'$q$, 'delete last admin auth user (cascade)', 'P0001');
-- with a second admin, demoting the first one works, and the second becomes the last
update public.app_users set role = 'admin' where user_id = '33333333-3333-3333-3333-333333333333';
update public.app_users set role = 'recruiter' where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect_denied($q$update public.app_users set disabled = true where user_id = '33333333-3333-3333-3333-333333333333'$q$, 'disable the new last admin', 'P0001');
update public.app_users set role = 'admin' where user_id = '11111111-1111-1111-1111-111111111111';
-- a disabled admin does not count as an active admin
update public.app_users set role = 'admin', disabled = true where user_id = '44444444-4444-4444-4444-444444444444';
update public.app_users set role = 'recruiter' where user_id = '33333333-3333-3333-3333-333333333333';
select pg_temp.expect_denied($q$update public.app_users set role = 'recruiter' where user_id = '11111111-1111-1111-1111-111111111111'$q$, 'disabled admin is not a spare', 'P0001');
-- removing a recruiter's auth user cascades to app_users
delete from auth.users where id = '33333333-3333-3333-3333-333333333333';
select pg_temp.expect_count($q$select * from public.app_users where user_id = '33333333-3333-3333-3333-333333333333'$q$, 0, 'auth delete cascades to app_users');
do $$ begin raise notice 'ok  last-admin trigger (demote/disable/remove/cascade)'; end $$;

-- bucket is private with limits
do $$ begin
  if not exists (select 1 from storage.buckets where id = 'resumes' and public = false
                 and file_size_limit = 5242880 and array_length(allowed_mime_types, 1) = 3) then
    raise exception 'FAIL resumes bucket settings';
  end if;
  raise notice 'ok  resumes bucket private, 5 MB, 3 types';
end $$;

-- RLS really on for every public table
do $$ declare r record; begin
  for r in select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity loop
    raise exception 'FAIL RLS off on public.%', r.relname;
  end loop;
  raise notice 'ok  RLS on for every public table';
end $$;

\echo ALL RLS CHECKS PASSED
