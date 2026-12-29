// Pure UI helpers (unit-tested in tests/ui.test.ts). No data access here.
import { todayLocal } from '../lib/logic';
import { PASSWORD_MIN, RESUME_MAX_BYTES, RESUME_TYPES, STAGES, type CandidateFilter, type Stage } from '../lib/types';

// ---------------------------------------------------------------- routes
export type Route =
  | { name: 'login' }
  | { name: 'dashboard' }
  | { name: 'candidates'; filter: CandidateFilter }
  | { name: 'candidate'; id: string }
  | { name: 'candidate-new' }
  | { name: 'pipeline' }
  | { name: 'jobs' }
  | { name: 'job'; id: string }
  | { name: 'job-new' }
  | { name: 'followups' }
  | { name: 'import' }
  | { name: 'users' }
  | { name: 'account' }
  | { name: 'notfound' };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** "#/candidates/abc?stage=new" -> route. Unknown paths -> notfound; empty -> dashboard. */
export function parseRoute(hash: string): Route {
  const raw = (hash || '').replace(/^#/, '');
  const [pathPart, query = ''] = raw.split('?', 2);
  const parts = pathPart.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return '';
    }
  });
  const [a, b, c] = parts;
  if (parts.length === 0) return { name: 'dashboard' };
  if (c !== undefined) return { name: 'notfound' };
  switch (a) {
    case 'login':
      return b === undefined ? { name: 'login' } : { name: 'notfound' };
    case 'candidates':
      if (b === undefined) return { name: 'candidates', filter: queryToFilter(query) };
      if (b === 'new') return { name: 'candidate-new' };
      return ID_RE.test(b) ? { name: 'candidate', id: b } : { name: 'notfound' };
    case 'jobs':
      if (b === undefined) return { name: 'jobs' };
      if (b === 'new') return { name: 'job-new' };
      return ID_RE.test(b) ? { name: 'job', id: b } : { name: 'notfound' };
    case 'pipeline':
    case 'followups':
    case 'import':
    case 'users':
    case 'account':
      return b === undefined ? { name: a } : { name: 'notfound' };
    default:
      return { name: 'notfound' };
  }
}

const isStage = (s: string): s is Stage => (STAGES as readonly string[]).includes(s);
const SORTS = ['updated', 'created', 'name', 'follow_up'] as const;

