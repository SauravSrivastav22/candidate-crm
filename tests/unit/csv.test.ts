// LENS: CSV export (Excel-safe: formula guard, BOM, CRLF) and import parsing.
import { describe, expect, it } from 'vitest';
import { BOM, COLUMNS, IMPORT_MAX_ROWS, cell, exportFileName, parseCsv, parseImport, splitSkills, toCsv } from '../../src/lib/csv';
import { seedStore } from '../../src/lib/mockApi';
import type { Candidate } from '../../src/lib/types';

const base = seedStore('2026-12-28').candidates[0];
const cand = (o: Partial<Candidate>): Candidate => ({ ...base, ...o });

describe('cell formula guard', () => {
  it.each(['=1+1', '+91 90000 00000', '-2+3', '@SUM(A1)', '\t=1', '\r=1', '=HYPERLINK("http://x.invalid","click")'])(
    'neutralises %j', (v) => {
      const out = cell(v);
      const unq = out.startsWith('"') ? out.slice(1, -1).replace(/""/g, '"') : out;
      expect(unq.startsWith("'")).toBe(true);
    });
  it('leaves normal text alone', () => {
    expect(cell('Pune')).toBe('Pune');
    expect(cell(4.5)).toBe('4.5');
    expect(cell(null)).toBe('');
    expect(cell(undefined)).toBe('');
  });
  it('quotes commas, quotes, newlines, semicolons', () => {
    expect(cell('a,b')).toBe('"a,b"');
    expect(cell('say "hi"')).toBe('"say ""hi"""');
    expect(cell('l1\nl2')).toBe('"l1\nl2"');
    expect(cell(['React', 'SQL'])).toBe('"React; SQL"');
  });
  it('guards a formula that also needs quoting', () => expect(cell('=1,2')).toBe(`"'=1,2"`));
});

describe('toCsv', () => {
  const csv = toCsv([cand({ full_name: '=cmd|"/c calc"!A1', phone: '+91 90000 00001', notes: 'line1\nline2, "q"' })]);
  it('starts with a UTF-8 BOM and uses CRLF', () => {
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.split('\r\n').length).toBe(3); // header, row, trailing ''
    expect(csv.endsWith('\r\n')).toBe(true);
  });
  it('header has every column in order', () => {
    expect(parseCsv(csv)[0]).toEqual(COLUMNS.map((c) => c.header));
  });
  it('no exported cell starts with a formula character', () => {
    for (const row of parseCsv(csv).slice(1)) for (const c of row) expect(c).not.toMatch(/^[=+\-@\t\r]/);
  });
  it('never exports resume_path / ids', () => {
    expect(csv).not.toContain(base.id);
    expect(COLUMNS.map((c) => c.key)).not.toContain('resume_path');
  });
  it('round-trips through import (guard stripped, multi-line notes kept)', () => {
    const p = parseImport(csv);
    expect(p.skipped).toEqual([]);
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0].data.full_name).toBe('=cmd|"/c calc"!A1');
    expect(p.rows[0].data.phone).toBe('+91 90000 00001');
    expect(p.rows[0].data.notes).toBe('line1\nline2, "q"');
    expect(p.rows[0].data.skills).toEqual(base.skills);
  });
  it('round-trips all seed candidates', () => {
    const seed = seedStore('2026-12-28').candidates;
    const p = parseImport(toCsv(seed));
    expect(p.skipped).toEqual([]);
    expect(p.rows.map((r) => r.data.full_name)).toEqual(seed.map((c) => c.full_name));
    expect(p.rows.map((r) => r.data.stage)).toEqual(seed.map((c) => c.stage));
    expect(p.rows.map((r) => r.data.next_follow_up ?? null)).toEqual(seed.map((c) => c.next_follow_up));
  });
});

describe('parseCsv', () => {
  it('handles BOM, LF, CRLF, quoted commas and blank lines', () => {
    expect(parseCsv(BOM + 'a,b\n"x, y",z\r\n\r\n1,2')).toEqual([['a', 'b'], ['x, y', 'z'], ['1', '2']]);
  });
  it('escaped quotes', () => expect(parseCsv('"a""b"')).toEqual([['a"b']]));
});

