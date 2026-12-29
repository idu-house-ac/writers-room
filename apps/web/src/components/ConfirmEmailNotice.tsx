import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NO_NAME, type CurrentUser, type MailResult } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { confirmAnswer, type Answer } from '../lib/accountWords';
import { focusAgain } from '../lib/focus';

const NOT_NOW = 'wr-not-now';

const putAway = (): string[] => {
  try {
    return (sessionStorage.getItem(NOT_NOW) ?? '').split(' ');
  } catch {
    return [];
  }
};

/** Sends the link with which somebody confirms the address of their account, and says what became of the email. */
export function ConfirmEmailButton({ label = 'Send me a link', className = 'btn btn-sm' }: { label?: string; className?: string }) {
  const { user } = useAuth();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function send() {
    setBusy(true);
    setAnswer(null);
    try {
      const { mail } = await api<{ mail: MailResult }>('/account/confirm-email', { method: 'POST', body: {} });
      setAnswer(confirmAnswer(mail, user!.email));
    } catch (err) {
      setAnswer({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 8, alignItems: 'flex-start' }}>
      {!answer?.ok && (
        <button type="button" className={className} disabled={busy} onClick={send}>
          {busy ? 'Sending…' : label}
        </button>
      )}
      <p className={`said ${answer && !answer.ok ? 'error' : 'small'}`} role="status">
        {answer?.text}
      </p>
    </div>
  );
}

function NameForm() {
  const { setUser } = useAuth();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setUser((await api<{ user: CurrentUser }>('/account', { method: 'PATCH', body: { name } })).user);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="stack" style={{ gap: 8 }} onSubmit={save}>
      <div className="row wrap">
        <input className="input notice-field" aria-label="Your name" placeholder="Your name" autoComplete="name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-sm" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/**
 * Asks for what is still missing in somebody's account: their name, and that the address is theirs. Nothing when nothing is
 * missing. It can be put away until the browser is opened the next time. `butAddress`: something else on the
 * page asks for the address already.
 */
export function ConfirmEmailNotice({ butAddress = false }: { butAddress?: boolean }) {
  const { user } = useAuth();
  const [away, setAway] = useState(putAway);
  const missing = user?.name === NO_NAME ? 'name' : user?.askToConfirm && !butAddress ? 'address' : null;
  const about = user && missing && !away.includes(`${missing}:${user.id}`) ? missing : null;
  // When it goes away, the keyboard goes to the next one, or to the headline of the page.
  const section = useRef<HTMLElement>(null);
  const last = useRef(about);
  useEffect(() => {
    if (last.current && last.current !== about) focusAgain(section.current, document.querySelector('main h1'));
    last.current = about;
  }, [about]);
  if (!user || !about) return null;

  const close = () => {
    const next = [...away, `${about}:${user.id}`];
    setAway(next);
    try {
      sessionStorage.setItem(NOT_NOW, next.join(' ').trim());
    } catch {
      /* then it is away until the page is loaded again */
    }
  };

  return (
    <section className="notice account-notice" ref={section} tabIndex={-1} aria-label={about === 'name' ? 'Your name' : 'Your email address'}>
      <div className="grow account-ask">
        {about === 'name' ? (
          <>
            <p>
              Others see you as <b>“{NO_NAME}”</b>. What is your name?
            </p>
            <NameForm />
          </>
        ) : (
          <>
            <p>
              <b>Is {user.email} your address?</b> Confirm it. Without that, you cannot get a new password by email when you forget yours.
            </p>
            <ConfirmEmailButton />
          </>
        )}
      </div>
      <button type="button" className="btn btn-ghost btn-icon" aria-label="Not now" title="Not now" onClick={close}>
        ✕
      </button>
    </section>
  );
}
