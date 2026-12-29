import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { CurrentUser } from '@writers-room/shared';
import { api, ApiError, errorMessage } from '../api';
import { useAuth } from '../auth';
import { AuthCard } from '../components/AuthCard';
import { AddressField, PasswordField } from '../components/PasswordField';
import { Said } from '../components/Said';
import { useAct } from '../lib/useAct';

const isDead = (err: unknown) => err instanceof ApiError && (err.status === 404 || err.status === 410);

export function ResetPasswordPage() {
  const { token = '' } = useParams();
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [account, setAccount] = useState<{ name: string; email: string } | null>(null);
  const [dead, setDead] = useState(false);
  const [away, setAway] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const { busy, error, act } = useAct();

  const load = useCallback(() => {
    let current = true;
    setAway(null);
    api<{ name: string; email: string }>(`/auth/reset-password/${encodeURIComponent(token)}`).then(
      (found) => current && setAccount(found),
      (err) => {
        if (!current) return;
        if (isDead(err)) setDead(true);
        else setAway(errorMessage(err));
      },
    );
    return () => {
      current = false;
    };
  }, [token]);
  useEffect(load, [load]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void act('save', async () => {
      try {
        const r = await api<{ user: CurrentUser }>('/auth/reset-password', { method: 'POST', body: { token, password } });
        setUser(r.user);
        navigate('/', { replace: true });
      } catch (err) {
        if (!isDead(err)) throw err;
        setDead(true);
      }
    });
  }

  if (dead) {
    return (
      <AuthCard title="This link does not work any more">
        <p>It has been used, it is too old, or there is a newer one. Your password is what it was before you opened this page.</p>
        <Link className="btn btn-primary btn-block" to="/forgot-password">
          Get a new link
        </Link>
        <p className="small" style={{ textAlign: 'center' }}>
          <Link to="/sign-in">Back to sign in</Link>
        </p>
      </AuthCard>
    );
  }
  if (!account) {
    return (
      <AuthCard title="Choose a new password">
        {away ? (
          <>
            <Said error={away} />
            <button className="btn btn-block" onClick={load}>
              Try again
            </button>
          </>
        ) : (
          <div className="spinner" role="status" aria-label="Loading" />
        )}
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a new password">
      <form className="stack" onSubmit={onSubmit} style={{ gap: 16 }}>
        <p className="muted small">
          For the account of <b>{account.name}</b>. After that you are signed in here, and signed out everywhere else.
        </p>
        {user && user.email !== account.email && (
          <p className="notice">
            Here in this browser <b>{user.name}</b> ({user.email}) is signed in. This page is about another account and signs that one in instead.
          </p>
        )}
        <AddressField email={account.email} />
        <PasswordField label="New password" value={password} onChange={setPassword} newFor={account} autoFocus />
        <Said error={error} />
        <button className="btn btn-primary btn-block" disabled={Boolean(busy)}>
          {busy ? 'Saving…' : 'Save and sign in'}
        </button>
      </form>
    </AuthCard>
  );
}