describe('parseImport', () => {
  it('accepts header aliases and both date formats', () => {
    const p = parseImport('Candidate Name,Mobile,City,Key Skills,Total Experience,Notice Period,Status,Follow-up Date\n'
      + 'Test One,9000000001,Pune,"React, SQL",3 yrs,30 days,Screening,05/01/2027\n'
      + 'Test Two,,Delhi,Java,,,,2027-02-03\n');
    expect(p.skipped).toEqual([]);
    expect(p.rows[0]).toMatchObject({ row: 2, data: { full_name: 'Test One', phone: '9000000001', location: 'Pune',
      skills: ['React', 'SQL'], total_exp_years: 3, notice_days: 30, stage: 'screening', next_follow_up: '2027-01-05' } });
    expect(p.rows[1].data.next_follow_up).toBe('2027-02-03');
  });
  it('reports bad rows with spreadsheet row numbers and keeps good ones', () => {
    const p = parseImport('Name,Experience,Stage,Follow-up\nOk Person,2,new,\n,1,new,\nBad Exp,abc,new,\nBad Stage,1,hired,\nBad Date,1,new,31/02/2027\nOk Two,,, \n');
    expect(p.rows.map((r) => r.row)).toEqual([2, 7]);
    expect(p.skipped.map((s) => s.row)).toEqual([3, 4, 5, 6]);
    for (const s of p.skipped) expect(s.reason.length).toBeGreaterThan(3);
  });
  it('refuses a file with no Name column', () => {
    const p = parseImport('Phone,City\n1,Pune\n');
    expect(p.rows).toEqual([]);
    expect(p.skipped[0].row).toBe(1);
  });
  it(`refuses more than ${IMPORT_MAX_ROWS} rows`, () => {
    const body = Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `Test ${i}`).join('\n');
    const p = parseImport('Name\n' + body);
    expect(p.rows).toEqual([]);
    expect(p.skipped[0].reason).toMatch(/too many/);
  });
  it(`accepts exactly ${IMPORT_MAX_ROWS} rows`, () => {
    const body = Array.from({ length: IMPORT_MAX_ROWS }, (_, i) => `Test ${i}`).join('\n');
    expect(parseImport('Name\n' + body).rows).toHaveLength(IMPORT_MAX_ROWS);
  });
  it('ignores id/created/updated/resume columns', () => {
    const p = parseImport('Name,Created,Updated,id,resume_path\nTest X,2020-01-01,2020-01-01,evil,../../etc\n');
    expect(p.rows[0].data).toEqual({ full_name: 'Test X' });
  });
  it('rejects a name over 200 chars', () => {
    const p = parseImport('Name\n' + 'x'.repeat(201) + '\n');
    expect(p.skipped[0].row).toBe(2);
  });
  it('N2: date must be anchored; ISO/Excel time suffix allowed', () => {
    const p = parseImport('Name,Follow-up\nTest Bad,2027-01-05abc\nTest Time,2027-01-05 10:30:00\nTest T,2027-01-05T10:30Z\n');
    expect(p.skipped.map((s) => s.row)).toEqual([2]);
    expect(p.rows.map((r) => r.data.next_follow_up)).toEqual(['2027-01-05', '2027-01-05']);
  });
  it('N3: a tab-leading cell round-trips without the guard quote', () => {
    const p = parseImport(toCsv([cand({ notes: '\tindented', source: '\r=x' })]));
    expect(p.rows[0].data.notes).toBe('\tindented');
    expect(String(p.rows[0].data.source ?? '')).not.toMatch(/^'/);
  });
  it('empty file -> nothing',() => expect(parseImport('')).toEqual({ rows: [], skipped: [] }));
});

describe('splitSkills', () => {
  it('splits, trims, dedupes case-insensitively, caps', () => {
    expect(splitSkills(' React ; react, SQL | Power  BI/Go\nC#')).toEqual(['React', 'SQL', 'Power BI', 'Go', 'C#']);
    expect(splitSkills(Array.from({ length: 80 }, (_, i) => `s${i}`).join(';'))).toHaveLength(50);
    expect(splitSkills('x'.repeat(100))[0]).toHaveLength(60);
  });
});

it('export file name uses the local date', () => {
  expect(exportFileName(new Date(2027, 0, 5, 23, 30))).toBe('candidates-2027-01-05.csv');
});
