// Echo's UI unit tests: routes, filters, dates, resume checks, skills, form validation, grouping.
import { describe, expect, it, vi } from 'vitest';

// The pages import the api client; keep the real Api out of unit tests.
vi.mock('../../src/lib/api', () => ({ getApi: () => Promise.reject(new Error('no api in unit tests')) }));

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
