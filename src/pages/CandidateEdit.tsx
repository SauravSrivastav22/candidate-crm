// Candidate detail / edit (id) or new (id = null). Resume and job links appear once the candidate exists.
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api } from '../components/apiClient';
import { STAGE_LABEL, type Candidate, type CandidateInput, type CandidateJobWithJob, type Job, type Stage } from '../lib/types';
import { Link, navigate } from '../components/router';
import { DueDate, ErrorBox, Field, PageHead, Spinner, StageSelect, Toast, confirmDelete, errText, useLoad, useToast } from '../components/ui';
import { blankToNull, checkResume, cleanSkills, fmtDate, parseNum, phoneDigits, splitSkills, suggestSkills, validEmail, validPhone } from '../components/util';

type Form = {
  full_name: string;
  phone: string;
  email: string;
  location: string;
  job_title: string;
  current_company: string;
  skills: string[];
  total_exp_years: string;
  current_ctc_lpa: string;
  expected_ctc_lpa: string;
  notice_days: string;
  source: string;
  stage: Stage;
  notes: string;
  next_follow_up: string;
};

const EMPTY: Form = {
  full_name: '', phone: '', email: '', location: '', job_title: '', current_company: '', skills: [],
  total_exp_years: '', current_ctc_lpa: '', expected_ctc_lpa: '', notice_days: '', source: '', stage: 'new', notes: '', next_follow_up: '',
};

const s = (v: string | null) => v ?? '';
const n = (v: number | null) => (v === null || v === undefined ? '' : String(v));
export const toForm = (c: Candidate): Form => ({
  full_name: c.full_name, phone: s(c.phone), email: s(c.email), location: s(c.location), job_title: s(c.job_title),
  current_company: s(c.current_company), skills: c.skills ?? [], total_exp_years: n(c.total_exp_years), current_ctc_lpa: n(c.current_ctc_lpa),
  expected_ctc_lpa: n(c.expected_ctc_lpa), notice_days: n(c.notice_days), source: s(c.source), stage: c.stage, notes: s(c.notes),
  next_follow_up: s(c.next_follow_up),
});

/** Form -> api input, or per-field errors. */
export function fromForm(f: Form): { input?: CandidateInput & { full_name: string }; errors: Partial<Record<keyof Form, string>> } {
  const errors: Partial<Record<keyof Form, string>> = {};
  const name = f.full_name.replace(/\s+/g, ' ').trim();
  if (!name) errors.full_name = 'Name is required.';
  else if (name.length > 120) errors.full_name = 'Name is too long (120 characters max).';
  if (!validEmail(f.email)) errors.email = 'That email doesn’t look right.';
  if (!validPhone(f.phone)) errors.phone = 'Use digits (7–15), spaces, +, - or brackets.';
  const exp = parseNum(f.total_exp_years, 'Experience', 0, 60);
  const cur = parseNum(f.current_ctc_lpa, 'Current CTC', 0, 1000);
  const expd = parseNum(f.expected_ctc_lpa, 'Expected CTC', 0, 1000);
  const notice = parseNum(f.notice_days, 'Notice period', 0, 365, true);
  if (exp.error) errors.total_exp_years = exp.error;
  if (cur.error) errors.current_ctc_lpa = cur.error;
  if (expd.error) errors.expected_ctc_lpa = expd.error;
  if (notice.error) errors.notice_days = notice.error;
  if (f.next_follow_up && !/^\d{4}-\d{2}-\d{2}$/.test(f.next_follow_up)) errors.next_follow_up = 'Pick a date.';
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    input: {
      full_name: name,
      phone: blankToNull(f.phone),
      email: blankToNull(f.email),
      location: blankToNull(f.location),
      job_title: blankToNull(f.job_title),
      current_company: blankToNull(f.current_company),
      skills: cleanSkills(f.skills),
      total_exp_years: exp.value,
      current_ctc_lpa: cur.value,
      expected_ctc_lpa: expd.value,
      notice_days: notice.value,
      source: blankToNull(f.source),
      stage: f.stage,
      notes: f.notes.trim() === '' ? null : f.notes,
      next_follow_up: f.next_follow_up || null,
    },
  };
}

