// Jobs list (open first). Status filter is local.
import { useState } from 'react';
import { api } from '../components/apiClient';
import { JOB_STATUSES, JOB_STATUS_LABEL, type Job, type JobStatus } from '../lib/types';
import { Link } from '../components/router';
import { Empty, ErrorBox, PageHead, Spinner, useLoad } from '../components/ui';

const ORDER: Record<JobStatus, number> = { open: 0, on_hold: 1, closed: 2 };
export const sortJobs = (jobs: Job[]) =>
  [...jobs].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.updated_at.localeCompare(a.updated_at));

export function Jobs() {
  const jobs = useLoad(() => api.listJobs(), []);
  const [status, setStatus] = useState<JobStatus | ''>('');
  if (jobs.loading && !jobs.data) return <Spinner />;
  const all = sortJobs(jobs.data ?? []);
  const rows = status ? all.filter((j) => j.status === status) : all;
  return (
    <>
      <PageHead title="Jobs">
        <Link to="/jobs/new" className="btn primary" data-testid="add-job">
          + Add job
        </Link>
      </PageHead>
      <ErrorBox msg={jobs.error} onRetry={jobs.reload} />
      <div className="chips" role="group" aria-label="Job status">
        <button type="button" className={'chip' + (status === '' ? ' on' : '')} onClick={() => setStatus('')} data-testid="jobs-all">
          All ({all.length})
        </button>
        {JOB_STATUSES.map((s) => (
          <button key={s} type="button" className={'chip' + (status === s ? ' on' : '')} onClick={() => setStatus(s)} data-testid="jobs-status" data-status={s}>
            {JOB_STATUS_LABEL[s]} ({all.filter((j) => j.status === s).length})
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <Empty>
          {all.length === 0 ? (
            <>
              No jobs yet. <Link to="/jobs/new">Add the first job</Link>
            </>
          ) : (
            'No jobs with this status.'
          )}
        </Empty>
      ) : (
        <ul className="cards" data-testid="job-list">
          {rows.map((j) => (
            <li key={j.id} className="card job-card" data-testid="job-row" data-id={j.id}>
              <Link to={`/jobs/${encodeURIComponent(j.id)}`} className="job-title">
                {j.title}
              </Link>
              <span className={`badge js-${j.status}`}>{JOB_STATUS_LABEL[j.status]}</span>
              <div className="muted">
                {j.client_name}
                {j.location ? ` · ${j.location}` : ''} · {j.openings} opening{j.openings === 1 ? '' : 's'}
              </div>
              <Link to={`/candidates?jobId=${encodeURIComponent(j.id)}`} className="more-link">
                Linked candidates →
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
