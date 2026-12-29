-- Upgrade test, step 2 (after the new schema.sql ran on top of the first version).
\set ON_ERROR_STOP on
do $$ begin
  if to_regclass('public.app_admins') is not null then raise exception 'FAIL app_admins still exists'; end if;
  if not exists (select 1 from public.app_users where user_id = '55555555-5555-5555-5555-555555555555' and role = 'admin' and not disabled)
    then raise exception 'FAIL old admin was not carried over as an active admin'; end if;
  if (select count(*) from public.candidates) <> 1 then raise exception 'FAIL candidate rows changed by the upgrade'; end if;
  if exists (select 1 from pg_policies where policyname in ('admin_all', 'resumes_admin_select', 'resumes_admin_insert', 'resumes_admin_update', 'resumes_admin_delete'))
    then raise exception 'FAIL first-version policies still present'; end if;
  raise notice 'ok  upgrade: old admin carried over, app_admins dropped, data kept, old policies gone';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', false);
do $$ begin
  if (select count(*) from public.candidates) <> 1 then raise exception 'FAIL old admin cannot read data after the upgrade'; end if;
  if public.my_role() is distinct from 'admin' then raise exception 'FAIL old admin my_role'; end if;
  raise notice 'ok  upgrade: old admin still has full access';
end $$;
reset role;
\echo UPGRADE CHECKS PASSED