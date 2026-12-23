import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import type { CurrentUser } from '@writers-room/shared';
import { api, ApiError } from './api';

interface AuthState {
  user: CurrentUser | null;
  /** Nobody has said yet who this is; 'away' when the server does not answer. */
  loading: boolean | 'away';
  signIn(email: string, password: string): Promise<CurrentUser>;
  /** Tells the person when that does not work. */
  signOut(): Promise<boolean>;
  setUser(user: CurrentUser | null): void;
}

const ASK_AGAIN_MS = 4_000;
const NOTICE_MS = 10_000;

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // undefined: not known yet
  const [user, setUser] = useState<CurrentUser | null | undefined>();
  const [away, setAway] = useState(false);
  const [notSignedOut, setNotSignedOut] = useState(0);
  const unknown = user === undefined;

  useEffect(() => {
    if (!unknown) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () =>
      api<{ user: CurrentUser }>('/auth/me').then(
        (r) => current && setUser(r.user),
        (err) => {
          if (!current) return;
          // Without an answer nobody is sent to the sign-in page: most likely they are signed in.
          if (err instanceof ApiError && err.status === 401) return setUser(null);
          setAway(true);
          timer = setTimeout(ask, ASK_AGAIN_MS);
        },
      );
    void ask();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [unknown]);

  useEffect(() => {
    if (!notSignedOut) return;
    const timer = setTimeout(() => setNotSignedOut(0), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notSignedOut]);

  const signIn = useCallback(async (email: string, password: string) => {
    const r = await api<{ user: CurrentUser }>('/auth/sign-in', { method: 'POST', body: { email, password } });
    setUser(r.user);
    return r.user;
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api('/auth/sign-out', { method: 'POST' });
    } catch {
      setNotSignedOut((n) => n + 1);
      return false;
    }
    setNotSignedOut(0);
    setUser(null);
    return true;
  }, []);

  const loading: AuthState['loading'] = unknown && (away ? 'away' : true);
  const value = useMemo(() => ({ user: user ?? null, loading, signIn, signOut, setUser }), [user, loading, signIn, signOut]);
  return (
    <AuthContext.Provider value={value}>
      {children}
      {notSignedOut > 0 && (
        <div className="toast" role="alert">
          You are still signed in, because Writers Room cannot be reached right now. Try again when you are online.
        </div>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Shown until it is known who this is. */
export function Waiting({ away }: { away: boolean }) {
  return (
    <div role="status" aria-label={away ? undefined : 'Loading'}>
      <div className="spinner" />
      {away && <p className="muted waiting">Writers Room cannot be reached right now. This page keeps trying.</p>}
    </div>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Waiting away={loading === 'away'} />;
  if (!user) return <Navigate to="/sign-in" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}
