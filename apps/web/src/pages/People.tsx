import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { STANDING_DESCRIPTIONS, STANDING_LABELS, STANDINGS, type PeopleList, type Person, type Standing } from '@writers-room/shared';
import { api, ApiError, errorMessage } from '../api';
import { useAuth, useSignInEnds } from '../auth';
import { Avatar } from '../components/Avatar';
import { Dialog } from '../components/Dialog';
import { LinkToCopy } from '../components/LinkToCopy';
import { Said } from '../components/Said';
import { TopBar } from '../components/TopBar';
import { closing, inOrder, plural, standingChange } from '../lib/accountWords';
import { focusAgain, inView } from '../lib/focus';
import { timeAgo } from '../lib/time';
import { useAct } from '../lib/useAct';

export function PeoplePage() {
  const { user } = useAuth();
  return (
    <>
      <TopBar />
      <main className="page people-page">
        <h1>People</h1>
        {user?.standing === 'admin' ? (
          <People />
        ) : (
          <p style={{ marginTop: 12 }}>
            Only administrators see this page. <Link to="/">Go to your projects</Link>
          </p>
        )}
      </main>
    </>
  );
}

/** What is said above the list, because the card or the section that it is about has moved or gone. */
interface News {
  error?: string;
  done?: ReactNode;
}
type OnList = (list: PeopleList, news?: News) => void;
type OnRefused = (err: unknown, id?: string) => Promise<void>;

/** In which part of the page this person stands, or a project without an Owner. */
const placeOf = (list: PeopleList | null, id?: string) => {
  const person = list?.people.find((one) => one.id === id);
  return person ? (person.closedAt ? 'closed' : 'open') : list?.withoutOwner.length ? 'projects' : 'nowhere';
};

function People() {
  const { check } = useAuth();
  const signInEnds = useSignInEnds();
  const [list, setList] = useState<PeopleList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [news, setNews] = useState<News | null>(null);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!news) return;
    inView(top.current);
    focusAgain(top.current);
  }, [news]);

  const load = useCallback(async () => {
    try {
      setList(await api<PeopleList>('/people'));
      setError(null);
    } catch (err) {
      if (!signInEnds(err)) setError(errorMessage(err));
    }
  }, [signInEnds]);
  useEffect(() => void load(), [load]);

  const onList: OnList = (next, news) => {
    setList(next);
    setNews(news ?? null);
  };
  /** Something was refused, most likely because it is not any more as this page shows it. */
  const onRefused: OnRefused = async (err, id) => {
    if (!(err instanceof ApiError)) return;
    if (err.code === 'admins_only') return check();
    if (err.status !== 404 && err.status !== 409) return;
    const next = await api<PeopleList>('/people').catch(() => null);
    if (next) onList(next, placeOf(next, id) === placeOf(list, id) ? undefined : { error: err.message });
  };

  if (!list) {
    return error ? (
      <div className="stack" style={{ marginTop: 16, alignItems: 'flex-start' }}>
        <Said error={error} />
        <button className="btn" onClick={() => void load()}>
          Try again
        </button>
      </div>
    ) : (
      <div className="spinner" role="status" aria-label="Loading" />
    );
  }

  const open = inOrder(list.people.filter((person) => !person.closedAt));
  const closed = inOrder(list.people.filter((person) => person.closedAt));
  const admins = open.filter(({ standing }) => standing === 'admin').length;
  const unconfirmed = open.some((person) => !person.emailConfirmed);
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="stack" ref={top} tabIndex={-1}>
        <p className="muted small">Everybody who has an account here. Accounts are only made by invitation: open a project and click “Share”.</p>
        <Said {...news} />
      </div>

      {list.toCheck && <WhoIsOnTheTeam onList={onList} onRefused={onRefused} />}
      {admins === 1 && (
        <p className="notice">
          There is only one administrator. Make somebody whom you trust one as well: if the only one forgets their password{list.sendsEmail ? ' and cannot get into their mailbox' : ''}, a new one can only be set with a command on the server.
        </p>
      )}
      {!list.sendsEmail ? (
        <p className="notice">Writers Room does not send emails yet, so links have to be passed on by hand. The guide for the server says how to change that, under “Sending emails”.</p>
      ) : (
        unconfirmed && <p className="notice">Some addresses are not confirmed. Whoever has one of those cannot get a new password by email, and has to ask you for a link. If you know that an address is theirs, say so here.</p>
      )}
      {list.withoutOwner.length > 0 && <WithoutOwner list={list} onList={onList} onRefused={onRefused} />}

      <section aria-label="Accounts" className="stack" style={{ gap: 12 }}>
        {open.map((person) => (
          <PersonCard key={person.id} person={person} onlyAdmin={admins === 1 && person.standing === 'admin'} onList={onList} onRefused={onRefused} />
        ))}
      </section>

      {closed.length > 0 && (
        <section className="stack" aria-label="Closed accounts" style={{ gap: 12 }}>
          <h2>Closed accounts</h2>
          {closed.map((person) => (
            <ClosedCard key={person.id} person={person} onList={onList} onRefused={onRefused} />
          ))}
        </section>
      )}

      <section className="card panel stack" aria-label="Who can do what">
        <h2>Who can do what</h2>
        <div className="role-help">
          {STANDINGS.map((standing) => (
            <div key={standing} style={{ display: 'contents' }}>
              <b>{STANDING_LABELS[standing]}</b>
              <span>{STANDING_DESCRIPTIONS[standing]}</span>
            </div>
          ))}
        </div>
        <p className="small muted">What somebody can do in a project depends on their role there. That is set in the project, under “Share”.</p>
      </section>
    </div>
  );
}

