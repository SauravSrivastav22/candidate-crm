// Api backed by Supabase (Postgres + Auth + Storage). RLS on the server is the real guard.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppConfig } from './config';
import { parseImport, toCsv } from './csv';
import { allSkillsFrom, applyFilter, checkResume, cleanCandidate, cleanJob, dashboardFrom, randomId, safeFileName, todayLocal } from './logic';
import {
  ApiError, PASSWORD_MIN, type Api, type AppUser, type Role, type Candidate, type CandidateFilter, type CandidateJob, type CandidateJobWithCandidate,
  type CandidateJobWithJob, type Job, type Stage,
} from './types';

const BUCKET = 'resumes';
const PAGE = 1000; // Supabase's default max rows per request

/** Turn any Supabase/network error into a short, user-safe message (no SQL, no row data). */
function fail(e: unknown, fallback: string): never {
  const err = e as { message?: string; code?: string; status?: number } | null;
  const msg = err?.message ?? '';
  if (err?.code === '23505') throw new ApiError('This candidate is already linked to that job.');
  if (err?.code === '23514') throw new ApiError('One of the values is not allowed. Please check the form.');
  if (err?.code === '42501' || err?.status === 401 || err?.status === 403 || /JWT|permission|row-level/i.test(msg))
    throw new ApiError('Your session has ended or you are not allowed to do this. Please sign in again.');
  if (/Invalid login credentials/i.test(msg)) throw new ApiError('Wrong email or password.');
  if (/Failed to fetch|NetworkError|network/i.test(msg)) throw new ApiError('No internet connection, or the server is asleep. Try again in a minute.');
  throw new ApiError(fallback);
}

