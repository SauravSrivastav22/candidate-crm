// In-memory Api for UI development and e2e tests (VITE_DATA=mock). Fake data only; nothing leaves the page.
// Behaviour mirrors supabaseApi: same validation (logic.ts), same filters, same CSV.
import { parseImport, toCsv } from './csv';
import { allSkillsFrom, applyFilter, checkResume, cleanCandidate, cleanJob, dashboardFrom, randomId, safeFileName, todayLocal } from './logic';
import {
  ApiError, type Api, type Candidate, type CandidateInput, type CandidateJob, type Job, type JobInput, type Stage,
} from './types';

export const MOCK_EMAIL = 'admin@example.test';

interface Store {
  candidates: Candidate[];
  jobs: Job[];
  links: CandidateJob[];
  files: Map<string, Blob>;
}

function addDays(base: string, n: number): string {
  const d = new Date(base + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return todayLocal(d);
}

export function seedStore(today = todayLocal(), seed = true): Store {
  const s: Store = { candidates: [], jobs: [], links: [], files: new Map() };
  if (!seed) return s;
  const t0 = Date.parse(today + 'T09:00:00Z');
  const iso = (minsAgo: number) => new Date(t0 - minsAgo * 60000).toISOString();
  const people: [string, string, string[], number, Stage, number | null][] = [
    ['Test Aarav Demo', 'Pune', ['React', 'TypeScript'], 3, 'new', 0],
    ['Test Bina Sample', 'Bengaluru', ['Java', 'Spring'], 6.5, 'screening', -2],
    ['Test Chirag Example', 'Hyderabad', ['SQL', 'Power BI'], 2, 'interview', 1],
    ['Test Diya Placeholder', 'Mumbai', ['Python', 'Django'], 4, 'offer', null],
    ['Test Eshan Fake', 'Delhi', ['C#', '.NET', 'SQL'], 8, 'joined', null],
    ['Test Farah Dummy', 'Pune', ['Recruitment', 'Excel'], 1, 'rejected', -5],
  ];
  people.forEach(([name, loc, skills, exp, stage, fu], i) => {
    s.candidates.push({
      id: `c0000000-0000-4000-8000-00000000000${i + 1}`,
      full_name: name, phone: `+91 90000 0000${i}`, email: `candidate${i + 1}@example.test`, location: loc,
      job_title: 'Engineer', current_company: 'Example Pvt Ltd', skills, total_exp_years: exp,
      current_ctc_lpa: 4 + i, expected_ctc_lpa: 6 + i, notice_days: 30, source: 'Naukri', stage,
      resume_path: null, resume_name: null, notes: null,
      next_follow_up: fu === null ? null : addDays(today, fu),
      created_at: iso(600 - i * 60), updated_at: iso(300 - i * 30),
    });
  });
  s.jobs.push(
    { id: 'j0000000-0000-4000-8000-000000000001', client_name: 'Acme Test Co', title: 'Frontend Developer', location: 'Pune',
      openings: 2, status: 'open', notes: null, created_at: iso(900), updated_at: iso(900) },
    { id: 'j0000000-0000-4000-8000-000000000002', client_name: 'Globex Sample Ltd', title: 'Data Analyst', location: 'Remote',
      openings: 1, status: 'on_hold', notes: null, created_at: iso(800), updated_at: iso(800) },
  );
  s.links.push({ id: 'l0000000-0000-4000-8000-000000000001', candidate_id: s.candidates[0].id, job_id: s.jobs[0].id,
    stage: 'screening', created_at: iso(200), updated_at: iso(200) });
  return s;
}

export function mockApi(opts: { store?: Store; signedIn?: boolean } = {}): Api {
  const st = opts.store ?? seedStore();
  let signedIn = opts.signedIn ?? false;
  const listeners = new Set<(s: boolean) => void>();
  const now = () => new Date().toISOString();
  const clone = <T>(x: T): T => structuredClone(x);
  const need = () => { if (!signedIn) throw new ApiError('Your session has ended or you are not allowed to do this. Please sign in again.'); };
  const findC = (id: string) => st.candidates.find((c) => c.id === id);
  const findJ = (id: string) => st.jobs.find((j) => j.id === id);
  const setAuth = (v: boolean) => { signedIn = v; listeners.forEach((l) => l(v)); };

  function insertCandidate(input: CandidateInput & { full_name: string }): Candidate {
    const c = cleanCandidate(input, true);
    const ts = now();
    const row: Candidate = {
      id: randomId(), full_name: '', phone: null, email: null, location: null, job_title: null, current_company: null,
      skills: [], total_exp_years: null, current_ctc_lpa: null, expected_ctc_lpa: null, notice_days: null, source: null,
      stage: 'new', resume_path: null, resume_name: null, notes: null, next_follow_up: null,
      ...(c as Partial<Candidate>), created_at: ts, updated_at: ts,
    };
    st.candidates.push(row);
    return row;
  }

  const api: Api = {
    async session() { return signedIn ? { email: MOCK_EMAIL } : null; },
    async signIn(email, password) {
      if (email.trim().toLowerCase() !== MOCK_EMAIL || password.length < 8) throw new ApiError('Wrong email or password.');
      setAuth(true);
    },
    async signOut() { setAuth(false); },
    onAuthChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },

    async listCandidates(f = {}) {
      need();
      const linked = f.jobId ? new Set(st.links.filter((l) => l.job_id === f.jobId).map((l) => l.candidate_id)) : undefined;
      return clone(applyFilter(st.candidates, f, linked));
    },
    async getCandidate(id) { need(); const c = findC(id); return c ? clone(c) : null; },
    async createCandidate(c) { need(); return clone(insertCandidate(c)); },
    async updateCandidate(id, input) {
      need();
      const c = findC(id);
      if (!c) throw new ApiError('Could not save the candidate.');
      Object.assign(c, cleanCandidate(input, false), { updated_at: now() });
      return clone(c);
    },
    async deleteCandidate(id) {
      need();
      const c = findC(id);
      if (c?.resume_path) st.files.delete(c.resume_path);
      st.candidates = st.candidates.filter((x) => x.id !== id);
      st.links = st.links.filter((l) => l.candidate_id !== id);
    },
    async allSkills() { need(); return allSkillsFrom(st.candidates); },

    async uploadResume(candidateId, file) {
      need();
      checkResume(file);
      const c = findC(candidateId);
      if (!c) throw new ApiError('Candidate not found.');
      if (c.resume_path) st.files.delete(c.resume_path);
      const path = `${candidateId}/${randomId()}-${safeFileName(file.name)}`;
      st.files.set(path, file);
      Object.assign(c, { resume_path: path, resume_name: file.name.slice(0, 255), updated_at: now() });
      return clone(c);
    },
    async resumeUrl(candidateId) {
      need();
      const c = findC(candidateId);
      const blob = c?.resume_path ? st.files.get(c.resume_path) : undefined;
      if (!blob) throw new ApiError('No resume uploaded.');
      return URL.createObjectURL(blob);
    },
    async removeResume(candidateId) {
      need();
      const c = findC(candidateId);
      if (!c) throw new ApiError('Candidate not found.');
      if (c.resume_path) st.files.delete(c.resume_path);
      Object.assign(c, { resume_path: null, resume_name: null, updated_at: now() });
      return clone(c);
    },

    async listJobs() { need(); return clone([...st.jobs].sort((a, b) => b.created_at.localeCompare(a.created_at))); },
    async getJob(id) { need(); const j = findJ(id); return j ? clone(j) : null; },
    async createJob(input) {
      need();
      const j = cleanJob(input, true) as JobInput;
      const ts = now();
      const row: Job = { id: randomId(), client_name: '', title: '', location: null, openings: 1, status: 'open', notes: null,
        ...(j as Partial<Job>), created_at: ts, updated_at: ts };
      st.jobs.push(row);
      return clone(row);
    },
    async updateJob(id, input) {
      need();
      const j = findJ(id);
      if (!j) throw new ApiError('Could not save the job.');
      Object.assign(j, cleanJob(input, false), { updated_at: now() });
      return clone(j);
    },
    async deleteJob(id) {
      need();
      st.jobs = st.jobs.filter((j) => j.id !== id);
      st.links = st.links.filter((l) => l.job_id !== id);
    },

    async linksForCandidate(candidateId) {
      need();
      return clone(st.links.filter((l) => l.candidate_id === candidateId)
        .map((l) => ({ ...l, job: findJ(l.job_id) as Job })).filter((l) => l.job));
    },
    async linksForJob(jobId) {
      need();
      return clone(st.links.filter((l) => l.job_id === jobId)
        .map((l) => ({ ...l, candidate: findC(l.candidate_id) as Candidate })).filter((l) => l.candidate));
    },
    async linkCandidate(candidateId, jobId, stage: Stage = 'new') {
      need();
      if (!findC(candidateId) || !findJ(jobId)) throw new ApiError('Could not link the candidate.');
      if (st.links.some((l) => l.candidate_id === candidateId && l.job_id === jobId)) throw new ApiError('This candidate is already linked to that job.');
      const ts = now();
      const l: CandidateJob = { id: randomId(), candidate_id: candidateId, job_id: jobId, stage, created_at: ts, updated_at: ts };
      st.links.push(l);
      return clone(l);
    },
    async setLinkStage(linkId, stage) {
      need();
      const l = st.links.find((x) => x.id === linkId);
      if (!l) throw new ApiError('Could not change the stage.');
      cleanCandidate({ stage }, false); // validates the stage
      Object.assign(l, { stage, updated_at: now() });
      return clone(l);
    },
    async unlink(linkId) { need(); st.links = st.links.filter((l) => l.id !== linkId); },

    async dashboard(today = todayLocal()) { need(); return clone(dashboardFrom(st.candidates, st.jobs, today)); },
    async exportCsv(f) { return toCsv(await api.listCandidates(f)); },
    async importCsv(text) {
      need();
      const parsed = parseImport(text);
      const skipped = [...parsed.skipped];
      let created = 0;
      for (const r of parsed.rows) {
        try { insertCandidate(r.data); created++; }
        catch (e) { skipped.push({ row: r.row, reason: e instanceof Error ? e.message : 'invalid row' }); }
      }
      skipped.sort((a, b) => a.row - b.row);
      return { created, skipped };
    },
  };
  return api;
}
