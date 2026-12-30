import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { can, ROLE_LABELS, type ProjectDetail, type Role } from '@writers-room/shared';
import { api, ApiError, errorMessage } from '../api';
import { OTHER_PERSON, useAuth, useSignInEnds } from '../auth';
import { AskBeforeLeaving } from '../comments/AskBeforeLeaving';
import type { HalfWritten } from '../comments/useUnsent';
import { copyText } from '../components/copy';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Invitations } from '../components/Invitations';
import { clearCopies, type LeftWords } from '../components/leftCopies';
import { LostScript, lostScripts, type Lost } from '../components/LostScript';
import { listOf, ownersOf } from '../components/sharing';
import { TopBar } from '../components/TopBar';
import { OpenScript, type Notice } from '../editor/collab';
import { EditorScreen } from '../editor/EditorScreen';
import { COMMENT_LEFT, Words } from '../editor/Notices';
import { typeface } from '../editor/typeface';
import { LEAVING } from '../lib/signOut';

const loadProject = (id: string) => api<{ project: ProjectDetail }>(`/projects/${id}`).then((r) => r.project);

/** Another address is another page: nothing of what was said about one project is shown for the next. */
export function ProjectPage() {
  const { id = '' } = useParams();
  return <Project key={id} id={id} />;
}

