import { createContext, Fragment, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import type { CurrentUser } from '@writers-room/shared';
import { api, ApiError, isSignedOut, SIGNED_OUT } from './api';
import { LeaveDialog } from './components/LeaveDialog';
import { afterTheLastPerson, readyToLeave, type Behind } from './lib/signOut';

interface AuthState {
  user: CurrentUser | null;
  /** Nobody has said yet who this is; 'away' when the server does not answer. */
  loading: boolean | 'away';
  signIn(email: string, password: string): Promise<CurrentUser>;
  /** Asks first when words would stay behind, and tells the person when it does not work. False when they are still signed in. `then`: where to go after signing in as somebody else. */
  signOut(then?: CameFrom): Promise<boolean>;
  setUser(user: CurrentUser | null): void;
  /** Ask the server who is signed in here now. */
  check(): Promise<void>;
  /** Who was signed in last in this page. */
  last: string | null;
  /** Not null when that person has signed out themselves. The sign-in page is told this, and does not lead back to where they were. */
  left: CameFrom | null;
}

/** What the sign-in page is told. */
export interface CameFrom {
  from?: string;
  /** Whose page that was. Somebody else starts with their own projects. */
  of?: string | null;
}

const ASK_AGAIN_MS = 4_000;
const NOTICE_MS = 10_000;
/** Whoever comes back to this window may have signed in as somebody else in another one. */
const CHECK_MS = 5_000;

/** Happens when the server says that the person of this page is still, or again, the one who is signed in. */
export const STILL_HERE = 'wr:still-here';
/** Happens before the page goes to somebody else. A page that has words which nothing else keeps can prevent it. */
export const OTHER_PERSON = 'wr:other-person';
const mayGoTo = (next: CurrentUser, before: CurrentUser | null | undefined) =>
  !before || before.id === next.id || window.dispatchEvent(new Event(OTHER_PERSON, { cancelable: true }));

/** These pages do not belong to anybody. */
const FOR_ANYBODY = /^\/(sign-in|forgot-password|reset-password|invite|confirm-email)(\/|$)/;

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // user undefined: not known yet
  const [{ user, last }, setKnown] = useState<{ user: CurrentUser | null | undefined; last: string | null }>({ user: undefined, last: null });
  const [away, setAway] = useState(false);
  const [left, setLeft] = useState<CameFrom | null>(null);
  const [notSignedOut, setNotSignedOut] = useState(0);
  const [asking, setAsking] = useState<{ behind: Behind; answer: (leave: boolean) => void } | null>(null);
  const unknown = user === undefined;
  const now = useRef(user);
  /** Goes up whenever this page learns who it is, so that an older answer does not count any more. */
  const turn = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const navigate = useNavigate();
  const go = useRef(navigate);
  go.current = navigate;
  /** What is to be done once nobody is signed in any more: one for each "Sign out". */
  const clearUps = useRef<(() => Promise<void>)[]>([]);
  const leaving = useRef<Promise<boolean> | null>(null);
  const again = useRef<ReturnType<typeof setTimeout>>(undefined);

  const put = useCallback((next: CurrentUser | null) => {
    turn.current++;
    now.current = next;
    setKnown((known) => ({ user: next, last: next?.id ?? known.last }));
    if (next) setLeft(null);
  }, []);

  /** Somebody has signed in, here or in another tab. If it is not the person of this page, they do not go on where that one was. */
  const arrive = useCallback(
    (next: CurrentUser) => {
      const before = now.current;
      if (!before || before.id === next.id || FOR_ANYBODY.test(location.pathname)) return put(next);
      go.current('/', { replace: true });
      // Together with the other page, which comes in the same way.
      startTransition(() => put(next));
    },
    [put],
  );

  const tellOthers = useCallback(() => channel.current?.postMessage('changed'), []);

  const setUser = useCallback(
    (next: CurrentUser | null) => {
      put(next);
      tellOthers();
    },
    [put, tellOthers],
  );

  const check = useCallback(async () => {
    const asked = turn.current;
    try {
      const { user: next } = await api<{ user: CurrentUser }>('/auth/me');
      const before = now.current;
      if (asked !== turn.current) return;
      if (before?.id === next.id) {
        if (JSON.stringify(before) !== JSON.stringify(next)) put(next);
        // Signing out has not worked. Then it must not have any effect later either.
        if (!leaving.current) clearUps.current = [];
        window.dispatchEvent(new CustomEvent(STILL_HERE, { detail: next.id }));
      } else if (mayGoTo(next, before)) arrive(next);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        if (asked === turn.current && now.current) window.dispatchEvent(new Event(SIGNED_OUT));
      } else if (clearUps.current.length) {
        // Whether signing out has worked has to be known.
        clearTimeout(again.current);
        again.current = setTimeout(() => void check(), ASK_AGAIN_MS);
      }
    }
  }, [put, arrive]);

  useEffect(() => {
    if (!unknown) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () =>
      api<{ user: CurrentUser }>('/auth/me').then(
        (r) => current && put(r.user),
        (err) => {
          if (!current) return;
          // Without an answer nobody is sent to the sign-in page: most likely they are signed in.
          if (err instanceof ApiError && err.status === 401) return put(null);
          setAway(true);
          timer = setTimeout(ask, ASK_AGAIN_MS);
        },
      );
    void ask();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [unknown, put]);

  // Another tab can sign out, or sign in as somebody else. All tabs share the cookie, so this page would act for that person.
  useEffect(() => {
    if (unknown) return;
    let asked = Date.now();
    const look = () => {
      if (document.visibilityState === 'hidden' || Date.now() - asked < CHECK_MS) return;
      asked = Date.now();
      void check();
    };
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    try {
      channel.current = new BroadcastChannel('wr-account');
      channel.current.onmessage = () => void check();
    } catch {
      /* an old browser: then it is noticed when somebody comes back to this window */
    }
    return () => {
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
      channel.current?.close();
      channel.current = null;
    };
  }, [unknown, check]);

  const id = user?.id;
  useEffect(() => {
    if (id) void afterTheLastPerson(id);
  }, [id]);

  useEffect(() => {
    if (!notSignedOut) return;
    const timer = setTimeout(() => setNotSignedOut(0), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notSignedOut]);

  // Signing out can also have worked without an answer: then this page finds it out later. Over an open script `user` stays.
  useEffect(() => {
    const over = () => {
      setNotSignedOut(0);
      for (const clearUp of clearUps.current.splice(0)) void clearUp();
    };
    if (user === null) over();
    window.addEventListener(SIGNED_OUT, over);
    return () => window.removeEventListener(SIGNED_OUT, over);
  }, [user]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const r = await api<{ user: CurrentUser }>('/auth/sign-in', { method: 'POST', body: { email, password } });
      clearUps.current = [];
      if (mayGoTo(r.user, now.current)) arrive(r.user);
      tellOthers();
      return r.user;
    },
    [arrive, tellOthers],
  );

  const signOut = useCallback((then: CameFrom = {}) => {
    const leave = async () => {
      const ask = (behind: Behind) => new Promise<boolean>((answer) => setAsking({ behind, answer })).finally(() => setAsking(null));
      const clearUp = now.current ? await readyToLeave(now.current.id, ask) : async () => undefined;
      if (!clearUp) return false;
      clearUps.current.push(clearUp);
      try {
        await api('/auth/sign-out', { method: 'POST' });
      } catch {
        // Unless this page has heard in the meantime that it has worked.
        if (clearUps.current.length) {
          setNotSignedOut((n) => n + 1);
          void check();
        }
        return false;
      }
      setNotSignedOut(0);
      setUser(null);
      setLeft(then);
      return true;
    };
    return (leaving.current ??= leave().finally(() => (leaving.current = null)));
  }, [setUser, check]);

  const loading: AuthState['loading'] = unknown && (away ? 'away' : true);
  const value = useMemo(() => ({ user: user ?? null, loading, signIn, signOut, setUser, check, last, left }), [user, loading, signIn, signOut, setUser, check, last, left]);
  return (
    <AuthContext.Provider value={value}>
      {children}
      {asking && <LeaveDialog behind={asking.behind} onAnswer={asking.answer} />}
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

/**
 * For pages without an open script: when nobody is signed in any more, they lead to the sign-in page and back.
 * An open script stays, because there can be words in it, and hears of it from its live connection.
 * The function that comes back says whether an error is because of that, so that the page does not have to show it.
 */
export function useSignInEnds(): (err: unknown) => boolean {
  const { setUser } = useAuth();
  useEffect(() => {
    const end = () => setUser(null);
    window.addEventListener(SIGNED_OUT, end);
    return () => window.removeEventListener(SIGNED_OUT, end);
  }, [setUser]);
  return isSignedOut;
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
  const { user, loading, last, left } = useAuth();
  const location = useLocation();
  if (loading) return <Waiting away={loading === 'away'} />;
  if (!user) return <Navigate to="/sign-in" replace state={left ?? ({ from: location.pathname + location.search, of: last } satisfies CameFrom)} />;
  // Nothing of what one person sees stays when another one signs in.
  return <Fragment key={user.id}>{children}</Fragment>;
}
