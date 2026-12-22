import { useState, type FormEvent, type ReactNode } from 'react';
import type { CurrentUser } from '@writers-room/shared';
import { errorMessage } from '../api';
import { useAuth } from '../auth';

/** Email and password. Used on the sign-in page and over a script when the session has ended. */
export function SignInForm({ email: known = '', focus = true, onDone, children }: { email?: string; focus?: boolean; onDone: (user: CurrentUser) => void; children?: ReactNode }) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState(known);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await signIn(email, password));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={onSubmit} style={{ gap: 16 }}>
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={focus && !known} />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input id="password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} autoFocus={focus && Boolean(known)} />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      {children}
    </form>
  );
}
