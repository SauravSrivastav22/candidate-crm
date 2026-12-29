// LENS: admin-users Edge Function: handler order (CORS, method, token, admin, body), actions, guards, no leaks.
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ORIGINS, handle, Refusal, type AppUserRow, type AuthUser, type Deps, type Role } from '../../supabase/functions/admin-users/index';

const ORIGIN = DEFAULT_ORIGINS[0];
const A1 = '11111111-1111-4111-8111-111111111111'; // admin (caller)
const A2 = '22222222-2222-4222-8222-222222222222'; // second admin
const R1 = '33333333-3333-4333-8333-333333333333'; // recruiter
const D1 = '44444444-4444-4444-8444-444444444444'; // disabled recruiter
const SECRET_PW = 'Zz-Not-Echoed-123';

/** In-memory fake of auth.users + app_users, enforcing the DB last-admin trigger like Postgres would. */
function world(opts: { second?: boolean } = {}) {
  const auth = new Map<string, AuthUser & { password: string; banned: boolean }>();
  const rows = new Map<string, AppUserRow>();
  const tokens = new Map<string, string>();
  const add = (id: string, email: string, role: Role, disabled = false) => {
    auth.set(id, { id, email, created_at: '2026-01-01T00:00:00Z', last_sign_in_at: null, password: 'x', banned: disabled });
    rows.set(id, { user_id: id, role, disabled, created_at: '2026-01-01T00:00:00Z' });
    tokens.set(`tok-${id}`, id);
  };
  add(A1, 'admin@example.test', 'admin');
  if (opts.second) add(A2, 'admin2@example.test', 'admin');
  add(R1, 'recruiter@example.test', 'recruiter');
  add(D1, 'disabled@example.test', 'recruiter', true);
  tokens.set('tok-unlisted', '55555555-5555-4555-8555-555555555555');
  auth.set('55555555-5555-4555-8555-555555555555', { id: '55555555-5555-4555-8555-555555555555', email: 'stranger@example.test', created_at: 'x', last_sign_in_at: null, password: 'x', banned: false });

  const trigger = (oldRow: AppUserRow, next: AppUserRow | null) => {
    const stays = next && next.role === 'admin' && !next.disabled;
    if (oldRow.role === 'admin' && !oldRow.disabled && !stays) {
      const others = [...rows.values()].filter((r) => r.role === 'admin' && !r.disabled && r.user_id !== oldRow.user_id);
      if (!others.length) throw Object.assign(new Error('At least one active admin must remain.'), { code: 'P0001', hint: 'last_admin' });
    }
  };
  const calls: string[] = [];
  const deps: Deps = {
    async caller(t) { const id = tokens.get(t); const a = id && auth.get(id); return a ? { id: a.id, email: a.email } : null; },
    async appUser(id) { const r = rows.get(id); return r ? { ...r } : null; },
    async appUsers() { return [...rows.values()].map((r) => ({ ...r })); },
    async authUsers() { return [...auth.values()].map(({ password: _p, banned: _b, ...a }) => a); },
    async authUser(id) { const a = auth.get(id); if (!a) return null; const { password: _p, banned: _b, ...v } = a; return v; },
    async createAuthUser(email, password) {
      calls.push('createAuthUser');
      if ([...auth.values()].some((a) => a.email === email)) throw new Refusal(409, 'A user with this email already exists.');
      const id = `66666666-6666-4666-8666-${String(auth.size).padStart(12, '0')}`;
      auth.set(id, { id, email, created_at: 'now', last_sign_in_at: null, password, banned: false });
      return { id, email, created_at: 'now', last_sign_in_at: null };
    },
    async deleteAuthUser(id) { calls.push(`deleteAuthUser:${id}`); const r = rows.get(id); if (r) { trigger(r, null); rows.delete(id); } auth.delete(id); },
    async insertAppUser(id, role) { calls.push('insertAppUser'); rows.set(id, { user_id: id, role, disabled: false, created_at: 'now' }); },
    async updateAppUser(id, patch) { calls.push(`updateAppUser:${JSON.stringify(patch)}`); const r = rows.get(id)!; const n = { ...r, ...patch }; trigger(r, n); rows.set(id, n); },
    async setPassword(id, pw) { calls.push('setPassword'); auth.get(id)!.password = pw; },
    async setBanned(id, b) { calls.push(`setBanned:${b}`); auth.get(id)!.banned = b; },
  };
  return { deps, auth, rows, calls };
}