function num(v: string | null): number | undefined {
  if (v === null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 60 ? n : undefined;
}

export function queryToFilter(query: string): CandidateFilter {
  const p = new URLSearchParams(query);
  const f: CandidateFilter = {};
  const str = (k: string) => {
    const v = (p.get(k) ?? '').trim();
    return v ? v.slice(0, 100) : undefined;
  };
  const q = str('q');
  if (q) f.q = q;
  const skill = str('skill');
  if (skill) f.skill = skill;
  const location = str('location');
  if (location) f.location = location;
  const minExp = num(p.get('minExp'));
  if (minExp !== undefined) f.minExp = minExp;
  const maxExp = num(p.get('maxExp'));
  if (maxExp !== undefined) f.maxExp = maxExp;
  const stage = p.get('stage');
  if (stage && isStage(stage)) f.stage = stage;
  const jobId = p.get('jobId');
  if (jobId && ID_RE.test(jobId)) f.jobId = jobId;
  const sort = p.get('sort');
  if (sort && (SORTS as readonly string[]).includes(sort)) f.sort = sort as CandidateFilter['sort'];
  return f;
}

export function filterToQuery(f: CandidateFilter): string {
  const p = new URLSearchParams();
  const order: (keyof CandidateFilter)[] = ['q', 'skill', 'minExp', 'maxExp', 'stage', 'location', 'jobId', 'sort'];
  for (const k of order) {
    const v = f[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? '?' + s : '';
}

export const filterIsEmpty = (f: CandidateFilter) => filterToQuery({ ...f, sort: undefined }) === '';

// ---------------------------------------------------------------- dates
/** Local date as YYYY-MM-DD (not UTC: a follow-up "today" means the admin's local today). Same as lib/logic todayLocal. */
export const todayStr = (d: Date = new Date()): string => todayLocal(d);

export type DueState = 'overdue' | 'today' | 'later' | 'none';
export function dueState(date: string | null | undefined, today: string = todayStr()): DueState {
  if (!date) return 'none';
  const d = date.slice(0, 10);
  if (d < today) return 'overdue';
  if (d === today) return 'today';
  return 'later';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-28" -> "28 Dec 2026"; ISO timestamps use their local date. Bad input -> "". */
export function fmtDate(v: string | null | undefined): string {
  if (!v) return '';
  let y: number, m: number, d: number;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    [y, m, d] = v.split('-').map(Number);
  } else {
    const t = new Date(v);
    if (Number.isNaN(t.getTime())) return '';
    [y, m, d] = [t.getFullYear(), t.getMonth() + 1, t.getDate()];
  }
  if (!(m >= 1 && m <= 12)) return '';
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export const csvFilename = (today: string = todayStr()) => `candidates-${today}.csv`;

// ---------------------------------------------------------------- resume
export function checkResume(file: { name: string; size: number }): string | null {
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  if (!file.name.includes('.') || !(ext in RESUME_TYPES)) return 'Only PDF, DOC or DOCX files can be uploaded.';
  if (file.size <= 0) return 'That file is empty.';
  if (file.size > RESUME_MAX_BYTES) return `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 5 MB.`;
  return null;
}

// ---------------------------------------------------------------- skills
/** Trim, drop blanks, dedupe case-insensitively (keeps the first spelling), max 40 chars each. */
export function cleanSkills(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const s = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
  }
  return out;
}

/** "React, node.js;  SQL" -> ["React", "node.js", "SQL"] (comma, semicolon or newline). */
export const splitSkills = (text: string) => cleanSkills(text.split(/[,;\n]/));

export function suggestSkills(all: string[], typed: string, have: string[], max = 6): string[] {
  const t = typed.trim().toLowerCase();
  if (!t) return [];
  const haveL = new Set(have.map((h) => h.toLowerCase()));
  const starts = all.filter((s) => s.toLowerCase().startsWith(t) && !haveL.has(s.toLowerCase()));
  const contains = all.filter((s) => !s.toLowerCase().startsWith(t) && s.toLowerCase().includes(t) && !haveL.has(s.toLowerCase()));
  return [...starts, ...contains].slice(0, max);
}

// ---------------------------------------------------------------- forms
/** "" -> null; numbers in range else an error message. */
export function parseNum(v: string, label: string, min: number, max: number, integer = false): { value: number | null; error?: string } {
  const t = v.trim();
  if (t === '') return { value: null };
  const n = Number(t);
  if (!Number.isFinite(n)) return { value: null, error: `${label} must be a number.` };
  if (integer && !Number.isInteger(n)) return { value: null, error: `${label} must be a whole number.` };
  if (n < min || n > max) return { value: null, error: `${label} must be between ${min} and ${max}.` };
  return { value: n };
}

export const blankToNull = (v: string) => (v.trim() === '' ? null : v.trim());

export function validEmail(v: string): boolean {
  return v.trim() === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/** Digits, spaces, +, -, (, ) only, 7-15 digits. Empty is fine. */
export function validPhone(v: string): boolean {
  const t = v.trim();
  if (t === '') return true;
  if (!/^[+\d\s()-]+$/.test(t)) return false;
  const digits = t.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15;
}

/** tel: / wa.me links from a stored phone (digits only; India default +91 for 10-digit numbers). */
export function phoneDigits(v: string | null): string | null {
  if (!v) return null;
  const d = v.replace(/\D/g, '');
  if (d.length < 7) return null;
  return d.length === 10 ? '91' + d : d;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

// ---------------------------------------------------------------- passwords (CRM-USERS)
// No look-alike characters (0/O, 1/l/I) so a temp password can be read out or typed from a phone.
const PW_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#%*-_+=?';

type RandomSource = Pick<Crypto, 'getRandomValues'>;

/** A random temp password from crypto.getRandomValues (rejection sampling: no modulo bias). */
export function genPassword(len = 16, rnd: RandomSource = globalThis.crypto): string {
  const n = PW_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = '';
  const buf = new Uint8Array(len * 2);
  while (out.length < len) {
    rnd.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit) out += PW_ALPHABET[b % n];
      if (out.length === len) break;
    }
  }
  return out;
}

/** New-password form check: null when fine, else a message. */
export function checkNewPassword(pw: string, repeat?: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (pw.length > 72) return 'Use 72 characters or fewer.';
  if (pw.trim() !== pw) return 'The password must not start or end with a space.';
  if (repeat !== undefined && pw !== repeat) return 'The two passwords do not match.';
  return null;
}

/** "a@b.co" check for the Add user form (required). */
export const validUserEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) && v.trim().length <= 254;
