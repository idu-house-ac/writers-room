import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { NO_NAME, ROLE_DESCRIPTIONS, ROLE_LABELS, type CurrentUser, type InvitePreview } from '@writers-room/shared';
import { api, ApiError, errorMessage, isSignedOut } from '../api';
import { useAuth, useSignInEnds, Waiting, type CameFrom } from '../auth';
import { AuthCard } from '../components/AuthCard';
import { Invitations } from '../components/Invitations';
import { AddressField, PasswordField } from '../components/PasswordField';
import { Said } from '../components/Said';
import { ForgotLink, SignInForm } from '../components/SignInForm';
import { capital, inviterName } from '../lib/accountWords';
import { useAct } from '../lib/useAct';

/** What the server is told to join: with a new account, with the one that has the invited address, or with the one that is signed in. */
type Joining = { name: string; password: string } | { password: string } | { as: string };

export function AcceptInvitePage() {
  const { token = '' } = useParams();
  const { user, loading, setUser, signOut, check } = useAuth();
  useSignInEnds();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [problem, setProblem] = useState<{ unknown: boolean; message: string } | null>(null);
  const { busy, error, act } = useAct();
  /** The rest of this page is not about them any more. */
  const joined = useRef(false);
  const id = user?.id;

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const r = await api<{ invite: InvitePreview }>(`/auth/invites/${encodeURIComponent(token)}`);
      return r.invite;
    } catch (err) {
      setProblem({ unknown: err instanceof ApiError && err.status === 404, message: errorMessage(err) });
      return null;
    }
  }, [token]);

  // The answer also says whether whoever is looking is in the project already.
  useEffect(() => {
    if (loading || joined.current) return;
    let current = true;
    setInvite(null);
    void load().then((found) => current && setInvite(found));
    return () => {
      current = false;
    };
  }, [load, loading, id]);

  const join = (body: Joining) =>
    act('join', async () => {
      try {
        const r = await api<{ user: CurrentUser; projectId: string }>(`/auth/invites/${encodeURIComponent(token)}/accept`, { method: 'POST', body });
        joined.current = true;
        setUser(r.user);
        navigate(`/projects/${r.projectId}`, { replace: true });
      } catch (err) {
        if (isSignedOut(err)) setUser(null);
        // Something is not any more as this page shows it: who is signed in, or the invitation.
        else if (err instanceof ApiError && [404, 409, 410].includes(err.status)) {
          await check();
          const found = await load();
          if (found) setInvite(found);
        }
        throw err;
      }
    });

  if (problem) {
    return problem.unknown ? (
      <AuthCard title="This link leads to no invitation">
        <p>Perhaps a part of it got lost on the way. Open it once more from the message in which you got it, or copy all of it.</p>
        <p>It can also be that the invitation has ended, because whoever sent it can no longer invite people. Then ask somebody who writes there for a new one.</p>
        <Onwards />
      </AuthCard>
    ) : (
      <AuthCard title="Your invitation">
        <Said error={problem.message} />
        <button className="btn btn-block" onClick={() => void load().then(setInvite)}>
          Try again
        </button>
      </AuthCard>
    );
  }
  if (!invite || loading) {
    return (
      <AuthCard>
        <Waiting away={loading === 'away'} />
      </AuthCard>
    );
  }

  const { project, email } = invite;
  const inviter = inviterName(invite.invitedBy.name);

  if (invite.member && project) {
    // Whoever has joined comes back with the same link.
    if (invite.state === 'used') return <Navigate to={`/projects/${project.id}`} replace />;
    return (
      <AuthCard title="You are in this project already">
        {invite.state === 'open' && user?.email !== email && (
          <p>
            This invitation is for <b>{email}</b>. It has not been used up. Pass the link on to them.
          </p>
        )}
        <Link className="btn btn-primary btn-block btn-wrap" to={`/projects/${project.id}`}>
          Open {project.title}
        </Link>
      </AuthCard>
    );
  }

  if (invite.state === 'ended' || !project) {
    return (
      <AuthCard title="This invitation has ended">
        <p>It was withdrawn or declined, or whoever joined with it is not in the project any more. Nobody can join with it now. If you think that this is a mistake, ask {inviter}.</p>
        <Onwards />
      </AuthCard>
    );
  }

  if (invite.state === 'used') {
    const who = invite.joinedAs ? (
      <>
        Somebody joined with this invitation as <b className="in-one">{invite.joinedAs}</b>.
      </>
    ) : (
      <>
        <b>{email}</b> has joined with this invitation.
      </>
    );
    return user ? (
      <AuthCard title="This invitation has been used">
        <p>
          {who} You are signed in as <b>{user.name}</b> ({user.email}), and this account is not in <b>{project.title}</b>.
        </p>
        <p className="small muted">If you have another account, use that one. Otherwise ask {inviter} for an invitation of your own.</p>
        <Invitations />
        <button className="btn btn-primary btn-block btn-wrap" onClick={() => void signOut()}>
          Use another account
        </button>
        <p className="small" style={{ textAlign: 'center' }}>
          <Link to="/">Go to your projects</Link>
        </p>
      </AuthCard>
    ) : (
      <AuthCard title={`Sign in to open ${project.title}`}>
        <p className="muted small">{who} If that was you, sign in to go on.</p>
        <SignInForm email={invite.joinedAs ? '' : email} forgot onDone={() => navigate(`/projects/${project.id}`, { replace: true })} />
        <p className="small muted">If it was not you, ask {inviter} for an invitation of your own.</p>
      </AuthCard>
    );
  }

  const intro = (
    <div>
      <h1>You are invited</h1>
      <p className="muted invited-to" style={{ marginTop: 6 }}>
        {invite.invitedBy.name !== NO_NAME && (
          <>
            <b>{invite.invitedBy.name}</b> invited{' '}
          </>
        )}
        <b>{email}</b>
        {invite.invitedBy.name === NO_NAME && ' is invited'} to join <b>{project.title}</b> as <b>{ROLE_LABELS[invite.role]}</b>.
      </p>
      <p className="small faint" style={{ marginTop: 4 }}>
        {ROLE_DESCRIPTIONS[invite.role]}
      </p>
    </div>
  );

  if (invite.state === 'expired') {
    return (
      <AuthCard title="This invitation is too old">
        <p>
          It was for <b>{email}</b>, to join <b>{project.title}</b>. An invitation can be used for a few days only. {capital(inviter)} can send you a new one.
        </p>
        <Onwards />
      </AuthCard>
    );
  }

  if (user) {
    const mine = user.email === email;
    return (
      <AuthCard>
        {intro}
        {!mine && (
          <p className="notice">
            Here in this browser <b>{user.name}</b> ({user.email}) is signed in. Only one person can join with this invitation. If it is not meant for you, pass the link on.
          </p>
        )}
        <Said error={error} />
        <button className="btn btn-primary btn-block btn-wrap" disabled={Boolean(busy)} onClick={() => void join({ as: user.id })}>
          {busy ? 'Joining…' : mine ? `Join ${project.title}` : `Join as ${user.name} (${user.email})`}
        </button>
        {!mine && (
          <button className="btn btn-block btn-wrap" disabled={Boolean(busy)} onClick={() => void signOut()}>
            Use another account
          </button>
        )}
      </AuthCard>
    );
  }

  return (
    <AuthCard>
      {intro}
      <JoinForm key={email} email={email} known={invite.accountExists} inviter={inviter} busy={Boolean(busy)} onJoin={(body) => void join(body)}>
        <Said error={error} />
      </JoinForm>
      <p className="small" style={{ textAlign: 'center' }}>
        <Link to="/sign-in" state={{ from: `/invite/${token}` } satisfies CameFrom}>
          Join with an account that has another address
        </Link>
      </p>
    </AuthCard>
  );
}