/** `useAct` for something that is done to a person or a project in the list. */
function useChange(onRefused: OnRefused) {
  const { act, ...rest } = useAct();
  const change = (what: string, work: () => Promise<string | void>, id?: string) =>
    act(what, () =>
      work().catch(async (err: unknown) => {
        await onRefused(err, id);
        throw err;
      }),
    );
  return { ...rest, change };
}

interface Changing {
  onList: OnList;
  onRefused: OnRefused;
}

function WhoIsOnTheTeam({ onList, onRefused }: Changing) {
  const { busy, error, change } = useChange(onRefused);
  return (
    <section className="card panel stack to-check" aria-label="Who is on your team?">
      <h2>Who is on your team?</h2>
      <p>
        Only the team can start projects and invite people. The update has put everybody on the team who was an Owner of a project, and made everybody else a guest. Look through the list, and change what is not right.
      </p>
      <Said error={error} />
      <div>
        <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => void change('checked', async () => onList(await api<PeopleList>('/people/checked', { method: 'POST', body: {} }), { done: 'Good. You can change it at any time.' }))}>
          This is right
        </button>
      </div>
    </section>
  );
}

function WithoutOwner({ list, onList, onRefused }: Changing & { list: PeopleList }) {
  const { busy, error, change } = useChange(onRefused);
  return (
    <section className="card panel stack" aria-label="Projects without an Owner">
      <h2>Projects without an Owner</h2>
      <p className="small muted">Nobody can invite people to them or change roles. You can become their Owner. Everybody in the project is told, and you can then read the script.</p>
      {list.withoutOwner.map(({ id, title, members }) => (
        <div className="row wrap member-row" key={id}>
          <div className="grow">
            <b className="break">{title}</b>
            <div className="small muted">{plural(members, 'person is', 'people are')} in it</div>
          </div>
          <button
            className="btn btn-sm"
            disabled={Boolean(busy)}
            onClick={() =>
              void change(id, async () => {
                const next = await api<PeopleList>(`/people/projects/${id}/own`, { method: 'POST', body: {} });
                onList(next, {
                  done: (
                    <>
                      You are now the Owner of {title}. <Link to={`/projects/${id}`}>Open it</Link>
                    </>
                  ),
                });
              })
            }
          >
            {busy === id ? 'One moment…' : 'Become Owner'}
          </button>
        </div>
      ))}
      <Said error={error} />
    </section>
  );
}

const facts = (person: Person) => [
  person.lastSeenAt ? `Last here ${timeAgo(person.lastSeenAt)}` : 'Not here yet',
  person.projects ? `in ${plural(person.projects, 'project')}` : 'in no project',
  `account since ${new Date(person.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`,
];

