import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';
import { can, ROLE_LABELS, type ProjectDetail, type Role } from '@writers-room/shared';
import { api, ApiError, errorMessage } from '../api';
import { useAuth } from '../auth';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LostScript, isOnServer, lostScripts, type Lost } from '../components/LostScript';
import { strayCopies } from '../editor/browserCopy';
import { OpenScript, unsentWords, type Notice } from '../editor/collab';
import { EditorScreen } from '../editor/EditorScreen';
import { Words } from '../editor/Notices';
import { typeface } from '../editor/typeface';

const loadProject = (id: string) => api<{ project: ProjectDetail }>(`/projects/${id}`).then((r) => r.project);

interface LeftWords {
  text: string;
  forget: () => void;
}

/**
 * Whoever may not open a project does not keep a copy of its script in this browser, apart from words
 * of their own that the server never got. Those can be copied first. When the server has another script
 * now, because a backup was put back, nobody knows whether it is the last copy. Then it stays.
 */
async function clearCopies(projectId: string, by: string): Promise<LeftWords | null> {
  const mine: { words: string; remove: () => void }[] = [];
  for (const copy of await strayCopies(projectId, '')) {
    if (!copy.old && !(await isOnServer(projectId, copy.edition))) continue;
    const words = unsentWords(copy, by);
    if (words) mine.push({ words, remove: copy.remove });
    // What somebody else has written here, or an earlier version of Writers Room had stored, is not lost without a word.
    else if (!copy.old && copy.unsent.every((note) => note.by === by)) copy.remove();
  }
  return mine.length ? { text: mine.map(({ words }) => words).join('\n'), forget: () => mine.forEach(({ remove }) => remove()) } : null;
}

export function ProjectPage() {
  const { id = '' } = useParams();
  const { user, setUser } = useAuth();
  const me = useRef(user);
  me.current = user;
  const [opened, setOpened] = useState<{ project: ProjectDetail; script: OpenScript } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<LeftWords | null>(null);
  const [lost, setLost] = useState<Lost[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  /** Goes up when the script has to be opened anew. */
  const [round, setRound] = useState(0);

  useEffect(() => setNotices([]), [id]);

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
          setError(gone ? 'This project does not exist or you are not a member of it.' : errorMessage(err));
          if (!gone || !me.current) return;
          void clearCopies(id, me.current.id).then((words) => current && setLeft(words), console.error);
          void lostScripts(id, me.current.email).then((found) => current && setLost(found), console.error);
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

  if (error) {
    return (
      <main className="page" style={{ maxWidth: 720 }}>
        {lost.length ? lost.map((script, i) => <LostScript {...script} key={i} />) : <p className="notice notice-error">{error}</p>}
        {left && (
          <>
            <p style={{ marginTop: 16 }}>This browser has words of yours that may never have reached the server. Copy them if you want to keep them.</p>
            <Words text={left.text} onCopied={left.forget} />
          </>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => setRound((n) => n + 1)}>
            Try again
          </button>
          <Link to="/">Back to projects</Link>
        </div>
      </main>
    );
  }
  if (!opened) return <div className="editor-loading">Opening script…</div>;
  return <OpenProject {...opened} onProject={setProject} notices={notices} onNotices={setNotices} onReopen={() => setRound((n) => n + 1)} />;
}

const roleText = (role: Role) =>
  `Your role in this project is now ${ROLE_LABELS[role]}. ${can(role, 'edit') ? 'You can edit the script.' : can(role, 'comment') ? 'You can read and comment, but not edit.' : 'You can read the script, but not change it.'}`;

function OpenProject(props: {
  project: ProjectDetail;
  script: OpenScript;
  onProject: (change: (project: ProjectDetail) => ProjectDetail) => void;
  notices: Notice[];
  onNotices: (change: (notices: Notice[]) => Notice[]) => void;
  onReopen: () => void;
}) {
  const { project, script, onProject, notices, onNotices } = props;
  const { refusal } = useSyncExternalStore(script.subscribe, script.getState);
  const reopen = useRef(props.onReopen);
  reopen.current = props.onReopen;
  const tell = useCallback((notice: Notice) => onNotices((list) => [...list, notice]), [onNotices]);

  useEffect(() => script.onNotice(tell), [script, tell]);

  useEffect(() => {
    const onRole = (role: Role) => {
      // What was still on its way when that was decided is not in the script.
      const lost = !can(role, 'edit') && script.unsaved;
      onNotices((list) => list.filter(({ until }) => until !== 'other role' && !(until === 'editing' && can(role, 'edit'))));
      onProject((p) => ({ ...p, myRole: role }));
      loadProject(project.id).then((p) => onProject(() => p), console.error);
      tell({ text: roleText(role), until: 'other role' });
      if (lost && !script.getState().kept) {
        const words = script.unsent();
        tell({ text: `Your last changes may not be in the script.${words && ' Copy these words if you want to keep them.'}`, words });
      }
      // The page must not go on showing what nobody else has. Opened anew, it says what this browser holds back,
      // and that goes in as soon as this person may edit again.
      if (lost || (can(role, 'edit') && script.withoutCopy)) reopen.current();
    };
    const stop = script.onLive((message) => message.type === 'role' && onRole(message.role));
    // The server may have said it before anybody listened.
    if (script.role !== project.myRole) onRole(script.role);
    return stop;
  }, [script, project.id, onProject, onNotices, tell]);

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
        reopen.current();
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [refusal, script, tell]);

  if (refusal === 'not-in-backup') {
    return (
      <main className="page" style={{ maxWidth: 720 }}>
        <LostScript project={project} lines={script.script.version()} remove={() => script.forget()} />
        <p style={{ marginTop: 16 }}>
          <Link to="/">Back to projects</Link>
        </p>
      </main>
    );
  }
  if (refusal === 'no-access') {
    const words = script.unsent();
    return (
      <main className="page" style={{ maxWidth: 720 }}>
        <h1>{project.title}</h1>
        <p className="notice" role="alert" style={{ margin: '12px 0' }}>
          You are no longer a member of this project, so it is closed.{words && ' These last words of yours may not be in the script. Copy them if you want to keep them.'}
        </p>
        {words && <Words text={words} onCopied={() => void script.forget()} />}
        <p style={{ marginTop: 16 }}>
          <Link to="/">Back to projects</Link>
        </p>
      </main>
    );
  }
  return (
    <ErrorBoundary text="Something on this page stopped working. The script itself is not affected.">
      <EditorScreen
        project={project}
        script={script}
        onProjectChange={(p) => onProject(() => p)}
        notices={notices}
        onNoticeClose={(notice) => onNotices((list) => list.filter((n) => n !== notice))}
      />
    </ErrorBoundary>
  );
}
