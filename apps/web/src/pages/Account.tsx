import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { STANDING_LABELS, type AccountDetails, type CurrentUser, type MailResult } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth, useSignInEnds } from '../auth';
import { Avatar } from '../components/Avatar';
import { ConfirmEmailButton } from '../components/ConfirmEmailNotice';
import { PasswordField } from '../components/PasswordField';
import { Said } from '../components/Said';
import { TopBar } from '../components/TopBar';
import { confirmAnswer, OWN_STANDING, plural } from '../lib/accountWords';
import { useAct } from '../lib/useAct';

export function AccountPage() {
  const { user } = useAuth();
  const signInEnds = useSignInEnds();
  const [details, setDetails] = useState<AccountDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A new password ends the links that are on their way, so what the page says about them goes as well. */
  const [passwords, setPasswords] = useState(0);

  const load = useCallback(async () => {
    try {
      setDetails((await api<{ account: AccountDetails }>('/account')).account);
      setError(null);
    } catch (err) {
      if (!signInEnds(err)) setError(errorMessage(err));
    }
  }, [signInEnds]);
  useEffect(() => void load(), [load]);

  if (!user) return null;
  return (
    <>
      <TopBar />
      <main className="page account-page">
        <div className="row" style={{ gap: 14, marginBottom: 20 }}>
          <Avatar user={user} size="lg" />
          <div>
            <h1>Your account</h1>
            <p className="muted small">
              <b>{STANDING_LABELS[user.standing]}.</b> {OWN_STANDING[user.standing]}
            </p>
          </div>
        </div>
        {error && (
          <div className="stack" style={{ marginBottom: 16, alignItems: 'flex-start' }}>
            <p className="notice notice-error" role="alert">
              {error}
            </p>
            <button className="btn" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        <div className="stack" style={{ gap: 16 }}>
          <Name user={user} />
          <Address passwords={passwords} user={user} details={details} onChange={load} />
          <Password
            user={user}
            onChange={() => {
              setPasswords((n) => n + 1);
              return load();
            }}
          />
          <Elsewhere details={details} onChange={load} />
        </div>
      </main>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card panel stack" aria-label={title} style={{ gap: 12 }}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Name({ user }: { user: CurrentUser }) {
  const { setUser } = useAuth();
  const [name, setName] = useState(user.name);
  const { busy, error, done, act } = useAct();

  function save(e: FormEvent) {
    e.preventDefault();
    void act('name', async () => {
      const r = await api<{ user: CurrentUser }>('/account', { method: 'PATCH', body: { name: name.trim() } });
      setUser(r.user);
      setName(r.user.name);
      return 'Your new name is saved.';
    });
  }

  return (
    <Section title="Name">
      <form className="stack" onSubmit={save}>
        <div className="field">
          <label htmlFor="account-name">How others see you</label>
          <div className="row wrap">
            <input id="account-name" className="input grow" autoComplete="name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn" disabled={Boolean(busy) || name.trim() === user.name}>
              {busy ? 'Saving…' : 'Save name'}
            </button>
          </div>
        </div>
        <Said error={error} done={done} />
      </form>
    </Section>
  );
}

function Address({ passwords, user, details, onChange }: { passwords: number; user: CurrentUser; details: AccountDetails | null; onChange: () => Promise<void> }) {
  const [changing, setChanging] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, done, act, clear } = useAct();
  const sends = details?.sendsEmail;
  useEffect(() => clear(), [passwords, clear]);

  function change(e: FormEvent) {
    e.preventDefault();
    const to = email.trim();
    void act('email', async () => {
      const { mail } = await api<{ mail: MailResult }>('/account/email', { method: 'POST', body: { email: to, password } });
      if (mail !== 'sent') throw new Error(confirmAnswer(mail, to).text);
      setChanging(false);
      setEmail('');
      setPassword('');
      await onChange();
      return `An email is on its way to ${to}. If it does not arrive, look into the folder for spam.`;
    });
  }

  return (
    <Section title="Email address">
      <div className="row wrap">
        <b className="break">{user.email}</b>
        <span className={`badge${user.emailConfirmed ? ' badge-live' : ''}`}>{user.emailConfirmed ? 'Confirmed' : 'Not confirmed'}</span>
      </div>
      <p className="small muted">You sign in with it. Only the Owners of your projects and the administrators can see it.</p>

      {!user.emailConfirmed && sends && (
        <>
          <p>When you confirm that it is yours, you can get a new password by email if you ever forget yours.</p>
          <ConfirmEmailButton key={passwords} label="Send me a link to confirm it" className="btn" />
        </>
      )}

      {details?.newEmail && (
        <p className="notice">
          You want to change it to <b className="break">{details.newEmail}</b>. That happens when you open the link in the email that went there, while you are signed in to this account. Until then everything stays as it is.
        </p>
      )}

      {sends === false && (
        <p className="small muted">
          This server does not send emails yet, so you cannot change the address yourself.
          {!user.emailConfirmed &&
            (user.standing === 'admin' ? (
              <>
                {' '}
                If it is wrong, you can correct it on the page <Link to="/people">People</Link>.
              </>
            ) : (
              ' If it is wrong, an administrator can correct it.'
            ))}
        </p>
      )}

      {sends &&
        (changing ? (
          <form className="stack" style={{ gap: 14 }} onSubmit={change}>
            <div className="field">
              <label htmlFor="account-email">New address</label>
              <input id="account-email" className="input" type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            </div>
            <PasswordField label="Your password" value={password} onChange={setPassword} />
            <p className="small muted">We send a link to the new address. It counts from the moment you open that link while you are signed in to this account.</p>
            <Said error={error} />
            <div className="row wrap">
              <button className="btn btn-primary" disabled={Boolean(busy)}>
                {busy ? 'Sending…' : 'Send the link'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setChanging(false);
                  setPassword('');
                  clear();
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div>
            <button
              className="btn"
              onClick={() => {
                clear();
                setChanging(true);
              }}
            >
              Change address
            </button>
          </div>
        ))}
      <Said done={done} />
    </Section>
  );
}

function Password({ user, onChange }: { user: CurrentUser; onChange: () => Promise<void> }) {
  const { setUser } = useAuth();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  /** The fields start anew after each change, without a word about the empty ones. */
  const [round, setRound] = useState(0);
  const { busy, error, done, act } = useAct();

  function change(e: FormEvent) {
    e.preventDefault();
    void act('password', async () => {
      const r = await api<{ user: CurrentUser }>('/account/password', { method: 'POST', body: { current, password } });
      setUser(r.user);
      setCurrent('');
      setPassword('');
      setRound((n) => n + 1);
      await onChange();
      return 'You have a new password. Everywhere else you are signed out.';
    });
  }

  return (
    <Section title="Password">
      <form className="stack" style={{ gap: 14 }} onSubmit={change} key={round}>
        {/* For the browser, so that it saves the new password with the right address. */}
        <input className="sr-only" type="email" autoComplete="username" readOnly tabIndex={-1} aria-hidden="true" value={user.email} />
        <PasswordField label="Present password" value={current} onChange={setCurrent} />
        <PasswordField label="New password" value={password} onChange={setPassword} newFor={user} />
        <p className="small muted">With a new password you are signed out in all other browsers.</p>
        <Said error={error} />
        <div>
          <button className="btn" disabled={Boolean(busy)}>
            {busy ? 'Saving…' : 'Change password'}
          </button>
        </div>
      </form>
      <Said done={done} />
    </Section>
  );
}

function Elsewhere({ details, onChange }: { details: AccountDetails | null; onChange: () => Promise<void> }) {
  const { busy, error, done, act } = useAct();
  const others = details?.otherSessions;

  const end = () =>
    void act('elsewhere', async () => {
      await api('/account/sign-out-others', { method: 'POST', body: {} });
      await onChange();
      return 'You are signed out everywhere else.';
    });

  return (
    <Section title="Other computers and phones">
      {others === undefined ? null : others === 0 ? (
        <p>You are signed in only here.</p>
      ) : (
        <>
          <p>You are signed in in {plural(others, 'other browser')} as well.</p>
          <div>
            <button className="btn" disabled={Boolean(busy)} onClick={end}>
              {busy ? 'One moment…' : 'Sign out everywhere else'}
            </button>
          </div>
        </>
      )}
      <p className="small muted">
        Each browser keeps copies of the scripts that you have opened there. Those are not removed from here, but when you sign out on that computer, or when somebody else signs in there. On a computer that is not yours, always sign out yourself.
      </p>
      <Said error={error} done={done} />
    </Section>
  );
}
