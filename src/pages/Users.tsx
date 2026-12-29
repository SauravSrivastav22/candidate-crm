// Users (admin only): list, add, change role, reset password, disable/enable, remove.
// Temp passwords live only in component state while their dialog is open; never logged, never in the URL/storage.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../components/apiClient';
import { ROLES, ROLE_LABEL, type AppUser, type Role } from '../lib/types';
import { Empty, ErrorBox, Field, PageHead, Spinner, Toast, errText, useLoad, useToast } from '../components/ui';
import { checkNewPassword, fmtDate, genPassword, validUserEmail } from '../components/util';

/** Admins first, then by email. */
export const sortUsers = (list: AppUser[]) =>
  [...list].sort((a, b) => (a.role === b.role ? a.email.localeCompare(b.email) : a.role === 'admin' ? -1 : 1));

export function lastSignIn(u: Pick<AppUser, 'last_sign_in_at'>): string {
  return u.last_sign_in_at ? fmtDate(u.last_sign_in_at) || 'never' : 'never';
}

export function Users() {
  const users = useLoad(() => api.listUsers(), []);
  const me = useLoad(() => api.me(), []);
  const [err, setErr] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [shown, setShown] = useState<{ email: string; password: string; kind: 'new' | 'reset' } | null>(null);
  const [removing, setRemoving] = useState<AppUser | null>(null);

  const myId = me.data?.id ?? null;
  const replace = (u: AppUser) => users.setData((cur) => cur && cur.map((x) => (x.id === u.id ? u : x)));

  const run = async (u: AppUser, what: () => Promise<void>) => {
    setErr(null);
    setBusyId(u.id);
    try {
      await what();
    } catch (e) {
      setErr(errText(e, 'That did not work. Please try again.'));
      users.reload();
    } finally {
      setBusyId(null);
    }
  };

  const changeRole = (u: AppUser, role: Role) => {
    if (role === u.role) return;
    if (!window.confirm(`Make ${u.email} ${role === 'admin' ? 'an Admin' : 'a Recruiter'}?`)) return;
    void run(u, async () => {
      replace(await api.setUserRole(u.id, role));
      showToast(`${u.email}: ${ROLE_LABEL[role]}`);
    });
  };
  const toggleDisabled = (u: AppUser) => {
    const msg = u.disabled ? `Enable ${u.email}? They can sign in again.` : `Disable ${u.email}? They will not be able to use the CRM.`;
    if (!window.confirm(msg)) return;
    void run(u, async () => {
      replace(await api.setUserDisabled(u.id, !u.disabled));
      showToast(u.disabled ? `${u.email} enabled` : `${u.email} disabled`);
    });
  };
  const resetPassword = (u: AppUser) => {
    if (!window.confirm(`Reset the password for ${u.email}? Their old password stops working.`)) return;
    void run(u, async () => {
      const pw = genPassword(16);
      await api.resetUserPassword(u.id, pw);
      setShown({ email: u.email, password: pw, kind: 'reset' });
    });
  };
  const confirmRemove = (u: AppUser) =>
    void run(u, async () => {
      await api.removeUser(u.id);
      setRemoving(null);
      users.setData((cur) => cur && cur.filter((x) => x.id !== u.id));
      showToast(`${u.email} removed`);
    });

  if ((users.loading && !users.data) || (me.loading && !me.data)) return <Spinner />;
  const rows = sortUsers(users.data ?? []);

  return (
    <>
      <PageHead title="Users" />
      <ErrorBox msg={err} onClose={() => setErr(null)} />
      <ErrorBox msg={users.error} onRetry={users.reload} />
      <AddUser onCreated={(u, pw) => (users.setData((cur) => (cur ? [...cur.filter((x) => x.id !== u.id), u] : [u])), setShown({ email: u.email, password: pw, kind: 'new' }))} />
      {rows.length === 0 && !users.error ? (
        <Empty>No users yet.</Empty>
      ) : (
        <ul className="ulist" data-testid="user-list">
          <li className="urow uhead" aria-hidden="true">
            <span>Email</span>
            <span>Role</span>
            <span>Status</span>
            <span>Created</span>
            <span>Last sign-in</span>
            <span />
          </li>
          {rows.map((u) => {
            const self = u.id === myId;
            const busy = busyId === u.id;
            return (
              <li key={u.id} className={'urow' + (u.disabled ? ' is-disabled' : '')} data-testid="user-row" data-id={u.id} data-role={u.role} data-disabled={u.disabled ? '1' : '0'} data-self={self ? '1' : '0'}>
                <span className="u-email">
                  {u.email}
                  {self && (
                    <span className="muted small" data-testid="user-you">
                      {' '}
                      (you)
                    </span>
                  )}
                </span>
                <span className="u-role">
                  <select value={u.role} disabled={self || busy} onChange={(e) => changeRole(u, e.target.value as Role)} aria-label={`Role for ${u.email}`} data-testid="user-role">
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                </span>
                <span className="u-status">
                  <span className={'badge ' + (u.disabled ? 'u-off' : 'u-on')} data-testid="user-status">
                    {u.disabled ? 'Disabled' : 'Active'}
                  </span>
                </span>
                <span className="u-created muted small">
                  <span className="u-k">Created </span>
                  {fmtDate(u.created_at)}
                </span>
                <span className="u-last muted small" data-testid="user-last-sign-in">
                  <span className="u-k">Last sign-in </span>
                  {lastSignIn(u)}
                </span>
                <span className="u-actions">
                  {self ? (
                    <span className="muted small">Change yours on the Account page</span>
                  ) : (
                    <>
                      <button type="button" className="btn small" disabled={busy} onClick={() => resetPassword(u)} data-testid="user-reset">
                        Reset password
                      </button>
                      <button type="button" className="btn small" disabled={busy} onClick={() => toggleDisabled(u)} data-testid="user-toggle">
                        {u.disabled ? 'Enable' : 'Disable'}
                      </button>
                      <button type="button" className="btn small danger" disabled={busy} onClick={() => setRemoving(u)} data-testid="user-remove">
                        Remove
                      </button>
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {shown && <OneTimePassword {...shown} onClose={() => setShown(null)} />}
      {removing && <RemoveDialog user={removing} busy={busyId === removing.id} onCancel={() => setRemoving(null)} onConfirm={() => confirmRemove(removing)} />}
      <Toast msg={toast} />
    </>
  );
}

// ---------------------------------------------------------------- add user
function AddUser({ onCreated }: { onCreated: (u: AppUser, password: string) => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [role, setRole] = useState<Role>('recruiter');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; pw?: string }>({});
  const [err, setErr] = useState<string | null>(null);

  const reset = () => {
    setEmail('');
    setPw('');
    setRole('recruiter');
    setErrors({});
    setErr(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    const fe: { email?: string; pw?: string } = {};
    if (!validUserEmail(email)) fe.email = 'Enter a valid email address.';
    const pwErr = checkNewPassword(pw);
    if (pwErr) fe.pw = pwErr;
    setErrors(fe);
    if (fe.email || fe.pw) return;
    setBusy(true);
    try {
      const u = await api.createUser(email.trim(), pw, role);
      const used = pw;
      reset();
      setOpen(false);
      onCreated(u, used);
    } catch (ex) {
      setErr(errText(ex, 'Could not add the user.'));
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div className="page-actions add-user-bar">
        <button type="button" className="btn primary" onClick={() => setOpen(true)} data-testid="add-user">
          + Add user
        </button>
      </div>
    );
  }
  return (
    <form className="card form" onSubmit={submit} noValidate data-testid="add-user-form" autoComplete="off">
      <h2>Add user</h2>
      <ErrorBox msg={err} onClose={() => setErr(null)} />
      <div className="grid2">
        <Field label="Email *" error={errors.email}>
          <input type="email" inputMode="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="new-user-email" />
        </Field>
        <Field label="Role">
          <select value={role} onChange={(e) => setRole(e.target.value as Role)} data-testid="new-user-role">
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Temporary password *" error={errors.pw} hint="They can change it on their Account page after signing in.">
          <span className="row">
            <input type="text" autoComplete="new-password" spellCheck={false} className="pw-input" value={pw} onChange={(e) => setPw(e.target.value)} data-testid="new-user-password" />
            <button type="button" className="btn" onClick={() => setPw(genPassword(16))} data-testid="generate-password">
              Generate
            </button>
          </span>
        </Field>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn primary" disabled={busy} data-testid="create-user">
          {busy ? 'Adding…' : 'Add user'}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => (reset(), setOpen(false))} data-testid="cancel-add-user">
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- dialogs
function Dialog({ title, children, testid, onClose }: { title: string; children: ReactNode; testid: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="overlay" role="presentation">
      <div className="card dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box} data-testid={testid}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Shows a temp password once. Closing drops it from memory (this component's state is gone). */
export function OneTimePassword({ email, password, kind, onClose }: { email: string; password: string; kind: 'new' | 'reset'; onClose: () => void }) {
  const [copy, setCopy] = useState<'idle' | 'ok' | 'fail'>('idle');
  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopy('ok');
    } catch {
      setCopy('fail');
    }
  };
  return (
    <Dialog title={kind === 'new' ? 'User added' : 'Password reset'} testid="one-time-password" onClose={onClose}>
      <p>
        Temporary password for <b>{email}</b>. It is shown <b>only now</b>: copy it and send it to them privately.
      </p>
      <div className="pw-show">
        <code data-testid="one-time-password-value">{password}</code>
        <button type="button" className="btn small" onClick={doCopy} data-testid="copy-password" data-copied={copy === 'ok' ? '1' : undefined}>
          {copy === 'ok' ? 'Copied' : copy === 'fail' ? 'Copy failed: select it by hand' : 'Copy'}
        </button>
      </div>
      <p className="muted small">They should change it on their Account page after signing in.</p>
      <div className="form-actions">
        <button type="button" className="btn primary" onClick={onClose} data-testid="close-password">
          Done
        </button>
      </div>
    </Dialog>
  );
}

function RemoveDialog({ user, busy, onCancel, onConfirm }: { user: AppUser; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const [typed, setTyped] = useState('');
  const ok = typed.trim().toLowerCase() === user.email.toLowerCase();
  return (
    <Dialog title="Remove user" testid="remove-user-dialog" onClose={onCancel}>
      <p>
        This removes <b>{user.email}</b> from the CRM for good. Their candidates and jobs stay. This cannot be undone. To stop someone for a while, use
        Disable instead.
      </p>
      <label className="field">
        <span className="field-label">Type their email to confirm</span>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} data-testid="remove-confirm-input" />
      </label>
      <div className="form-actions">
        <button type="button" className="btn danger" disabled={!ok || busy} onClick={onConfirm} data-testid="remove-confirm">
          {busy ? 'Removing…' : 'Remove user'}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel} data-testid="remove-cancel">
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
