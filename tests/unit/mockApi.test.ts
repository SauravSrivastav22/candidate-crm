// LENS: the mock api (what the e2e drives) behaves like the real one: auth gate, CRUD, links, resume, CSV.
import { describe, expect, it } from 'vitest';
import { MOCK_EMAIL, mockApi, seedStore } from '../../src/lib/mockApi';
import { ApiError } from '../../src/lib/types';

const TODAY = '2026-12-28';
const fresh = (signedIn = true) => mockApi({ store: seedStore(TODAY), signedIn });

describe('auth', () => {
  it('signed out: every data call is refused', async () => {
    const api = fresh(false);
    expect(await api.session()).toBeNull();
    const calls = [
      () => api.listCandidates(), () => api.getCandidate('x'), () => api.createCandidate({ full_name: 'A' }), () => api.listJobs(),
      () => api.dashboard(TODAY), () => api.exportCsv(), () => api.importCsv('Name\nA'), () => api.allSkills(),
      () => api.linksForJob('x'), () => api.deleteCandidate('x'), () => api.deleteJob('x'),
    ];
    for (const c of calls) await expect(c()).rejects.toBeInstanceOf(ApiError);
  });
  it('wrong email / short password refused; right one signs in; sign out signs out', async () => {
    const api = fresh(false);
    const seen: boolean[] = [];
    const off = api.onAuthChange((s) => seen.push(s));
    await expect(api.signIn('someone@example.test', 'longenough')).rejects.toThrow(/Wrong/);
    await expect(api.signIn(MOCK_EMAIL, 'short')).rejects.toThrow(/Wrong/);
    await api.signIn(' ADMIN@example.test ', 'any-password-8');
    expect(await api.session()).toEqual({ email: MOCK_EMAIL });
    await api.signOut();
    expect(await api.session()).toBeNull();
    expect(seen).toEqual([true, false]);
    off();
    await api.signIn(MOCK_EMAIL, 'any-password-8');
    expect(seen).toEqual([true, false]);
  });
});

describe('candidates + jobs + links', () => {
  it('create / update / delete candidate', async () => {
    const api = fresh();
    const c = await api.createCandidate({ full_name: ' Test New ', skills: ['Go'], stage: 'screening' });
    expect(c).toMatchObject({ full_name: 'Test New', stage: 'screening', skills: ['Go'] });
    expect((await api.listCandidates()).some((x) => x.id === c.id)).toBe(true);
    const u = await api.updateCandidate(c.id, { stage: 'offer', notes: 'n' });
    expect(u.stage).toBe('offer');
    expect(u.updated_at >= c.updated_at).toBe(true);
    await expect(api.updateCandidate(c.id, { full_name: '' })).rejects.toBeInstanceOf(ApiError);
    await api.deleteCandidate(c.id);
    expect(await api.getCandidate(c.id)).toBeNull();
  });
  it('returned objects are copies (UI cannot mutate the store)', async () => {
    const api = fresh();
    const [first] = await api.listCandidates();
    first.full_name = 'MUTATED';
    expect((await api.getCandidate(first.id))!.full_name).not.toBe('MUTATED');
  });
  it('link, duplicate refused, stage change, list both ways, unlink, cascade on delete', async () => {
    const api = fresh();
    const [job] = await api.listJobs();
    const cs = await api.listCandidates();
    const target = cs.find((c) => !c.full_name.includes('Aarav'))!;
    const l = await api.linkCandidate(target.id, job.id);
    await expect(api.linkCandidate(target.id, job.id)).rejects.toThrow(/already linked/);
    await expect(api.setLinkStage(l.id, 'hired' as never)).rejects.toBeInstanceOf(ApiError);
    expect((await api.setLinkStage(l.id, 'interview')).stage).toBe('interview');
    expect((await api.linksForCandidate(target.id)).map((x) => x.job.id)).toEqual([job.id]);
    expect((await api.linksForJob(job.id)).map((x) => x.candidate.id)).toContain(target.id);
    expect((await api.listCandidates({ jobId: job.id })).map((c) => c.id)).toContain(target.id);
    await api.unlink(l.id);
    expect(await api.linksForCandidate(target.id)).toEqual([]);
    await api.linkCandidate(target.id, job.id);
    await api.deleteJob(job.id);
    expect(await api.linksForCandidate(target.id)).toEqual([]);
  });
  it('job CRUD', async () => {
    const api = fresh();
    const j = await api.createJob({ client_name: 'Test Client', title: 'QA Engineer', openings: 3 });
    expect(j.status).toBe('open');
    expect((await api.updateJob(j.id, { status: 'closed' })).status).toBe('closed');
    await expect(api.createJob({ client_name: '', title: 'x' })).rejects.toBeInstanceOf(ApiError);
    await api.deleteJob(j.id);
    expect(await api.getJob(j.id)).toBeNull();
  });
  it('dashboard follows the data', async () => {
    const api = fresh();
    const before = await api.dashboard(TODAY);
    await api.createCandidate({ full_name: 'Test Due', next_follow_up: '2026-12-01' });
    const after = await api.dashboard(TODAY);
    expect(after.total).toBe(before.total + 1);
    expect(after.followUps[0].full_name).toBe('Test Due');
  });
});