export function CandidateEdit({ id }: { id: string | null }) {
  const cand = useLoad(() => (id ? api.getCandidate(id) : Promise.resolve(null)), [id]);
  const allSkills = useLoad(() => api.allSkills(), []);
  const [form, setForm] = useState<Form>(EMPTY);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [toast, showToast] = useToast();

  useEffect(() => {
    if (cand.data) {
      setForm(toForm(cand.data));
      setDirty(false);
    } else if (!id) {
      setForm(EMPTY);
      setDirty(false);
    }
  }, [cand.data, id]);

  // Warn before leaving the page with unsaved changes (tab close / reload).
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((cur) => ({ ...cur, [k]: v }));
    setDirty(true);
    if (errors[k]) setErrors((cur) => ({ ...cur, [k]: undefined }));
  };
  const text = (k: keyof Form) => ({
    value: form[k] as string,
    onChange: (e: { target: { value: string } }) => set(k, e.target.value as never),
  });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    const { input, errors: fe } = fromForm(form);
    setErrors(fe);
    if (!input) {
      setErr('Please fix the highlighted fields.');
      return;
    }
    setBusy(true);
    try {
      if (id) {
        const c = await api.updateCandidate(id, input);
        cand.setData(c);
        setDirty(false);
        showToast('Saved');
      } else {
        const c = await api.createCandidate(input);
        setDirty(false);
        navigate(`/candidates/${encodeURIComponent(c.id)}`, true);
      }
    } catch (ex) {
      setErr(errText(ex, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!id || !cand.data || !confirmDelete(cand.data.full_name)) return;
    setBusy(true);
    try {
      await api.deleteCandidate(id);
      setDirty(false);
      navigate('/candidates', true);
    } catch (ex) {
      setErr(errText(ex, 'Could not delete.'));
      setBusy(false);
    }
  };

  if (id && cand.loading && !cand.data) return <Spinner />;
  if (id && cand.error) return <ErrorBox msg={cand.error} onRetry={cand.reload} />;
  if (id && !cand.loading && !cand.data) {
    return (
      <div className="card">
        <h1>Candidate not found</h1>
        <p>
          It may have been deleted. <Link to="/candidates">Back to candidates</Link>
        </p>
      </div>
    );
  }

  const c = cand.data;
  const tel = phoneDigits(c?.phone ?? null);
  return (
    <>
      <PageHead title={id ? form.full_name || 'Candidate' : 'New candidate'}>
        <Link to="/candidates" className="btn ghost">
          ← Candidates
        </Link>
      </PageHead>
      {c && (
        <div className="quick card">
          <span className="quick-meta">
            Added {fmtDate(c.created_at)} · Updated {fmtDate(c.updated_at)}
          </span>
          <DueDate date={c.next_follow_up} />
          <span className="quick-actions">
            {tel && (
              <>
                <a className="btn small" href={`tel:+${tel}`} data-testid="call">
                  Call
                </a>
                <a className="btn small" href={`https://wa.me/${tel}`} target="_blank" rel="noopener noreferrer" data-testid="whatsapp">
                  WhatsApp
                </a>
              </>
            )}
            {c.email && (
              <a className="btn small" href={`mailto:${c.email}`} data-testid="mail">
                Email
              </a>
            )}
          </span>
        </div>
      )}
      <ErrorBox msg={err} onClose={() => setErr(null)} />
      <form className="card form" onSubmit={save} noValidate data-testid="candidate-form">
        <div className="grid2">
          <Field label="Full name *" error={errors.full_name}>
            <input {...text('full_name')} autoComplete="off" required data-testid="c-full_name" />
          </Field>
          <Field label="Stage">
            <StageSelect value={form.stage} onChange={(v) => set('stage', v)} testid="c-stage" />
          </Field>
          <Field label="Phone" error={errors.phone}>
            <input {...text('phone')} type="tel" inputMode="tel" autoComplete="off" data-testid="c-phone" />
          </Field>
          <Field label="Email" error={errors.email}>
            <input {...text('email')} type="email" inputMode="email" autoComplete="off" data-testid="c-email" />
          </Field>
          <Field label="Location">
            <input {...text('location')} data-testid="c-location" />
          </Field>
          <Field label="Source" hint="e.g. Naukri, LinkedIn, referral">
            <input {...text('source')} data-testid="c-source" />
          </Field>
          <Field label="Current role">
            <input {...text('job_title')} data-testid="c-job_title" />
          </Field>
          <Field label="Current company">
            <input {...text('current_company')} data-testid="c-current_company" />
          </Field>
          <Field label="Total experience (years)" error={errors.total_exp_years}>
            <input {...text('total_exp_years')} type="number" inputMode="decimal" min={0} max={60} step="0.5" data-testid="c-total_exp_years" />
          </Field>
          <Field label="Notice period (days)" error={errors.notice_days}>
            <input {...text('notice_days')} type="number" inputMode="numeric" min={0} max={365} data-testid="c-notice_days" />
          </Field>
          <Field label="Current CTC (LPA)" error={errors.current_ctc_lpa}>
            <input {...text('current_ctc_lpa')} type="number" inputMode="decimal" min={0} step="0.1" data-testid="c-current_ctc_lpa" />
          </Field>
          <Field label="Expected CTC (LPA)" error={errors.expected_ctc_lpa}>
            <input {...text('expected_ctc_lpa')} type="number" inputMode="decimal" min={0} step="0.1" data-testid="c-expected_ctc_lpa" />
          </Field>
          <Field label="Next follow-up" error={errors.next_follow_up}>
            <span className="row">
              <input {...text('next_follow_up')} type="date" data-testid="c-next_follow_up" />
              {form.next_follow_up && (
                <button type="button" className="btn small ghost" onClick={() => set('next_follow_up', '')} data-testid="clear-follow-up">
                  Clear
                </button>
              )}
            </span>
          </Field>
        </div>
        <Field label="Skills" wide>
          <SkillTags value={form.skills} all={allSkills.data ?? []} onChange={(v) => set('skills', v)} />
        </Field>
        <Field label="Notes" wide>
          <textarea {...text('notes')} rows={5} data-testid="c-notes" />
        </Field>
        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={busy} data-testid="save-candidate">
            {busy ? 'Saving…' : id ? 'Save changes' : 'Create candidate'}
          </button>
          {id && dirty && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => c && (setForm(toForm(c)), setDirty(false), setErrors({}))} data-testid="discard">
              Discard changes
            </button>
          )}
          {id && (
            <button type="button" className="btn danger" disabled={busy} onClick={remove} data-testid="delete-candidate">
              Delete
            </button>
          )}
        </div>
      </form>
      {c && (
        <>
          <Resume cand={c} onChange={(x) => cand.setData(x)} onError={setErr} showToast={showToast} />
          <JobLinks candidateId={c.id} onError={setErr} showToast={showToast} />
        </>
      )}
      <Toast msg={toast} />
    </>
  );
}

