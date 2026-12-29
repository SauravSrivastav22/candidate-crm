// Supabase Edge Function "admin-users": user management for the Candidate CRM.
//
// Deploy: Supabase Dashboard > Edge Functions > Deploy a new function > Via Editor, name it admin-users,
// paste this whole file, Deploy. Set "Verify JWT" (legacy secret) OFF: this code authenticates every caller itself
// (no/invalid token -> 401, not an active admin -> 403), which also works with the newer JWT signing keys.
// Supabase injects SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY into every function; nothing secret lives here.
//
// Only an ACTIVE ADMIN (public.app_users role 'admin', not disabled) may call it. The service role key is used
// here, server side, and never reaches the browser. The database trigger keep_one_admin is the second guard.
//
// The handler takes its dependencies as arguments so it can be unit-tested without Deno or a network
// (vitest maps the npm: specifier below to the installed @supabase/supabase-js).

import { createClient } from 'npm:@supabase/supabase-js@2';

export type Role = 'admin' | 'recruiter';
export const ROLES: Role[] = ['admin', 'recruiter'];
export const PASSWORD_MIN = 10;
const PASSWORD_MAX = 72; // bcrypt limit

export interface AuthUser { id: string; email: string; created_at: string; last_sign_in_at: string | null }
export interface AppUserRow { user_id: string; role: Role; disabled: boolean; created_at: string }
export interface AppUser { id: string; email: string; role: Role; disabled: boolean; created_at: string; last_sign_in_at: string | null }

