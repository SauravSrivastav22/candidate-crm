// LENS: supabaseApi against a fake SupabaseClient (no network). Checks error mapping, resume paths,
// storage clean-up, pagination and import batching.
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseApi } from '../../src/lib/supabaseApi';
import { seedStore } from '../../src/lib/mockApi';
import { ApiError } from '../../src/lib/types';

type Res = { data?: unknown; error?: unknown; count?: number };
interface Call { table: string; ops: [string, unknown[]][] }

/** Fake client: every from(table) chain is recorded; `reply(call)` decides the result when awaited. */
function fakeClient(reply: (c: Call) => Res = () => ({ data: [], error: null })) {
  const calls: Call[] = [];
  const storage: { op: string; args: unknown[] }[] = [];
  let storageReply: (op: string, args: unknown[]) => Res = () => ({ data: {}, error: null });
  const chain = (call: Call): unknown => new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'then') {
        const r = reply(call);
        return (ok: (v: unknown) => void) => ok({ data: r.data ?? null, error: r.error ?? null, count: r.count });
      }
      return (...args: unknown[]) => { call.ops.push([prop, args]); return chain(call); };
    },
  });
  const client = {
    from(table: string) { const c: Call = { table, ops: [] }; calls.push(c); return chain(c); },
    storage: {
      from(bucket: string) {
        const op = (name: string) => async (...args: unknown[]) => { storage.push({ op: `${bucket}.${name}`, args }); return storageReply(name, args); };
        return { upload: op('upload'), remove: op('remove'), createSignedUrl: op('createSignedUrl') };
      },
    },
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signInWithPassword: async () => ({ error: { message: 'Invalid login credentials', status: 400 } }),
      signOut: async () => ({}),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  };
  return {
    client: client as unknown as SupabaseClient, calls, storage,
    setStorageReply(f: typeof storageReply) { storageReply = f; },
  };
}
const cfg = { mode: 'supabase' as const, url: 'https://x.supabase.co', anonKey: 'unused' };
const has = (c: Call, op: string) => c.ops.some(([o]) => o === op);
const arg = (c: Call, op: string) => c.ops.find(([o]) => o === op)?.[1];
const cand = seedStore('2026-12-28').candidates[0];

describe('error mapping is user-safe', () => {
  it.each([
    [{ code: '42501', message: 'new row violates row-level security policy for table "candidates"' }, /sign in again/],
    [{ status: 401, message: 'JWT expired' }, /sign in again/],
    [{ code: '23514', message: 'violates check constraint "candidates_stage_check"' }, /not allowed/],
    [{ code: '23505', message: 'duplicate key' }, /already linked/],
    [{ message: 'TypeError: Failed to fetch' }, /internet/],
    [{ code: 'XX000', message: 'select * from secret_table where ssn = 123' }, /Could not load data/],
  ])('%j', async (error, want) => {
    const f = fakeClient(() => ({ error }));
    const err = await supabaseApi(cfg, f.client).listCandidates().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toMatch(want);
    expect(err.message).not.toMatch(/select|candidates_stage_check|secret_table|row-level/);
  });
  it('wrong password -> friendly', async () => {
    await expect(supabaseApi(cfg, fakeClient().client).signIn('a@example.test', 'x')).rejects.toThrow('Wrong email or password.');
  });
});

describe('reads', () => {
  it('pages through more than 1000 rows', async () => {
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ ...cand, id: `id${i}` }));
    let n = 0;
    const f = fakeClient(() => ({ data: n++ === 0 ? page(1000) : page(3) }));
    const rows = await supabaseApi(cfg, f.client).listCandidates();
    expect(rows).toHaveLength(1003);
    expect(f.calls.map((c) => arg(c, 'range'))).toEqual([[0, 999], [1000, 1999]]);
  });
  it('create sends only cleaned fields', async () => {
    const f = fakeClient((c) => ({ data: has(c, 'insert') ? cand : null }));
    await supabaseApi(cfg, f.client).createCandidate({ full_name: ' A ', id: 'evil', resume_path: 'x' } as never);
    expect(arg(f.calls[0], 'insert')).toEqual([{ full_name: 'A' }]);
  });
  it('validation errors never reach the server', async () => {
    const f = fakeClient();
    await expect(supabaseApi(cfg, f.client).createCandidate({ full_name: '' })).rejects.toBeInstanceOf(ApiError);
    await expect(supabaseApi(cfg, f.client).createJob({ client_name: 'C', title: '' })).rejects.toBeInstanceOf(ApiError);
    // from() builds a query but sends nothing; no write op may be reached
    expect(f.calls.filter((c) => c.ops.length > 0)).toEqual([]);
  });
});

