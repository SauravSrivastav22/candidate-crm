// Echo's UI unit tests: routes, filters, dates, resume checks, skills, form validation, grouping.
import { describe, expect, it, vi } from 'vitest';

// The pages import the api client; keep the real Api out of unit tests. A test may plug in a fake via fake.api.
const fake = vi.hoisted(() => ({ api: null as unknown }));
vi.mock('../../src/lib/api', () => ({ getApi: () => (fake.api ? Promise.resolve(fake.api) : Promise.reject(new Error('no api in unit tests'))) }));

import {
  checkResume, cleanSkills, csvFilename, dueState, filterIsEmpty, filterToQuery, fmtDate, initials, parseNum, parseRoute,
  phoneDigits, queryToFilter, splitSkills, suggestSkills, todayStr, validEmail, validPhone,
} from '../../src/components/util';
import { fromForm, toForm } from '../../src/pages/CandidateEdit';
import { jobFromForm } from '../../src/pages/JobDetail';
import { addDays, groupFollowUps } from '../../src/pages/FollowUps';
import { byStage } from '../../src/pages/Pipeline';
import { sortJobs } from '../../src/pages/Jobs';
import type { Candidate, Job } from '../../src/lib/types';

const cand = (over: Partial<Candidate> = {}): Candidate => ({
  id: 'c1', full_name: 'Test Person', phone: null, email: null, location: null, job_title: null, current_company: null, skills: [],
  total_exp_years: null, current_ctc_lpa: null, expected_ctc_lpa: null, notice_days: null, source: null, stage: 'new',
  resume_path: null, resume_name: null, notes: null, next_follow_up: null, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
  ...over,
});

describe('parseRoute', () => {
  it('known routes', () => {
    expect(parseRoute('')).toEqual({ name: 'dashboard' });
    expect(parseRoute('#/')).toEqual({ name: 'dashboard' });
    expect(parseRoute('#/login')).toEqual({ name: 'login' });
    expect(parseRoute('#/candidates')).toEqual({ name: 'candidates', filter: {} });
    expect(parseRoute('#/candidates/new')).toEqual({ name: 'candidate-new' });
    expect(parseRoute('#/candidates/abc-123')).toEqual({ name: 'candidate', id: 'abc-123' });
    expect(parseRoute('#/jobs/j_1')).toEqual({ name: 'job', id: 'j_1' });
    expect(parseRoute('#/jobs/new')).toEqual({ name: 'job-new' });
    expect(parseRoute('#/pipeline')).toEqual({ name: 'pipeline' });
    expect(parseRoute('#/followups')).toEqual({ name: 'followups' });
    expect(parseRoute('#/import')).toEqual({ name: 'import' });
  });
  it('unknown / bad ids -> notfound', () => {
    expect(parseRoute('#/nope').name).toBe('notfound');
    expect(parseRoute('#/candidates/a/b').name).toBe('notfound');
    expect(parseRoute('#/candidates/%3Cscript%3E').name).toBe('notfound');
    expect(parseRoute('#/candidates/%E0%A4%A').name).toBe('notfound');
    expect(parseRoute('#/login/x').name).toBe('notfound');
  });
  it('filters from the query', () => {
    expect(parseRoute('#/candidates?stage=offer&minExp=3&q=%20Ravi%20')).toEqual({ name: 'candidates', filter: { q: 'Ravi', minExp: 3, stage: 'offer' } });
  });
});

describe('filters <-> query', () => {
  it('drops bad values', () => {
    expect(queryToFilter('stage=bogus&minExp=-1&maxExp=abc&sort=hack&jobId=<x>')).toEqual({});
    expect(queryToFilter('maxExp=70')).toEqual({});
  });
  it('round trip', () => {
    const f = { q: 'java dev', skill: 'React', minExp: 2, maxExp: 8.5, stage: 'interview' as const, location: 'Pune', jobId: 'j1', sort: 'name' as const };
    expect(queryToFilter(filterToQuery(f).slice(1))).toEqual(f);
    expect(filterToQuery({})).toBe('');
  });
  it('empty check ignores sort', () => {
    expect(filterIsEmpty({ sort: 'name' })).toBe(true);
    expect(filterIsEmpty({ q: 'x' })).toBe(false);
  });
});

