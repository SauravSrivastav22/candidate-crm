// App shell: auth gate, top bar (desktop nav), bottom nav on phones, page switch.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './components/apiClient';
import { ConfigError } from './lib/config';
import { Link, navigate, useRoute } from './components/router';
import { SESSION_CHECK_EVENT, Spinner } from './components/ui';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Candidates } from './pages/Candidates';
import { CandidateEdit } from './pages/CandidateEdit';
import { Pipeline } from './pages/Pipeline';
import { Jobs } from './pages/Jobs';
import { JobDetail } from './pages/JobDetail';
import { FollowUps } from './pages/FollowUps';
import { ImportCsv } from './pages/ImportCsv';
import { Users } from './pages/Users';
import { Account } from './pages/Account';
import { ROLE_LABEL, type Role } from './lib/types';
import { ThemeToggle } from './components/ThemeToggle';

/** Fixed background layer: aurora gradient + perspective grid (pure CSS; still under reduced motion). */
function BgFx() {
  return (
    <div className="bg-fx" aria-hidden="true">
      <div className="bg-aurora" />
      <div className="bg-grid" />
    </div>
  );
}

/** Replays a short 3D enter animation when the page changes (no remount, so page state is untouched). */
function usePageEnter(key: string) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove('page-enter');
    void el.offsetWidth;
    el.classList.add('page-enter');
  }, [key]);
  return ref;
}
import type { Route } from './components/util';

const NAV: { to: string; label: string; icon: string; match: Route['name'][] }[] = [
  { to: '/', label: 'Home', icon: '⌂', match: ['dashboard'] },
  { to: '/candidates', label: 'Candidates', icon: '👤', match: ['candidates', 'candidate', 'candidate-new', 'import'] },
  { to: '/pipeline', label: 'Pipeline', icon: '▦', match: ['pipeline'] },
  { to: '/jobs', label: 'Jobs', icon: '💼', match: ['jobs', 'job', 'job-new'] },
  { to: '/followups', label: 'Follow-ups', icon: '⏰', match: ['followups'] },
];
const USERS_NAV: (typeof NAV)[number] = { to: '/users', label: 'Users', icon: '🔑', match: ['users'] };

type Auth =
  | { state: 'checking' }
  | { state: 'out' }
  | { state: 'in'; email: string; role: Role }
  | { state: 'noaccess'; email: string }
  | { state: 'config'; msg: string };

/** session() then me(): signed out -> out; signed in but no role (not listed / disabled) -> noaccess. */
export async function resolveAuth(): Promise<Auth> {
  try {
    const s = await api.session();
    if (!s) return { state: 'out' };
    const me = await api.me();
    if (!me) return { state: 'out' };
    if (!me.role) return { state: 'noaccess', email: me.email || s.email };
    return { state: 'in', email: me.email || s.email, role: me.role };
  } catch (e) {
    return e instanceof ConfigError ? { state: 'config', msg: e.message } : { state: 'out' };
  }
}

