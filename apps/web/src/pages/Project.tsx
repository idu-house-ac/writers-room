import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';
import { can, ROLE_LABELS, type ProjectDetail, type Role } from '@writers-room/shared';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { OpenScript, type Notice } from '../editor/collab';
import { EditorScreen } from '../editor/EditorScreen';
import { Words } from '../editor/Notices';

const loadProject = (id: string) => api<{ project: ProjectDetail }>(`/projects/${id}`).then((r) => r.project);

export function ProjectPage() {
  const { id = '' } = useParams();
  const { user, setUser } = useAuth();
  const me = useRef(user);
  me.current = user;
  const [opened, setOpened] = useState<{ project: ProjectDetail; script: OpenScript } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  /** Goes up when the script has to be opened anew. */
  const [round, setRound] = useState(0);

  useEffect(() => setNotices([]), [id]);

  // Signing in again as the same person leaves the script open, with what was written in it.
  useEffect(() => {
    let current = true;
    let script: OpenScript | null = null;
    setError(null);
    void (async () => {
      try {
        const project = await loadProject(id);
        if (!current || !me.current) return;
        script = await OpenScript.open(project, me.current);
        if (!current) return script.destroy();
        setOpened({ project, script });
        if (import.meta.env.DEV) (window as unknown as { __wrScript?: OpenScript }).__wrScript = script;
      } catch (err) {
        if (!current) return;
        if (err instanceof ApiError && err.status === 401) setUser(null);
        else setError(err instanceof ApiError ? (err.status === 404 ? 'This project does not exist or you are not a member of it.' : err.message) : 'Writers Room cannot be reached right now.');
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
      <main className="page">
        <p className="notice notice-error">{error}</p>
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

  useEffect(
    () =>
      script.onLive((message) => {
        if (message.type !== 'role') return;
        const { role } = message;
        const words = can(role, 'edit') ? '' : script.unsent();
        onProject((p) => ({ ...p, myRole: role }));
        loadProject(project.id).then((p) => onProject(() => p), console.error);
        tell(words ? { text: `${roleText(role)} These last words of yours may not be in it any more.`, words } : { text: roleText(role) });
        // The page must not go on showing words that nobody else has.
        if (words) void script.forget().then(() => reopen.current());
      }),
    [script, project.id, onProject, tell],
  );

  useEffect(() => {
    if (refusal !== 'other-edition') return;
    let current = true;
    script
      .keepUnsent()
      .catch((err) => {
        console.error(err);
        // Then the words stay in this browser and are sent when the script is open again.
        if (script.unsaved && !script.getState().kept) throw err;
        return false;
      })
      .then((kept) => {
        if (!current) return;
        tell({ text: `This script was put back from a backup.${kept ? ' What you had is in History as your own copy.' : ''}`, inHistory: kept });
        reopen.current();
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [refusal, script, tell]);

  if (refusal === 'no-access') {
    const words = script.unsent();
    return (
      <main className="page" style={{ maxWidth: 720 }}>
        <h1>{project.title}</h1>
        <p className="notice" role="alert" style={{ margin: '12px 0' }}>
          You are no longer a member of this project, so it is closed.{words && ' These last words of yours may not be in the script. Copy them if you want to keep them.'}
        </p>
        {words && <Words text={words} />}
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