export function supabaseApi(cfg: AppConfig, client?: SupabaseClient): Api {
  const sb = client ?? createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  async function all<T>(table: string, order = 'created_at'): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb.from(table).select('*').order(order, { ascending: false }).order('id').range(from, from + PAGE - 1);
      if (error) fail(error, 'Could not load data.');
      out.push(...((data ?? []) as T[]));
      if (!data || data.length < PAGE) return out;
    }
  }

  async function one<T>(p: PromiseLike<{ data: unknown; error: unknown }>, msg: string): Promise<T> {
    const { data, error } = await p;
    if (error) fail(error, msg);
    if (!data) throw new ApiError(msg);
    return data as T;
  }

  /** Call the admin-users Edge Function. Its error bodies are { error: "<safe message>" }. */
  async function admin<T>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.functions.invoke('admin-users', { body });
    if (error) {
      let msg = '';
      let status = 0;
      try {
        const res = (error as { context?: Response }).context;
        status = res?.status ?? 0;
        const j = res ? await res.json() : null;
        msg = typeof j?.error === 'string' ? j.error : '';
      } catch { /* not JSON */ }
      if (status === 401) throw new ApiError('Your session has ended or you are not allowed to do this. Please sign in again.');
      if (msg) throw new ApiError(msg.slice(0, 200));
      fail(error, 'Could not reach the user service. Try again in a minute.');
    }
    return data as T;
  }

  async function linkedIds(jobId: string): Promise<Set<string>> {
    const { data, error } = await sb.from('candidate_jobs').select('candidate_id').eq('job_id', jobId);
    if (error) fail(error, 'Could not load job links.');
    return new Set((data ?? []).map((r: { candidate_id: string }) => r.candidate_id));
  }

  const api: Api = {
    async session() {
      const { data } = await sb.auth.getSession();
      const email = data.session?.user?.email;
      return data.session ? { email: email ?? '' } : null;
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (error) fail(error, 'Could not sign in.');
    },
    async signOut() {
      await sb.auth.signOut();
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_ev, s) => cb(!!s));
      return () => data.subscription.unsubscribe();
    },

    async me() {
      const { data } = await sb.auth.getSession();
      const u = data.session?.user;
      if (!u) return null;
      const { data: role, error } = await sb.rpc('my_role');
      if (error) fail(error, 'Could not check your access.');
      return { id: u.id, email: u.email ?? '', role: role === 'admin' || role === 'recruiter' ? (role as Role) : null };
    },
    async changeMyPassword(pw) {
      if (pw.length < PASSWORD_MIN) throw new ApiError(`Password must be at least ${PASSWORD_MIN} characters.`);
      if (pw.length > 72) throw new ApiError('Password must be at most 72 characters.');
      const { error } = await sb.auth.updateUser({ password: pw });
      if (error) {
        if (/different from the old|same/i.test(error.message ?? '')) throw new ApiError('The new password must be different from the old one.');
        if (/weak|password/i.test(error.message ?? '')) throw new ApiError('That password is not allowed. Try a longer one.');
        fail(error, 'Could not change the password.');
      }
    },

    async listUsers() { return (await admin<{ users: AppUser[] }>({ action: 'list' })).users; },
    async createUser(email, tempPassword, role) {
      return (await admin<{ user: AppUser }>({ action: 'create', email, password: tempPassword, role })).user;
    },
    async setUserRole(userId, role) { return (await admin<{ user: AppUser }>({ action: 'set_role', userId, role })).user; },
    async resetUserPassword(userId, tempPassword) { await admin({ action: 'reset_password', userId, password: tempPassword }); },
    async setUserDisabled(userId, disabled) { return (await admin<{ user: AppUser }>({ action: 'set_disabled', userId, disabled })).user; },
    async removeUser(userId) { await admin({ action: 'remove', userId }); },

    async listCandidates(f: CandidateFilter = {}) {
      const rows = await all<Candidate>('candidates');
      return applyFilter(rows, f, f.jobId ? await linkedIds(f.jobId) : undefined);
    },
    async getCandidate(id) {
      const { data, error } = await sb.from('candidates').select('*').eq('id', id).maybeSingle();
      if (error) fail(error, 'Could not load the candidate.');
      return (data as Candidate) ?? null;
    },
    async createCandidate(c) {
      const row = cleanCandidate(c, true);
      return one<Candidate>(sb.from('candidates').insert(row).select('*').single(), 'Could not save the candidate.');
    },
    async updateCandidate(id, c) {
      const row = cleanCandidate(c, false);
      return one<Candidate>(sb.from('candidates').update(row).eq('id', id).select('*').single(), 'Could not save the candidate.');
    },
    async deleteCandidate(id) {
      const cur = await api.getCandidate(id);
      if (cur?.resume_path) await sb.storage.from(BUCKET).remove([cur.resume_path]);
      const { error } = await sb.from('candidates').delete().eq('id', id);
      if (error) fail(error, 'Could not delete the candidate.');
    },
    async allSkills() {
      const { data, error } = await sb.from('candidates').select('skills').limit(5000);
      if (error) fail(error, 'Could not load skills.');
      return allSkillsFrom(((data ?? []) as { skills: string[] }[]).map((r) => ({ skills: r.skills }) as Candidate));
    },

    async uploadResume(candidateId, file) {
      const contentType = checkResume(file);
      const cur = await api.getCandidate(candidateId);
      if (!cur) throw new ApiError('Candidate not found.');
      const path = `${candidateId}/${randomId()}-${safeFileName(file.name)}`;
      const up = await sb.storage.from(BUCKET).upload(path, file, { contentType, upsert: false });
      if (up.error) fail(up.error, 'Could not upload the resume.');
      const { data, error } = await sb.from('candidates')
        .update({ resume_path: path, resume_name: file.name.slice(0, 255) }).eq('id', candidateId).select('*').single();
      if (error) {
        await sb.storage.from(BUCKET).remove([path]);
        fail(error, 'Could not save the resume.');
      }
      if (cur.resume_path && cur.resume_path !== path) await sb.storage.from(BUCKET).remove([cur.resume_path]);
      return data as Candidate;
    },
    async resumeUrl(candidateId) {
      const cur = await api.getCandidate(candidateId);
      if (!cur?.resume_path) throw new ApiError('No resume uploaded.');
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(cur.resume_path, 60);
      if (error || !data) fail(error, 'Could not open the resume.');
      return data.signedUrl;
    },
    async removeResume(candidateId) {
      const cur = await api.getCandidate(candidateId);
      if (!cur) throw new ApiError('Candidate not found.');
      if (cur.resume_path) {
        const { error } = await sb.storage.from(BUCKET).remove([cur.resume_path]);
        if (error) fail(error, 'Could not remove the resume.');
      }
      return one<Candidate>(sb.from('candidates').update({ resume_path: null, resume_name: null }).eq('id', candidateId).select('*').single(),
        'Could not remove the resume.');
    },

    async listJobs() {
      return all<Job>('jobs');
    },
    async getJob(id) {
      const { data, error } = await sb.from('jobs').select('*').eq('id', id).maybeSingle();
      if (error) fail(error, 'Could not load the job.');
      return (data as Job) ?? null;
    },
    async createJob(j) {
      return one<Job>(sb.from('jobs').insert(cleanJob(j, true)).select('*').single(), 'Could not save the job.');
    },
    async updateJob(id, j) {
      return one<Job>(sb.from('jobs').update(cleanJob(j, false)).eq('id', id).select('*').single(), 'Could not save the job.');
    },
    async deleteJob(id) {
      const { error } = await sb.from('jobs').delete().eq('id', id);
      if (error) fail(error, 'Could not delete the job.');
    },

    async linksForCandidate(candidateId) {
      const { data, error } = await sb.from('candidate_jobs').select('*, job:jobs(*)').eq('candidate_id', candidateId).order('created_at');
      if (error) fail(error, 'Could not load job links.');
      return (data ?? []) as CandidateJobWithJob[];
    },
    async linksForJob(jobId) {
      const { data, error } = await sb.from('candidate_jobs').select('*, candidate:candidates(*)').eq('job_id', jobId).order('created_at');
      if (error) fail(error, 'Could not load job links.');
      return (data ?? []) as CandidateJobWithCandidate[];
    },
    async linkCandidate(candidateId, jobId, stage: Stage = 'new') {
      return one<CandidateJob>(sb.from('candidate_jobs').insert({ candidate_id: candidateId, job_id: jobId, stage }).select('*').single(),
        'Could not link the candidate.');
    },
    async setLinkStage(linkId, stage) {
      return one<CandidateJob>(sb.from('candidate_jobs').update({ stage }).eq('id', linkId).select('*').single(), 'Could not change the stage.');
    },
    async unlink(linkId) {
      const { error } = await sb.from('candidate_jobs').delete().eq('id', linkId);
      if (error) fail(error, 'Could not remove the link.');
    },

    async dashboard(today = todayLocal()) {
      const [rows, jobs] = await Promise.all([all<Candidate>('candidates'), all<Job>('jobs')]);
      return dashboardFrom(rows, jobs, today);
    },
    async exportCsv(f) {
      return toCsv(await api.listCandidates(f));
    },
    async importCsv(text) {
      const parsed = parseImport(text);
      let created = 0;
      const skipped = [...parsed.skipped];
      for (let i = 0; i < parsed.rows.length; i += 200) {
        const chunk = parsed.rows.slice(i, i + 200);
        const rows: Record<string, unknown>[] = [];
        const rowNos: number[] = [];
        for (const r of chunk) {
          try { rows.push(cleanCandidate(r.data, true) as Record<string, unknown>); rowNos.push(r.row); }
          catch (e) { skipped.push({ row: r.row, reason: e instanceof Error ? e.message : 'invalid row' }); }
        }
        if (rows.length === 0) continue;
        const { error, count } = await sb.from('candidates').insert(rows, { count: 'exact' });
        if (error) {
          for (const row of rowNos) skipped.push({ row, reason: 'not saved (the batch was rejected by the server)' });
        } else created += count ?? rows.length;
      }
      skipped.sort((a, b) => a.row - b.row);
      return { created, skipped };
    },
  };
  return api;
}
