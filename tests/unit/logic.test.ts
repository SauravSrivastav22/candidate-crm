// LENS: shared validation, filters, dashboard, resume checks.
import { describe, expect, it } from 'vitest';
import {
  allSkillsFrom, applyFilter, checkResume, cleanCandidate, cleanJob, dashboardFrom, safeFileName, sortCandidates, todayLocal,
} from '../../src/lib/logic';
import { seedStore } from '../../src/lib/mockApi';
import { ApiError, RESUME_MAX_BYTES } from '../../src/lib/types';

const TODAY = '2026-12-28';
const st = seedStore(TODAY);
const C = st.candidates;

describe('applyFilter', () => {
  it('text search over name/email/phone/company/role, case-insensitive', () => {
    expect(applyFilter(C, { q: 'bina' }).map((c) => c.full_name)).toEqual(['Test Bina Sample']);
    expect(applyFilter(C, { q: 'CANDIDATE3@' })).toHaveLength(1);
    expect(applyFilter(C, { q: 'example pvt' })).toHaveLength(C.length);
    expect(applyFilter(C, { q: 'nobody-matches' })).toEqual([]);
  });
  it('skill is an exact tag match, case-insensitive', () => {
    expect(applyFilter(C, { skill: 'sql' }).map((c) => c.full_name).sort()).toEqual(['Test Chirag Example', 'Test Eshan Fake']);
    expect(applyFilter(C, { skill: 'sq' })).toEqual([]);
  });
  it('experience range is inclusive; null experience excluded from a max filter', () => {
    expect(applyFilter(C, { minExp: 4, maxExp: 6.5 }).map((c) => c.total_exp_years).sort()).toEqual([4, 6.5]);
    const withNull = [...C, { ...C[0], id: 'x', total_exp_years: null }];
    expect(applyFilter(withNull, { maxExp: 100 })).toHaveLength(C.length);
    expect(applyFilter(withNull, { minExp: 0 })).toHaveLength(C.length);
  });
  it('stage, location, linked job', () => {
    expect(applyFilter(C, { stage: 'offer' })).toHaveLength(1);
    expect(applyFilter(C, { location: 'pune' })).toHaveLength(2);
    expect(applyFilter(C, {}, new Set([C[1].id]))).toHaveLength(1);
  });
  it('N5: a phone number typed without spaces still finds the candidate', () => {
    expect(applyFilter(C, { q: '9000000001' }).map((c) => c.full_name)).toEqual(['Test Bina Sample']);
    expect(applyFilter(C, { q: '+91 90000 00001' })).toHaveLength(1);
    expect(applyFilter(C, { q: '0001' })).toHaveLength(1);  });
  it('does not mutate the input', () => {
    const before = C.map((c) => c.id);
    applyFilter(C, { sort: 'name' });
    expect(C.map((c) => c.id)).toEqual(before);
  });
});

describe('sortCandidates', () => {
  it('name / created / updated / follow_up (nulls last)', () => {
    expect(sortCandidates(C, 'name')[0].full_name).toBe('Test Aarav Demo');
    const cr = sortCandidates(C, 'created').map((c) => c.created_at);
    expect(cr).toEqual([...cr].sort().reverse());
    const up = sortCandidates(C).map((c) => c.updated_at);
    expect(up).toEqual([...up].sort().reverse());
    const fu = sortCandidates(C, 'follow_up').map((c) => c.next_follow_up);
    expect(fu.slice(-2)).toEqual([null, null]);
    expect(fu.slice(0, 4)).toEqual([...fu.slice(0, 4)].sort());
  });
});

describe('dashboardFrom', () => {
  const d = dashboardFrom(C, st.jobs, TODAY);
  it('stage counts and totals', () => {
    expect(d.total).toBe(6);
    expect(Object.values(d.stageCounts).reduce((a, b) => a + b, 0)).toBe(6);
    expect(d.stageCounts).toMatchObject({ new: 1, screening: 1, interview: 1, offer: 1, joined: 1, rejected: 1 });
    expect(d.openJobs).toBe(1);
  });
  it('follow-ups: due today or overdue, earliest first, not joined/rejected', () => {
    // seed: Aarav today (new), Bina -2 (screening), Chirag +1 (future), Farah -5 (rejected)
    expect(d.followUps.map((c) => c.full_name)).toEqual(['Test Bina Sample', 'Test Aarav Demo']);
  });
  it('recent is newest first, at most 8', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...C[0], id: `r${i}`, created_at: `2026-12-${String(10 + i).padStart(2, '0')}T00:00:00Z` }));
    const r = dashboardFrom(many, [], TODAY).recent;
    expect(r).toHaveLength(8);
    expect(r[0].id).toBe('r11');
  });
});

