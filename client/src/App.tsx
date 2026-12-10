import { BookOpenText, ChartNoAxesColumn, Import as ImportIcon, LogOut, Wallet } from 'lucide-react';
import { lazy, Suspense, useEffect } from 'react';
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { errorMessage, setSession, useMe, useSessionToken } from './api';
import { Auth } from './Auth';
import { Budgets } from './Budgets';
import { Import } from './Import';
import { Transactions } from './Transactions';
import { Brand, Loading, Status, ThemeToggle } from './ui';

const Overview = lazy(async () => {
  const { Overview: Screen } = await import('./Overview');
  return { default: Screen };
});

const pages = [
  { name: 'Overview', path: '/', icon: ChartNoAxesColumn },
  { name: 'Transactions', path: '/transactions', icon: BookOpenText },
  { name: 'Import', path: '/import', icon: ImportIcon },
  { name: 'Budgets', path: '/budgets', icon: Wallet },
];

function SessionLayout() {
  const token = useSessionToken();
  const me = useMe();
  const location = useLocation();
  const [params] = useSearchParams();
  const month = params.get('month');
  const search = month ? `?${new URLSearchParams({ month })}` : '';

  if (!token) return <Navigate to="/sign-in" state={{ from: location.pathname + location.search }} replace />;
  if (me.isPending) return <main className="session-status"><Brand /><Loading label="Opening your ledger…" /></main>;
  if (me.isError) {
    return <main className="session-status">
      <Brand />
      <Status error title="Could not open your ledger" description={errorMessage(me.error)} action={
        <div className="flex flex-wrap gap-3">
          <button className="button button-primary" onClick={() => void me.refetch()}>Try again</button>
          <button className="button" onClick={() => setSession(null)}>Sign out</button>
        </div>
      } />
    </main>;
  }

  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <aside className="rail">
        <Link className="rail-brand" to={{ pathname: '/', search }} aria-label="Ledgerline overview"><Brand /></Link>
        <nav className="primary-nav" aria-label="Main navigation">
          {pages.map(({ name, path, icon: Icon }) => (
            <NavLink key={path} to={{ pathname: path, search }} end>
              <Icon size={19} strokeWidth={1.65} aria-hidden="true" />
              <span>{name}</span>
            </NavLink>
          ))}
        </nav>
        <div className="rail-foot">
          <span className="avatar" aria-hidden="true">{Array.from(me.data.name.trim())[0]?.toUpperCase()}</span>
          <span className="rail-user">{me.data.name}</span>
          <button className="icon-button" type="button" aria-label="Sign out" title="Sign out" onClick={() => setSession(null)}>
            <LogOut size={17} aria-hidden="true" />
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <Link className="mobile-brand" to={{ pathname: '/', search }} aria-label="Ledgerline overview"><Brand /></Link>
          <span className="workspace-label">Personal ledger</span>
          <div className="topbar-actions">
            <ThemeToggle />
            <button className="mobile-signout icon-button" type="button" aria-label="Sign out" title="Sign out" onClick={() => setSession(null)}>
              <LogOut size={17} aria-hidden="true" />
            </button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="page-body">
          <div key={location.pathname} className="page-enter">
            <Suspense fallback={<Loading label="Opening your overview…" />}><Outlet /></Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}

function AuthRoute() {
  const token = useSessionToken();
  const { state } = useLocation();
  const from: unknown = state?.from;
  const destination = typeof from === 'string' && /^\/(?:[a-z]|\?|$)/.test(from) ? from : '/';
  return token ? <Navigate to={destination} replace /> : <Auth />;
}

export function App() {
  const { pathname } = useLocation();
  useEffect(() => {
    const page = pages.find(({ path }) => path === pathname)?.name;
    document.title = page ? `${page} · Ledgerline` : 'Ledgerline';
    window.scrollTo({ top: 0, left: 0 });
  }, [pathname]);

  return (
    <Routes>
      <Route path="/sign-in" element={<AuthRoute />} />
      <Route element={<SessionLayout />}>
        <Route index element={<Overview />} />
        <Route path="/transactions" element={<Transactions />} />
        <Route path="/import" element={<Import />} />
        <Route path="/budgets" element={<Budgets />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
