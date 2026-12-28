// Small shared UI pieces. All text renders as React text (never HTML).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ConfigError } from '../lib/config';
import { ApiError, STAGES, STAGE_LABEL, type Stage } from '../lib/types';
import { dueState, fmtDate, todayStr } from './util';

/** Fired when an api call says the session ended; App re-checks api.session() and goes to #/login if it is gone. */
export const SESSION_CHECK_EVENT = 'crm:session-check';
export const isSessionEnded = (e: unknown) => e instanceof ApiError && /^Your session has ended/.test(e.message);

/** A message that is safe to show: ApiError / ConfigError text, else a generic line (no raw error details). */
export function errText(e: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (isSessionEnded(e) && typeof window !== 'undefined') window.dispatchEvent(new Event(SESSION_CHECK_EVENT));
  if ((e instanceof ApiError || e instanceof ConfigError) && e.message) return e.message;
  return fallback;
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading" role="status" data-testid="loading">
      <span className="spin" aria-hidden="true" /> {label}
    </div>
  );
}

export function ErrorBox({ msg, onClose, onRetry }: { msg: string | null; onClose?: () => void; onRetry?: () => void }) {
  if (!msg) return null;
  return (
    <div className="alert err" role="alert" data-testid="error">
      <span>{msg}</span>
      <span className="alert-actions">
        {onRetry && (
          <button type="button" className="btn small" onClick={onRetry}>
            Retry
          </button>
        )}
        {onClose && (
          <button type="button" className="btn small ghost" onClick={onClose} aria-label="Dismiss">
            ✕
          </button>
        )}
      </span>
    </div>
  );
}

export function Toast({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <div className="toast" role="status" data-testid="toast">
      {msg}
    </div>
  );
}

/** A toast that clears itself after 2.5 s. */
export function useToast(): [string | null, (m: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  const t = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(t.current), []);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setMsg(null), 2500);
  }, []);
  return [msg, show];
}

export function StageBadge({ stage }: { stage: Stage }) {
  return (
    <span className={`badge st-${stage}`} data-testid="stage-badge" data-stage={stage}>
      {STAGE_LABEL[stage]}
    </span>
  );
}

export function StageSelect({ value, onChange, disabled, label = 'Stage', testid = 'stage-select' }: {
  value: Stage;
  onChange: (s: Stage) => void;
  disabled?: boolean;
  label?: string;
  testid?: string;
}) {
  return (
    <select
      className={`stage-select st-${value}`}
      value={value}
      disabled={disabled}
      aria-label={label}
      data-testid={testid}
      onChange={(e) => onChange(e.target.value as Stage)}
    >
      {STAGES.map((s) => (
        <option key={s} value={s}>
          {STAGE_LABEL[s]}
        </option>
      ))}
    </select>
  );
}

export function DueDate({ date, today = todayStr() }: { date: string | null; today?: string }) {
  const st = dueState(date, today);
  if (st === 'none') return null;
  const text = st === 'today' ? 'Today' : fmtDate(date);
  return (
    <span className={`due due-${st}`} data-testid="due" data-due={st}>
      {st === 'overdue' ? 'Overdue · ' : 'Follow up: '}
      {text}
    </span>
  );
}

export function Field({ label, hint, error, children, wide }: { label: string; hint?: string; error?: string | null; children: ReactNode; wide?: boolean }) {
  return (
    <label className={'field' + (wide ? ' wide' : '')}>
      <span className="field-label">{label}</span>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty" data-testid="empty">
      {children}
    </div>
  );
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

/** Ask before deleting. Returns true when confirmed. */
export function confirmDelete(what: string): boolean {
  return window.confirm(`Delete ${what}? This cannot be undone.`);
}

/** Save text as a file download (CSV export). */
export function downloadText(text: string, filename: string, type = 'text/csv;charset=utf-8') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Load-once helper with loading/error/reload. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  setData: (d: T | ((cur: T | null) => T | null)) => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    fn().then(
      (d) => {
        if (live) {
          setData(d);
          setLoading(false);
        }
      },
      (e) => {
        if (live) {
          setError(errText(e));
          setLoading(false);
        }
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, loading, error, reload: () => setN((x) => x + 1), setData: setData as never };
}
