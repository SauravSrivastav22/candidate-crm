// Pure logic shared by the Supabase and mock implementations, so both behave the same.
import {
  ApiError, RESUME_MAX_BYTES, RESUME_TYPES, STAGES,
  type Candidate, type CandidateFilter, type CandidateInput, type DashboardData, type Job, type JobInput, type Stage,
} from './types';
import { splitSkills } from './csv';

/** Local calendar date as YYYY-MM-DD (follow-ups are local dates, not UTC). */
export function todayLocal(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const lc = (s: string | null | undefined) => (s ?? '').toLowerCase();

export function applyFilter(rows: Candidate[], f: CandidateFilter = {}, linked?: Set<string>): Candidate[] {
  const q = lc(f.q).trim();
  // A number typed with or without spaces/+91 still finds the phone: compare digits only (4+ digits).
  const qDigits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, '') : '';
  const skill = lc(f.skill).trim();
  const loc = lc(f.location).trim();
  const out = rows.filter((c) => {
    if (q && ![c.full_name, c.email, c.phone, c.current_company, c.job_title].some((v) => lc(v).includes(q))
      && !(qDigits.length >= 4 && (c.phone ?? '').replace(/\D/g, '').includes(qDigits))) return false;
    if (skill && !c.skills.some((s) => s.toLowerCase() === skill)) return false;
    if (f.minExp !== undefined && (c.total_exp_years ?? -1) < f.minExp) return false;
    if (f.maxExp !== undefined && (c.total_exp_years === null || c.total_exp_years > f.maxExp)) return false;
    if (f.stage && c.stage !== f.stage) return false;
    if (loc && !lc(c.location).includes(loc)) return false;
    if (linked && !linked.has(c.id)) return false;
    return true;
  });
  return sortCandidates(out, f.sort);
}

export function sortCandidates(rows: Candidate[], sort: CandidateFilter['sort'] = 'updated'): Candidate[] {
  const r = [...rows];
  switch (sort) {
    case 'name': return r.sort((a, b) => a.full_name.localeCompare(b.full_name, undefined, { sensitivity: 'base' }));
    case 'created': return r.sort((a, b) => b.created_at.localeCompare(a.created_at));
    case 'follow_up': return r.sort((a, b) => (a.next_follow_up ?? '9999').localeCompare(b.next_follow_up ?? '9999'));
    default: return r.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }
}

export function dashboardFrom(rows: Candidate[], jobs: Job[], today = todayLocal()): DashboardData {
  const stageCounts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const c of rows) stageCounts[c.stage]++;
  const recent = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 8);
  const followUps = rows
    .filter((c) => c.next_follow_up && c.next_follow_up <= today && c.stage !== 'joined' && c.stage !== 'rejected')
    .sort((a, b) => (a.next_follow_up as string).localeCompare(b.next_follow_up as string));
  return { stageCounts, total: rows.length, recent, followUps, openJobs: jobs.filter((j) => j.status === 'open').length };
}

