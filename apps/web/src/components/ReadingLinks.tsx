// The second view of the Share window: links with which somebody can read the script without an account.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { can, isSentTo, MOST_READER, MOST_WATERMARK, NO_NAME, sentTo, type LinkLasts, type LinkReads, type ProjectDetail, type ReadLink, type SnapshotPage, type SnapshotSummary } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { snapshotName } from '../history/names';
import { focusAgain, inView } from '../lib/focus';
import { copyText, CopyLink } from './copy';
import { Question } from './Question';
import { openedText, readsText, stateText, withText } from './readingLinks';
import { listOf, ownersOf } from './sharing';

const LASTS: Record<LinkLasts, string> = { week: 'for a week', month: 'for a month', always: 'until you stop it' };

interface Props {
  project: ProjectDetail;
  onChange: (project: ProjectDetail) => void;
  /** Something is not as this window shows it. Says whether this person is still in the project. */
  onWrong: () => Promise<boolean>;
  signInEnds?: (err: unknown) => boolean;
}

export function ReadingLinks({ project, onChange, onWrong, signInEnds }: Props) {
  const { user } = useAuth();
  const { links } = project;
  const [making, setMaking] = useState(links.length === 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ place: string; text: string } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  /** `copied`: null = nobody has tried. */
  const [shown, setShown] = useState<{ id: string; address: string; copied: boolean | null } | null>(null);
  const latest = useRef({ project, onChange });
  latest.current = { project, onChange };
  const headline = useRef<HTMLHeadingElement>(null);

  /** What was pressed last. When it is gone afterwards, the keyboard goes to the headline of the list. */
  const pressed = useRef<Element | null>(null);
  /** `place`: the id of a link, or 'form'. Says whether it worked. */
  async function run(place: string, work: () => Promise<void>): Promise<boolean> {
    pressed.current = document.activeElement;
    setBusy(place);
    setError(null);
    try {
      await work();
      return true;
    } catch (err) {
      if (!signInEnds?.(err) && (await onWrong())) setError({ place, text: errorMessage(err) });
      return false;
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => {
    if (busy || !pressed.current) return;
    focusAgain(pressed.current, headline.current);
    pressed.current = null;
  }, [busy]);
  const take = (next: ReadLink[]) => latest.current.onChange({ ...latest.current.project, links: next });

  if (!can(project.myRole, 'manage_members')) {
    return <p className="muted">Only Owners can make reading links: {listOf(ownersOf(project.members))}. You can also download a PDF and send that yourself: File, then Download.</p>;
  }

  const make = async (choices: Choices) => {
    await run('form', async () => {
      const r = await api<{ links: ReadLink[]; link: { id: string; address: string } }>(`/projects/${project.id}/links`, { method: 'POST', body: choices });
      take(r.links);
      setShown({ ...r.link, copied: null });
      setMaking(false);
    });
  };
  const copy = (link: ReadLink) =>
    run(link.id, async () => {
      const { address } = await api<{ address: string }>(`/projects/${project.id}/links/${link.id}/address`);
      setShown({ id: link.id, address, copied: await copyText(address) });
    });
  const stop = async (link: ReadLink) => {
    const done = await run(link.id, async () => take((await api<{ links: ReadLink[] }>(`/projects/${project.id}/links/${link.id}`, { method: 'DELETE' })).links));
    if (done) setAsking(null);
  };
  const renew = (link: ReadLink) => run(link.id, async () => take((await api<{ links: ReadLink[] }>(`/projects/${project.id}/links/${link.id}/renew`, { method: 'POST' })).links));

  const working = links.filter(({ state }) => state === 'works');
  const ended = links.filter(({ state }) => state !== 'works');
  const row = (link: ReadLink) => {
    const mine = link.createdBy.id === user?.id;
    const works = link.state === 'works';
    const special = works && withText(link);
    return (
      <div className="member" key={link.id}>
        <div className="member-row wrap">
          <div className="grow" style={{ minWidth: 200 }}>
            <div>{link.reader}</div>
            <div className="small muted">
              {readsText(link)} · {stateText(link)}
              {link.state !== 'broken' && ` · ${openedText(link)}`}
              {!mine && ` · made by ${link.createdBy.name}`}
            </div>
            {special && <div className="small muted">{special}</div>}
          </div>
          {works && mine && (
            <button type="button" className="btn btn-sm" aria-label={`Copy reading link for ${link.reader}`} disabled={busy === link.id} onClick={() => void copy(link)}>
              Copy reading link
            </button>
          )}
          {works && (
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-danger"
              aria-label={`Stop the link for ${link.reader}`}
              disabled={busy === link.id}
              onClick={() => {
                setError(null);
                setShown(null);
                setAsking(link.id);
              }}
            >
              Stop
            </button>
          )}
          {link.canRenew && mine && (
            <button type="button" className="btn btn-sm" aria-label={`Make the link for ${link.reader} work for another month`} disabled={busy === link.id} onClick={() => void renew(link)}>
              Make it work for another month
            </button>
          )}
        </div>
        {works && asking === link.id && (
          <Question
            text={`Stop the link for ${link.reader}? It opens nothing any more.${link.buttons ? ' A PDF that they have downloaded stays with them.' : ''}`}
            yes="Stop it"
            danger
            busy={busy === link.id}
            error={error?.place === link.id ? error.text : null}
            onYes={() => void stop(link)}
            onNo={() => setAsking(null)}
          />
        )}
        {asking !== link.id && error?.place === link.id && (
          <p className="error" role="alert">
            {error.text}
          </p>
        )}
        {works && shown?.id === link.id && <Address key={shown.address} reader={link.reader} {...shown} />}
      </div>
    );
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <p className="small muted">
        Somebody with a reading link can read the script without an account, also on a phone. They see the script with its title, or the name of the project if the title page has none, and your name, and what a draft from History is called. They see nothing else: no comments, no other versions, nobody’s account. The link also works for whoever they pass it on to.
      </p>
      {project.archivedAt && <p className="notice">This project is archived. As long as it is, reading links open nothing.</p>}
      {!project.canMakeLinks ? (
        <p className="notice">Reading links cannot be made yet, because the server still has the example value for SESSION_SECRET. Whoever looks after the server can change that.</p>
      ) : making ? (
        <NewLink project={project} busy={busy === 'form'} error={error?.place === 'form' ? error.text : null} onMake={make} onCancel={links.length ? () => setMaking(false) : null}>
          {user?.name === NO_NAME && (
            <p className="notice">
              Whoever opens the link does not read whom it is from, because you are still called “{NO_NAME}”. <Link to="/account">Enter your own name</Link> first.
            </p>
          )}
        </NewLink>
      ) : (
        <div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setShown(null);
              setError(null);
              setMaking(true);
            }}
          >
            New reading link
          </button>
        </div>
      )}
      <section aria-label="Reading links">
        <h3 style={{ marginBottom: 6 }} tabIndex={-1} ref={headline}>
          Reading links
        </h3>
        {/* It may be gone from this list when somebody else has just stopped it. */}
        {error && error.place !== 'form' && !working.some(({ id }) => id === error.place) && !ended.some(({ id }) => id === error.place) && (
          <p className="error" role="alert">
            {error.text}
          </p>
        )}
        {working.length ? working.map(row) : <p className="small muted">{ended.length ? 'None of them works any more.' : 'No reading links yet.'}</p>}
      </section>
      {ended.length > 0 && (
        <section aria-label="Ended">
          <h3 style={{ marginBottom: 6 }}>Ended</h3>
          {ended.map(row)}
        </section>
      )}
    </div>
  );
}