export function App() {
  const route = useRoute();
  const [auth, setAuth] = useState<Auth>({ state: 'checking' });
  const live = useRef(true);
  const seq = useRef(0);

  // Latest check wins (sign-in, auth events and session-ended checks can overlap).
  const check = useCallback(async () => {
    const n = ++seq.current;
    const a = await resolveAuth();
    if (live.current && n === seq.current) setAuth(a);
  }, []);

  useEffect(() => {
    live.current = true;
    void check();
    const off = api.onAuthChange(() => void check());
    // An api call said the session ended (e.g. a failed refresh): re-check; gone -> 'out' -> #/login.
    const onCheck = () => void check();
    window.addEventListener(SESSION_CHECK_EVENT, onCheck);
    return () => {
      live.current = false;
      off();
      window.removeEventListener(SESSION_CHECK_EVENT, onCheck);
    };
  }, [check]);

  const isAdmin = auth.state === 'in' && auth.role === 'admin';
  const mainRef = usePageEnter(route.name);

  // Signed out: only the login page. Signed in: never the login page. Users page: admins only.
  useEffect(() => {
    if (auth.state === 'out' && route.name !== 'login') navigate('/login', true);
    if (auth.state === 'in' && route.name === 'login') navigate('/', true);
    if (auth.state === 'in' && route.name === 'users' && !isAdmin) navigate('/', true);
  }, [auth.state, route.name, isAdmin]);

  const signOut = async () => {
    try {
      await api.signOut();
    } finally {
      seq.current++;
      setAuth({ state: 'out' });
    }
  };

  if (auth.state === 'checking') {
    return (
      <div className="center-screen">
        <BgFx />
        <Spinner />
      </div>
    );
  }
  if (auth.state === 'config') {
    return (
      <div className="center-screen">
        <BgFx />
        <div className="card login" role="alert" data-testid="config-error">
          <h1>Candidate CRM</h1>
          <p>{auth.msg}</p>
          <p className="muted">See SETUP_SUPABASE.md for the two values this site needs.</p>
        </div>
      </div>
    );
  }
  if (auth.state === 'out')
    return (
      <>
        <BgFx />
        <Login onSignedIn={() => void check()} />
      </>
    );
  if (auth.state === 'noaccess') {
    return (
      <div className="center-screen">
        <BgFx />
        <ThemeToggle className="corner" />
        <div className="card login" role="alert" data-testid="no-access">
          <h1>No access</h1>
          <p>Your account has no access to this CRM. Ask the admin.</p>
          <p className="muted small" data-testid="no-access-email">
            Signed in as {auth.email}
          </p>
          <button type="button" className="btn primary block" onClick={signOut} data-testid="sign-out">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const nav = isAdmin ? [...NAV, USERS_NAV] : NAV;
  const navLinks = (bottom: boolean) =>
    nav.map((n) => (
      <Link
        key={n.to}
        to={n.to}
        className={n.match.includes(route.name) ? 'active' : ''}
        aria-current={n.match.includes(route.name) ? 'page' : undefined}
        data-testid={`nav-${n.to === '/' ? 'home' : n.to.slice(1)}`}
      >
        {bottom ? (
          <>
            <span className="ico" aria-hidden="true">
              {n.icon}
            </span>
            <span>{n.label}</span>
          </>
        ) : (
          n.label
        )}
      </Link>
    ));

  return (
    <div className="app">
      <BgFx />
      <header className="topbar">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Candidate CRM
        </Link>
        <nav className="topnav" aria-label="Main">
          {navLinks(false)}
        </nav>
        <div className="who">
          <Link to="/account" className="who-email" data-testid="account-email">
            {auth.email}
          </Link>
          <span className="badge role-badge" data-testid="my-role" data-role={auth.role}>
            {ROLE_LABEL[auth.role]}
          </span>
          <ThemeToggle />
          <Link to="/account" className="btn small ghost account-link" data-testid="account-link" aria-label="My account">
            Account
          </Link>
          <button type="button" className="btn small ghost" onClick={signOut} data-testid="sign-out">
            Sign out
          </button>
        </div>
      </header>
      <main className="main" ref={mainRef}>
        <Page route={route} isAdmin={isAdmin} />
      </main>
      <nav className="bottomnav" aria-label="Main" style={{ gridTemplateColumns: `repeat(${nav.length}, 1fr)` }}>
        {navLinks(true)}
      </nav>
    </div>
  );
}
function Page({ route, isAdmin }: { route: Route; isAdmin: boolean }) {
  switch (route.name) {
    case 'dashboard':
      return <Dashboard />;
    case 'candidates':
      return <Candidates filter={route.filter} />;
    case 'candidate':
      return <CandidateEdit id={route.id} />;
    case 'candidate-new':
      return <CandidateEdit id={null} />;
    case 'pipeline':
      return <Pipeline />;
    case 'jobs':
      return <Jobs />;
    case 'job':
      return <JobDetail id={route.id} />;
    case 'job-new':
      return <JobDetail id={null} />;
    case 'followups':
      return <FollowUps />;
    case 'import':
      return <ImportCsv />;
    case 'users':
      return isAdmin ? <Users /> : null;
    case 'account':
      return <Account />;
    case 'login':
      return null;
    default:
      return (
        <div className="card">
          <h1>Page not found</h1>
          <p>
            <Link to="/">Go to the dashboard</Link>
          </p>
        </div>
      );
  }
}