export function allSkillsFrom(rows: Candidate[]): string[] {
  const m = new Map<string, string>();
  for (const c of rows) for (const s of c.skills) if (!m.has(s.toLowerCase())) m.set(s.toLowerCase(), s);
  return [...m.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

const TEXT_MAX: Partial<Record<keyof Candidate, number>> = {
  full_name: 200, phone: 40, email: 200, location: 120, job_title: 160, current_company: 160, source: 120, notes: 20000,
};

/** Trim/limit/validate an input before it is sent; mirrors the SQL checks with friendly messages. */
export function cleanCandidate(c: CandidateInput, requireName: boolean): CandidateInput {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) {
    if (v === undefined) continue;
    const key = k as keyof Candidate;
    if (key in TEXT_MAX) {
      const s = v === null ? '' : String(v).trim();
      if (s.length > (TEXT_MAX[key] as number)) throw new ApiError(`${label(key)} is too long (max ${TEXT_MAX[key]} characters).`);
      out[k] = s === '' ? null : s;
    } else if (key === 'skills') {
      out[k] = Array.isArray(v) ? splitSkills(v.join(';')) : splitSkills(String(v ?? ''));
    } else if (key === 'total_exp_years' || key === 'current_ctc_lpa' || key === 'expected_ctc_lpa' || key === 'notice_days') {
      if (v === null || v === '') { out[k] = null; continue; }
      const n = Number(v);
      const max = key === 'total_exp_years' ? 60 : key === 'notice_days' ? 365 : 999999;
      if (!Number.isFinite(n) || n < 0 || n > max) throw new ApiError(`${label(key)} must be a number from 0 to ${max}.`);
      out[k] = key === 'notice_days' ? Math.round(n) : Math.round(n * 100) / 100;
    } else if (key === 'stage') {
      if (!STAGES.includes(v as Stage)) throw new ApiError('Unknown stage.');
      out[k] = v;
    } else if (key === 'next_follow_up') {
      if (v === null || v === '') { out[k] = null; continue; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new ApiError('Follow-up date must be a date.');
      out[k] = v;
    }
    // any other key (id, timestamps, resume_*) is ignored on purpose
  }
  if (requireName && !out.full_name) throw new ApiError('Name is required.');
  if (!requireName && 'full_name' in out && !out.full_name) throw new ApiError('Name cannot be empty.');
  return out as CandidateInput;
}

export function cleanJob(j: JobInput, requireCore: boolean): JobInput {
  const out: Record<string, unknown> = {};
  const text = (k: 'client_name' | 'title' | 'location' | 'notes', max: number) => {
    if (j[k] === undefined) return;
    const s = j[k] === null ? '' : String(j[k]).trim();
    if (s.length > max) throw new ApiError(`${k === 'client_name' ? 'Client name' : k === 'title' ? 'Job title' : k === 'location' ? 'Location' : 'Notes'} is too long.`);
    out[k] = s === '' ? null : s;
  };
  text('client_name', 200); text('title', 200); text('location', 120); text('notes', 20000);
  if (j.openings !== undefined) {
    const n = Number(j.openings);
    if (!Number.isInteger(n) || n < 0 || n > 10000) throw new ApiError('Openings must be a whole number.');
    out.openings = n;
  }
  if (j.status !== undefined) {
    if (!['open', 'on_hold', 'closed'].includes(j.status as string)) throw new ApiError('Unknown job status.');
    out.status = j.status;
  }
  if ((requireCore || 'client_name' in out) && !out.client_name) throw new ApiError('Client name is required.');
  if ((requireCore || 'title' in out) && !out.title) throw new ApiError('Job title is required.');
  return out as JobInput;
}

function label(k: keyof Candidate): string {
  return ({
    full_name: 'Name', phone: 'Phone', email: 'Email', location: 'Location', job_title: 'Current role',
    current_company: 'Current company', source: 'Source', notes: 'Notes', total_exp_years: 'Experience',
    current_ctc_lpa: 'Current CTC', expected_ctc_lpa: 'Expected CTC', notice_days: 'Notice period',
  } as Record<string, string>)[k] ?? k;
}

/** Validate a resume file; returns the content type to store it with. */
export function checkResume(file: { name: string; size: number }): string {
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  const type = RESUME_TYPES[ext];
  if (!type) throw new ApiError('Resume must be a PDF, DOC or DOCX file.');
  if (file.size <= 0) throw new ApiError('The resume file is empty.');
  if (file.size > RESUME_MAX_BYTES) throw new ApiError('Resume is larger than 5 MB.');
  return type;
}

/** Storage-safe file name: ASCII letters/digits/.-_ only, max 80 chars, keeps the extension. */
export function safeFileName(name: string): string {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  const base = name.slice(0, name.length - ext.length - 1).normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '').slice(0, 70) || 'resume';
  return `${base}.${ext}`;
}

export function randomId(): string {
  return crypto.randomUUID();
}
