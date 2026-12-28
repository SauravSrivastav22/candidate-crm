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

## 3. Create the admin login (the only user)
1. Left menu: **Authentication** -> **Users** -> **Add user** -> **Create new user**.
2. Type the admin's email and a strong password. Tick **Auto Confirm User**. Click **Create user**.
3. Back in **SQL Editor** -> **New query**, paste this ONE line, put the admin's email in place of the example, and click **Run**:

   ```sql
   insert into public.app_admins (user_id) select id from auth.users where email = 'admin-email@example.com';
   ```
4. Check it: run `select count(*) from public.app_admins;` - the answer must be **1**.
   (If it is 0, the email in the line did not match exactly; fix it and run step 3 again.)

## 4. Switch off sign-up (nobody else can make an account)
1. Left menu: **Authentication** -> **Sign In / Providers** (on some screens: **Authentication -> Settings**).
2. Turn **OFF** "Allow new users to sign up". Click **Save**.
3. Keep the **Email** provider itself ON (the admin logs in with email + password).

## 5. Website address (so links point to the right place)
1. **Authentication** -> **URL Configuration**.
2. Site URL: `https://sauravsrivastav22.github.io/candidate-crm/` -> **Save**.

## 6. Send us the two values
1. Left menu: **Project Settings** (gear) -> **API Keys** / **Data API**.
2. Copy:
   - **Project URL** - looks like `https://abcdefgh.supabase.co`
   - **anon public** key (a long `eyJ...` value) **or** the **Publishable key** (`sb_publishable_...`).
3. Send these two to the developer who set up the site.

**Do NOT copy** the `service_role` key or any **Secret key** (`sb_secret_...`). The website refuses to start if one is used.

## Good to know
- Free plan: if nobody opens the site for 7 days, Supabase pauses the project. Open the Supabase dashboard and click **Restore** - no data is lost.
- Forgot password: Authentication -> Users -> the admin user -> **Send password recovery** (or set a new one there).
- Backups: the site has **Export CSV** on the Candidates page; download one every week or two.
