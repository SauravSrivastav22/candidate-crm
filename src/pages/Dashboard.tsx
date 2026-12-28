// Dashboard: counts per stage, follow-ups due (overdue in red), recent candidates, open jobs.
import { api } from '../components/apiClient';
import { STAGES, STAGE_LABEL } from '../lib/types';
import { Link } from '../components/router';
import { DueDate, Empty, ErrorBox, PageHead, Spinner, StageBadge, useLoad } from '../components/ui';
import { dueState, fmtDate, todayStr } from '../components/util';

export function Dashboard() {
  const today = todayStr();
  const d = useLoad(() => api.dashboard(today), [today]);
  if (d.loading && !d.data) return <Spinner />;
  if (d.error) return <ErrorBox msg={d.error} onRetry={d.reload} />;
  const data = d.data!;
  const overdue = data.followUps.filter((c) => dueState(c.next_follow_up, today) === 'overdue').length;

  return (
    <>
      <PageHead title="Dashboard">
        <Link to="/candidates/new" className="btn primary" data-testid="dash-add">
          + Add candidate
        </Link>
      </PageHead>
      <div className="stats" data-testid="stage-counts">
        <Link to="/candidates" className="stat total" data-testid="stat-total">
          <b>{data.total}</b>
          <span>Total</span>
        </Link>
        {STAGES.map((s) => (
          <Link key={s} to={`/candidates?stage=${s}`} className={`stat st-${s}`} data-testid="stat" data-stage={s}>
            <b>{data.stageCounts[s] ?? 0}</b>
            <span>{STAGE_LABEL[s]}</span>
          </Link>
        ))}
        <Link to="/jobs" className="stat jobs" data-testid="stat-open-jobs">
          <b>{data.openJobs}</b>
          <span>Open jobs</span>
        </Link>
      </div>
      <div className="grid2 dash">
        <section className="card" data-testid="dash-followups">
          <h2>
            Follow-ups due{' '}
            {overdue > 0 && (
              <span className="badge overdue" data-testid="overdue-count">
                {overdue} overdue
              </span>
            )}
          </h2>
          {data.followUps.length === 0 ? (
            <Empty>Nothing due today. 🎉</Empty>
          ) : (
            <ul className="mini-list">
              {data.followUps.map((c) => (
                <li key={c.id} className={`due-row due-${dueState(c.next_follow_up, today)}`} data-testid="dash-followup" data-due={dueState(c.next_follow_up, today)}>
                  <Link to={`/candidates/${encodeURIComponent(c.id)}`}>{c.full_name}</Link>
                  <DueDate date={c.next_follow_up} today={today} />
                  <StageBadge stage={c.stage} />
                </li>
              ))}
            </ul>
          )}
          <Link to="/followups" className="more-link">
            All follow-ups →
          </Link>
        </section>
        <section className="card" data-testid="dash-recent">
          <h2>Recently added</h2>
          {data.recent.length === 0 ? (
            <Empty>
              No candidates yet. <Link to="/candidates/new">Add one</Link>
            </Empty>
          ) : (
            <ul className="mini-list">
              {data.recent.map((c) => (
                <li key={c.id} data-testid="dash-recent-row">
                  <Link to={`/candidates/${encodeURIComponent(c.id)}`}>{c.full_name}</Link>
                  <span className="muted small">{fmtDate(c.created_at)}</span>
                  <StageBadge stage={c.stage} />
                </li>
              ))}
            </ul>
          )}
          <Link to="/candidates?sort=created" className="more-link">
            All candidates →
          </Link>
        </section>
      </div>
    </>
  );
}