describe('cleanCandidate', () => {
  it('trims, nulls empty strings, rounds numbers', () => {
    expect(cleanCandidate({ full_name: '  Test A ', phone: '  ', total_exp_years: 3.456 as number, notice_days: 29.6 as number }, true))
      .toEqual({ full_name: 'Test A', phone: null, total_exp_years: 3.46, notice_days: 30 });
  });
  it('requires a name on create, and refuses to blank it on update', () => {
    expect(() => cleanCandidate({ phone: '1' }, true)).toThrow(ApiError);
    expect(() => cleanCandidate({ full_name: '   ' }, false)).toThrow(/empty/);
    expect(cleanCandidate({ phone: '1' }, false)).toEqual({ phone: '1' });
  });
  it.each([
    [{ full_name: 'x'.repeat(201) }], [{ full_name: 'A', phone: '1'.repeat(41) }], [{ full_name: 'A', notes: 'n'.repeat(20001) }],
    [{ full_name: 'A', total_exp_years: 61 }], [{ full_name: 'A', total_exp_years: -1 }], [{ full_name: 'A', notice_days: 366 }],
    [{ full_name: 'A', current_ctc_lpa: Number.NaN }], [{ full_name: 'A', stage: 'hired' as never }],
    [{ full_name: 'A', next_follow_up: '28/12/2026' }],
  ])('rejects %j (mirrors the SQL checks)', (input) => expect(() => cleanCandidate(input, true)).toThrow(ApiError));
  it('drops managed fields (id, timestamps, resume_*)', () => {
    const out = cleanCandidate({ full_name: 'A', id: 'evil', created_at: 'x', resume_path: '../x' } as never, true);
    expect(out).toEqual({ full_name: 'A' });
  });
  it('skills from string or array are normalised', () => {
    expect(cleanCandidate({ skills: 'a, A ; b' as never }, false).skills).toEqual(['a', 'b']);
    expect(cleanCandidate({ skills: [' x ', 'X', 'y'] }, false).skills).toEqual(['x', 'y']);
  });
});

describe('cleanJob', () => {
  it('requires client and title on create', () => {
    expect(() => cleanJob({ title: 'T' }, true)).toThrow(/Client/);
    expect(() => cleanJob({ client_name: 'C' }, true)).toThrow(/title/);
    expect(cleanJob({ client_name: ' C ', title: ' T ' }, true)).toEqual({ client_name: 'C', title: 'T' });
  });
  it('openings whole 0..10000, status enum', () => {
    expect(() => cleanJob({ openings: 1.5 }, false)).toThrow(ApiError);
    expect(() => cleanJob({ openings: 10001 }, false)).toThrow(ApiError);
    expect(() => cleanJob({ status: 'paused' as never }, false)).toThrow(ApiError);
    expect(cleanJob({ status: 'on_hold', openings: 0 }, false)).toEqual({ status: 'on_hold', openings: 0 });
  });
  it('refuses to blank client/title on update', () => expect(() => cleanJob({ title: '' }, false)).toThrow(ApiError));
});

describe('resume checks', () => {
  it('pdf/doc/docx only, by extension, case-insensitive', () => {
    expect(checkResume({ name: 'cv.PDF', size: 10 })).toBe('application/pdf');
    expect(checkResume({ name: 'cv.doc', size: 10 })).toBe('application/msword');
    expect(checkResume({ name: 'cv.docx', size: 10 })).toMatch(/wordprocessingml/);
    for (const n of ['cv.exe', 'cv.pdf.exe', 'cv.html', 'cv.svg', 'cv', 'cv.']) expect(() => checkResume({ name: n, size: 10 })).toThrow(ApiError);
  });
  it('empty and > 5 MB refused; exactly 5 MB allowed', () => {
    expect(() => checkResume({ name: 'a.pdf', size: 0 })).toThrow(/empty/);
    expect(() => checkResume({ name: 'a.pdf', size: RESUME_MAX_BYTES + 1 })).toThrow(/5 MB/);
    expect(checkResume({ name: 'a.pdf', size: RESUME_MAX_BYTES })).toBe('application/pdf');
  });
  it('safeFileName: no path parts, ASCII only, keeps extension', () => {
    for (const n of ['../../etc/passwd.pdf', '..\\..\\win.ini.pdf', 'résumé ñ 名前.pdf', 'a b/c?d#e%f.docx', '.....pdf', '-x-.pdf']) {
      const s = safeFileName(n);
      expect(s).toMatch(/^[A-Za-z0-9._-]+$/);
      expect(s).not.toMatch(/\.\.|\//);
      expect(s.endsWith('.' + n.split('.').pop()!.toLowerCase())).toBe(true);
      expect(s.length).toBeLessThanOrEqual(80);
    }
    expect(safeFileName('x'.repeat(300) + '.pdf').length).toBeLessThanOrEqual(80);
  });
});

it('allSkillsFrom: distinct case-insensitive, sorted', () => {
  const s = allSkillsFrom([...C, { ...C[0], skills: ['react', 'Zig'] }]);
  expect(s.filter((x) => x.toLowerCase() === 'react')).toHaveLength(1);
  expect(s).toEqual([...s].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
});

it('todayLocal formats the local date', () => expect(todayLocal(new Date(2027, 1, 3, 0, 5))).toBe('2027-02-03'));
