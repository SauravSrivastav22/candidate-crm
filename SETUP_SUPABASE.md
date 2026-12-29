# Supabase setup (one time, about 10 minutes)

You do this once. At the end you send us only two things: the **Project URL** and the **anon / publishable key**.
Never send the database password, the admin's password, or the **service_role / secret** key to anyone.

## 1. Create the project
1. Open https://supabase.com and click **Start your project**. Sign in (GitHub login is easiest).
2. Click **New project**.
   - Organization: your personal one (Free plan).
   - Project name: `candidate-crm`
   - Database password: click **Generate a password**, then save it in your password manager (you do not need to send it to us).
   - Region: **South Asia (Mumbai)**.
3. Click **Create new project**. Wait 1-2 minutes until the dashboard is ready.

## 2. Run our SQL (tables + security)
1. Left menu: **SQL Editor** -> **New query**.
2. Open the file `supabase/schema.sql` (we send it to you), copy ALL of it, paste it into the editor.
3. Click **Run**. You should see **Success. No rows returned**.
   If a box says the query has "destructive operations", click **Run this query** (it only replaces its own security rules).

## 3. Create the first admin login
1. Left menu: **Authentication** -> **Users** -> **Add user** -> **Create new user**.
2. Type the admin's email and a strong password. Tick **Auto Confirm User**. Click **Create user**.
3. Back in **SQL Editor** -> **New query**, paste this ONE line, put the admin's email in place of the example, and click **Run**:

   ```sql
   insert into public.app_users (user_id, role) select id, 'admin' from auth.users where email = 'admin-email@example.com';
   ```
4. Check it: run `select count(*) from public.app_users where role = 'admin';` - the answer must be **1**.
   (If it is 0, the email in the line did not match exactly; fix it and run step 3 again.)

## 4. Switch off sign-up (nobody else can make an account)
1. Left menu: **Authentication** -> **Sign In / Providers** (on some screens: **Authentication -> Settings**).
2. Turn **OFF** "Allow new users to sign up". Click **Save**.
3. Keep the **Email** provider itself ON (the admin logs in with email + password).

## 5. Website address (so links point to the right place)
1. **Authentication** -> **URL Configuration**.
2. Site URL: `https://sauravsrivastav22.github.io/candidate-crm/` -> **Save**.

## 6. Deploy the user-management function (lets the admin add users from the website)
1. Left menu: **Edge Functions** -> **Deploy a new function** -> **Via Editor**.
2. **Before you click Deploy**, set the function name to `admin-users` (exactly this). The name cannot be changed later;
   if it was deployed under another name (for example an automatic one), delete that function and deploy again with this name.
3. Delete the sample code in the editor. Open `supabase/functions/admin-users/index.ts` (we send it to you), copy ALL of it, paste it in.
4. Click **Deploy function**. Wait until it shows as deployed.
5. Open the function's **Details** / **Settings**: set **Verify JWT** (on newer screens: "Verify JWT with legacy secret") to **OFF**.
   The function checks every caller itself (signed-in active admin only; everyone else gets 401 or 403).
   Nothing else to set: Supabase gives the function its own keys automatically. Never paste a key into the code.

## 7. Send us the two values
1. Left menu: **Project Settings** (gear) -> **API Keys** / **Data API**.
2. Copy:
   - **Project URL** - looks like `https://abcdefgh.supabase.co`
   - **anon public** key (a long `eyJ...` value) **or** the **Publishable key** (`sb_publishable_...`).
3. Send these two to the developer who set up the site.

**Do NOT copy** the `service_role` key or any **Secret key** (`sb_secret_...`). The website refuses to start if one is used.

## Upgrading an existing install (new version of schema.sql)
1. **SQL Editor** -> **New query** -> paste ALL of the new `supabase/schema.sql` -> **Run**. It upgrades in place:
   existing admins stay admins and no candidate data changes.
2. Check it in a new query:

   ```sql
   select u.email, a.role from public.app_users a join auth.users u on u.id = a.user_id;
   ```
   Every admin you created before should be listed with role **admin**.
3. Then do step 6 if the function is not deployed yet.

## Users and roles (after step 6)
- **Admin**: everything, plus the **Users** page (add users, reset passwords, change roles, disable or remove users).
- **Recruiter**: all candidates, jobs, follow-ups and resumes; no Users page.
- New users get a temporary password from the admin and should change it on the **Account** page after the first sign-in.
- The CRM always keeps at least one active admin; an admin cannot remove, disable or demote their own account.

## Good to know
- Free plan: if nobody opens the site for 7 days, Supabase pauses the project. Open the Supabase dashboard and click **Restore** - no data is lost.
- Forgot password: Authentication -> Users -> the admin user -> **Send password recovery** (or set a new one there).
- Backups: the site has **Export CSV** on the Candidates page; download one every week or two.
