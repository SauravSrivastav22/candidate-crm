# Candidate CRM

A small recruitment CRM for one admin: candidates, pipeline stages, jobs/clients, follow-ups, resumes, CSV export/import.
Static React site (GitHub Pages) + Supabase (Postgres, Auth, Storage). No data is ever stored in this repository.

## Run locally
```
npm ci
npm run dev:mock        # fake in-memory data, login admin@example.test / any 8+ char password
npm run dev             # real Supabase: copy .env.example to .env.local and fill in URL + anon key
npm test
npm run build           # -> dist/
```

## Supabase
- One-time setup for the owner: [SETUP_SUPABASE.md](SETUP_SUPABASE.md)
- Schema, Row Level Security and storage policies: `supabase/schema.sql` (safe to re-run)
- Local RLS test (throwaway Docker postgres, removed afterwards; fresh install + upgrade from v1): `powershell -File supabase/test/run_rls_test.ps1`

## Security model
- Only active users listed in `public.app_users` (role `admin` or `recruiter`) can read or write anything
  (RLS on every table and the `resumes` bucket). Sign-ups are disabled; logged-out visitors, unlisted accounts and
  disabled users get nothing.
- User management runs only in the `admin-users` Edge Function (`supabase/functions/admin-users/index.ts`): it checks
  that the caller is an active admin and uses the service role server side. A database trigger keeps at least one
  active admin.
- The browser only ever gets the public anon/publishable key. The app and the build refuse a service_role / secret key.
- Resumes are private; the app opens them with 60-second signed links.
- CSV export neutralises spreadsheet formulas.

## Deploy (GitHub Pages, gh-pages branch)
1. Copy `.env.example` to `.env.production.local` (gitignored) and fill in the Project URL and the anon/publishable key.
2. `npm run build:pages` - typechecks, builds `dist/` with base `/candidate-crm/`, adds `dist/.nojekyll`, and fails if the
   bundle holds anything but the public anon key (no secret keys, no source maps).
3. Publish the contents of `dist/` to the `gh-pages` branch; repository Settings > Pages > Source = Deploy from a branch,
   branch `gh-pages`, folder `/ (root)`.