// Pipeline kanban: one column per stage. Desktop: drag a card to another column. Phone: a stage select on each card.
import { useState, type DragEvent } from 'react';
import { api } from '../components/apiClient';
import { STAGES, STAGE_LABEL, type Candidate, type Stage } from '../lib/types';
import { Link } from '../components/router';
import { DueDate, ErrorBox, PageHead, Spinner, StageSelect, Toast, errText, useLoad, useToast } from '../components/ui';

export function byStage(list: Candidate[]): Record<Stage, Candidate[]> {
  const out = Object.fromEntries(STAGES.map((s) => [s, [] as Candidate[]])) as Record<Stage, Candidate[]>;
  for (const c of list) (out[c.stage] ?? out.new).push(c);
  return out;
}

export function Pipeline() {
  const list = useLoad(() => api.listCandidates({ sort: 'updated' }), []);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const [hideClosed, setHideClosed] = useState(false);
  const [toast, showToast] = useToast();

  const move = async (id: string, stage: Stage) => {
    const c = (list.data ?? []).find((x) => x.id === id);
    if (!c || c.stage === stage) return;
    const before = c.stage;
    list.setData((cur) => cur && cur.map((x) => (x.id === id ? { ...x, stage } : x)));
    try {
      await api.updateCandidate(id, { stage });
      showToast(`${c.full_name} → ${STAGE_LABEL[stage]}`);
    } catch (e) {
      list.setData((cur) => cur && cur.map((x) => (x.id === id ? { ...x, stage: before } : x)));
      setErr(errText(e, 'Could not move the candidate.'));
    }
  };

  const drop = (stage: Stage) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    document.documentElement.classList.remove('dragging-any');
    const id = e.dataTransfer.getData('text/x-candidate');
    if (id) void move(id, stage);
  };

  if (list.loading && !list.data) return <Spinner />;
  const cols = byStage(list.data ?? []);
  const shown = hideClosed ? STAGES.filter((s) => s !== 'joined' && s !== 'rejected') : STAGES;

  return (
    <>
      <PageHead title="Pipeline">
        <label className="check">
          <input type="checkbox" checked={hideClosed} onChange={(e) => setHideClosed(e.target.checked)} data-testid="hide-closed" /> Hide joined / rejected
        </label>
      </PageHead>
      <ErrorBox msg={err ?? list.error} onClose={() => setErr(null)} onRetry={list.error ? list.reload : undefined} />
      <div className="board" data-testid="board">
        {shown.map((s) => (
          <section
            key={s}
            className={`col st-${s}` + (over === s ? ' over' : '')}
            data-testid="column"
            data-stage={s}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (over !== s) setOver(s);
            }}
            onDragLeave={() => setOver((o) => (o === s ? null : o))}
            onDrop={drop(s)}
          >
            <h2 className="col-head">
              {STAGE_LABEL[s]} <span className="muted">{cols[s].length}</span>
            </h2>
            <ul className="col-list">
              {cols[s].map((c) => (
                <li
                  key={c.id}
                  className="kcard"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/x-candidate', c.id);
                    e.dataTransfer.effectAllowed = 'move';
                    const el = e.currentTarget;
                    // After the browser takes its drag image: lift the card in 3D and flatten pointer tilt.
                    requestAnimationFrame(() => el.classList.add('dragging'));
                    document.documentElement.classList.add('dragging-any');
                  }}
                  onDragEnd={(e) => {
                    e.currentTarget.classList.remove('dragging');
                    document.documentElement.classList.remove('dragging-any');
                  }}
                  data-testid="kcard"
                  data-id={c.id}
                >
                  <Link to={`/candidates/${encodeURIComponent(c.id)}`} className="kname">
                    {c.full_name}
                  </Link>
                  <span className="muted small">{[c.job_title, c.total_exp_years !== null ? `${c.total_exp_years} yrs` : null].filter(Boolean).join(' · ')}</span>
                  <DueDate date={c.next_follow_up} />
                  <span className="kmove">
                    <StageSelect value={c.stage} onChange={(st) => void move(c.id, st)} label={`Move ${c.full_name}`} testid="kcard-stage" />
                  </span>
                </li>
              ))}
              {cols[s].length === 0 && <li className="col-empty muted">Drop here</li>}
            </ul>
          </section>
        ))}
      </div>
      <Toast msg={toast} />
    </>
  );
}