function Project({ id }: { id: string }) {
  const { user, setUser } = useAuth();
  const me = useRef(user);
  me.current = user;
  const [opened, setOpened] = useState<{ project: ProjectDetail; script: OpenScript } | null>(null);
  /** Null while there is nothing wrong; `closed` when there is no such project, or this person is not in it. */
  const [error, setError] = useState<{ closed: true } | { closed: false; text: string } | null>(null);
  const [left, setLeft] = useState<LeftWords | null>(null);
  const [lost, setLost] = useState<Lost[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  /** Goes up when the script has to be opened anew. */
  const [round, setRound] = useState(0);

  // Signing in again as the same person leaves the script open, with what was written in it.
  useEffect(() => {
    let current = true;
    let script: OpenScript | null = null;
    setError(null);
    setLeft(null);
    setLost([]);
    void (async () => {
      try {
        const ready = typeface();
        const project = await loadProject(id);
        if (!current || !me.current) return;
        [script] = await Promise.all([OpenScript.open(project, me.current), ready]);
        if (!current) return script.destroy();
        setOpened({ project, script });
        if (import.meta.env.DEV) (window as unknown as { __wrScript?: OpenScript }).__wrScript = script;
      } catch (err) {
        if (!current) return;
        if (err instanceof ApiError && err.status === 401) setUser(null);
        else {
          const gone = err instanceof ApiError && err.status === 404;
          setError(gone ? { closed: true } : { closed: false, text: errorMessage(err) });
          if (!gone || !me.current) return;
          void clearCopies(id, me.current.id).then((words) => current && setLeft(words), console.error);
          void lostScripts(id, me.current).then((found) => current && setLost(found), console.error);
        }
      }
    })();
    return () => {
      current = false;
      setOpened(null);
      script?.destroy();
    };
  }, [id, user?.id, round, setUser]);

  const setProject = useCallback((change: (project: ProjectDetail) => ProjectDetail) => setOpened((o) => o && { ...o, project: change(o.project) }), []);

  const reopen = useCallback(() => setRound((n) => n + 1), []);
  if (error) {
    return (
      <CannotOpen
        id={id}
        why={
          lost.length ? (
            lost.map((script, i) => <LostScript {...script} key={i} />)
          ) : error.closed ? (
            <NoWayIn id={id} />
          ) : (
            <p className="notice notice-error" role="alert">
              {error.text}
            </p>
          )
        }
        left={left}
        onTryAgain={reopen}
      />
    );
  }
  if (!opened) return <div className="editor-loading">Opening script…</div>;
  return <OpenProject {...opened} onProject={setProject} notices={notices} onNotices={setNotices} onReopen={reopen} />;
}

/** Instead of the script. Whoever is not in the project may well be invited to it. */
function CannotOpen({ id, why, left, onTryAgain }: { id: string; why: ReactNode; left: LeftWords | null; onTryAgain: () => void }) {
  useSignInEnds();
  return (
    <>
      <TopBar />
      <main className="page" style={{ maxWidth: 720 }}>
        <div className="page-notes">
          <Invitations onJoined={(joined) => joined === id && onTryAgain()} />
        </div>
        {why}
        {left && (
          <>
            <p style={{ marginTop: 16 }}>This browser has words of yours that may never have reached the server. Copy them if you want to keep them.</p>
            <Words text={left.text} onCopied={left.forget} />
          </>
        )}
        <div className="row" style={{ marginTop: 16 }}>
          <button className="btn" onClick={onTryAgain}>
            Try again
          </button>
          <Link to="/">Back to projects</Link>
        </div>
      </main>
    </>
  );
}

/** For somebody who was sent the address of a script instead of an invitation. */
function NoWayIn({ id }: { id: string }) {
  const { user, signOut } = useAuth();
  const field = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const request = `Please invite me to this script in Writers Room: ${location.origin}/projects/${id}\nMy address there is ${user?.email}. Open the script, click Share, and invite exactly this address.`;
  return (
    <section className="stack" aria-label="No access">
      <h1>You can’t open this script</h1>
      <p role="alert">
        Either it does not exist, or you are not in the project. You are signed in as <b>{user?.email}</b>.
      </p>
      <p>If somebody sent you this address, ask them to invite exactly this address: in Writers Room they click Share. You can send them this:</p>
      <textarea ref={field} className="input" readOnly rows={3} value={request} aria-label="A message to whoever sent you here" onFocus={(e) => e.target.select()} />
      <div className="row">
        <button className="btn btn-primary btn-sm" onClick={async () => setCopied(await copyText(request, field.current))}>
          Copy this message
        </button>
        {copied && (
          <span className="small muted" role="status">
            Copied
          </span>
        )}
      </div>
      <p>If you have another account, use that one. After signing in you come to this script.</p>
      <div className="row">
        <button className="btn btn-sm" onClick={() => void signOut({ from: `/projects/${id}` })}>
          Use another account
        </button>
      </div>
    </section>
  );
}

const roleText = (role: Role) =>
  `Your role in this project is now ${ROLE_LABELS[role]}. ${can(role, 'edit') ? 'You can edit the script.' : can(role, 'comment') ? 'You can read and comment, but not edit.' : 'You can read the script and its comments, but not change anything.'}`;

function OpenProject(props: {
  project: ProjectDetail;
  script: OpenScript;
  onProject: (change: (project: ProjectDetail) => ProjectDetail) => void;
  notices: Notice[];
  onNotices: (change: (notices: Notice[]) => Notice[]) => void;
  onReopen: () => void;
}) {
  const { project, script, onProject, notices, onNotices } = props;
  const { user } = useAuth();
  const navigate = useNavigate();
  const { refusal, status } = useSyncExternalStore(script.subscribe, script.getState);
  const reopen = useRef(props.onReopen);
  reopen.current = props.onReopen;
  const tell = useCallback((notice: Notice) => onNotices((list) => [...list, notice]), [onNotices]);
  const halfWritten: HalfWritten = useRef('');
  const openAnew = useCallback(() => {
    if (halfWritten.current) tell({ text: COMMENT_LEFT, words: halfWritten.current });
    reopen.current();
  }, [tell]);

  useEffect(() => script.onNotice(tell), [script, tell]);

  /** Who is in the project, their roles and its title. An older answer does not replace a newer one. */
  const asked = useRef(0);
  const refresh = useCallback(() => {
    const turn = ++asked.current;
    loadProject(project.id).then((p) => turn === asked.current && onProject(() => p), console.error);
  }, [project.id, onProject]);
  useEffect(() => script.onLive((message) => message.type === 'project' && refresh()), [script, refresh]);
  /** While there was no connection, nobody could tell this page. */
  const wasAway = useRef(false);
  useEffect(() => {
    if (status === 'offline') wasAway.current = true;
    if (!wasAway.current || (status !== 'saved' && status !== 'readonly')) return;
    wasAway.current = false;
    refresh();
  }, [status, refresh]);

  // Nobody goes away from here without a word while there is something that neither the server nor this browser has.
  useEffect(() => {
    const object = (event: Event) => script.unsaved && !script.getState().kept && event.preventDefault();
    const occasions = [LEAVING, OTHER_PERSON];
    for (const occasion of occasions) window.addEventListener(occasion, object);
    return () => {
      for (const occasion of occasions) window.removeEventListener(occasion, object);
    };
  }, [script]);

  /** This person has left the project. When there are words that the server does not have, also in a comment, this page shows them as soon as it is refused. */
  const onLeft = useCallback(async () => {
    if (script.unsaved || halfWritten.current) return;
    await script.forget();
    navigate('/');
  }, [script, navigate]);

  useEffect(() => {
    const onRole = (role: Role) => {
      // What was still on its way when that was decided is not in the script.
      const lost = !can(role, 'edit') && script.unsaved;
      onNotices((list) => list.filter(({ until }) => until !== 'other role' && !(until === 'editing' && can(role, 'edit'))));
      onProject((p) => ({ ...p, myRole: role }));
      refresh();
      tell({ text: roleText(role), until: 'other role' });
      if (lost && !script.getState().kept) {
        const words = script.unsent();
        tell({ text: `Your last changes may not be in the script.${words && ' Copy these words if you want to keep them.'}`, words });
      }
      // The page must not go on showing what nobody else has. Opened anew, it says what this browser holds back,
      // and that goes in as soon as this person may edit again.
      if (lost || (can(role, 'edit') && script.withoutCopy)) openAnew();
    };
    const stop = script.onLive((message) => message.type === 'role' && onRole(message.role));
    // The server may have said it before anybody listened.
    if (script.role !== project.myRole) onRole(script.role);
    return stop;
  }, [script, onProject, onNotices, tell, refresh, openAnew]);

  useEffect(() => {
    if (refusal !== 'other-edition') return;
    let current = true;
    script
      .keepOwn()
      .catch((err) => {
        console.error(err);
        // Then the words stay in this browser and are sent when the script is open again.
        if (script.unsaved && !script.getState().kept) throw err;
        return false;
      })
      .then((kept) => {
        if (!current) return;
        tell({ text: `This script was put back from a backup.${kept ? ' What you had is in History as a version of its own.' : ''}`, inHistory: kept });
        openAnew();
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [refusal, script, tell, openAnew]);

  if (refusal === 'not-in-backup') {
    return (
      <main className="page" style={{ maxWidth: 720 }}>
        <LostScript project={project} lines={script.script.version()} titlePage={script.script.titlePage()} remove={() => script.forget()} />
        <p style={{ marginTop: 16 }}>
          <Link to="/">Back to projects</Link>
        </p>
      </main>
    );
  }
  if (refusal === 'no-access' || refusal === 'account-closed') {
    const words = script.unsent();
    const owners = ownersOf(project.members, user?.id);
    return (
      <main className="page" style={{ maxWidth: 720 }}>
        <h1>{project.title}</h1>
        <p className="notice" role="alert" style={{ margin: '12px 0' }}>
          {refusal === 'no-access' ? 'You are no longer a member of this project, so it is closed.' : 'Your account was closed, so the script is closed too.'}
          {` If you think that is a mistake, ask ${owners.length ? listOf(owners, true) : 'whoever invited you'}.`}
          {words && ' These last words of yours may not be in the script. Copy them if you want to keep them.'}
        </p>
        {words && <Words text={words} onCopied={() => void script.forget()} />}
        {halfWritten.current && (
          <>
            <p style={{ margin: '16px 0 0' }}>{COMMENT_LEFT}</p>
            <Words text={halfWritten.current} />
          </>
        )}
        {refusal === 'no-access' && (
          <p style={{ marginTop: 16 }}>
            <Link to="/">Back to projects</Link>
          </p>
        )}
      </main>
    );
  }
  return (
    <AskBeforeLeaving halfWritten={halfWritten} covered={refusal === 'signed-out' || refusal === 'other-person'}>
      <ErrorBoundary text="Something on this page stopped working. The script itself is not affected.">
        <EditorScreen
          project={project}
          script={script}
          onProjectChange={(p) => onProject(() => p)}
          onLeft={onLeft}
          halfWritten={halfWritten}
          notices={notices}
          onNoticeClose={(notice) => onNotices((list) => list.filter((n) => n !== notice))}
        />
      </ErrorBoundary>
    </AskBeforeLeaving>
  );
}
