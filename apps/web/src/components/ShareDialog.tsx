import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { can, NO_NAME, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLES, type InviteSummary, type MailResult, type MemberSummary, type ProjectDetail, type Role } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { focusAgain, inView, useKeptFocus } from '../lib/focus';
import { timeAgo } from '../lib/time';
import { Avatar } from './Avatar';
import { copyText, CopyLink } from './copy';
import { Dialog } from './Dialog';
import { Question } from './Question';
import { ReadingLinks } from './ReadingLinks';
import { inviteAnswer, INVITED_AS, leaveQuestion, listOf, mayBecomeOwner, NOT_IN_IT, notInIt, ownersOf, removeQuestion, roleQuestion } from './sharing';

/** Where in the window something is asked, answered or went wrong: a member or an invitation by its id, or one of these. */
type Place = string | 'form' | 'leave' | 'load';
type Asking = { place: Place; what: 'remove' | 'withdraw' | 'leave' } | { place: Place; what: 'role'; to: Role };
interface Answer {
  place: Place;
  text: string;
  email: string;
  link: string;
  /** null: nobody has tried. */
  copied: boolean | null;
  /** An email with the link is on its way. */
  sent?: boolean;
}

export function ShareDialog(props: {
  project: ProjectDetail;
  onClose: () => void;
  onChange: (project: ProjectDetail) => void;
  /** This person has left the project. */
  onLeft: () => void;
  /** Somebody has removed them. Without this the window says so. */
  onGone?: () => void;
  /** Takes care of it when nobody is signed in any more. */
  signInEnds?: (err: unknown) => boolean;
  /** Which of its two views is shown first. */
  view?: 'people' | 'links';
}) {
  const { project, onClose, onChange, onLeft } = props;
  const { user } = useAuth();
  const me = user?.id ?? '';
  const iAmAdmin = user?.standing === 'admin';
  const canManage = can(project.myRole, 'manage_members');
  const [view, setView] = useState(props.view ?? 'people');
  const linksButton = useRef<HTMLButtonElement>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('writer');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ place: Place; text: string } | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);

  const latest = useRef({ project, onChange, onGone: props.onGone });
  latest.current = { project, onChange, onGone: props.onGone };
  const open = useRef(true);
  /** Others may have joined, left or been invited since the project was opened. Returns what went wrong. */
  const load = useCallback(async (): Promise<string | null> => {
    try {
      const r = await api<{ project: ProjectDetail }>(`/projects/${project.id}`);
      if (open.current) latest.current.onChange(r.project);
      return null;
    } catch (err) {
      if (!notInIt(err)) return errorMessage(err);
      if (open.current) latest.current.onGone?.();
      return NOT_IN_IT;
    }
  }, [project.id]);
  useEffect(() => {
    open.current = true;
    void load().then((text) => text && setError({ place: 'load', text }));
    return () => {
      open.current = false;
    };
  }, [load]);

  /** For the reading links: something is not any more as they show it. Says whether this person is still in the project. */
  const onWrong = async () => {
    const text = await load();
    if (text === NOT_IN_IT) setError({ place: 'load', text });
    return text !== NOT_IN_IT;
  };

  /** What was pressed last, and the headline above it: the keyboard goes back there. */
  const pressed = useRef<{ button: Element | null; headline?: Element | null } | null>(null);
  async function run(place: Place, work: () => Promise<void>) {
    const button = document.activeElement;
    pressed.current = { button, headline: button?.closest('section')?.querySelector('h3') };
    setBusy(place);
    setError(null);
    setAnswer(null);
    try {
      await work();
      setAsking(null);
    } catch (err) {
      if (props.signInEnds?.(err)) return;
      // Most likely something is not any more as this window shows it.
      const out = (await load()) === NOT_IN_IT;
      setError(out ? { place: 'load', text: NOT_IN_IT } : { place, text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => {
    if (busy || !pressed.current) return;
    focusAgain(pressed.current.button, pressed.current.headline);
    pressed.current = null;
  }, [busy]);
  const onFocus = useKeptFocus(project);
  const ask = (next: Asking | null) => {
    setAsking(next);
    setError(null);
    if (next) setAnswer(null);
  };
  const isThere = (place: Place) =>
    place === 'form' ? canManage : [...project.members, ...(canManage ? project.invites : [])].some(({ id }) => id === (place === 'leave' ? me : place));
  /** At the top when its place has gone, for example an invitation with which somebody has just joined. */
  const failed = (place: Place) => (error && (isThere(error.place) ? error.place : 'load') === place ? error.text : null);
  const applyInvites = (invites: InviteSummary[]) => latest.current.onChange({ ...latest.current.project, invites });

  const invite = (e: FormEvent) => {
    e.preventDefault();
    ask(null);
    const to = email.trim().toLowerCase();
    void run('form', async () => {
      const r = await api<{ invites: InviteSummary[]; link: string; mail: MailResult }>(`/projects/${project.id}/invites`, { method: 'POST', body: { email: to, role } });
      applyInvites(r.invites);
      const account = r.invites.find((invitation) => invitation.email === to)?.account ?? null;
      setAnswer({ place: 'form', text: inviteAnswer(r.mail, to, account, iAmAdmin), email: to, link: r.link, copied: null, sent: r.mail === 'sent' });
      // They can be typing the next one already.
      setEmail((now) => (now.trim().toLowerCase() === to ? '' : now));
    });
  };

  const sendAgain = (invitation: InviteSummary) =>
    run(invitation.id, async () => {
      const r = await api<{ invites: InviteSummary[]; link: string; mail: MailResult }>(`/projects/${project.id}/invites/${invitation.id}/resend`, { method: 'POST' });
      applyInvites(r.invites);
      setAnswer({ place: invitation.id, text: inviteAnswer(r.mail, invitation.email, invitation.account, iAmAdmin), email: invitation.email, link: r.link, copied: null, sent: r.mail === 'sent' });
    });

  const newLink = (invitation: InviteSummary) =>
    run(invitation.id, async () => {
      const r = await api<{ invites: InviteSummary[]; link: string }>(`/projects/${project.id}/invites/${invitation.id}/link`, { method: 'POST' });
      applyInvites(r.invites);
      setAnswer({ place: invitation.id, text: `Send this link to ${invitation.email} yourself.`, email: invitation.email, link: r.link, copied: await copyText(r.link) });
    });

  const withdraw = (invitation: InviteSummary) =>
    run(invitation.id, async () => {
      const r = await api<{ invites: InviteSummary[] }>(`/projects/${project.id}/invites/${invitation.id}`, { method: 'DELETE' });
      applyInvites(r.invites);
    });

  const changeRole = (member: MemberSummary, to: Role) =>
    run(member.id, async () => {
      const r = await api<{ project: ProjectDetail }>(`/projects/${project.id}/members/${member.id}`, { method: 'PATCH', body: { role: to } });
      latest.current.onChange(r.project);
    });

  const remove = (member: MemberSummary) =>
    run(member.id, async () => {
      const r = await api<{ project: ProjectDetail }>(`/projects/${project.id}/members/${member.id}`, { method: 'DELETE' });
      latest.current.onChange(r.project);
    });

  const leave = () =>
    run('leave', async () => {
      await api(`/projects/${project.id}/members/${me}`, { method: 'DELETE' });
      onLeft();
    });

  const answered = (place: Place) =>
    answer?.place === place &&
    // The link is worth nothing any more once somebody has joined with it, said no or withdrawn it.
    project.invites.some((invitation) => invitation.email === answer.email) && (
      <div className={`notice stack${answer.sent ? ' notice-ok' : ''}`}>
        <p role="status">{answer.text}</p>
        <CopyLink key={answer.link} link={answer.link} label={`Invitation link for ${answer.email}`} button="Copy invitation link" about="It works for 7 days, for one person." copied={answer.copied} />
      </div>
    );

  const linkText = (invitation: InviteSummary) => (invitation.expired && !project.sendsEmail ? 'New invitation link' : 'Copy invitation link');
  const guests = project.members.filter((m) => canManage && !m.closed && m.role !== 'owner' && !mayBecomeOwner(m, iAmAdmin)).map((m) => m.name);
  const owners = ownersOf(project.members);

  const people = (
    <>
      {canManage && (
        <form onSubmit={invite} className="stack" style={{ gap: 10 }}>
          {user?.name === NO_NAME && (
            <p className="notice">
              Your invitations say that they are from “{NO_NAME}”. <Link to="/account">Enter your own name</Link> first, so that people know who is writing to them.
            </p>
          )}
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <div className="field grow" style={{ minWidth: 200 }}>
              <label htmlFor="inv-email">Email address</label>
              <input id="inv-email" className="input" type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
            </div>
            <div className="field" style={{ width: 150 }}>
              <label htmlFor="inv-role">Role</label>
              <select id="inv-role" className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {INVITED_AS.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
            <button className="btn btn-primary" disabled={busy === 'form'}>
              {busy === 'form' ? 'One moment…' : project.sendsEmail ? 'Send invitation' : 'Make an invitation link'}
            </button>
          </div>
          {failed('form') && <p className="error" role="alert">{failed('form')}</p>}
          {answered('form')}
          <div className="role-help">
            {INVITED_AS.map((r) => (
              <div key={r} style={{ display: 'contents' }}>
                <b>{ROLE_LABELS[r]}</b>
                <span>{ROLE_DESCRIPTIONS[r]}</span>
              </div>
            ))}
          </div>
          <p className="small muted">To make somebody an Owner, change their role below once they have joined.</p>
          <p className="small">
            Somebody who only wants to read it, without an account?{' '}
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                setView('links');
                linksButton.current?.focus();
              }}
            >
              Make a reading link
            </button>
          </p>
        </form>
      )}

      <section aria-label="Members">
        <h3 style={{ marginBottom: 6 }} tabIndex={-1}>
          In this project
        </h3>
        {project.members.map((m) => {
          const mine = m.id === me;
          // The question goes with the right to ask it.
          const picked = canManage && asking?.place === m.id && asking.what === 'role' ? asking.to : null;
          const question = picked && picked !== m.role ? roleQuestion(m, picked, me, project) : null;
          const removing = canManage && asking?.place === m.id && asking.what === 'remove';
          return (
            <div className="member" key={m.id}>
              <div className="member-row wrap">
                <Avatar user={m} size="lg" />
                <div className="grow" style={{ minWidth: 180 }}>
                  <div className="truncate">
                    {m.name} {mine && <span className="faint small">(you)</span>}
                  </div>
                  {(m.email || m.closed) && (
                    <div className="small muted truncate" title={m.email}>
                      {m.closed && <span className="badge">Account closed</span>} {m.email}
                    </div>
                  )}
                </div>
                {canManage ? (
                  <>
                    <select
                      className="select btn-sm"
                      style={{ width: 140 }}
                      aria-label={`Role for ${m.name}`}
                      value={picked ?? m.role}
                      disabled={busy === m.id}
                      onChange={(e) => {
                        const to = e.target.value as Role;
                        ask(to === m.role ? null : { place: m.id, what: 'role', to });
                      }}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r} disabled={r === 'owner' && !mayBecomeOwner(m, iAmAdmin)}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                    {!mine && (
                      <button type="button" className="btn btn-ghost btn-sm btn-danger" aria-label={`Remove ${m.name}`} disabled={busy === m.id} onClick={() => ask({ place: m.id, what: 'remove' })}>
                        Remove
                      </button>
                    )}
                  </>
                ) : (
                  <span className="badge">{ROLE_LABELS[m.role]}</span>
                )}
              </div>
              {picked && question && (
                <Question key={picked} text={question.text} yes={question.button} busy={busy === m.id} error={failed(m.id)} keepFocus onYes={() => void changeRole(m, picked)} onNo={() => ask(null)} />
              )}
              {removing && (
                <Question
                  text={removeQuestion(m, project.title, project)}
                  yes={`Remove ${m.name}`}
                  danger
                  busy={busy === m.id}
                  error={failed(m.id)}
                  onYes={() => void remove(m)}
                  onNo={() => ask(null)}
                />
              )}
              {!question && !removing && failed(m.id) && <p className="error" role="alert">{failed(m.id)}</p>}
            </div>
          );
        })}
        {guests.length > 0 && (
          <p className="small muted" style={{ marginTop: 8 }}>
            Only people on the team can be Owners. An administrator can put {listOf(guests)} on it.
          </p>
        )}
        {!canManage && owners.length > 0 && (
          <p className="small muted" style={{ marginTop: 8 }}>
            Only Owners can invite people and change roles: {listOf(owners)}.
          </p>
        )}
      </section>

      {canManage && (
        <section aria-label="Open invitations">
          <h3 style={{ marginBottom: 6 }} tabIndex={-1}>
            Open invitations
          </h3>
          {project.invites.length === 0 ? (
            <p className="small faint">No open invitations.</p>
          ) : (
            project.invites.map((invitation) => (
              <div className="member" key={invitation.id}>
                <div className="member-row wrap">
                  <span className="avatar avatar-lg" style={{ background: 'var(--surface-3)', color: 'var(--muted)' }} aria-hidden="true">
                    ✉
                  </span>
                  <div className="grow" style={{ minWidth: 180 }}>
                    <div className="truncate" title={invitation.email}>
                      {invitation.email} {invitation.account && <span className="faint small">({invitation.account.name})</span>}
                    </div>
                    <div className="small muted">
                      {ROLE_LABELS[invitation.role]} · invited by {invitation.invitedBy.name} {timeAgo(invitation.createdAt)} ·{' '}
                      {invitation.expired ? <span className="error">expired, no link works any more</span> : `good until ${new Date(invitation.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}
                    </div>
                  </div>
                  {project.sendsEmail && (
                    <button type="button" className="btn btn-sm" aria-label={`Send again to ${invitation.email}`} disabled={busy === invitation.id} onClick={() => void sendAgain(invitation)}>
                      Send again
                    </button>
                  )}
                  {/* Without emails, both would do the same. */}
                  <button type="button" className="btn btn-sm" aria-label={`${linkText(invitation)} for ${invitation.email}`} disabled={busy === invitation.id} onClick={() => void newLink(invitation)}>
                    {linkText(invitation)}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-danger"
                    aria-label={`Withdraw the invitation to ${invitation.email}`}
                    disabled={busy === invitation.id}
                    onClick={() => ask({ place: invitation.id, what: 'withdraw' })}
                  >
                    Withdraw
                  </button>
                </div>
                {asking?.place === invitation.id && (
                  <Question
                    text={`Withdraw the invitation to ${invitation.email}? The links they have been sent stop working.`}
                    yes="Withdraw it"
                    danger
                    busy={busy === invitation.id}
                    error={failed(invitation.id)}
                    onYes={() => void withdraw(invitation)}
                    onNo={() => ask(null)}
                  />
                )}
                {asking?.place !== invitation.id && failed(invitation.id) && <p className="error" role="alert">{failed(invitation.id)}</p>}
                {answered(invitation.id)}
              </div>
            ))
          )}
        </section>
      )}

      {project.members.some((m) => m.id === me) && (
        <section aria-label="Leave">
          <button type="button" className="btn btn-ghost btn-sm btn-danger" onClick={() => ask({ place: 'leave', what: 'leave' })}>
            Leave this project
          </button>
          {asking?.what === 'leave' && (
            <Question
              text={leaveQuestion(project.title, project.myRole, me, canManage ? project : null)}
              yes="Leave"
              danger
              busy={busy === 'leave'}
              error={failed('leave')}
              onYes={() => void leave()}
              onNo={() => ask(null)}
            />
          )}
        </section>
      )}
    </>
  );

  return (
    <Dialog title={`Share ${project.title}`} onClose={onClose} wide>
      <div
        className="stack"
        style={{ gap: 22 }}
        onFocus={onFocus}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !asking || !isThere(asking.place)) return;
          // Only the question goes away, not the window.
          e.stopPropagation();
          ask(null);
        }}
      >
        <div className="views" role="group" aria-label="What to share">
          <button type="button" className="btn btn-sm" aria-pressed={view === 'people'} onClick={() => setView('people')}>
            People
          </button>
          <button type="button" className="btn btn-sm" aria-pressed={view === 'links'} ref={linksButton} onClick={() => setView('links')}>
            Reading links
          </button>
        </div>
        {failed('load') && <p className="error" role="alert" ref={inView}>{failed('load')}</p>}
        {view === 'links' && <ReadingLinks project={project} onChange={onChange} onWrong={onWrong} signInEnds={props.signInEnds} />}
        {view === 'people' && people}
      </div>
    </Dialog>
  );
}
