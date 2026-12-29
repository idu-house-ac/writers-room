import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { api } from '../api';
import { AuthCard } from '../components/AuthCard';
import { Said } from '../components/Said';
import { useAct } from '../lib/useAct';

type Mail = 'on' | 'off' | 'trouble';

/** The way that always works, whatever becomes of emails. */
const ASK = 'ask an administrator of Writers Room: they can make you a link for a new password. If you do not know who that is, ask the person who invited you to pass it on.';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState((useLocation().state as { email?: string } | null)?.email ?? '');
  const [asked, setAsked] = useState<{ email: string; mail: Mail } | null>(null);
  const { busy, error, act } = useAct();

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void act('ask', async () => {
      const { mail } = await api<{ mail: Mail }>('/auth/forgot-password', { method: 'POST', body: { email: email.trim() } });
      setAsked({ email: email.trim(), mail });
    });
  }

  return (
    <AuthCard title="A new password">
      {asked ? (
        <div className="stack" role="status" style={{ gap: 12 }}>
          {asked.mail === 'on' && (
            <>
              <p className="notice notice-ok">
                If there is an account for <b>{asked.email}</b>, an email is on its way that says how to go on.
              </p>
              <p className="small muted">If nothing arrives within a few minutes, look into the folder for spam. If it is not there either, {ASK}</p>
            </>
          )}
          {asked.mail === 'off' && <p className="notice">This server does not send emails yet. Please {ASK}</p>}
          {asked.mail === 'trouble' && (
            <>
              <p className="notice">Emails do not go out reliably right now, so one may not reach you. Better {ASK}</p>
              <p className="small muted">
                If there is an account for <b>{asked.email}</b>, Writers Room has tried to send an email there that says how to go on.
              </p>
            </>
          )}
          {asked.mail !== 'on' && <p className="small muted">If you are the administrator yourself: the guide for the server says how, under “Somebody has forgotten the password”.</p>}
          <p className="small" style={{ textAlign: 'center' }}>
            <button type="button" className="link" onClick={() => setAsked(null)}>
              Use another address
            </button>
          </p>
        </div>
      ) : (
        <form className="stack" onSubmit={onSubmit} style={{ gap: 16 }}>
          <p className="muted small">Enter the address with which you sign in.</p>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </div>
          <Said error={error} />
          <button className="btn btn-primary btn-block" disabled={Boolean(busy)}>
            {busy ? 'One moment…' : 'Go on'}
          </button>
        </form>
      )}
      <p className="small" style={{ textAlign: 'center' }}>
        <Link to="/sign-in">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}
