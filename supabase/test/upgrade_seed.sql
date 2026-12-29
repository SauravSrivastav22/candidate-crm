-- Upgrade test, step 1 (after stub + schema_v1.sql): data as it exists on a first-version install. Fake data only.
\set ON_ERROR_STOP on
insert into auth.users values ('55555555-5555-5555-5555-555555555555', 'old-admin@example.test');
insert into public.app_admins (user_id) values ('55555555-5555-5555-5555-555555555555');
insert into public.candidates (id, full_name) values ('aaaaaaaa-0000-0000-0000-000000000009', 'Test Kept Person');
insert into storage.buckets (id, name) values ('resumes', 'resumes') on conflict do nothing;