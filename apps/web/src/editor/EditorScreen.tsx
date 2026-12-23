import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Link, useSearchParams } from 'react-router';
import { can, FORMAT_LABELS, getProfile, ROLE_LABELS, type ProjectDetail } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { Avatar } from '../components/Avatar';
import { Menu } from '../components/Menu';
import { ShareDialog } from '../components/ShareDialog';
import { Wordmark } from '../components/Wordmark';
import { applyTheme, loadTheme, type Theme } from '../lib/theme';
import { baseExtensions } from './elements';
import { EditorPlugins } from './extensions';
import { FindBar } from './FindBar';
import { paginationKey, setViewMode, type ViewMode } from './pagination';
import { profileCss } from './pageStyles';
import { ScreenplayKit } from './ScreenplayKit';
import type { Notice, OpenScript, ScriptState, SyncStatus } from './collab';
import { collaborators } from './presence';
import { PresenceBar } from './PresenceBar';
import { CommentsPanel } from '../comments/CommentsPanel';
import { useComments } from '../comments/useComments';
import { anchorsOf, type Anchors } from '../comments/anchors';
import { NotificationBell } from '../components/NotificationBell';
import { HistoryPanel } from '../history/HistoryPanel';
import { snapshotLabel } from '../history/names';
import { Ended } from './Ended';
import { Notices } from './Notices';
import { Sidebar } from './Sidebar';
import { keepSteady } from './steady';
import { SmartType } from './smartType';
import { Toolbar } from './Toolbar';
import { useEditorTick } from './useEditorTick';
import { docBlocks } from './blocks';
import './editor.css';

function statusText({ status, kept, editable }: ScriptState): string {
  switch (status) {
    case 'connecting':
      return 'Connecting…';
    case 'saving':
      return 'Saving…';
    case 'saved':
      return 'Saved';
    case 'not-saved':
      return 'Not saved on the server. Keep this tab open.';
    case 'offline':
      return !editable ? 'Offline' : kept ? 'Offline, changes saved locally' : 'Offline. Keep this tab open: this browser keeps no copy.';
    case 'readonly':
      return 'Read only';
    case 'ended':
      return 'Not connected';
  }
}

/** Said when a key press shows nothing. Without it, Undo would seem broken. */
const NOTHING_TO = {
  undo: 'Nothing to undo here: what you did has already been changed or removed.',
  redo: 'Nothing to redo here: this has been changed since.',
};

const STATUS_DOT: Record<SyncStatus, string> = { connecting: 'busy', saving: 'busy', saved: '', 'not-saved': 'bad', offline: 'bad', readonly: 'off', ended: 'bad' };