function Who({ person, badge }: { person: Person; badge: ReactNode }) {
  const { user } = useAuth();
  return (
    <div className="row grow person-who">
      <Avatar user={person} size="lg" />
      <div className="grow">
        <div className="break">
          <b>{person.name}</b> {person.id === user?.id && <span className="faint small">(you)</span>}
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <span className="small break">{person.email}</span>
          {badge}
        </div>
        <div className="small muted">{facts(person).join(' · ')}</div>
      </div>
    </div>
  );
}

/** What is open under somebody's name. */
type Open = { is: 'standing'; to: Standing } | { is: 'theirs' } | { is: 'correct' } | { is: 'link'; link?: string } | { is: 'close' };

function PersonCard({ person, onlyAdmin, onList, onRefused }: Changing & { person: Person; onlyAdmin: boolean }) {
  const { user, check } = useAuth();
  const [open, setOpen] = useState<Open | null>(null);
  const [email, setEmail] = useState('');
  const { busy, error, done, change, clear } = useChange(onRefused);
  const card = useRef<HTMLElement>(null);
  /** The button that has opened something here, and the one that was pressed in it. */
  const opener = useRef<Element | null>(null);
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    if (!busy && opener.current) focusAgain(pressed.current, opener.current, card.current);
  }, [busy, open]);
  const me = person.id === user?.id;
  const { name } = person;
  const path = `/people/${person.id}`;

  const show = (next: Open | null) => {
    if (next) opener.current = document.activeElement;
    clear();
    setOpen(next);
  };
  const act = (what: string, work: () => Promise<string | void>) => {
    pressed.current = document.activeElement;
    void change(what, work, person.id);
  };
  const save = (what: string, body: { standing?: Standing; email?: string; confirm?: string }, then: string) =>
    act(what, async () => {
      onList(await api<PeopleList>(path, { method: 'PATCH', body }));
      setOpen(null);
      // The page itself depends on what the person signed in is.
      if (me) await check();
      return then;
    });

  const cancel = (
    <button type="button" className="btn btn-ghost" onClick={() => show(null)}>
      Cancel
    </button>
  );
  const box = (text: ReactNode, buttons: ReactNode) => (
    <div className="stack person-box">
      <p>{text}</p>
      <Said error={error} />
      <div className="row wrap">
        {buttons}
        {cancel}
      </div>
    </div>
  );

  return (
    <article className="card panel stack person" aria-label={name} ref={card} tabIndex={-1} onKeyDown={(e) => e.key === 'Escape' && open && show(null)}>
      <div className="row wrap" style={{ gap: 12 }}>
        <Who person={person} badge={<span className={`badge${person.emailConfirmed ? ' badge-live' : ''}`}>{person.emailConfirmed ? 'Confirmed' : 'Not confirmed'}</span>} />
        <select
          className="select person-standing"
          aria-label={`What ${name} is here`}
          title={onlyAdmin ? 'There has to be an administrator. Make somebody else one first.' : undefined}
          disabled={onlyAdmin || Boolean(busy)}
          value={open?.is === 'standing' ? open.to : person.standing}
          onChange={(e) => {
            const to = e.target.value as Standing;
            show(to === person.standing ? null : { is: 'standing', to });
          }}
        >
          {STANDINGS.map((standing) => (
            <option key={standing} value={standing}>
              {STANDING_LABELS[standing]}
            </option>
          ))}
        </select>
      </div>

      {(!person.emailConfirmed || !me) && (
        <div className="row wrap" style={{ gap: 8 }}>
          {!person.emailConfirmed && (
            <>
              <button className="btn btn-sm" aria-expanded={open?.is === 'theirs'} onClick={() => show({ is: 'theirs' })}>
                This address is {me ? 'mine' : 'theirs'}
              </button>
              <button
                className="btn btn-sm"
                aria-expanded={open?.is === 'correct'}
                onClick={() => {
                  setEmail(person.email);
                  show({ is: 'correct' });
                }}
              >
                Correct the address
              </button>
            </>
          )}
          {!me && (
            <>
              <button className="btn btn-sm" aria-expanded={open?.is === 'link'} onClick={() => show({ is: 'link' })}>
                Link for a new password
              </button>
              <button className="btn btn-sm btn-danger" onClick={() => show({ is: 'close' })}>
                Close account
              </button>
            </>
          )}
        </div>
      )}

      {open?.is === 'standing' &&
        box(
          standingChange(person, open.to, me),
          <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => save('standing', { standing: open.to }, `${name} is now: ${STANDING_LABELS[open.to]}.`)}>
            {busy ? 'Saving…' : 'Change'}
          </button>,
        )}

      {open?.is === 'theirs' &&
        box(
          me ? (
            <>
              Is <b className="break">{person.email}</b> your own mailbox? Links for a new password then go there.
            </>
          ) : (
            <>
              Do you know that {name} reads the emails that go to <b className="break">{person.email}</b>? Links for a new password then go there, and whoever reads them can sign in as {name}.
            </>
          ),
          <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => save('theirs', { confirm: person.email }, 'The address is confirmed.')}>
            {busy ? 'Saving…' : me ? 'Yes, it is mine' : 'Yes, it is theirs'}
          </button>,
        )}

      {open?.is === 'correct' && (
        <form
          className="stack person-box"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            const to = email.trim();
            save('correct', { email: to }, me ? `You sign in with ${to} from now on.` : `${name} signs in with ${to} from now on. They are told so in Writers Room. If they cannot get in, tell them yourself.`);
          }}
        >
          <div className="field">
            <label htmlFor={`email-${person.id}`}>The right address of {name}</label>
            <input id={`email-${person.id}`} className="input" type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </div>
          <p className="small muted">{me ? 'You then sign in' : `${name} then signs in`} with this address. The password stays the same.</p>
          <Said error={error} />
          <div className="row wrap">
            <button className="btn btn-primary" disabled={Boolean(busy) || email.trim().toLowerCase() === person.email.toLowerCase()}>
              {busy ? 'Saving…' : 'Save address'}
            </button>
            {cancel}
          </div>
        </form>
      )}

      {open?.is === 'link' &&
        (open.link ? (
          <div className="stack person-box">
            <p>
              Send this link to {name}, and to nobody else: <b>whoever has it can sign in as {name}.</b> It works once, for 24 hours.
            </p>
            <LinkToCopy link={open.link} label={`Link with which ${name} chooses a new password`} />
            <div>
              <button className="btn btn-ghost" onClick={() => show(null)}>
                Close
              </button>
            </div>
          </div>
        ) : (
          box(
            `Has ${name} asked you for this? You get a link with which they choose a new password. Pass it on in a way that only reaches them. ${name} is told that you have made it.`,
            <button
              className="btn btn-primary"
              disabled={Boolean(busy)}
              onClick={() => act('link', async () => setOpen({ is: 'link', link: (await api<{ link: string }>(`${path}/password-link`, { method: 'POST', body: {} })).link }))}
            >
              {busy ? 'One moment…' : 'Make the link'}
            </button>,
          )
        ))}

      {open?.is === 'close' && (
        <Dialog title={`Close the account of ${name}?`} onClose={() => show(null)}>
          <div className="stack" style={{ gap: 14 }}>
            <ul className="stack" style={{ margin: 0, paddingLeft: 18 }}>
              {closing(person).map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
            <Said error={error} />
            <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-ghost" onClick={() => show(null)} autoFocus>
                Cancel
              </button>
              {/* This card goes away with it: closed accounts stand at the end of the page. */}
              <button className="btn btn-danger" disabled={Boolean(busy)} onClick={() => act('close', async () => onList(await api<PeopleList>(`${path}/close`, { method: 'POST', body: {} }), { done: `The account of ${name} is closed. It stands at the end of this page now.` }))}>
                {busy ? 'Closing…' : 'Close account'}
              </button>
            </div>
          </div>
        </Dialog>
      )}

      <Said error={open ? null : error} done={done} />
    </article>
  );
}

function ClosedCard({ person, onList, onRefused }: Changing & { person: Person }) {
  const { busy, error, change } = useChange(onRefused);
  return (
    <article className="card panel stack person" aria-label={person.name}>
      <div className="row wrap" style={{ gap: 12 }}>
        <Who person={person} badge={<span className="badge">Closed {timeAgo(person.closedAt!)}</span>} />
        <button className="btn btn-sm" disabled={Boolean(busy)} onClick={() => void change('open', async () => onList(await api<PeopleList>(`/people/${person.id}/open`, { method: 'POST', body: {} }), { done: `The account of ${person.name} is open again.` }), person.id)}>
          {busy ? 'Opening…' : 'Open again'}
        </button>
      </div>
      <Said error={error} />
    </article>
  );
}