/** Thrown inside the handler; becomes { error } with this status. Messages are safe to show. */
export class Refusal extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface Deps {
  /** Validate a user access token; null if invalid/expired. */
  caller(token: string): Promise<{ id: string; email: string } | null>;
  appUser(id: string): Promise<AppUserRow | null>;
  appUsers(): Promise<AppUserRow[]>;
  authUsers(): Promise<AuthUser[]>;
  authUser(id: string): Promise<AuthUser | null>;
  /** Throws Refusal(409) if the email is taken. */
  createAuthUser(email: string, password: string): Promise<AuthUser>;
  deleteAuthUser(id: string): Promise<void>;
  insertAppUser(id: string, role: Role, createdBy: string): Promise<void>;
  updateAppUser(id: string, patch: { role?: Role; disabled?: boolean }): Promise<void>;
  setPassword(id: string, password: string): Promise<void>;
  setBanned(id: string, banned: boolean): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function str(v: unknown): string { return typeof v === 'string' ? v : ''; }

function needId(body: Record<string, unknown>): string {
  const id = str(body.userId);
  if (!UUID.test(id)) throw new Refusal(400, 'Unknown user.');
  return id;
}
function needRole(body: Record<string, unknown>): Role {
  const r = str(body.role) as Role;
  if (!ROLES.includes(r)) throw new Refusal(400, 'Role must be admin or recruiter.');
  return r;
}
function needPassword(body: Record<string, unknown>): string {
  const p = str(body.password);
  if (p.length < PASSWORD_MIN) throw new Refusal(400, `Password must be at least ${PASSWORD_MIN} characters.`);
  if (p.length > PASSWORD_MAX) throw new Refusal(400, `Password must be at most ${PASSWORD_MAX} characters.`);
  return p;
}
function needEmail(body: Record<string, unknown>): string {
  const e = str(body.email).trim().toLowerCase();
  if (!EMAIL.test(e) || e.length > 200) throw new Refusal(400, 'Please enter a valid email address.');
  return e;
}

async function view(deps: Deps, id: string): Promise<AppUser> {
  const [row, au] = await Promise.all([deps.appUser(id), deps.authUser(id)]);
  if (!row || !au) throw new Refusal(404, 'User not found.');
  return { id, email: au.email, role: row.role, disabled: row.disabled, created_at: au.created_at, last_sign_in_at: au.last_sign_in_at };
}

/** Refuse a change that would leave no active admin (the DB trigger refuses it too). */
async function keepAnAdmin(deps: Deps, target: AppUserRow, after: { role: Role; disabled: boolean } | null) {
  const stillActiveAdmin = after !== null && after.role === 'admin' && !after.disabled;
  if (target.role !== 'admin' || target.disabled || stillActiveAdmin) return;
  const others = (await deps.appUsers()).filter((u) => u.role === 'admin' && !u.disabled && u.user_id !== target.user_id);
  if (others.length === 0) throw new Refusal(409, 'At least one active admin must remain.');
}

function isLastAdminDbError(e: unknown): boolean {
  const m = String((e as { message?: string } | null)?.message ?? '') + String((e as { hint?: string } | null)?.hint ?? '');
  return /last_admin|At least one active admin/i.test(m);
}

export async function run(action: string, body: Record<string, unknown>, me: { id: string }, deps: Deps): Promise<unknown> {
  const self = (id: string, what: string) => { if (id === me.id) throw new Refusal(409, `You cannot ${what} your own account.`); };
  const target = async (id: string) => {
    const row = await deps.appUser(id);
    if (!row) throw new Refusal(404, 'User not found.');
    return row;
  };
  try {
    switch (action) {
      case 'list': {
        const [rows, auth] = await Promise.all([deps.appUsers(), deps.authUsers()]);
        const byId = new Map(auth.map((a) => [a.id, a]));
        const users: AppUser[] = rows.flatMap((r) => {
          const a = byId.get(r.user_id);
          return a ? [{ id: r.user_id, email: a.email, role: r.role, disabled: r.disabled, created_at: a.created_at, last_sign_in_at: a.last_sign_in_at }] : [];
        });
        users.sort((x, y) => x.email.localeCompare(y.email));
        return { users };
      }
      case 'create': {
        const email = needEmail(body);
        const password = needPassword(body);
        const role = needRole(body);
        const au = await deps.createAuthUser(email, password);
        try {
          await deps.insertAppUser(au.id, role, me.id);
        } catch (e) {
          await deps.deleteAuthUser(au.id).catch(() => undefined); // roll back: no half-created user
          throw e;
        }
        return { user: await view(deps, au.id) };
      }
      case 'set_role': {
        const id = needId(body);
        const role = needRole(body);
        self(id, 'change the role of');
        const row = await target(id);
        await keepAnAdmin(deps, row, { role, disabled: row.disabled });
        await deps.updateAppUser(id, { role });
        return { user: await view(deps, id) };
      }
      case 'reset_password': {
        const id = needId(body);
        const password = needPassword(body);
        await target(id);
        await deps.setPassword(id, password);
        return { ok: true };
      }
      case 'set_disabled': {
        const id = needId(body);
        if (typeof body.disabled !== 'boolean') throw new Refusal(400, 'Missing disabled flag.');
        const disabled = body.disabled;
        self(id, disabled ? 'disable' : 'enable');
        const row = await target(id);
        if (disabled) {
          await keepAnAdmin(deps, row, { role: row.role, disabled: true });
          await deps.updateAppUser(id, { disabled: true }); // data access ends now (RLS)
          await deps.setBanned(id, true); // and no new sign-ins
        } else {
          await deps.setBanned(id, false);
          await deps.updateAppUser(id, { disabled: false });
        }
        return { user: await view(deps, id) };
      }
      case 'remove': {
        const id = needId(body);
        self(id, 'remove');
        const row = await target(id);
        await keepAnAdmin(deps, row, null);
        try {
          await deps.deleteAuthUser(id); // app_users row cascades
        } catch (e) {
          // Auth hides the cause (e.g. an old storage link to the user's uploads). Only this one error becomes a 409;
          // anything else stays a 500.
          if (/Database error deleting user/i.test(String((e as { message?: string } | null)?.message ?? '')))
            throw new Refusal(409, 'This user cannot be removed right now. Disable the user instead.');
          throw e;
        }
        return { ok: true };
      }
      default:
        throw new Refusal(400, 'Unknown action.');
    }
  } catch (e) {
    if (e instanceof Refusal) throw e;
    if (isLastAdminDbError(e)) throw new Refusal(409, 'At least one active admin must remain.');
    throw e;
  }
}

// Production origin only. For local development against the real function, set the function secret
// CRM_ALLOWED_ORIGINS=http://127.0.0.1:5290 (comma-separated list) in the dashboard.
export const DEFAULT_ORIGINS = ['https://sauravsrivastav22.github.io'];

function cors(origin: string | null, allowed: string[]): Record<string, string> {
  const h: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

/** HTTP entry: CORS, auth, admin check, JSON in/out. Never echoes passwords or internal errors. */
export async function handle(req: Request, deps: Deps, allowed: string[] = DEFAULT_ORIGINS): Promise<Response> {
  const origin = req.headers.get('origin');
  const base = cors(origin, allowed);
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { ...base, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  if (req.method === 'OPTIONS') return new Response(null, { status: origin && allowed.includes(origin) ? 204 : 403, headers: base });
  if (origin && !allowed.includes(origin)) return json(403, { error: 'Origin not allowed.' });
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json(401, { error: 'Please sign in.' });
  try {
    const me = await deps.caller(token);
    if (!me) return json(401, { error: 'Your session has ended. Please sign in again.' });
    const row = await deps.appUser(me.id);
    if (!row || row.disabled || row.role !== 'admin') return json(403, { error: 'Only an admin can manage users.' });

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      body = parsed as Record<string, unknown>;
    } catch {
      return json(400, { error: 'Bad request.' });
    }
    return json(200, await run(str(body.action), body, me, deps));
  } catch (e) {
    if (e instanceof Refusal) return json(e.status, { error: e.message });
    console.error('admin-users: internal error', (e as { name?: string } | null)?.name ?? 'Error'); // no details, no user data
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
}

// ---------------------------------------------------------------- Supabase runtime wiring (Deno only)
// deno-lint-ignore no-explicit-any
const DenoRt = (globalThis as any).Deno;
if (DenoRt?.serve) {
  const url: string = DenoRt.env.get('SUPABASE_URL');
  const serviceKey: string = DenoRt.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const extra = String(DenoRt.env.get('CRM_ALLOWED_ORIGINS') ?? '').split(',').map((s: string) => s.trim()).filter(Boolean);
  const sb = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const toAuth = (u: { id: string; email?: string; created_at: string; last_sign_in_at?: string | null }): AuthUser =>
    ({ id: u.id, email: u.email ?? '', created_at: u.created_at, last_sign_in_at: u.last_sign_in_at ?? null });
  const check = (error: unknown) => { if (error) throw error; };

  const deps: Deps = {
    async caller(token) {
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data?.user) return null;
      return { id: data.user.id, email: data.user.email ?? '' };
    },
    async appUser(id) {
      const { data, error } = await sb.from('app_users').select('user_id, role, disabled, created_at').eq('user_id', id).maybeSingle();
      check(error);
      return data ?? null;
    },
    async appUsers() {
      const { data, error } = await sb.from('app_users').select('user_id, role, disabled, created_at').limit(1000);
      check(error);
      return data ?? [];
    },
    async authUsers() {
      const out: AuthUser[] = [];
      for (let page = 1; page <= 20; page++) {
        const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
        check(error);
        out.push(...data.users.map(toAuth));
        if (data.users.length < 1000) break;
      }
      return out;
    },
    async authUser(id) {
      const { data, error } = await sb.auth.admin.getUserById(id);
      if (error || !data?.user) return null;
      return toAuth(data.user);
    },
    async createAuthUser(email, password) {
      const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) {
        if (/already|exists|registered/i.test(error.message ?? '')) throw new Refusal(409, 'A user with this email already exists.');
        if (/password/i.test(error.message ?? '')) throw new Refusal(400, 'That password is not allowed. Try a longer one.');
        throw error;
      }
      return toAuth(data.user);
    },
    async deleteAuthUser(id) {
      const { error } = await sb.auth.admin.deleteUser(id);
      check(error);
    },
    async insertAppUser(id, role, createdBy) {
      const { error } = await sb.from('app_users').insert({ user_id: id, role, created_by: createdBy });
      check(error);
    },
    async updateAppUser(id, patch) {
      const { error } = await sb.from('app_users').update(patch).eq('user_id', id);
      check(error);
    },
    async setPassword(id, password) {
      const { error } = await sb.auth.admin.updateUserById(id, { password });
      if (error && /password/i.test(error.message ?? '')) throw new Refusal(400, 'That password is not allowed. Try a longer one.');
      check(error);
    },
    async setBanned(id, banned) {
      const { error } = await sb.auth.admin.updateUserById(id, { ban_duration: banned ? '876000h' : 'none' });
      check(error);
    },
  };

  DenoRt.serve((req: Request) => handle(req, deps, [...DEFAULT_ORIGINS, ...extra]));
}
