// My account: change my own password (every user). Fields are cleared after a try, success or not.
import { useState, type FormEvent } from 'react';
import { api } from '../components/apiClient';
import { PASSWORD_MIN, ROLE_LABEL } from '../lib/types';
import { ErrorBox, Field, PageHead, Spinner, errText, useLoad } from '../components/ui';
import { checkNewPassword } from '../components/util';

export function Account() {
  const me = useLoad(() => api.me(), []);
  const [pw, setPw] = useState('');
  const [repeat, setRepeat] = useState('');
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setDone(false);
    const bad = checkNewPassword(pw, repeat);
    setFieldErr(bad);
    if (bad) return;
    setBusy(true);
    try {
      await api.changeMyPassword(pw);
      setDone(true);
    } catch (ex) {
      setErr(errText(ex, 'Could not change the password.'));
    } finally {
      setPw('');
      setRepeat('');
      setBusy(false);
    }
  };

  if (me.loading && !me.data) return <Spinner />;
  return (
    <>
      <PageHead title="My account" />
      <section className="card" data-testid="account-info">
        <p>
          Signed in as <b data-testid="account-me-email">{me.data?.email ?? ''}</b>
          {me.data?.role && (
            <>
              {' '}
              · <span className="badge role-badge">{ROLE_LABEL[me.data.role]}</span>
            </>
          )}
        </p>
      </section>
      <form className="card form" onSubmit={submit} noValidate data-testid="change-password-form" autoComplete="off">
        <h2>Change my password</h2>
        {done && (
          <div className="alert ok" role="status" data-testid="password-changed">
            Password changed. Use the new one next time you sign in.
          </div>
        )}
        <ErrorBox msg={err} onClose={() => setErr(null)} />
        <div className="grid2">
          <Field label="New password" hint={`At least ${PASSWORD_MIN} characters.`} error={fieldErr}>
            <input type="password" autoComplete="new-password" value={pw} onChange={(e) => (setPw(e.target.value), setFieldErr(null))} data-testid="new-password" />
          </Field>
          <Field label="Repeat new password">
            <input type="password" autoComplete="new-password" value={repeat} onChange={(e) => (setRepeat(e.target.value), setFieldErr(null))} data-testid="repeat-password" />
          </Field>
        </div>
        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={busy || !pw || !repeat} data-testid="change-password">
            {busy ? 'Saving…' : 'Change password'}
          </button>
        </div>
      </form>
    </>
  );
}