export function EditorScreen(props: {
  project: ProjectDetail;
  script: OpenScript;
  onProjectChange: (p: ProjectDetail) => void;
  notices: readonly Notice[];
  onNoticeClose: (notice: Notice) => void;
}) {
  const { project, script, onProjectChange } = props;
  const { user, signOut } = useAuth();
  const profile = useMemo(() => getProfile(project.formatProfile), [project.formatProfile]);
  const state = useSyncExternalStore(script.subscribe, script.getState);
  const { status, loaded, refusal, editable: canEdit } = state;
  const canRename = can(project.myRole, 'edit');
  const [mode, setModeState] = useState<ViewMode>('page');
  const [zoom, setZoom] = useState(1);
  const [focus, setFocus] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(project.title);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState<number | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [commentsOpen, setCommentsOpenState] = useState(Boolean(searchParams.get('thread')));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const setCommentsOpen = (v: boolean | ((o: boolean) => boolean)) => {
    setCommentsOpenState((o) => {
      const next = typeof v === 'function' ? v(o) : v;
      if (next) setHistoryOpen(false);
      return next;
    });
  };
  const [draft, setDraft] = useState<Anchors | null>(null);
  const canComment = can(project.myRole, 'comment') && !refusal;
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => applyTheme(theme), [theme]);

  const editor = useEditor(
    {
      // Nobody here listens to Tiptap's "delete" event, and finding out what was deleted takes steps times steps.
      enableCoreExtensions: { delete: false },
      extensions: [
        ...baseExtensions,
        ScreenplayKit.configure({ profile, undo: script.undo }),
        SmartType.configure({ step: () => script.undo.pause() }),
        EditorPlugins.configure({ profile, mode: 'page', binding: script.binding, undo: script.undo, presence: script.presence }),
      ],
      editable: canEdit,
      autofocus: false,
      editorProps: { attributes: { class: 'paper', spellcheck: 'true', 'aria-label': 'Script' } },
    },
    [script, profile],
  );
  useEffect(() => {
    if (editor && editor.isEditable !== canEdit) editor.setEditable(canEdit, false);
  }, [editor, canEdit]);
  // Whoever has signed in again over the script goes on writing where they were.
  const ended = refusal !== null;
  const hadEnded = useRef(false);
  useEffect(() => {
    if (hadEnded.current && !ended) editor?.view.focus();
    hadEnded.current = ended;
  }, [editor, ended]);
  useEditorTick(editor);
  if (import.meta.env.DEV) (window as unknown as { __wrEditor?: unknown }).__wrEditor = editor;
  const comments = useComments(project.id, editor, script);

  // Begin where the script ends, once there is a script. Somebody who is doing something else already is left alone.
  const begun = useRef<unknown>(null);
  useEffect(() => {
    if (!editor || !loaded || begun.current === editor) return;
    begun.current = editor;
    // The script goes into the editor at the end of the turn in which the editor is put on the page.
    queueMicrotask(() => {
      if (!editor.isDestroyed && canEdit && (document.activeElement ?? document.body) === document.body) editor.commands.focus('end');
    });
  }, [editor, loaded, canEdit]);

  // Things to be told in passing.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const say = (text: string) => {
      setToast(text);
      clearTimeout(timer);
      timer = setTimeout(() => setToast(null), 8000);
    };
    // "Amadin restored Draft 2"
    const stop = script.onLive((message) => {
      if (message.type !== 'restore') return;
      say(`${message.by} restored ${snapshotLabel(message.version)}`);
      setHistoryKey((k) => k + 1);
    });
    script.undo.onNothing = (what) => say(NOTHING_TO[what]);
    return () => {
      clearTimeout(timer);
      stop();
      script.undo.onNothing = null;
    };
  }, [script]);

  // Deep link from a notification: ?thread=<id> opens the panel on that thread.
  useEffect(() => {
    const id = searchParams.get('thread');
    if (id && comments.threads.some((t) => t.id === id)) {
      setCommentsOpen(true);
      comments.setActiveId(id);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comments.threads]);

  // Clicking a highlight in the script opens its thread.
  useEffect(() => {
    const onOpen = (e: Event) => {
      setCommentsOpen(true);
      comments.setActiveId((e as CustomEvent<string>).detail);
    };
    window.addEventListener('wr:open-thread', onOpen);
    return () => window.removeEventListener('wr:open-thread', onOpen);
  }, [comments]);

  const startComment = useCallback(() => {
    if (!editor || !canComment) return;
    const anchors = anchorsOf(script.binding, editor.state, profile);
    if (!anchors) return;
    setDraft(anchors);
    setCommentsOpen(true);
  }, [editor, canComment, script, profile]);

  // Floating "Comment" button near a non-empty selection.
  const selectionFab = (() => {
    if (!editor || !canComment || draft) return null;
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return null;
    const { from, to, empty } = editor.state.selection;
    if (empty) return null;
    try {
      const a = editor.view.coordsAtPos(from);
      const b = editor.view.coordsAtPos(to);
      const paper = scroller.current;
      if (!paper) return null;
      const rect = paper.getBoundingClientRect();
      return { left: (a.left + b.left) / 2 - rect.left + paper.scrollLeft, top: Math.min(a.top, b.top) - rect.top + paper.scrollTop };
    } catch {
      return null;
    }
  })();

  const setMode = useCallback(
    (m: ViewMode) => {
      setModeState(m);
      if (editor) keepSteady(editor.view, () => editor.view.dispatch(setViewMode(editor.state.tr, m)));
    },
    [editor],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        startComment();
      }
      // Undo and Redo also work while the keyboard is on a button. Text fields have their own.
      const redo = e.key.toLowerCase() === 'y' || e.shiftKey;
      if (editor && canEdit && (e.metaKey || e.ctrlKey) && !e.altKey && /^[yz]$/i.test(e.key) && !(e.target instanceof Element && e.target.closest('input, textarea, [contenteditable], [role=dialog]'))) {
        e.preventDefault();
        script.undo[redo ? 'redo' : 'undo'](editor.state);
      }
      if (e.key === 'Escape') {
        if (findOpen) setFindOpen(false);
        else if (focus) setFocus(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [findOpen, focus, startComment, editor, canEdit, script]);

  const people = editor ? collaborators(editor.state) : [];

  // Follow mode: keep the followed person's caret in view until the reader scrolls or types.
  const followed = following === null ? undefined : people.find((p) => p.clientId === following);
  const followedPos = followed?.pos ?? null;
  useEffect(() => {
    if (!editor || followedPos === null) return;
    try {
      const dom = editor.view.domAtPos(Math.min(followedPos, editor.state.doc.content.size)).node;
      const el = dom instanceof Element ? dom : dom.parentElement;
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch {
      /* position not rendered yet */
    }
  }, [editor, followedPos]);
  useEffect(() => {
    if (following !== null && !followed) setFollowing(null);
  }, [following, followed]);
  useEffect(() => {
    if (following === null) return;
    const stop = () => setFollowing(null);
    const paper = scroller.current;
    paper?.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('keydown', stop);
    return () => {
      paper?.removeEventListener('wheel', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [following]);

  const pagination = editor ? paginationKey.getState(editor.state)?.result : undefined;
  const blocks = editor ? docBlocks(editor.state.doc).blocks : [];
  const hasText = blocks.some((b) => b.text.trim() !== '');
  const pageCount = hasText && pagination ? pagination.pages.length : 0;
  const sceneCount = blocks.filter((b) => b.type === 'sceneHeading').length;

  async function saveTitle() {
    const next = title.trim();
    setRenaming(false);
    if (!next || next === project.title) return;
    try {
      const r = await api<{ project: Omit<ProjectDetail, 'invites'> }>(`/projects/${project.id}`, { method: 'PATCH', body: { title: next } });
      onProjectChange({ ...r.project, invites: project.invites });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const openHistory = () => {
    setCommentsOpenState(false);
    setHistoryOpen(true);
    setHistoryKey((k) => k + 1);
  };

  return (
    <div className={`editor-screen${focus ? ' focus-mode' : ''}${mode === 'draft' ? ' draft-mode' : ''}${commentsOpen || historyOpen ? ' with-comments' : ''}`}>
      <style>{profileCss(profile)}</style>
      <header className="project-head">
        <Wordmark />
        <span className="faint">/</span>
        {renaming ? (
          <input
            className="input"
            style={{ maxWidth: 360 }}
            value={title}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveTitle();
              if (e.key === 'Escape') setRenaming(false);
            }}
            aria-label="Project title"
          />
        ) : (
          <h1
            className="truncate"
            title={canRename ? 'Click to rename' : undefined}
            style={{ cursor: canRename ? 'text' : 'default' }}
            onClick={() => {
              if (!canRename) return;
              setTitle(project.title);
              setRenaming(true);
            }}
          >
            {project.title}
          </h1>
        )}
        <span className="badge badge-accent">{FORMAT_LABELS[project.formatProfile]}</span>
        <span className="badge">{ROLE_LABELS[project.myRole]}</span>
        {error && <span className="error">{error}</span>}
        <div className="grow" />
        <PresenceBar people={people} following={following} onFollow={setFollowing} />
        <span className="sep" />
        <div className="avatar-stack" title="Project members">
          {project.members.map((m) => (
            <Avatar key={m.id} user={m} title={`${m.name} · ${ROLE_LABELS[m.role]}`} />
          ))}
        </div>
        <button className="btn" aria-pressed={commentsOpen} onClick={() => setCommentsOpen((o) => !o)} title="Comments">
          Comments{comments.threads.filter((t) => t.status === 'open').length ? ` (${comments.threads.filter((t) => t.status === 'open').length})` : ''}
        </button>
        <button className="btn" aria-pressed={historyOpen} onClick={() => { setHistoryOpen((o) => !o); setCommentsOpenState(false); }} title="Version history">
          History
        </button>
        <button className="btn" onClick={() => setSharing(true)}>
          Share
        </button>
        <NotificationBell />
        {user && (
          <Menu label="Account menu">
            {(close) => (
              <>
                <button role="menuitem" disabled>
                  {user.email}
                </button>
                <Link to="/" role="menuitem" className="btn btn-ghost btn-block" style={{ justifyContent: 'flex-start' }}>
                  All projects
                </Link>
                <button
                  role="menuitem"
                  onClick={async () => {
                    close();
                    await signOut();
                  }}
                >
                  Sign out
                </button>
              </>
            )}
          </Menu>
        )}
      </header>

      <div>
        <Toolbar
          editor={editor}
          undo={script.undo}
          profile={profile}
          canEdit={canEdit}
          mode={mode}
          onMode={setMode}
          zoom={zoom}
          onZoom={setZoom}
          onFind={() => setFindOpen(true)}
          onFocus={() => setFocus(true)}
          theme={theme}
          onTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          canComment={canComment}
          onComment={startComment}
        />
        {findOpen && <FindBar editor={editor} undo={script.undo} canEdit={canEdit} onClose={() => setFindOpen(false)} />}
        <Notices notices={props.notices} onHistory={openHistory} onClose={props.onNoticeClose} />
      </div>

      <div className="editor-body">
        <Sidebar editor={editor} undo={script.undo} loaded={loaded} canEdit={canEdit} people={people} />
        <div className="paper-scroll" ref={scroller} onClick={(e) => e.target === e.currentTarget && editor?.commands.focus()}>
          {!loaded &&
            (refusal === 'not-converted' ? (
              <div className="paper-loading" role="alert">
                <p>This script could not be converted to the present version, so it cannot be opened right now. Nothing in it is lost.</p>
                <p className="small muted">Its versions can still be read in History. Please tell whoever looks after the server.</p>
              </div>
            ) : (
              <div className="paper-loading" role="status">
                <div className="spinner" />
                <p>Loading the script…</p>
                {state.slow && <p className="small muted">The server is not answering yet. This page keeps trying, and shows the script as soon as it is there.</p>}
              </div>
            ))}
          <div className="paper-wrap" hidden={!loaded} style={{ ['--zoom' as string]: zoom }}>
            <EditorContent editor={editor} />
          </div>
          {selectionFab && (
            <button className="btn btn-primary btn-sm comment-fab" style={{ left: selectionFab.left, top: selectionFab.top }} onMouseDown={(e) => e.preventDefault()} onClick={startComment}>
              Comment
            </button>
          )}
        </div>
        {historyOpen && <HistoryPanel project={project} editor={editor} loaded={loaded} onClose={() => setHistoryOpen(false)} refreshKey={historyKey} />}
        {commentsOpen && (
          <CommentsPanel
            project={project}
            editor={editor}
            binding={script.binding}
            loaded={loaded}
            threads={comments.threads}
            failed={comments.failed}
            activeId={comments.activeId}
            onActive={comments.setActiveId}
            onApply={comments.apply}
            draft={draft}
            onDraftDone={() => setDraft(null)}
            onClose={() => {
              setCommentsOpen(false);
              setDraft(null);
            }}
          />
        )}
      </div>

      <footer className={`statusbar${STATUS_DOT[status] === 'bad' ? ' alert' : ''}`}>
        <span className="save-status" role="status">
          <span className={`dot ${STATUS_DOT[status]}`} aria-hidden="true" />
          {statusText(state)}
        </span>
        {followed && <span>Following {followed.name} · scroll or type to stop</span>}
        {loaded && (
          <>
            <span>
              {pageCount} {pageCount === 1 ? 'page' : 'pages'}
            </span>
            <span>
              {sceneCount} {sceneCount === 1 ? 'scene' : 'scenes'}
            </span>
            <span title="About one page per minute of screen time">≈ {pageCount} min (estimate)</span>
          </>
        )}
        <div className="grow" />
        {focus && <span>Esc leaves focus mode</span>}
        <span>Enter and Tab move between elements · {mode === 'page' ? 'Page view' : 'Draft view'}</span>
      </footer>

      {refusal && refusal !== 'not-converted' && <Ended script={script} refusal={refusal} />}
      {sharing && <ShareDialog project={project} onClose={() => setSharing(false)} onChange={onProjectChange} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