const req = (body: unknown, o: { token?: string | null; origin?: string | null; method?: string; raw?: string } = {}) => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (o.origin !== null) h.Origin = o.origin ?? ORIGIN;
  if (o.token !== null) h.Authorization = `Bearer ${o.token ?? 'tok-' + A1}`;
  const method = o.method ?? 'POST';
  return new Request('https://x.supabase.co/functions/v1/admin-users', { method, headers: h, body: method === 'POST' ? (o.raw ?? JSON.stringify(body)) : undefined });
};
const call = async (w: ReturnType<typeof world>, body: unknown, o = {}) => {
  const r = await handle(req(body, o), w.deps);
  const text = await r.text();
  return { status: r.status, text, json: text ? JSON.parse(text) : null, headers: r.headers };
};

describe('handler gates (order matters)', () => {
  it('CORS: allowed origin preflight 204 with ACAO; other origin 403, no ACAO', async () => {
    const w = world();
    const ok = await handle(req(null, { method: 'OPTIONS' }), w.deps);
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const bad = await handle(req(null, { method: 'OPTIONS', origin: 'https://evil.example' }), w.deps);
    expect(bad.status).toBe(403);
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    const badPost = await call(w, { action: 'list' }, { origin: 'https://evil.example' });
    expect(badPost.status).toBe(403);
  });
  it('P2: the local dev origin is NOT allowed by default', async () => {
    const w = world();
    expect(DEFAULT_ORIGINS).not.toContain('http://127.0.0.1:5290');
    expect((await handle(req(null, { method: 'OPTIONS', origin: 'http://127.0.0.1:5290' }), w.deps)).status).toBe(403);
  });
  it('POST only',async () => { expect((await call(world(), null, { method: 'GET' })).status).toBe(405); });
  it('no token -> 401; unknown token -> 401', async () => {
    expect((await call(world(), { action: 'list' }, { token: null })).status).toBe(401);
    expect((await call(world(), { action: 'list' }, { token: 'garbage' })).status).toBe(401);
  });
  it.each([['recruiter', 'tok-' + R1], ['disabled', 'tok-' + D1], ['unlisted', 'tok-unlisted']])('%s caller -> 403 and nothing changes', async (_n, token) => {
    const w = world();
    const r = await call(w, { action: 'remove', userId: A1 }, { token });
    expect(r.status).toBe(403);
    expect(w.calls).toEqual([]);
  });
  it('auth is checked BEFORE the body is parsed (bad JSON from a stranger is still 401/403)', async () => {
    expect((await call(world(), null, { token: null, raw: '{not json' })).status).toBe(401);
    expect((await call(world(), null, { token: 'tok-' + R1, raw: '{not json' })).status).toBe(403);
  });
  it('admin with a bad body -> 400', async () => {
    for (const raw of ['{not json', '[]', 'null', '"x"']) expect((await call(world(), null, { raw })).status).toBe(400);
    expect((await call(world(), { action: 'nope' })).status).toBe(400);
  });
  it('responses are no-store JSON', async () => {
    const r = await call(world(), { action: 'list' });
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('content-type')).toMatch(/json/);
  });
});