describe('resume', () => {
  const pdf = (name = 'cv.pdf', size = 20) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });
  it('upload replaces the old file; remove clears it; delete candidate drops the file', async () => {
    const store = seedStore(TODAY);
    const api = mockApi({ store, signedIn: true });
    const id = store.candidates[0].id;
    const a = await api.uploadResume(id, pdf('first.pdf'));
    expect(a.resume_name).toBe('first.pdf');
    expect(a.resume_path!.startsWith(id + '/')).toBe(true);
    const b = await api.uploadResume(id, pdf('second.pdf'));
    expect(store.files.size).toBe(1);
    expect(store.files.has(b.resume_path!)).toBe(true);
    const r = await api.removeResume(id);
    expect(r.resume_path).toBeNull();
    expect(store.files.size).toBe(0);
    await api.uploadResume(id, pdf());
    await api.deleteCandidate(id);
    expect(store.files.size).toBe(0);
  });
  it('N4: mock resume path is storage-safe (no spaces, no ../), display name kept', async () => {
    const store = seedStore(TODAY);
    const api = mockApi({ store, signedIn: true });
    const id = store.candidates[0].id;
    const c = await api.uploadResume(id, pdf('../../My CV final.pdf'));
    expect(c.resume_name).toBe('../../My CV final.pdf');
    const rest = c.resume_path!.slice(id.length + 1);
    expect(rest).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(rest).not.toContain('..');
  });
  it('bad type / too big / unknown candidate refused, store unchanged', async () => {
    const store = seedStore(TODAY);
    const api = mockApi({ store, signedIn: true });
    const id = store.candidates[0].id;
    await expect(api.uploadResume(id, pdf('cv.exe'))).rejects.toThrow(/PDF/);
    await expect(api.uploadResume(id, pdf('cv.pdf', 5 * 1024 * 1024 + 1))).rejects.toThrow(/5 MB/);
    await expect(api.uploadResume('nope', pdf())).rejects.toThrow(/not found/);
    await expect(api.resumeUrl(id)).rejects.toThrow(/No resume/);
    expect(store.files.size).toBe(0);
  });
});

describe('csv', () => {
  it('export -> import round trip creates the same people; skipped rows reported', async () => {
    const api = fresh();
    const csv = await api.exportCsv();
    const n = (await api.listCandidates()).length;
    const r = await api.importCsv(csv);
    expect(r).toEqual({ created: n, skipped: [] });
    expect((await api.listCandidates()).length).toBe(2 * n);
    const bad = await api.importCsv('Name,Stage\nTest Ok,new\nTest Bad,hired\n');
    expect(bad.created).toBe(1);
    expect(bad.skipped).toEqual([{ row: 3, reason: expect.stringMatching(/stage/) }]);
  });
  it('export respects the filter', async () => {
    const api = fresh();
    const csv = await api.exportCsv({ stage: 'offer' });
    expect(csv.trim().split('\r\n')).toHaveLength(2);
  });
});

it('seed data is fake only (example.test emails, Test names, 90000 phones)', () => {
  const s = seedStore(TODAY);
  for (const c of s.candidates) {
    expect(c.email).toMatch(/@example\.test$/);
    expect(c.full_name.startsWith('Test ')).toBe(true);
    expect(c.phone).toMatch(/^\+91 90000 0000\d$/);
  }
});
