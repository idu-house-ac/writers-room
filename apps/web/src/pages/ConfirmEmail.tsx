import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { CurrentUser } from '@writers-room/shared';
import { api, ApiError, errorMessage } from '../api';
import { useAuth, useSignInEnds, Waiting } from '../auth';
import { AuthCard } from '../components/AuthCard';
import { Said } from '../components/Said';
import { SignInForm } from '../components/SignInForm';

type Outcome = { is: 'done' } | { is: 'dead' } | { is: 'other'; email: string | null } | { is: 'failed'; message: string };

export function ConfirmEmailPage() {
  const { token = '' } = useParams();
  const { user, loading, setUser, signOut } = useAuth();
  const signInEnds = useSignInEnds();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** For whom this link was tried last. It works only once. */
  const tried = useRef<string | null>(null);
  const id = user?.id;

  const confirm = useCallback(async () => {
    setOutcome(null);
    try {
      const r = await api<{ user: CurrentUser }>('/auth/confirm-email', { method: 'POST', body: { token } });
      setUser(r.user);
      setOutcome({ is: 'done' });
    } catch (err) {
      // It was tried with a page that did not know yet that nobody is signed in any more.
      if (signInEnds(err)) return setUser(null);
      const status = err instanceof ApiError ? err.status : 0;
      if (status === 409) setOutcome({ is: 'other', email: ((err as ApiError).details as { email?: string } | undefined)?.email ?? null });
      else setOutcome(status === 404 || status === 410 ? { is: 'dead' } : { is: 'failed', message: errorMessage(err) });
    }
  }, [token, setUser, signInEnds]);

  useEffect(() => {
    if (loading || tried.current === `${token} ${id}`) return;
    tried.current = `${token} ${id}`;
    if (id) void confirm();
    // Somebody else may have better luck with it. The answer to the last person stays until then: it says whose link it is.
  }, [loading, token, id, confirm]);

  const onwards = (
    <Link className="btn btn-primary btn-block" to="/">
      Go to your projects
    </Link>
  );

  if (loading) {
    return (
      <AuthCard title="Confirm your address">
        <Waiting away={loading === 'away'} />
      </AuthCard>
    );
  }
  if (!user) {
    return (
      <AuthCard title="Confirm your address">
        <p className="muted small">Sign in to the account that the email is about. Then the address is confirmed.</p>
        <SignInForm forgot />
      </AuthCard>
    );
  }
  if (!outcome) {
    return (
      <AuthCard title="Confirm your address">
        <div className="spinner" role="status" aria-label="One moment" />
      </AuthCard>
    );
  }
  switch (outcome.is) {
    case 'done':
      return (
        <AuthCard title="Your address is confirmed">
          <p role="status">
            You sign in with <b>{user.email}</b>. If you ever forget your password, a link for a new one goes there.
          </p>
          {onwards}
        </AuthCard>
      );
    case 'dead':
      return (
        <AuthCard title="This link does not work any more">
          <p>It has been used, it is too old, or there is a newer one.</p>
          <p>
            {user.emailConfirmed ? (
              <>
                The address of your account is <b>{user.email}</b>, and it is confirmed.
              </>
            ) : (
              <>
                The address of your account is <b>{user.email}</b>, and it is not confirmed yet. You can get a new link on the page <Link to="/account">Account</Link>.
              </>
            )}
          </p>
          {onwards}
        </AuthCard>
      );
    case 'other':
      return (
        <AuthCard title="This link is for another account">
          <p>
            It confirms {outcome.email ? <b>{outcome.email}</b> : 'the address'} for another account than yours. You are signed in as <b>{user.name}</b> ({user.email}).
          </p>
          <button className="btn btn-primary btn-block btn-wrap" onClick={() => void signOut()}>
            Sign out and use the other account
          </button>
          <p className="small" style={{ textAlign: 'center' }}>
            <Link to="/">Go to your projects</Link>
          </p>
        </AuthCard>
      );
    case 'failed':
      return (
        <AuthCard title="Confirm your address">
          <Said error={outcome.message} />
          <button className="btn btn-block" onClick={() => void confirm()}>
            Try again
          </button>
        </AuthCard>
      );
  }
}