describe('actions', () => {
  it('list: joined, sorted by email, no passwords/ban flags', async () => {
    const r = await call(world({ second: true }), { action: 'list' });
    expect(r.status).toBe(200);
    const emails = r.json.users.map((u: { email: string }) => u.email);
    expect([...emails].sort()).toEqual(['admin2@example.test', 'admin@example.test', 'disabled@example.test', 'recruiter@example.test']);
    expect(emails).toEqual([...emails].sort((x: string, y: string) => x.localeCompare(y)));
    expect(r.text).not.toMatch(/password|banned|stranger/);
  });
  it('create: lowercases email, never echoes the password, records role', async () => {
    const w = world();
    const r = await call(w, { action: 'create', email: '  New.User@Example.TEST ', password: SECRET_PW, role: 'recruiter' });
    expect(r.status).toBe(200);
    expect(r.json.user).toMatchObject({ email: 'new.user@example.test', role: 'recruiter', disabled: false });
    expect(r.text).not.toContain(SECRET_PW);
  });
  it.each([
    [{ email: 'bad', password: SECRET_PW, role: 'recruiter' }, 400],
    [{ email: 'a@example.test', password: 'short-9ch', role: 'recruiter' }, 400],
    [{ email: 'a@example.test', password: 'x'.repeat(73), role: 'recruiter' }, 400],
    [{ email: 'a@example.test', password: SECRET_PW, role: 'owner' }, 400],
    [{ email: 'recruiter@example.test', password: SECRET_PW, role: 'recruiter' }, 409],
  ])('create refuses %j -> %i', async (body, status) => {
    const w = world();
    const r = await call(w, { action: 'create', ...body });
    expect(r.status).toBe(status);
    expect(r.text).not.toContain(SECRET_PW);
  });
  it('create: if the app_users insert fails, the auth user is rolled back', async () => {
    const w = world();
    w.deps.insertAppUser = vi.fn(async () => { throw new Error('db down'); });
    const before = w.auth.size;
    const r = await call(w, { action: 'create', email: 'roll@example.test', password: SECRET_PW, role: 'admin' });
    expect(r.status).toBe(500);
    expect(w.auth.size).toBe(before);
    expect(w.calls.some((c) => c.startsWith('deleteAuthUser'))).toBe(true);
  });
  it('set_role: promote/demote; self refused; last admin refused', async () => {
    const w = world();
    expect((await call(w, { action: 'set_role', userId: R1, role: 'admin' })).json.user.role).toBe('admin');
    expect((await call(w, { action: 'set_role', userId: R1, role: 'recruiter' })).json.user.role).toBe('recruiter');
    expect((await call(w, { action: 'set_role', userId: A1, role: 'recruiter' })).status).toBe(409);
  });
  it('last-admin guard also holds when the precheck is bypassed (DB trigger mapped to 409)', async () => {
    // Race: A1 (caller) demotes A2; between the precheck and the UPDATE, A1 itself is demoted elsewhere.
    // The precheck passed, so only the DB trigger can refuse; the function must map it to 409 and change nothing.
    const w2 = world({ second: true });
    const realUpdate = w2.deps.updateAppUser;
    w2.deps.updateAppUser = async (id, patch) => { w2.rows.set(A1, { ...w2.rows.get(A1)!, role: 'recruiter' }); return realUpdate(id, patch); };
    const r2 = await call(w2, { action: 'set_role', userId: A2, role: 'recruiter' });
    expect(r2.status).toBe(409);
    expect(r2.json.error).toMatch(/active admin/);
    expect(w2.rows.get(A2)!.role).toBe('admin');
  });
  it('set_disabled: disable = flag first then ban; enable = unban then flag; self refused', async () => {
    const w = world();
    const d = await call(w, { action: 'set_disabled', userId: R1, disabled: true });
    expect(d.json.user.disabled).toBe(true);
    expect(w.calls.filter((c) => /updateAppUser|setBanned/.test(c))).toEqual(['updateAppUser:{"disabled":true}', 'setBanned:true']);
    w.calls.length = 0;
    await call(w, { action: 'set_disabled', userId: R1, disabled: false });
    expect(w.calls.filter((c) => /updateAppUser|setBanned/.test(c))).toEqual(['setBanned:false', 'updateAppUser:{"disabled":false}']);
    expect((await call(w, { action: 'set_disabled', userId: A1, disabled: true })).status).toBe(409);
    expect((await call(w, { action: 'set_disabled', userId: R1, disabled: 'yes' })).status).toBe(400);
  });
  it('disabling the only other admin is fine when the caller is an active admin', async () => {
    const w = world({ second: true });
    expect((await call(w, { action: 'set_disabled', userId: A2, disabled: true })).status).toBe(200);
  });
  it('reset_password: ok, never echoed; length rules', async () => {
    const w = world();
    const r = await call(w, { action: 'reset_password', userId: R1, password: SECRET_PW });
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(SECRET_PW);
    expect(w.auth.get(R1)!.password).toBe(SECRET_PW);
    expect((await call(w, { action: 'reset_password', userId: R1, password: 'short' })).status).toBe(400);
  });
  it('remove: deletes; self refused; unknown/garbage id refused', async () => {
    const w = world();
    expect((await call(w, { action: 'remove', userId: R1 })).status).toBe(200);
    expect(w.rows.has(R1) || w.auth.has(R1)).toBe(false);
    expect((await call(w, { action: 'remove', userId: A1 })).status).toBe(409);
    expect((await call(w, { action: 'remove', userId: '99999999-9999-4999-8999-999999999999' })).status).toBe(404);
    expect((await call(w, { action: 'remove', userId: "1' or 1=1" })).status).toBe(400);
  });
});

describe('P1: auth delete blocked by the database', () => {
  it('"Database error deleting user" -> 409 with the disable hint; user kept', async () => {
    const w = world();
    w.deps.deleteAuthUser = async () => { throw new Error('Database error deleting user'); };
    const r = await call(w, { action: 'remove', userId: R1 });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/Disable the user instead/);
    expect(w.rows.has(R1)).toBe(true);
  });
  it('any other delete error stays a generic 500', async () => {
    const w = world();
    w.deps.deleteAuthUser = async () => { throw new Error('connection reset by peer'); };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await call(w, { action: 'remove', userId: R1 });
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(r.text).not.toMatch(/connection reset/);
  });
});

describe('errors leak nothing', () => {
  it('internal error -> generic 500; console gets only the error name', async () => {
    const w = world();
    w.deps.appUsers = async () => { throw Object.assign(new Error('relation app_users: secret detail 42P01'), { name: 'PostgrestError' }); };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await call(w, { action: 'list' });
    expect(r.status).toBe(500);
    expect(r.text).not.toMatch(/secret detail|42P01|app_users/);
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/secret detail|42P01/);
    spy.mockRestore();
  });
});
