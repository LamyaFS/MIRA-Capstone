// MIRA kiosk: a small state machine.
//   loading -> signed-out | not-kiosk | ready | connected | error
// The kiosk's identity is its own Supabase Auth user; role and session come
// from the database (never from the UI). On start/refresh it recovers its own
// active session via get_my_active_kiosk_session().

import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';

import { AdminMenu } from './components/AdminMenu';
import { LoginView } from './components/LoginView';
import { PairView } from './components/PairView';
import { SessionView } from './components/SessionView';
import { StatusView } from './components/StatusView';
import { configError, supabase } from './lib/supabase';
import { fetchMyActiveSession, fetchMyKioskName, fetchMyRole, signOut } from './services/kiosk';
import type { KioskView } from './types';

export default function App() {
  const [view, setView] = useState<KioskView>(
    configError ? { kind: 'config-error', message: configError } : { kind: 'loading' },
  );
  const [authSession, setAuthSession] = useState<Session | null>(null);
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const requestId = useRef(0);

  // Single auth listener.
  useEffect(() => {
    if (configError) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setAuthSession(data.session);
      setView(data.session ? { kind: 'loading' } : { kind: 'signed-out' });
    });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      setAuthSession(session);
      if (!session) setView({ kind: 'signed-out' });
      else if (event === 'SIGNED_IN') setView({ kind: 'loading' });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // Resolve role + active session for the signed-in kiosk. Callers that start
  // from a user action switch to the loading view first (see reload()).
  const resolve = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const role = await fetchMyRole();
      if (id !== requestId.current) return;
      if (role !== 'kiosk') {
        setView({ kind: 'not-kiosk' });
        return;
      }
      const session = await fetchMyActiveSession();
      if (id !== requestId.current) return;
      setView(session ? { kind: 'connected', session } : { kind: 'ready' });
    } catch {
      if (id === requestId.current) {
        setView({ kind: 'error', message: 'MIRA could not reach the server. Check the connection and try again.' });
      }
    }
  }, []);

  const userId = authSession?.user.id ?? null;
  useEffect(() => {
    if (!userId) return;
    // Async fetch from the server: state is only set after awaiting the
    // responses (external-system synchronization), never synchronously here.
    // oxlint-disable-next-line react/set-state-in-effect
    void resolve();
    void fetchMyKioskName(userId).then(setDeviceName).catch(() => setDeviceName(null));
  }, [userId, resolve]);

  const reload = useCallback(() => {
    setView({ kind: 'loading' });
    void resolve();
  }, [resolve]);

  const handleSignOut = useCallback(() => {
    requestId.current++;
    void signOut();
  }, []);

  let content;
  switch (view.kind) {
    case 'config-error':
      content = <StatusView title="Kiosk not configured" message={view.message} tone="error" />;
      break;
    case 'loading':
      content = <StatusView title="MIRA" message="Starting…" busy />;
      break;
    case 'signed-out':
      content = <LoginView />;
      break;
    case 'not-kiosk':
      content = (
        <StatusView title="Not a kiosk account" message="This account cannot be used on the MIRA kiosk." tone="error">
          <button className="btn btn-secondary" onClick={handleSignOut}>
            Sign out
          </button>
        </StatusView>
      );
      break;
    case 'ready':
      content = <PairView onPaired={reload} />;
      break;
    case 'connected':
      content = <SessionView session={view.session} />;
      break;
    case 'error':
      content = (
        <StatusView title="Connection problem" message={view.message} tone="error">
          <button className="btn btn-primary" onClick={reload}>
            Try again
          </button>
        </StatusView>
      );
      break;
  }

  const signedIn = authSession !== null && view.kind !== 'signed-out' && view.kind !== 'config-error';

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">MIRA</span>
        {signedIn ? <AdminMenu deviceName={deviceName} onSignOut={handleSignOut} /> : <span />}
      </header>
      {content}
    </div>
  );
}
