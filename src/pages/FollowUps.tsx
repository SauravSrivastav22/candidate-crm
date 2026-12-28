// Follow-ups: overdue / today / upcoming. Mark done (clears the date) or push it by a day / a week.
import { useState } from 'react';
import { api } from '../components/apiClient';
import type { Candidate } from '../lib/types';
import { Link } from '../components/router';
import { DueDate, Empty, ErrorBox, PageHead, Spinner, StageBadge, Toast, errText, useLoad, useToast } from '../components/ui';
import { dueState, phoneDigits, todayStr } from '../components/util';

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return todayStr(t);
}

export function groupFollowUps(list: Candidate[], today: string) {
  // Joined / rejected candidates never nag (same rule as the dashboard).
  const withDate = list.filter((c) => c.next_follow_up && c.stage !== 'joined' && c.stage !== 'rejected').sort((a, b) => a.next_follow_up!.localeCompare(b.next_follow_up!));
  return {
    overdue: withDate.filter((c) => dueState(c.next_follow_up, today) === 'overdue'),
    today: withDate.filter((c) => dueState(c.next_follow_up, today) === 'today'),
    later: withDate.filter((c) => dueState(c.next_follow_up, today) === 'later'),
  };
}

export function FollowUps() {
  const today = todayStr();
  const list = useLoad(() => api.listCandidates({ sort: 'follow_up' }), []);
  const [err, setErr] = useState<string | null>(null);
  const [toast, showToast] = useToast();

  const setDate = async (c: Candidate, date: string | null, msg: string) => {
    const before = c.next_follow_up;
    list.setData((cur) => cur && cur.map((x) => (x.id === c.id ? { ...x, next_follow_up: date } : x)));
    try {
      await api.updateCandidate(c.id, { next_follow_up: date });
      showToast(msg);
    } catch (e) {
      list.setData((cur) => cur && cur.map((x) => (x.id === c.id ? { ...x, next_follow_up: before } : x)));
      setErr(errText(e, 'Could not update the follow-up.'));
    }
  };

  if (list.loading && !list.data) return <Spinner />;
  const g = groupFollowUps(list.data ?? [], today);
  const section = (title: string, rows: Candidate[], kind: string) => (
    <section className={`card fu-${kind}`} data-testid={`fu-${kind}`}>
      <h2>
        {title} <span className="muted">({rows.length})</span>
      </h2>
      {rows.length === 0 ? (
        <p className="muted">None.</p>
      ) : (
        <ul className="mini-list">
          {rows.map((c) => {
            const tel = phoneDigits(c.phone);
            return (
              <li key={c.id} className={`due-row due-${dueState(c.next_follow_up, today)}`} data-testid="fu-row" data-id={c.id}>
                <Link to={`/candidates/${encodeURIComponent(c.id)}`}>{c.full_name}</Link>
                <DueDate date={c.next_follow_up} today={today} />
                <StageBadge stage={c.stage} />
                <span className="fu-actions">
                  {tel && (
                    <a className="btn small" href={`tel:+${tel}`}>
                      Call
                    </a>
                  )}
                  <button type="button" className="btn small" onClick={() => void setDate(c, addDays(today, 1), 'Moved to tomorrow')} data-testid="fu-tomorrow">
                    Tomorrow
                  </button>
                  <button type="button" className="btn small" onClick={() => void setDate(c, addDays(today, 7), 'Moved by a week')} data-testid="fu-week">
                    +1 week
                  </button>
                  <button type="button" className="btn small primary" onClick={() => void setDate(c, null, 'Marked done')} data-testid="fu-done">
                    Done
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const none = !g.overdue.length && !g.today.length && !g.later.length;
  return (
    <>
      <PageHead title="Follow-ups" />
      <ErrorBox msg={err ?? list.error} onClose={() => setErr(null)} onRetry={list.error ? list.reload : undefined} />
      {none ? (
        <Empty>No follow-ups scheduled. Set a “Next follow-up” date on a candidate (joined and rejected candidates are not shown).</Empty>
      ) : (
        <>
          {section('Overdue', g.overdue, 'overdue')}
          {section('Today', g.today, 'today')}
          {section('Upcoming', g.later, 'later')}
        </>
      )}
      <Toast msg={toast} />
    </>
  );
}