describe('dates', () => {
  it('todayStr is the local date', () => {
    expect(todayStr(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
  it('dueState', () => {
    expect(dueState(null, '2026-12-28')).toBe('none');
    expect(dueState('2026-12-27', '2026-12-28')).toBe('overdue');
    expect(dueState('2026-12-28', '2026-12-28')).toBe('today');
    expect(dueState('2026-12-29', '2026-12-28')).toBe('later');
  });
  it('fmtDate', () => {
    expect(fmtDate('2026-12-28')).toBe('28 Dec 2026');
    expect(fmtDate('')).toBe('');
    expect(fmtDate('garbage')).toBe('');
    expect(fmtDate('2026-13-01')).toBe('');
  });
  it('addDays crosses months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-02-25', 7)).toBe('2026-03-04');
  });
  it('csv file name', () => {
    expect(csvFilename('2026-12-28')).toBe('candidates-2026-12-28.csv');
  });
});

describe('resume check', () => {
  it('types and size', () => {
    expect(checkResume({ name: 'cv.PDF', size: 1000 })).toBeNull();
    expect(checkResume({ name: 'cv.docx', size: 5 * 1024 * 1024 })).toBeNull();
    expect(checkResume({ name: 'cv.doc', size: 5 * 1024 * 1024 + 1 })).toMatch(/limit is 5 MB/);
    expect(checkResume({ name: 'cv.exe', size: 10 })).toMatch(/PDF, DOC or DOCX/);
    expect(checkResume({ name: 'pdf', size: 10 })).toMatch(/PDF, DOC or DOCX/);
    expect(checkResume({ name: 'cv.pdf', size: 0 })).toMatch(/empty/);
  });
});

describe('skills', () => {
  it('clean + split', () => {
    expect(cleanSkills([' React ', 'react', '', 'Node  JS'])).toEqual(['React', 'Node JS']);
    expect(splitSkills('Java, SQL;  AWS\nsql')).toEqual(['Java', 'SQL', 'AWS']);
  });
  it('suggestions: prefix first, then contains, minus ones already added', () => {
    const all = ['JavaScript', 'Java', 'TypeScript', 'React'];
    expect(suggestSkills(all, 'java', [])).toEqual(['JavaScript', 'Java']);
    expect(suggestSkills(all, 'script', ['typescript'])).toEqual(['JavaScript']);
    expect(suggestSkills(all, '  ', [])).toEqual([]);
  });
});

describe('field checks', () => {
  it('email / phone', () => {
    expect(validEmail('')).toBe(true);
    expect(validEmail('a@b.co')).toBe(true);
    expect(validEmail('a@b')).toBe(false);
    expect(validPhone('+91 98765 43210')).toBe(true);
    expect(validPhone('12345')).toBe(false);
    expect(validPhone('98765abc10')).toBe(false);
  });
  it('phoneDigits adds 91 to 10-digit numbers', () => {
    expect(phoneDigits('98765 43210')).toBe('919876543210');
    expect(phoneDigits('+44 20 7946 0958')).toBe('442079460958');
    expect(phoneDigits('123')).toBeNull();
  });
  it('parseNum', () => {
    expect(parseNum('', 'X', 0, 10)).toEqual({ value: null });
    expect(parseNum('4.5', 'X', 0, 10)).toEqual({ value: 4.5 });
    expect(parseNum('4.5', 'X', 0, 10, true).error).toMatch(/whole/);
    expect(parseNum('11', 'X', 0, 10).error).toMatch(/between/);
    expect(parseNum('abc', 'X', 0, 10).error).toMatch(/number/);
  });
  it('initials', () => {
    expect(initials('asha rao kumar')).toBe('AR');
    expect(initials('  ')).toBe('?');
  });
});

describe('candidate form', () => {
  it('round trip and cleaning', () => {
    const c = cand({ phone: '98765 43210', total_exp_years: 4, skills: ['SQL'], next_follow_up: '2026-12-30' });
    const f = toForm(c);
    const { input, errors } = fromForm({ ...f, full_name: '  Test   Person ', email: '', notes: '  ' });
    expect(errors).toEqual({});
    expect(input).toMatchObject({ full_name: 'Test Person', email: null, phone: '98765 43210', total_exp_years: 4, skills: ['SQL'], notes: null, next_follow_up: '2026-12-30' });
  });
  it('errors', () => {
    const f = toForm(cand());
    const { input, errors } = fromForm({ ...f, full_name: ' ', email: 'x@', phone: '12', total_exp_years: '99', notice_days: '1.5' });
    expect(input).toBeUndefined();
    expect(Object.keys(errors).sort()).toEqual(['email', 'full_name', 'notice_days', 'phone', 'total_exp_years']);
  });
});

describe('job form', () => {
  it('valid and invalid', () => {
    expect(jobFromForm({ client_name: ' Acme ', title: 'Dev', location: '', openings: '2', status: 'open', notes: '' }).input).toEqual({
      client_name: 'Acme', title: 'Dev', location: null, openings: 2, status: 'open', notes: null,
    });
    const bad = jobFromForm({ client_name: '', title: '', location: '', openings: '0', status: 'open', notes: '' });
    expect(bad.input).toBeUndefined();
    expect(Object.keys(bad.errors).sort()).toEqual(['client_name', 'openings', 'title']);
  });
});

describe('grouping', () => {
  it('follow-ups by due state, sorted', () => {
    const g = groupFollowUps(
      [cand({ id: 'a', next_follow_up: '2026-12-30' }), cand({ id: 'b', next_follow_up: '2026-12-20' }), cand({ id: 'c', next_follow_up: '2026-12-28' }), cand({ id: 'd' })],
      '2026-12-28',
    );
    expect(g.overdue.map((c) => c.id)).toEqual(['b']);
    expect(g.today.map((c) => c.id)).toEqual(['c']);
    expect(g.later.map((c) => c.id)).toEqual(['a']);
  });
  it('follow-ups never include joined / rejected', () => {
    const g = groupFollowUps(
      [cand({ id: 'a', stage: 'joined', next_follow_up: '2026-12-01' }), cand({ id: 'b', stage: 'rejected', next_follow_up: '2026-12-28' }), cand({ id: 'c', stage: 'offer', next_follow_up: '2026-12-01' })],
      '2026-12-28',
    );
    expect(g.overdue.map((c) => c.id)).toEqual(['c']);
    expect(g.today).toEqual([]);
  });
  it('kanban columns', () => {
    const cols = byStage([cand({ id: 'a', stage: 'offer' }), cand({ id: 'b' })]);
    expect(cols.offer.map((c) => c.id)).toEqual(['a']);
    expect(cols.new.map((c) => c.id)).toEqual(['b']);
    expect(cols.joined).toEqual([]);
  });
  it('jobs: open first, then newest update', () => {
    const j = (id: string, status: Job['status'], updated_at: string) => ({ id, status, updated_at }) as Job;
    expect(sortJobs([j('a', 'closed', '2026-12-30'), j('b', 'open', '2026-12-01'), j('c', 'open', '2026-12-10'), j('d', 'on_hold', '2026-12-31')]).map((x) => x.id)).toEqual(['c', 'b', 'd', 'a']);
  });
});

describe('api client', () => {
  it('is not a thenable: awaiting it resolves at once', async () => {
    const { api } = await import('../../src/components/apiClient');
    const v = await Promise.resolve(api);
    expect(v).toBe(api);
    expect((api as unknown as Record<string, unknown>).then).toBeUndefined();
    expect((api as unknown as Record<symbol, unknown>)[Symbol.iterator]).toBeUndefined();
    expect(typeof api.listJobs).toBe('function');
  });
});

describe('session ended', () => {
  it('errText fires the session check only for the session-ended ApiError', async () => {
    const { ApiError } = await import('../../src/lib/types');
    const { errText, isSessionEnded, SESSION_CHECK_EVENT } = await import('../../src/components/ui');
    const fired: string[] = [];
    const g = globalThis as unknown as { window?: unknown };
    const had = 'window' in g;
    const prev = g.window;
    g.window = { dispatchEvent: (e: Event) => (fired.push(e.type), true) };
    try {
      const ended = new ApiError('Your session has ended or you are not allowed to do this. Please sign in again.');
      expect(isSessionEnded(ended)).toBe(true);
      expect(errText(ended)).toMatch(/^Your session has ended/);
      expect(fired).toEqual([SESSION_CHECK_EVENT]);
      expect(errText(new ApiError('Name is required.'))).toBe('Name is required.');
      expect(errText(new Error('raw internal detail'))).toBe('Something went wrong. Please try again.');
      expect(fired.length).toBe(1);
    } finally {
      if (had) g.window = prev;
      else delete g.window;
    }
  });
});

// ---------------------------------------------------------------- CRM-USERS
import { checkNewPassword, genPassword, validUserEmail } from '../../src/components/util';
import { lastSignIn, sortUsers } from '../../src/pages/Users';
import { resolveAuth } from '../../src/App';
import { ConfigError } from '../../src/lib/config';
import type { AppUser } from '../../src/lib/types';

describe('users: routes and helpers', () => {
  it('routes', () => {
    expect(parseRoute('#/users')).toEqual({ name: 'users' });
    expect(parseRoute('#/account')).toEqual({ name: 'account' });
    expect(parseRoute('#/users/x').name).toBe('notfound');
  });
  it('genPassword: 16 chars from the safe alphabet, uses getRandomValues, no look-alikes', () => {
    const calls: number[] = [];
    const rnd = { getRandomValues<T extends ArrayBufferView>(a: T): T { calls.push(a.byteLength); return globalThis.crypto.getRandomValues(a); } };
    const pw = genPassword(16, rnd);
    expect(pw).toHaveLength(16);
    expect(calls.length).toBeGreaterThan(0);
    expect(pw).toMatch(/^[A-HJ-NP-Za-km-z2-9!@#%*\-_+=?]{16}$/);
    expect(pw).not.toMatch(/[0O1lI]/);
    const many = new Set(Array.from({ length: 50 }, () => genPassword()));
    expect(many.size).toBe(50);
  });
  it('genPassword rejects biased bytes (>= limit) instead of wrapping', () => {
    // 66-char alphabet: limit = 256 - (256 % 66) = 198. Bytes >= 198 must be skipped.
    let first = true;
    const rnd = { getRandomValues<T extends ArrayBufferView>(a: T): T {
      const u = a as unknown as Uint8Array;
      u.fill(first ? 255 : 0);
      first = false;
      return a;
    } };
    expect(genPassword(4, rnd)).toBe('AAAA');
  });
  it('checkNewPassword', () => {
    expect(checkNewPassword('short')).toMatch(/at least 10/);
    expect(checkNewPassword('long-enough-1')).toBeNull();
    expect(checkNewPassword(' padded-pass ')).toMatch(/space/);
    expect(checkNewPassword('long-enough-1', 'long-enough-2')).toMatch(/do not match/);
    expect(checkNewPassword('x'.repeat(73))).toMatch(/72/);
  });
  it('validUserEmail', () => {
    expect(validUserEmail('a@b.co')).toBe(true);
    expect(validUserEmail('')).toBe(false);
    expect(validUserEmail('no-at.example')).toBe(false);
  });
  it('sortUsers: admins first, then email', () => {
    const u = (email: string, role: AppUser['role']) => ({ id: email, email, role, disabled: false, created_at: '', last_sign_in_at: null }) as AppUser;
    expect(sortUsers([u('z@x.io', 'recruiter'), u('b@x.io', 'admin'), u('a@x.io', 'recruiter')]).map((x) => x.email)).toEqual(['b@x.io', 'a@x.io', 'z@x.io']);
  });
  it('lastSignIn', () => {
    expect(lastSignIn({ last_sign_in_at: null })).toBe('never');
    expect(lastSignIn({ last_sign_in_at: '2026-12-28' })).toBe('28 Dec 2026');
  });
});

describe('access gate (resolveAuth)', () => {
  const api = (session: unknown, me: unknown) => ({ session: async () => session, me: async () => me });
  it('signed out', async () => {
    fake.api = api(null, null);
    expect(await resolveAuth()).toEqual({ state: 'out' });
  });
  it('admin and recruiter', async () => {
    fake.api = api({ email: 'a@x.io' }, { id: '1', email: 'a@x.io', role: 'admin' });
    expect(await resolveAuth()).toEqual({ state: 'in', email: 'a@x.io', role: 'admin' });
    fake.api = api({ email: 'r@x.io' }, { id: '2', email: 'r@x.io', role: 'recruiter' });
    expect(await resolveAuth()).toEqual({ state: 'in', email: 'r@x.io', role: 'recruiter' });
  });
  it('signed in but no role (not listed / disabled) -> noaccess', async () => {
    fake.api = api({ email: 'd@x.io' }, { id: '3', email: 'd@x.io', role: null });
    expect(await resolveAuth()).toEqual({ state: 'noaccess', email: 'd@x.io' });
  });
  it('me() null after a session -> out', async () => {
    fake.api = api({ email: 'a@x.io' }, null);
    expect(await resolveAuth()).toEqual({ state: 'out' });
  });
  it('ConfigError -> config; any other error -> out', async () => {
    fake.api = { session: async () => { throw new ConfigError('Setup incomplete: x'); }, me: async () => null };
    expect(await resolveAuth()).toEqual({ state: 'config', msg: 'Setup incomplete: x' });
    fake.api = { session: async () => ({ email: 'a@x.io' }), me: async () => { throw new Error('network'); } };
    expect(await resolveAuth()).toEqual({ state: 'out' });
    fake.api = null;
  });
});

// ---------------------------------------------------------------- CRM-3D (visual helpers)
import { storedTheme, tiltFor, THEME_KEY } from '../../src/components/fx';
import { hexA, links, spherePoints } from '../../src/components/globe';

describe('CRM-3D helpers', () => {
  it('storedTheme: only "light" switches; default dark; storage errors are safe', () => {
    expect(storedTheme({ getItem: (k) => (k === THEME_KEY ? 'light' : null) })).toBe('light');
    expect(storedTheme({ getItem: () => 'dark' })).toBe('dark');
    expect(storedTheme({ getItem: () => '<script>' })).toBe('dark');
    expect(storedTheme({ getItem: () => null })).toBe('dark');
    expect(storedTheme(null)).toBe('dark');
    expect(storedTheme({ getItem: () => { throw new Error('blocked'); } })).toBe('dark');
  });
  it('tiltFor: centre is flat, corners hit the max, clamped outside', () => {
    const box = { left: 100, top: 100, width: 200, height: 100 };
    expect(tiltFor(200, 150, box)).toEqual({ rx: 0, ry: 0 });
    expect(tiltFor(300, 100, box)).toEqual({ rx: 6, ry: 6 });
    expect(tiltFor(100, 200, box)).toEqual({ rx: -6, ry: -6 });
    expect(tiltFor(9999, -9999, box, 2)).toEqual({ rx: 2, ry: 2 });
  });
  it('globe: points on the unit sphere, links are short, colours', () => {
    const pts = spherePoints(90);
    expect(pts).toHaveLength(90);
    for (const [x, y, z] of pts) expect(Math.abs(Math.hypot(x, y, z) - 1)).toBeLessThan(1e-9);
    const e = links(pts, 0.42);
    expect(e.length).toBeGreaterThan(90);
    expect(e.length).toBeLessThan(600);
    expect(hexA('#22d3ee', 0.5)).toBe('rgba(34, 211, 238, 0.5)');
    expect(hexA('red', 0.5)).toBe('red');
  });
});
