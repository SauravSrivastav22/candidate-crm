// CSV import: paste or pick a file -> api.importCsv -> created / skipped rows.
import { useRef, useState } from 'react';
import { api } from '../components/apiClient';
import { COLUMNS } from '../lib/csv';
import type { ImportResult } from '../lib/types';
import { Link } from '../components/router';
import { ErrorBox, PageHead, errText } from '../components/ui';

export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
const HINT = COLUMNS.filter((c) => c.key !== 'created_at' && c.key !== 'updated_at').map((c) => c.header).join(', ');

export function ImportCsv() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<ImportResult | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const pick = async (f: File | undefined) => {
    if (file.current) file.current.value = '';
    setErr(null);
    if (!f) return;
    if (!/\.(csv|txt)$/i.test(f.name)) return setErr('Pick a .csv file.');
    if (f.size > IMPORT_MAX_BYTES) return setErr('That file is over 2 MB. Split it into smaller files.');
    setText(await f.text());
    setRes(null);
  };

  const run = async () => {
    if (!text.trim()) return setErr('Paste CSV text or pick a file first.');
    setBusy(true);
    setErr(null);
    setRes(null);
    try {
      setRes(await api.importCsv(text));
    } catch (e) {
      setErr(errText(e, 'Import failed.'));
    } finally {
      setBusy(false);
    }
  };

  const lines = text ? text.split(/\r?\n/).filter((l) => l.trim()).length : 0;
  return (
    <>
      <PageHead title="Import candidates">
        <Link to="/candidates" className="btn ghost">
          ← Candidates
        </Link>
      </PageHead>
      <section className="card">
        <p>
          The first row must be the column names, e.g. <code>{HINT}</code>. Only <b>Name</b> is required; other columns are optional and
          can be in any order. Separate skills with <code>;</code>. Tip: Export CSV gives you the exact format.
        </p>
        <div className="row wrap">
          <button type="button" className="btn" onClick={() => file.current?.click()} disabled={busy} data-testid="import-pick">
            Choose CSV file
          </button>
          <input ref={file} type="file" accept=".csv,text/csv,.txt" hidden onChange={(e) => void pick(e.target.files?.[0])} data-testid="import-file" />
          {text && (
            <span className="muted" data-testid="import-lines">
              {Math.max(0, lines - 1)} data row{lines - 1 === 1 ? '' : 's'}
            </span>
          )}
        </div>
        <label className="field wide">
          <span className="field-label">…or paste CSV here</span>
          <textarea
            rows={8}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setRes(null);
            }}
            spellCheck={false}
            className="mono"
            data-testid="import-text"
          />
        </label>
        <ErrorBox msg={err} onClose={() => setErr(null)} />
        <div className="form-actions">
          <button type="button" className="btn primary" onClick={run} disabled={busy || !text.trim()} data-testid="import-run">
            {busy ? 'Importing…' : 'Import'}
          </button>
          {text && (
            <button type="button" className="btn ghost" onClick={() => (setText(''), setRes(null))} disabled={busy}>
              Clear
            </button>
          )}
        </div>
      </section>
      {res && (
        <section className="card" data-testid="import-result" data-created={res.created} data-skipped={res.skipped.length}>
          <h2>
            {res.created} created{res.skipped.length ? `, ${res.skipped.length} skipped` : ''}
          </h2>
          {res.skipped.length > 0 && (
            <ul className="skipped">
              {res.skipped.map((s, i) => (
                <li key={i} data-testid="import-skipped">
                  Row {s.row}: {s.reason}
                </li>
              ))}
            </ul>
          )}
          <Link to="/candidates?sort=created" className="btn">
            View candidates
          </Link>
        </section>
      )}
    </>
  );
}