function Address({ reader, address, copied }: { reader: string; address: string; copied: boolean | null }) {
  return (
    <div className="notice notice-ok stack" ref={inView}>
      <p role="status">Send this link to {reader} yourself. Writers Room does not send it.</p>
      <CopyLink link={address} label={`Reading link for ${reader}`} button="Copy reading link" about="" copied={copied} />
      <div>
        <a href={address} target="_blank" rel="noopener">
          See what they see
        </a>{' '}
        <span className="muted">You do not count when you open it.</span>
      </div>
    </div>
  );
}

interface Choices {
  reader: string;
  reads: LinkReads;
  draft?: string;
  titlePage: boolean;
  watermark: string | null;
  buttons: boolean;
  lasts: LinkLasts;
}

function NewLink(props: { project: ProjectDetail; busy: boolean; error: string | null; onMake: (choices: Choices) => Promise<void>; onCancel: (() => void) | null; children?: ReactNode }) {
  const { project, busy, error, onMake, onCancel } = props;
  const id = useId();
  const [reader, setReader] = useState('');
  const [reads, setReads] = useState<LinkReads>('now');
  const [drafts, setDrafts] = useState<SnapshotSummary[] | string | null>(null);
  const [draft, setDraft] = useState('');
  const [titlePage, setTitlePage] = useState(true);
  const [marked, setMarked] = useState(false);
  /** Null: the same as for whom the link is. */
  const [mark, setMark] = useState<string | null>(null);
  const [buttons, setButtons] = useState(true);
  const [lasts, setLasts] = useState<LinkLasts>('month');
  const first = useRef<HTMLInputElement>(null);
  // Not when the window has just been opened: then the keyboard is on its headline.
  useEffect(() => {
    if (onCancel) first.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (reads !== 'draft' || Array.isArray(drafts)) return;
    let gone = false;
    api<SnapshotPage>(`/projects/${project.id}/snapshots?list=named`).then(
      ({ snapshots }) => {
        if (gone) return;
        setDrafts(snapshots);
        setDraft((now) => now || (snapshots[0]?.id ?? ''));
      },
      (err: unknown) => !gone && setDrafts(errorMessage(err)),
    );
    return () => {
      gone = true;
    };
    // Asked for again each time that somebody chooses it, and not each time that an answer comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reads, project.id]);

  const name = reader.trim();
  const watermark = mark ?? Array.from(name).slice(0, MOST_WATERMARK).join('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) void onMake({ reader: name, reads, ...(reads === 'draft' && { draft }), titlePage, watermark: marked ? watermark : null, buttons, lasts });
  };
  const radio = (value: LinkReads, label: string, about: ReactNode) => (
    <div className="choice">
      <input type="radio" id={`${id}-${value}`} name={`${id}-reads`} checked={reads === value} aria-describedby={`${id}-${value}-about`} onChange={() => setReads(value)} />
      <label htmlFor={`${id}-${value}`}>{label}</label>
      <div id={`${id}-${value}-about`} className="small muted">
        {about}
      </div>
    </div>
  );
  const box = (which: string, label: string, checked: boolean, set: (on: boolean) => void, about?: ReactNode) => (
    <div className="choice">
      <input type="checkbox" id={`${id}-${which}`} checked={checked} aria-describedby={about ? `${id}-${which}-about` : undefined} onChange={(e) => set(e.target.checked)} />
      <label htmlFor={`${id}-${which}`}>{label}</label>
      {about && (
        <div id={`${id}-${which}-about`} className="small muted">
          {about}
        </div>
      )}
    </div>
  );
  return (
    <form className="stack" style={{ gap: 16 }} onSubmit={submit} aria-label="New reading link">
      {props.children}
      <div className="field">
        <label htmlFor={`${id}-reader`}>For whom</label>
        <input id={`${id}-reader`} ref={first} className="input" required maxLength={MOST_READER} autoComplete="off" placeholder="Dana Reed" value={reader} onChange={(e) => setReader(e.target.value)} aria-describedby={`${id}-reader-about`} />
        <span id={`${id}-reader-about`} className="small muted">
          {reads === 'now' ? 'Only people in this project see this.' : 'Only Owners see this.'}
        </span>
      </div>
      <fieldset className="choices">
        <legend>What they read</legend>
        {radio('now', 'The script as it is right now', <>It stays like this, whatever you write afterwards. History keeps it as the draft “{sentTo(name || '…')}”.</>)}
        {radio('draft', 'A draft from History', reads === 'draft' ? <Drafts drafts={drafts} draft={draft} onPick={setDraft} /> : 'One that somebody has given a name.')}
        {radio('newest', 'Always the newest script', 'They also see what you change later, and scenes that are half finished.')}
      </fieldset>
      <fieldset className="choices">
        <legend>How they see it</legend>
        {box('title-page', 'With the title page', titlePage, setTitlePage)}
        {box(
          'mark',
          'A name across every page',
          marked,
          setMarked,
          marked && (
            <span className="row wrap">
              <input className="input" style={{ width: 220 }} aria-label="Name across every page" required maxLength={MOST_WATERMARK} autoComplete="off" value={watermark} onChange={(e) => setMark(e.target.value)} />
              They see this name.
            </span>
          ),
        )}
        {box('buttons', 'Show buttons for downloading and printing', buttons, setButtons, 'Whoever can read a script can also copy it. A name across every page shows whose copy it is.')}
      </fieldset>
      <div className="field" style={{ maxWidth: 220 }}>
        <label htmlFor={`${id}-lasts`}>It works</label>
        <select id={`${id}-lasts`} className="select" value={lasts} onChange={(e) => setLasts(e.target.value as LinkLasts)}>
          {Object.entries(LASTS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p className="error" role="alert" ref={inView}>
          {error}
        </p>
      )}
      <div className="row">
        <button className="btn btn-primary" aria-disabled={busy} disabled={reads === 'draft' && !draft}>
          {busy ? 'One moment…' : 'Make the link'}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function Drafts({ drafts, draft, onPick }: { drafts: SnapshotSummary[] | string | null; draft: string; onPick: (id: string) => void }) {
  if (drafts === null) return <span role="status">Looking for the drafts…</span>;
  if (typeof drafts === 'string') return <span className="error" role="alert">{drafts}</span>;
  if (!drafts.length) return <>There is none yet. Give the script a name in History first, for example “Second draft”.</>;
  const name = drafts.find(({ id }) => id === draft)?.name;
  return (
    <span className="row wrap">
      <select className="select" aria-label="Draft" value={draft} onChange={(e) => onPick(e.target.value)}>
        {drafts.map((one) => (
          <option key={one.id} value={one.id}>
            {snapshotName(one)}
          </option>
        ))}
      </select>
      {name && !isSentTo(name) && 'They see this name.'}
    </span>
  );
}
