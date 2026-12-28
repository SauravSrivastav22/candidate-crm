// Candidates list + filters (kept in the URL so Back works), inline stage change, CSV export.
// One markup: rows on wide screens, cards under 640 px (CSS).
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../components/apiClient';
import { STAGES, STAGE_LABEL, type Candidate, type CandidateFilter, type Job, type Stage } from '../lib/types';
import { Link, navigate } from '../components/router';
import { DueDate, Empty, ErrorBox, PageHead, Spinner, StageSelect, Toast, downloadText, errText, useLoad, useToast } from '../components/ui';
import { csvFilename, filterIsEmpty, filterToQuery } from '../components/util';

export function Candidates({ filter }: { filter: CandidateFilter }) {
  const key = filterToQuery(filter);
  const list = useLoad(() => api.listCandidates(filter), [key]);
  const jobs = useLoad(() => api.listJobs(), []);
  const skills = useLoad(() => api.allSkills(), []);
  const [err, setErr] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState(!filterIsEmpty(filter));

  const setStage = async (c: Candidate, stage: Stage) => {
    const before = c.stage;
    list.setData((cur) => cur && cur.map((x) => (x.id === c.id ? { ...x, stage } : x)));
    try {
      await api.updateCandidate(c.id, { stage });
      showToast(`${c.full_name}: ${STAGE_LABEL[stage]}`);
    } catch (e) {
      list.setData((cur) => cur && cur.map((x) => (x.id === c.id ? { ...x, stage: before } : x)));
      setErr(errText(e, 'Could not change the stage.'));
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setErr(null);
    try {
      const text = await api.exportCsv(filter);
      downloadText(text, csvFilename());
    } catch (e) {
      setErr(errText(e, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };

  const rows = list.data ?? [];
  return (
    <>
      <PageHead title="Candidates">
        <Link to="/candidates/new" className="btn primary" data-testid="add-candidate">
          + Add
        </Link>
        <button type="button" className="btn" onClick={exportCsv} disabled={exporting} data-testid="export-csv">
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
        <Link to="/import" className="btn" data-testid="import-link">
          Import
        </Link>
      </PageHead>
      <Filters filter={filter} jobs={jobs.data ?? []} skills={skills.data ?? []} open={open} setOpen={setOpen} />
      <ErrorBox msg={err} onClose={() => setErr(null)} />
      <ErrorBox msg={list.error} onRetry={list.reload} />
      {list.loading && !list.data ? (
        <Spinner />
      ) : rows.length === 0 && !list.error ? (
        <Empty>
          {filterIsEmpty(filter) ? (
            <>
              No candidates yet. <Link to="/candidates/new">Add the first one</Link> or <Link to="/import">import a CSV</Link>.
            </>
          ) : (
            <>
              No candidates match these filters. <Link to="/candidates">Clear filters</Link>
            </>
          )}
        </Empty>
      ) : (
        <>
          <p className="muted count" data-testid="result-count">
            {rows.length} candidate{rows.length === 1 ? '' : 's'}
          </p>
          <ul className="clist" data-testid="candidate-list">
            <li className="crow chead" aria-hidden="true">
              <span>Name</span>
              <span>Role / company</span>
              <span>Exp</span>
              <span>Location</span>
              <span>Stage</span>
            </li>
            {rows.map((c) => (
              <li key={c.id} className="crow" data-testid="candidate-row" data-id={c.id}>
                <span className="c-name">
                  <Link to={`/candidates/${encodeURIComponent(c.id)}`} data-testid="candidate-open">
                    {c.full_name}
                  </Link>
                  <DueDate date={c.next_follow_up} />
                </span>
                <span className="c-role">{[c.job_title, c.current_company].filter(Boolean).join(' · ') || '—'}</span>
                <span className="c-exp">{c.total_exp_years !== null ? `${c.total_exp_years} yrs` : '—'}</span>
                <span className="c-loc">{c.location || '—'}</span>
                <span className="c-stage">
                  <StageSelect value={c.stage} onChange={(s) => void setStage(c, s)} label={`Stage for ${c.full_name}`} />
                </span>
                {c.skills.length > 0 && (
                  <span className="c-skills">
                    {c.skills.slice(0, 6).map((s) => (
                      <span key={s} className="tag">
                        {s}
                      </span>
                    ))}
                    {c.skills.length > 6 && <span className="tag more">+{c.skills.length - 6}</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <Toast msg={toast} />
    </>
  );
}

function Filters({ filter, jobs, skills, open, setOpen }: {
  filter: CandidateFilter;
  jobs: Job[];
  skills: string[];
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const [f, setF] = useState(() => toForm(filter));
  const key = filterToQuery(filter);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setF(toForm(filter)), [key]);

  // Typing in the search box applies after a short pause.
  useEffect(() => {
    if (f.q === (filter.q ?? '')) return;
    const t = window.setTimeout(() => apply({ ...f }), 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.q]);

  const apply = (v: FormState) => {
    const next: CandidateFilter = {
      q: v.q.trim() || undefined,
      skill: v.skill.trim() || undefined,
      minExp: v.minExp.trim() ? Number(v.minExp) : undefined,
      maxExp: v.maxExp.trim() ? Number(v.maxExp) : undefined,
      stage: (v.stage || undefined) as Stage | undefined,
      location: v.location.trim() || undefined,
      jobId: v.jobId || undefined,
      sort: (v.sort || undefined) as CandidateFilter['sort'],
    };
    navigate('/candidates' + filterToQuery(next), true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    apply(f);
  };
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setF((cur) => ({ ...cur, [k]: e.target.value }));
  const setNow = (k: keyof FormState) => (e: { target: { value: string } }) => {
    const v = { ...f, [k]: e.target.value };
    setF(v);
    apply(v);
  };
  const active = !filterIsEmpty(filter);

  return (
    <form className="filters card" onSubmit={submit} data-testid="filters">
      <div className="filter-top">
        <input type="search" placeholder="Search name, phone, email, company…" value={f.q} onChange={set('q')} aria-label="Search" data-testid="f-q" />
        <button type="button" className={'btn' + (active ? ' on' : '')} onClick={() => setOpen(!open)} aria-expanded={open} data-testid="toggle-filters">
          Filters{active ? ' •' : ''}
        </button>
      </div>
      {open && (
        <div className="filter-grid">
          <label className="field">
            <span className="field-label">Skill</span>
            <input list="skill-options" value={f.skill} onChange={set('skill')} onBlur={() => apply(f)} data-testid="f-skill" />
            <datalist id="skill-options">
              {skills.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span className="field-label">Exp. min (yrs)</span>
            <input type="number" inputMode="decimal" min={0} max={60} value={f.minExp} onChange={set('minExp')} onBlur={() => apply(f)} data-testid="f-minExp" />
          </label>
          <label className="field">
            <span className="field-label">Exp. max (yrs)</span>
            <input type="number" inputMode="decimal" min={0} max={60} value={f.maxExp} onChange={set('maxExp')} onBlur={() => apply(f)} data-testid="f-maxExp" />
          </label>
          <label className="field">
            <span className="field-label">Stage</span>
            <select value={f.stage} onChange={setNow('stage')} data-testid="f-stage">
              <option value="">Any</option>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Location</span>
            <input value={f.location} onChange={set('location')} onBlur={() => apply(f)} data-testid="f-location" />
          </label>
          <label className="field">
            <span className="field-label">Job</span>
            <select value={f.jobId} onChange={setNow('jobId')} data-testid="f-job">
              <option value="">Any</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title} — {j.client_name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Sort by</span>
            <select value={f.sort} onChange={setNow('sort')} data-testid="f-sort">
              <option value="">Last updated</option>
              <option value="created">Newest</option>
              <option value="name">Name</option>
              <option value="follow_up">Follow-up date</option>
            </select>
          </label>
          <div className="filter-buttons">
            <button type="submit" className="btn primary" data-testid="apply-filters">
              Apply
            </button>
            <button type="button" className="btn ghost" onClick={() => navigate('/candidates', true)} data-testid="clear-filters">
              Clear
            </button>
          </div>
        </div>
      )}
    </form>
  );
}

type FormState = { q: string; skill: string; minExp: string; maxExp: string; stage: string; location: string; jobId: string; sort: string };
const toForm = (f: CandidateFilter): FormState => ({
  q: f.q ?? '',
  skill: f.skill ?? '',
  minExp: f.minExp !== undefined ? String(f.minExp) : '',
  maxExp: f.maxExp !== undefined ? String(f.maxExp) : '',
  stage: f.stage ?? '',
  location: f.location ?? '',
  jobId: f.jobId ?? '',
  sort: f.sort && f.sort !== 'updated' ? f.sort : '',
});