describe('resume storage', () => {
  const pdf = (name: string) => new File([new Uint8Array(10)], name, { type: 'application/pdf' });
  it('upload: safe path under the candidate id, old file removed after the row is saved', async () => {
    const old = { ...cand, resume_path: `${cand.id}/old-cv.pdf` };
    const f = fakeClient((c) => ({ data: has(c, 'update') ? { ...cand, resume_path: 'new' } : old }));
    await supabaseApi(cfg, f.client).uploadResume(cand.id, pdf('../../évil name.PDF'));
    const up = f.storage.find((s) => s.op === 'resumes.upload')!;
    const path = up.args[0] as string;
    expect(path.startsWith(cand.id + '/')).toBe(true);
    expect(path.slice(cand.id.length + 1)).toMatch(/^[0-9a-f-]{36}-[A-Za-z0-9._-]+\.pdf$/);
    expect(path).not.toContain('..');
    expect(up.args[2]).toMatchObject({ contentType: 'application/pdf', upsert: false });
    expect(f.storage.map((s) => s.op)).toEqual(['resumes.upload', 'resumes.remove']);
    expect(f.storage[1].args[0]).toEqual([old.resume_path]);
  });
  it('upload: if saving the row fails, the new file is removed and the old one kept', async () => {
    const old = { ...cand, resume_path: `${cand.id}/old-cv.pdf` };
    const f = fakeClient((c) => (has(c, 'update') ? { error: { code: '42501', message: 'rls' } } : { data: old }));
    await expect(supabaseApi(cfg, f.client).uploadResume(cand.id, pdf('cv.pdf'))).rejects.toThrow(/sign in again/);
    const removed = f.storage.filter((s) => s.op === 'resumes.remove').map((s) => (s.args[0] as string[])[0]);
    expect(removed).toHaveLength(1);
    expect(removed[0]).not.toBe(old.resume_path);
  });
  it('upload refuses a bad file before any network call', async () => {
    const f = fakeClient();
    await expect(supabaseApi(cfg, f.client).uploadResume(cand.id, pdf('cv.exe'))).rejects.toBeInstanceOf(ApiError);
    expect(f.calls).toEqual([]);
    expect(f.storage).toEqual([]);
  });
  it('resumeUrl is a 60 s signed URL', async () => {
    const f = fakeClient(() => ({ data: { ...cand, resume_path: `${cand.id}/x.pdf` } }));
    f.setStorageReply(() => ({ data: { signedUrl: 'https://x.supabase.co/storage/v1/object/sign/resumes/x?token=t' }, error: null }));
    const url = await supabaseApi(cfg, f.client).resumeUrl(cand.id);
    expect(url).toContain('/object/sign/');
    expect(f.storage[0]).toEqual({ op: 'resumes.createSignedUrl', args: [`${cand.id}/x.pdf`, 60] });
  });
  it('delete candidate also removes the resume file', async () => {
    const f = fakeClient(() => ({ data: { ...cand, resume_path: `${cand.id}/x.pdf` } }));
    await supabaseApi(cfg, f.client).deleteCandidate(cand.id);
    expect(f.storage).toEqual([{ op: 'resumes.remove', args: [[`${cand.id}/x.pdf`]] }]);
    expect(f.calls.some((c) => has(c, 'delete'))).toBe(true);
  });
});

describe('import batching', () => {
  it('inserts in chunks of 200 and reports a rejected batch row by row', async () => {
    let n = 0;
    const f = fakeClient((c) => (has(c, 'insert') ? (n++ === 1 ? { error: { message: 'boom' } } : { count: (arg(c, 'insert')![0] as unknown[]).length }) : {}));
    const csv = 'Name\n' + Array.from({ length: 450 }, (_, i) => `Test ${i}`).join('\n');
    const r = await supabaseApi(cfg, f.client).importCsv(csv);
    const sizes = f.calls.filter((c) => has(c, 'insert')).map((c) => (arg(c, 'insert')![0] as unknown[]).length);
    expect(sizes).toEqual([200, 200, 50]);
    expect(r.created).toBe(250);
    expect(r.skipped).toHaveLength(200);
    expect(r.skipped[0].row).toBe(202);
    expect(r.skipped[199].row).toBe(401);
  });
});