// ---------------------------------------------------------------- skills tag input
export function SkillTags({ value, all, onChange }: { value: string[]; all: string[]; onChange: (v: string[]) => void }) {
  const [typed, setTyped] = useState('');
  const sugg = suggestSkills(all, typed, value);
  const add = (raw: string) => {
    const next = cleanSkills([...value, ...splitSkills(raw)]);
    onChange(next);
    setTyped('');
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (typed.trim()) add(typed);
    } else if (e.key === 'Backspace' && !typed && value.length) {
      onChange(value.slice(0, -1));
    }
  };
  return (
    <div className="tags-input" data-testid="skills">
      <div className="tags">
        {value.map((s) => (
          <span key={s} className="tag" data-testid="skill-tag">
            {s}
            <button type="button" className="tag-x" aria-label={`Remove ${s}`} onClick={() => onChange(value.filter((x) => x !== s))}>
              ✕
            </button>
          </span>
        ))}
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={key}
          onBlur={() => typed.trim() && add(typed)}
          placeholder={value.length ? 'Add skill…' : 'Type a skill and press Enter'}
          aria-label="Add skill"
          data-testid="skill-input"
        />
      </div>
      {sugg.length > 0 && (
        <div className="sugg" data-testid="skill-suggestions">
          {sugg.map((s) => (
            <button
              type="button"
              key={s}
              className="tag sugg-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(s)}
              data-testid="skill-suggestion"
            >
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- resume
function Resume({ cand, onChange, onError, showToast }: {
  cand: Candidate;
  onChange: (c: Candidate) => void;
  onError: (m: string | null) => void;
  showToast: (m: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const pick = async (file: File | undefined) => {
    if (input.current) input.current.value = '';
    setFileErr(null);
    if (!file) return;
    const bad = checkResume(file);
    if (bad) {
      setFileErr(bad);
      return;
    }
    if (cand.resume_path && !window.confirm('Replace the current resume?')) return;
    setBusy('Uploading…');
    try {
      onChange(await api.uploadResume(cand.id, file));
      showToast('Resume uploaded');
    } catch (e) {
      onError(errText(e, 'Upload failed.'));
    } finally {
      setBusy(null);
    }
  };

  const open = async () => {
    // Open the tab first (in the click) so phones don't block it, then point it at the signed URL.
    const w = window.open('', '_blank');
    setBusy('Opening…');
    try {
      const url = await api.resumeUrl(cand.id);
      if (w) {
        w.opener = null;
        w.location.href = url;
      } else window.location.href = url;
    } catch (e) {
      w?.close();
      onError(errText(e, 'Could not open the resume.'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm('Remove this resume? This cannot be undone.')) return;
    setBusy('Removing…');
    try {
      onChange(await api.removeResume(cand.id));
      showToast('Resume removed');
    } catch (e) {
      onError(errText(e, 'Could not remove the resume.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card" data-testid="resume">
      <h2>Resume</h2>
      {cand.resume_path ? (
        <div className="row wrap">
          <span className="file-name" data-testid="resume-name">
            📄 {cand.resume_name || 'Resume'}
          </span>
          <button type="button" className="btn small" onClick={open} disabled={!!busy} data-testid="resume-open">
            Open
          </button>
          <button type="button" className="btn small" onClick={() => input.current?.click()} disabled={!!busy} data-testid="resume-replace">
            Replace
          </button>
          <button type="button" className="btn small danger" onClick={remove} disabled={!!busy} data-testid="resume-remove">
            Remove
          </button>
        </div>
      ) : (
        <button type="button" className="btn" onClick={() => input.current?.click()} disabled={!!busy} data-testid="resume-upload">
          Upload resume
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        hidden
        onChange={(e) => void pick(e.target.files?.[0])}
        data-testid="resume-file"
      />
      <p className="field-hint">PDF, DOC or DOCX, up to 5 MB.</p>
      {fileErr && (
        <p className="field-error" role="alert" data-testid="resume-error">
          {fileErr}
        </p>
      )}
      {busy && <p className="muted">{busy}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- job links
function JobLinks({ candidateId, onError, showToast }: { candidateId: string; onError: (m: string | null) => void; showToast: (m: string) => void }) {
  const links = useLoad(() => api.linksForCandidate(candidateId), [candidateId]);
  const jobs = useLoad(() => api.listJobs(), []);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const linked = new Set((links.data ?? []).map((l) => l.job_id));
  const free: Job[] = (jobs.data ?? []).filter((j) => !linked.has(j.id) && j.status !== 'closed');

  const add = async () => {
    if (!pick) return;
    setBusy(true);
    try {
      await api.linkCandidate(candidateId, pick);
      setPick('');
      links.reload();
      showToast('Linked to job');
    } catch (e) {
      onError(errText(e, 'Could not link the job.'));
    } finally {
      setBusy(false);
    }
  };
  const stage = async (l: CandidateJobWithJob, s: Stage) => {
    const before = l.stage;
    links.setData((cur) => cur && cur.map((x) => (x.id === l.id ? { ...x, stage: s } : x)));
    try {
      await api.setLinkStage(l.id, s);
      showToast(`${l.job.title}: ${STAGE_LABEL[s]}`);
    } catch (e) {
      links.setData((cur) => cur && cur.map((x) => (x.id === l.id ? { ...x, stage: before } : x)));
      onError(errText(e, 'Could not change the stage.'));
    }
  };
  const unlink = async (l: CandidateJobWithJob) => {
    if (!window.confirm(`Remove the link to "${l.job.title}"?`)) return;
    try {
      await api.unlink(l.id);
      links.setData((cur) => cur && cur.filter((x) => x.id !== l.id));
    } catch (e) {
      onError(errText(e, 'Could not remove the link.'));
    }
  };

  return (
    <section className="card" data-testid="job-links">
      <h2>Jobs</h2>
      {links.loading && !links.data ? (
        <Spinner />
      ) : (links.data ?? []).length === 0 ? (
        <p className="muted">Not linked to any job yet.</p>
      ) : (
        <ul className="links">
          {(links.data ?? []).map((l) => (
            <li key={l.id} className="link-row" data-testid="job-link" data-id={l.id}>
              <Link to={`/jobs/${encodeURIComponent(l.job_id)}`}>
                {l.job.title} — {l.job.client_name}
              </Link>
              <StageSelect value={l.stage} onChange={(s) => void stage(l, s)} label={`Stage for ${l.job.title}`} testid="link-stage" />
              <button type="button" className="btn small ghost" onClick={() => void unlink(l)} data-testid="unlink">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row wrap add-link">
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Job to link" data-testid="link-job-select">
          <option value="">{free.length ? 'Link to a job…' : 'No other open jobs'}</option>
          {free.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title} — {j.client_name}
            </option>
          ))}
        </select>
        <button type="button" className="btn" disabled={!pick || busy} onClick={add} data-testid="link-job">
          Link
        </button>
      </div>
      <ErrorBox msg={links.error} onRetry={links.reload} />
    </section>
  );
}
