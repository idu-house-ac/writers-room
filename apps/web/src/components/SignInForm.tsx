import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { CurrentUser } from '@writers-room/shared';
import { errorMessage } from '../api';
import { useAuth } from '../auth';
import { PasswordField } from './PasswordField';

/** Email and password. Used on the sign-in page and over a script when nobody is signed in any more. */
export function SignInForm(props: { email?: string; focus?: boolean; onDone?: (user: CurrentUser) => void; forgot?: boolean; children?: ReactNode }) {
  const { email: known = '', focus = true, onDone, forgot = false, children } = props;
  const { signIn } = useAuth();
  const [email, setEmail] = useState(known);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await signIn(email.trim(), password);
      onDone?.(user);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={onSubmit} style={{ gap: 16 }}>
      <div className="field">
        <label htmlFor={id}>Email</label>
        <input id={id} className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={focus && !known} />
      </div>
      <PasswordField label="Password" value={password} onChange={setPassword} autoFocus={focus && Boolean(known)} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      {forgot && <ForgotLink email={email} />}
      {children}
    </form>
  );
}

/** Takes the address along, so that nobody has to type it twice. */
export function ForgotLink({ email }: { email: string }) {
  return (
    <p className="small" style={{ textAlign: 'center' }}>
      <Link to="/forgot-password" state={{ email }}>
        Forgot your password?
      </Link>
    </p>
  );
}
