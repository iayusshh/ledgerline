import { ChartNoAxesColumn, Import as ImportIcon, Landmark, LogOut, ReceiptText, Wallet } from 'lucide-react';
import { motion } from 'motion/react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { autoSyncGmail, errorMessage, setSession, signOut, useMe, useSessionToken } from './api';
import { Accounts } from './Accounts';
import { Auth } from './Auth';
import { Budgets } from './Budgets';
import { Import } from './Import';
import { ProfileSheet } from './Profile';
import { Transactions } from './Transactions';
import { haptic } from './haptics';
import { Brand, BrandMark, Loading, spring, Status, ThemeToggle } from './ui';

const Overview = lazy(async () => {
  const { Overview: Screen } = await import('./Overview');
  return { default: Screen };
});

const pages = [
  { name: 'Overview', path: '/', icon: ChartNoAxesColumn },
  { name: 'Ledger', path: '/transactions', icon: ReceiptText },
  { name: 'Accounts', path: '/accounts', icon: Landmark },
  { name: 'Import', path: '/import', icon: ImportIcon },
  { name: 'Budgets', path: '/budgets', icon: Wallet },
];

export type SessionContext = { openProfile: () => void };

function SessionLayout() {
  const token = useSessionToken();
  const me = useMe();
  const location = useLocation();
  const [params] = useSearchParams();
  const month = params.get('month');
  const search = month ? `?${new URLSearchParams({ month })}` : '';
  const signedIn = me.isSuccess;
  const [profileOpen, setProfileOpen] = useState(false);
  const openProfile = () => { haptic(); setProfileOpen(true); };
  useEffect(() => { if (signedIn) void autoSyncGmail(); }, [signedIn]);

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
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="topbar">
        <Link to={{ pathname: '/', search }} aria-label="Ledgerline overview" className="brand"><BrandMark />Ledgerline</Link>
        <div className="topbar-actions">
          <ThemeToggle />
          {me.data.demo && <span className="chip demo-chip" title="A demo account: deleted when you sign out, or after 24 hours">Demo</span>}
          <button type="button" className="avatar" title={`${me.data.name}: profile and accounts`} aria-haspopup="dialog" onClick={openProfile}>
            <span aria-hidden="true">{Array.from(me.data.name.trim())[0]?.toUpperCase()}</span>
            <span className="sr-only">Profile and accounts for {me.data.name}</span>
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label={me.data.demo ? 'Sign out and delete the demo' : 'Sign out'}
            title={me.data.demo ? 'Sign out and delete the demo' : 'Sign out'}
            onClick={() => { haptic(); void signOut(me.data.demo); }}
          >
            <LogOut size={17} aria-hidden="true" />
          </button>
        </div>
      </header>
      <motion.nav layoutRoot className="dock" aria-label="Main navigation">
        {pages.map(({ name, path, icon: Icon }) => (
          <NavLink key={path} to={{ pathname: path, search }} end onClick={() => haptic()}>
            {({ isActive }) => (
              <>
                {isActive && <motion.span layoutId="dock-pill" className="dock-pill" transition={spring} />}
                <Icon size={19} strokeWidth={isActive ? 2.2 : 1.8} aria-hidden="true" />
                <span>{name}</span>
              </>
            )}
          </NavLink>
        ))}
      </motion.nav>
      <main id="main-content" tabIndex={-1} className="page-body">
        <motion.div
          key={location.pathname}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
        >
          <Suspense fallback={<Loading label="Opening your overview…" />}><Outlet context={{ openProfile } satisfies SessionContext} /></Suspense>
        </motion.div>
      </main>
      {profileOpen && <ProfileSheet user={me.data} onClose={() => setProfileOpen(false)} />}
    </>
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
        <Route path="/accounts" element={<Accounts />} />
        <Route path="/import" element={<Import />} />
        <Route path="/budgets" element={<Budgets />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