/** Under a link with which nobody can join. Perhaps there is a newer invitation for whoever has opened it. */
function Onwards() {
  const { user } = useAuth();
  return (
    <>
      {user && <Invitations />}
      <p className="small" style={{ textAlign: 'center' }}>
        {user ? <Link to="/">Go to your projects</Link> : <Link to="/sign-in">Go to sign in</Link>}
      </p>
    </>
  );
}

/** For somebody who is not signed in: makes the account for the invited address, or uses it when it is there already. */
function JoinForm(props: { email: string; known: boolean; inviter: string; busy: boolean; onJoin: (body: Joining) => void; children: ReactNode }) {
  const { email, known, inviter, busy, onJoin, children } = props;
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    onJoin(known ? { password } : { name: name.trim(), password });
  }

  return (
    <form className="stack" style={{ gap: 14 }} onSubmit={onSubmit}>
      {known ? (
        <p className="small muted">You have an account already. Enter its password to join.</p>
      ) : (
        <div className="field">
          <label htmlFor="name">Your name</label>
          <input id="name" className="input" autoComplete="name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="As the others will see it" />
        </div>
      )}
      {/* Directly before the password: browsers save what stands there as the user name. */}
      <div className="stack" style={{ gap: 4 }}>
        <AddressField email={email} />
        {!known && (
          <p className="small faint">
            You will sign in with this address. If it is not yours, ask {inviter} for a new invitation.
          </p>
        )}
      </div>
      {known ? (
        <PasswordField key="known" label="Password" value={password} onChange={setPassword} autoFocus />
      ) : (
        <PasswordField key="new" label="Choose a password" value={password} onChange={setPassword} newFor={{ email, name }} />
      )}
      {children}
      <button className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Joining…' : known ? 'Sign in and join' : 'Create account and join'}
      </button>
      {known && <ForgotLink email={email} />}
    </form>
  );
}
