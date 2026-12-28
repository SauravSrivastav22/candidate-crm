// Job detail / edit (id) or new (id = null), with linked candidates and a stage per link.
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../components/apiClient';
import { JOB_STATUSES, JOB_STATUS_LABEL, STAGE_LABEL, type CandidateJobWithCandidate, type Job, type JobStatus, type Stage } from '../lib/types';
import { Link, navigate } from '../components/router';
import { Empty, ErrorBox, Field, PageHead, Spinner, StageSelect, Toast, confirmDelete, errText, useLoad, useToast } from '../components/ui';
import { blankToNull, parseNum } from '../components/util';

type Form = { client_name: string; title: string; location: string; openings: string; status: JobStatus; notes: string };
const EMPTY: Form = { client_name: '', title: '', location: '', openings: '1', status: 'open', notes: '' };
const toForm = (j: Job): Form => ({
  client_name: j.client_name, title: j.title, location: j.location ?? '', openings: String(j.openings), status: j.status, notes: j.notes ?? '',
});

export function jobFromForm(f: Form) {
  const errors: Partial<Record<keyof Form, string>> = {};
  const client = f.client_name.replace(/\s+/g, ' ').trim();
  const title = f.title.replace(/\s+/g, ' ').trim();
  if (!client) errors.client_name = 'Client is required.';
  if (!title) errors.title = 'Job title is required.';
  const open = parseNum(f.openings, 'Openings', 1, 999, true);
  if (open.error || open.value === null) errors.openings = open.error ?? 'Openings is required.';
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    input: { client_name: client, title, location: blankToNull(f.location), openings: open.value!, status: f.status, notes: f.notes.trim() ? f.notes : null },
  };
}

export function JobDetail({ id }: { id: string | null }) {
  const job = useLoad(() => (id ? api.getJob(id) : Promise.resolve(null)), [id]);
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [toast, showToast] = useToast();

  useEffect(() => {
    if (job.data) setForm(toForm(job.data));
    else if (!id) setForm(EMPTY);
  }, [job.data, id]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((c) => ({ ...c, [k]: v }));
    if (errors[k]) setErrors((c) => ({ ...c, [k]: undefined }));
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    const { input, errors: fe } = jobFromForm(form);
    setErrors(fe);
    if (!input) {
      setErr('Please fix the highlighted fields.');
      return;
    }
    setBusy(true);
    try {
      if (id) {
        job.setData(await api.updateJob(id, input));
        showToast('Saved');
      } else {
        const j = await api.createJob(input);
        navigate(`/jobs/${encodeURIComponent(j.id)}`, true);
      }
    } catch (ex) {
      setErr(errText(ex, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!id || !job.data || !confirmDelete(`the job "${job.data.title}" (its candidate links go too; the candidates stay)`)) return;
    setBusy(true);
    try {
      await api.deleteJob(id);
      navigate('/jobs', true);
    } catch (ex) {
      setErr(errText(ex, 'Could not delete.'));
      setBusy(false);
    }
  };

  if (id && job.loading && !job.data) return <Spinner />;
  if (id && job.error) return <ErrorBox msg={job.error} onRetry={job.reload} />;
  if (id && !job.loading && !job.data) {
    return (
      <div className="card">
        <h1>Job not found</h1>
        <p>
          <Link to="/jobs">Back to jobs</Link>
        </p>
      </div>
    );
  }

  return (
    <>
      <PageHead title={id ? form.title || 'Job' : 'New job'}>
        <Link to="/jobs" className="btn ghost">
          ← Jobs
        </Link>
      </PageHead>
      <ErrorBox msg={err} onClose={() => setErr(null)} />
      <form className="card form" onSubmit={save} noValidate data-testid="job-form">
        <div className="grid2">
          <Field label="Job title *" error={errors.title}>
            <input value={form.title} onChange={(e) => set('title', e.target.value)} data-testid="j-title" />
          </Field>
          <Field label="Client *" error={errors.client_name}>
            <input value={form.client_name} onChange={(e) => set('client_name', e.target.value)} data-testid="j-client_name" />
          </Field>
          <Field label="Location">
            <input value={form.location} onChange={(e) => set('location', e.target.value)} data-testid="j-location" />
          </Field>
          <Field label="Openings *" error={errors.openings}>
            <input type="number" inputMode="numeric" min={1} value={form.openings} onChange={(e) => set('openings', e.target.value)} data-testid="j-openings" />
          </Field>
          <Field label="Status">
            <select value={form.status} onChange={(e) => set('status', e.target.value as JobStatus)} data-testid="j-status">
              {JOB_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {JOB_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Notes / requirements" wide>
          <textarea rows={4} value={form.notes} onChange={(e) => set('notes', e.target.value)} data-testid="j-notes" />
        </Field>
        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={busy} data-testid="save-job">
            {busy ? 'Saving…' : id ? 'Save changes' : 'Create job'}
          </button>
          {id && (
            <button type="button" className="btn danger" disabled={busy} onClick={remove} data-testid="delete-job">
              Delete
            </button>
          )}
        </div>
      </form>
      {id && <Linked jobId={id} onError={setErr} showToast={showToast} />}
      <Toast msg={toast} />
    </>
  );
}

function Linked({ jobId, onError, showToast }: { jobId: string; onError: (m: string) => void; showToast: (m: string) => void }) {
  const links = useLoad(() => api.linksForJob(jobId), [jobId]);
  const stage = async (l: CandidateJobWithCandidate, s: Stage) => {
    const before = l.stage;
    links.setData((cur) => cur && cur.map((x) => (x.id === l.id ? { ...x, stage: s } : x)));
    try {
      await api.setLinkStage(l.id, s);
      showToast(`${l.candidate.full_name}: ${STAGE_LABEL[s]}`);
    } catch (e) {
      links.setData((cur) => cur && cur.map((x) => (x.id === l.id ? { ...x, stage: before } : x)));
      onError(errText(e, 'Could not change the stage.'));
    }
  };
  const unlink = async (l: CandidateJobWithCandidate) => {
    if (!window.confirm(`Remove ${l.candidate.full_name} from this job?`)) return;
    try {
      await api.unlink(l.id);
      links.setData((cur) => cur && cur.filter((x) => x.id !== l.id));
    } catch (e) {
      onError(errText(e, 'Could not remove the link.'));
    }
  };
  const rows = links.data ?? [];
  return (
    <section className="card" data-testid="job-candidates">
      <h2>Candidates for this job ({rows.length})</h2>
      <ErrorBox msg={links.error} onRetry={links.reload} />
      {links.loading && !links.data ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty>No candidates linked yet. Link one from a candidate’s page.</Empty>
      ) : (
        <ul className="links">
          {rows.map((l) => (
            <li key={l.id} className="link-row" data-testid="job-candidate" data-id={l.id}>
              <Link to={`/candidates/${encodeURIComponent(l.candidate_id)}`}>{l.candidate.full_name}</Link>
              <span className="muted small">{[l.candidate.job_title, l.candidate.location].filter(Boolean).join(' · ')}</span>
              <StageSelect value={l.stage} onChange={(s) => void stage(l, s)} label={`Stage for ${l.candidate.full_name}`} testid="link-stage" />
              <button type="button" className="btn small ghost" onClick={() => void unlink(l)} data-testid="unlink">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
