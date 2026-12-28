// CSV export (Excel-safe) and import parsing. Pure functions: no network, no DOM.
import { STAGES, type Candidate, type CandidateInput, type Stage } from './types';

export const BOM = '\uFEFF';

/** Export columns, in order. The header text is also what import accepts (case/spacing-insensitive). */
export const COLUMNS: { key: keyof Candidate; header: string }[] = [
  { key: 'full_name', header: 'Name' },
  { key: 'phone', header: 'Phone' },
  { key: 'email', header: 'Email' },
  { key: 'location', header: 'Location' },
  { key: 'job_title', header: 'Current Role' },
  { key: 'current_company', header: 'Current Company' },
  { key: 'skills', header: 'Skills' },
  { key: 'total_exp_years', header: 'Experience (years)' },
  { key: 'current_ctc_lpa', header: 'Current CTC (LPA)' },
  { key: 'expected_ctc_lpa', header: 'Expected CTC (LPA)' },
  { key: 'notice_days', header: 'Notice (days)' },
  { key: 'source', header: 'Source' },
  { key: 'stage', header: 'Stage' },
  { key: 'next_follow_up', header: 'Next Follow-up' },
  { key: 'notes', header: 'Notes' },
  { key: 'created_at', header: 'Created' },
  { key: 'updated_at', header: 'Updated' },
];

/** Quote a cell; neutralise spreadsheet formulas (= + - @ tab CR at the start). */
export function cell(v: unknown): string {
  let s: string;
  if (v === null || v === undefined) s = '';
  else if (Array.isArray(v)) s = v.join('; ');
  else s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n;]/.test(s) || s !== s.trim()) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(rows: Candidate[]): string {
  const lines = [COLUMNS.map((c) => cell(c.header)).join(',')];
  for (const r of rows) lines.push(COLUMNS.map((c) => cell(r[c.key])).join(','));
  return BOM + lines.join('\r\n') + '\r\n';
}

/** RFC 4180 parser: quoted fields, "" escapes, CRLF/LF, BOM. Returns rows of cells. */
export function parseCsv(text: string): string[][] {
  const s = text.startsWith(BOM) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') { f += '"'; i++; } else q = false;
      } else f += ch;
    } else if (ch === '"' && f === '') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else f += ch;
  }
  row.push(f);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');
const HEADER_ALIASES: Record<string, keyof Candidate> = {
  name: 'full_name', fullname: 'full_name', candidatename: 'full_name',
  phone: 'phone', mobile: 'phone', phonenumber: 'phone', contact: 'phone',
  email: 'email', emailid: 'email', mail: 'email',
  location: 'location', city: 'location', currentlocation: 'location',
  currentrole: 'job_title', role: 'job_title', designation: 'job_title', jobtitle: 'job_title',
  currentcompany: 'current_company', company: 'current_company', employer: 'current_company',
  skills: 'skills', skill: 'skills', keyskills: 'skills',
  experienceyears: 'total_exp_years', experience: 'total_exp_years', totalexperience: 'total_exp_years', exp: 'total_exp_years',
  currentctclpa: 'current_ctc_lpa', currentctc: 'current_ctc_lpa', ctc: 'current_ctc_lpa',
  expectedctclpa: 'expected_ctc_lpa', expectedctc: 'expected_ctc_lpa', ectc: 'expected_ctc_lpa',
  noticedays: 'notice_days', notice: 'notice_days', noticeperiod: 'notice_days', noticeperioddays: 'notice_days',
  source: 'source', stage: 'stage', status: 'stage',
  nextfollowup: 'next_follow_up', followup: 'next_follow_up', followupdate: 'next_follow_up',
  notes: 'notes', remarks: 'notes', comments: 'notes',
};

/** Undo our own export's formula guard: a leading ' before = + - @ tab CR (same set as cell()). */
const unguard = (s: string) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

function num(s: string, label: string, max: number): number | null {
  const t = s.replace(/,/g, '').replace(/\b(lpa|yrs?|years?|days?)\b/gi, '').trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new Error(`${label} "${s}" is not a valid number`);
  return n;
}

function date(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?$/.exec(t); // date, or an Excel/ISO datetime
  let y: number, mo: number, d: number;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) { d = +m[1]; mo = +m[2]; y = +m[3]; } // DD/MM/YYYY (India)
  else throw new Error(`date "${s}" must be YYYY-MM-DD or DD/MM/YYYY`);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) throw new Error(`date "${s}" is not a real date`);
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function splitSkills(s: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of s.split(/[;,|/\n]/)) {
    const t = raw.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
  }
  return out.slice(0, 50);
}

export interface ParsedImport {
  rows: { row: number; data: CandidateInput & { full_name: string } }[];
  skipped: { row: number; reason: string }[];
}

export const IMPORT_MAX_ROWS = 2000;

/** Map CSV text to candidate inputs. Row numbers are 1-based spreadsheet rows (header = row 1). */
export function parseImport(text: string): ParsedImport {
  const grid = parseCsv(text);
  const out: ParsedImport = { rows: [], skipped: [] };
  if (grid.length === 0) return out;
  const cols = grid[0].map((h) => HEADER_ALIASES[norm(h)] ?? null);
  if (!cols.includes('full_name')) {
    out.skipped.push({ row: 1, reason: 'no "Name" column in the header row' });
    return out;
  }
  if (grid.length - 1 > IMPORT_MAX_ROWS) {
    out.skipped.push({ row: 1, reason: `too many rows (max ${IMPORT_MAX_ROWS} per file)` });
    return out;
  }
  for (let i = 1; i < grid.length; i++) {
    const r = grid[i];
    const rowNo = i + 1;
    try {
      const d: Record<string, unknown> = {};
      cols.forEach((k, j) => {
        if (!k || k === 'created_at' || k === 'updated_at') return;
        const v = unguard((r[j] ?? '').trim());
        switch (k) {
          case 'skills': d.skills = splitSkills(v); break;
          case 'total_exp_years': d.total_exp_years = num(v, 'experience', 60); break;
          case 'current_ctc_lpa': d.current_ctc_lpa = num(v, 'current CTC', 999999); break;
          case 'expected_ctc_lpa': d.expected_ctc_lpa = num(v, 'expected CTC', 999999); break;
          case 'notice_days': { const n = num(v, 'notice', 365); d.notice_days = n === null ? null : Math.round(n); break; }
          case 'next_follow_up': d.next_follow_up = date(v); break;
          case 'stage': {
            if (!v) break;
            const st = v.toLowerCase() as Stage;
            if (!STAGES.includes(st)) throw new Error(`stage "${v}" is not one of ${STAGES.join(', ')}`);
            d.stage = st; break;
          }
          default: d[k] = v === '' ? null : v;
        }
      });
      const name = String(d.full_name ?? '').trim();
      if (!name) throw new Error('name is empty');
      if (name.length > 200) throw new Error('name is longer than 200 characters');
      out.rows.push({ row: rowNo, data: { ...(d as CandidateInput), full_name: name } });
    } catch (e) {
      out.skipped.push({ row: rowNo, reason: e instanceof Error ? e.message : 'invalid row' });
    }
  }
  return out;
}

export function exportFileName(today = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `candidates-${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}.csv`;
}
