// Email + password login. One admin; no sign-up and no reset here (the owner resets in Supabase).
import { useState, type FormEvent } from 'react';
import { api } from '../components/apiClient';
import { navigate } from '../components/router';
import { ErrorBox, errText } from '../components/ui';
import { Hero3D } from '../components/Hero3D';
import { ThemeToggle } from '../components/ThemeToggle';

export function Login({ onSignedIn }: { onSignedIn: (email: string) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    const em = email.trim();
    if (!em || !password) {
      setErr('Enter your email and password.');
      return;
    }
    setBusy(true);
    try {
      await api.signIn(em, password);
      setPassword('');
      onSignedIn(em);
      navigate('/', true);
    } catch (ex) {
      setErr(errText(ex, 'Sign-in failed. Check your email and password.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-screen login-screen">
      <ThemeToggle className="corner" />
      <Hero3D className="hero-login" />
      <form className="card login" onSubmit={submit} noValidate data-testid="login-form">
        <h1>Candidate CRM</h1>
        <p className="muted">Sign in to continue.</p>
        <ErrorBox msg={err} />
        <label className="field">
          <span className="field-label">Email</span>
          <input type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="login-email" required />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="login-password" required />
        </label>
        <button type="submit" className="btn primary block" disabled={busy} data-testid="login-submit">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
