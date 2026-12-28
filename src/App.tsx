// App shell: auth gate, top bar (desktop nav), bottom nav on phones, page switch.
import { useEffect, useState } from 'react';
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
import type { Route } from './components/util';

const NAV: { to: string; label: string; icon: string; match: Route['name'][] }[] = [
  { to: '/', label: 'Home', icon: '⌂', match: ['dashboard'] },
  { to: '/candidates', label: 'Candidates', icon: '👤', match: ['candidates', 'candidate', 'candidate-new', 'import'] },
  { to: '/pipeline', label: 'Pipeline', icon: '▦', match: ['pipeline'] },
  { to: '/jobs', label: 'Jobs', icon: '💼', match: ['jobs', 'job', 'job-new'] },
  { to: '/followups', label: 'Follow-ups', icon: '⏰', match: ['followups'] },
];

type Auth = { state: 'checking' } | { state: 'out' } | { state: 'in'; email: string } | { state: 'config'; msg: string };

export function App() {
  const route = useRoute();
  const [auth, setAuth] = useState<Auth>({ state: 'checking' });

  useEffect(() => {
    let live = true;
    const check = () =>
      api.session().then(
        (s) => live && setAuth(s ? { state: 'in', email: s.email } : { state: 'out' }),
        (e) => live && setAuth(e instanceof ConfigError ? { state: 'config', msg: e.message } : { state: 'out' }),
      );
    void check();
    const off = api.onAuthChange(() => void check());
    // An api call said the session ended (e.g. a failed refresh): re-check; gone -> 'out' -> #/login.
    const onCheck = () => void check();
    window.addEventListener(SESSION_CHECK_EVENT, onCheck);
    return () => {
      live = false;
      off();
      window.removeEventListener(SESSION_CHECK_EVENT, onCheck);
    };
  }, []);

  // Signed out: only the login page. Signed in: never the login page.
  useEffect(() => {
    if (auth.state === 'out' && route.name !== 'login') navigate('/login', true);
    if (auth.state === 'in' && route.name === 'login') navigate('/', true);
  }, [auth.state, route.name]);

  if (auth.state === 'checking') {
    return (
      <div className="center-screen">
        <Spinner />
      </div>
    );
  }
  if (auth.state === 'config') {
    return (
      <div className="center-screen">
        <div className="card login" role="alert" data-testid="config-error">
          <h1>Candidate CRM</h1>
          <p>{auth.msg}</p>
          <p className="muted">See SETUP_SUPABASE.md for the two values this site needs.</p>
        </div>
      </div>
    );
  }
  if (auth.state === 'out') return <Login onSignedIn={(email) => setAuth({ state: 'in', email })} />;

  const signOut = async () => {
    try {
      await api.signOut();
    } finally {
      setAuth({ state: 'out' });
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">
          Candidate CRM
        </Link>
        <nav className="topnav" aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.to} to={n.to} className={n.match.includes(route.name) ? 'active' : ''} aria-current={n.match.includes(route.name) ? 'page' : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="who">
          <span className="who-email" title={auth.email}>
            {auth.email}
          </span>
          <button type="button" className="btn small ghost" onClick={signOut} data-testid="sign-out">
            Sign out
          </button>
        </div>
      </header>
      <main className="main">
        <Page route={route} />
      </main>
      <nav className="bottomnav" aria-label="Main">
        {NAV.map((n) => (
          <Link key={n.to} to={n.to} className={n.match.includes(route.name) ? 'active' : ''} aria-current={n.match.includes(route.name) ? 'page' : undefined}>
            <span className="ico" aria-hidden="true">
              {n.icon}
            </span>
            <span>{n.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Page({ route }: { route: Route }) {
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
