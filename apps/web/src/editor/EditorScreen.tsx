import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import type { EditorState } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import { useSearchParams } from 'react-router';
import { can, FORMAT_LABELS, getProfile, ROLE_LABELS, sheets, type CommentThread, type ProjectDetail } from '@writers-room/shared';
import { useAuth } from '../auth';
import { AccountMenu } from '../components/AccountMenu';
import { Avatar } from '../components/Avatar';
import { ConfirmEmailNotice } from '../components/ConfirmEmailNotice';
import { ProjectTitle } from '../components/ProjectTitle';
import { ShareDialog } from '../components/ShareDialog';
import { ownersOf, roleLine } from '../components/sharing';
import { Toasts, useToasts } from '../components/Toasts';
import { Wordmark } from '../components/Wordmark';
import { DownloadDialog } from '../files/DownloadDialog';
import { pagesText } from '../lib/pages';
import { applyTheme, loadTheme, type Theme } from '../lib/theme';
import { usePrintable } from '../sheets/print';
import { TitleLine } from '../titlePage/TitleLine';
import { TitlePageDialog } from '../titlePage/TitlePageDialog';
import { useTitlePage } from '../titlePage/useTitlePage';
import { baseExtensions } from './elements';
import { EditorPlugins } from './extensions';
import { FileMenu } from './FileMenu';
import { FindBar } from './FindBar';
import { paginationKey, setViewMode, type ViewMode } from './pagination';
import { ScreenplayKit } from './ScreenplayKit';
import type { Pasted } from './clipboard';
import type { Notice, OpenScript, SyncStatus } from './collab';
import { collaborators } from './presence';
import { PresenceBar } from './PresenceBar';
import { CommentsPanel } from '../comments/CommentsPanel';
import { useComments } from '../comments/useComments';
import { useUnsent, type HalfWritten } from '../comments/useUnsent';
import { anchorsOf } from '../comments/anchors';
import { NotificationBell } from '../components/NotificationBell';
import { HistoryPanel } from '../history/HistoryPanel';
import { goBackTo, onceChanged } from '../history/goBack';
import { wentBack } from '../history/names';
import { Ended } from './Ended';
import { Leaving } from './leaving';
import { Notices } from './Notices';
import { PageSetupDialog } from './PageSetupDialog';
import { tellPasted } from './pasted';
import { showChange } from './place';
import { Sidebar } from './Sidebar';
import { keepSteady } from './steady';
import { SmartType } from './smartType';
import { savedText, statusText } from './statusText';
import { MOD, Toolbar } from './Toolbar';
import { useEditorTick } from './useEditorTick';
import { useProfile } from './useProfile';
import { docBlocks } from './blocks';
import { firstZoom } from './zoom';
import './editor.css';

/** Said when a key press shows nothing. Without it, Undo would seem broken. */
const NOTHING_TO = {
  undo: 'Nothing to undo here: what you did has already been changed or removed.',
  redo: 'Nothing to redo here: this has been changed since.',
  /** For those who press Undo to get back what a version has replaced. */
  undoAfterGoingBack: 'Nothing to undo here. What was in the script before somebody went back to a version is in History, under \u201cBefore restore\u201d.',
};

const MIXED = 'The selected lines are different elements. Choose one in the list above the script.';

const KEYS_ID = 'script-keys';

/** So much of the script stays in view above and below the line that is being written, in pixels. Below there is room for a message, which is higher in a narrow window. */
const room = (atSides: number) => ({
  top: 48,
  left: atSides,
  right: atSides,
  // Asked anew each time: a phone can be turned round.
  get bottom() {
    return window.innerWidth < 600 ? 152 : 96;
  },
});

/** So long everybody can read that somebody has gone back to a version, and so long whoever did it can take that back at once. */
const WENT_BACK_S = { others: 20, mine: 60 };

/** Empty lines are on pages as well. Only a script that has not been begun has none. */
function pagesOf(state: EditorState): number {
  const { blocks } = docBlocks(state.doc);
  return blocks.length > 1 || blocks.some(({ text }) => text.trim()) ? (paginationKey.getState(state)?.result?.pages.length ?? 0) : 0;
}

/** So many faces fit into the header. Share shows them all. */
const FACES = 5;

const STATUS_DOT: Record<SyncStatus, string> = { connecting: 'busy', saving: 'busy', saved: '', 'not-saved': 'bad', offline: 'bad', readonly: 'off', ended: 'bad' };

export function EditorScreen(props: {
  project: ProjectDetail;
  script: OpenScript;
  onProjectChange: (p: ProjectDetail) => void;
  /** This person has left the project. */
  onLeft: () => void;
  halfWritten: HalfWritten;
  notices: readonly Notice[];
  onNoticeClose: (notice: Notice) => void;
}) {
  const { project, script, onProjectChange } = props;
  const { user } = useAuth();
  const profile = getProfile(project);
  /** The one that the editor was made with. It stays the same editor when the pages are laid out in another way, see `useProfile`. */
  const [firstProfile] = useState(profile);
  const state = useSyncExternalStore(script.subscribe, script.getState);
  const { status, loaded, refusal, editable: canEdit } = state;
  const canRename = can(project.myRole, 'edit');
  const [mode, setModeState] = useState<ViewMode>('page');
  const [zoom, setZoom] = useState(() => firstZoom(profile.page.widthIn, window.innerWidth));
  const [focus, setFocus] = useState(false);
  // How often Find has been asked for since it was closed. Asked again while it is open, it selects what is in its box.
  const [findAsked, setFindAsked] = useState(0);
  const findOpen = findAsked > 0;
  const setFindOpen = useCallback((open: boolean) => setFindAsked((n) => (open ? n + 1 : 0)), []);
  /** Which part of the Share window is open. */
  const [sharing, setSharing] = useState<'people' | 'links' | null>(null);
  /** The window that was opened from the File menu. */
  const [fileWindow, setFileWindow] = useState<'title page' | 'page setup' | 'download' | null>(null);
  const titlePage = useTitlePage(script.script);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [following, setFollowing] = useState<number | null>(null);
  const stopFollowing = useCallback(() => setFollowing(null), []);
  const [searchParams, setSearchParams] = useSearchParams();
  const [commentsOpen, setCommentsOpenState] = useState(Boolean(searchParams.get('thread')));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const { toasts, say, stay, withoutButton, close: closeToast } = useToasts();
  /** Somebody has pressed Ctrl+S, and is still to hear that the script is saved. */
  const askedToSave = useRef(false);
  const focusButton = useRef<HTMLButtonElement>(null);
  const leaveButton = useRef<HTMLButtonElement>(null);
  const setCommentsOpen = (v: boolean | ((o: boolean) => boolean)) => {
    setCommentsOpenState((o) => {
      const next = typeof v === 'function' ? v(o) : v;
      if (next) setHistoryOpen(false);
      return next;
    });
  };
  const unsent = useUnsent(props.halfWritten);
  const canComment = can(project.myRole, 'comment') && !refusal;
  const maySeeHistory = can(project.myRole, 'read_history');
  /** A card lies over the script, and nothing behind it can be used. */
  const covered = refusal !== null && refusal !== 'not-converted';
  const scroller = useRef<HTMLDivElement>(null);
  const [leaving] = useState(() => new Leaving());
  const tabLeaves = useSyncExternalStore(leaving.subscribe, leaving.get);
  /** What is said in passing: set further below. */
  const tell = useRef<(text: string) => void>(() => undefined);
  const pasted = useRef<(what: Pasted) => void>(() => undefined);

  useEffect(() => applyTheme(theme), [theme]);

  const editor = useEditor(
    {
      // Nobody here listens to Tiptap's "delete" event, and finding out what was deleted takes steps times steps.
      enableCoreExtensions: { delete: false },
      extensions: [
        ...baseExtensions,
        ScreenplayKit.configure({ profile: firstProfile, undo: script.undo, leaving, onMixed: () => tell.current(MIXED) }),
        SmartType.configure({ step: () => script.undo.pause() }),
        EditorPlugins.configure({ profile: firstProfile, mode: 'page', binding: script.binding, undo: script.undo, leaving, presence: script.presence, onPasted: (what) => pasted.current(what) }),
      ],
      editable: canEdit,
      autofocus: false,
      editorProps: { attributes: { class: 'paper', spellcheck: 'true', 'aria-label': 'Script', 'aria-describedby': KEYS_ID }, scrollThreshold: room(0), scrollMargin: room(5) },
    },
    [script],
  );
  const pageStyle = useProfile(editor, profile);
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
  const comments = useComments(project.id, editor, script, loaded && status !== 'connecting');

  // Begin where the script ends, once there is a script. Somebody who is doing something else already is left alone.
  const begun = useRef<unknown>(null);
  /** Whoever comes for a comment is taken to its words, and not to the end. */
  const cameForComment = useRef(Boolean(searchParams.get('thread')));
  useEffect(() => {
    if (!editor || !loaded || begun.current === editor) return;
    begun.current = editor;
    // The script goes into the editor at the end of the turn in which the editor is put on the page.
    queueMicrotask(() => {
      if (!editor.isDestroyed && canEdit && (document.activeElement ?? document.body) === document.body) editor.commands.focus('end', { scrollIntoView: !cameForComment.current });
    });
  }, [editor, loaded, canEdit]);

  tell.current = say;
  pasted.current = (what) => {
    const change = (work: () => void) => Boolean(editor?.isEditable && (script.undo.instead(editor.state, work), true));
    tellPasted(what, script, change, { stay, withoutButton, close: closeToast }, `${MOD}+Z`);
  };

  useEffect(() => {
    const takeBack = async (version: string) => {
      script.binding.letGo();
      await goBackTo(project.id, version);
      // The message about it comes another way, and can be a moment later. The keyboard goes there, not into the script.
      await new Promise((done) => setTimeout(done, 100));
    };
    // "Amadin went back to Draft 2"
    let hasGoneBack = false;
    let forget: (() => void) | undefined;
    const stop = script.onLive((message) => {
      if (message.type !== 'restore') return;
      const { before } = message;
      hasGoneBack = true;
      const id = stay(wentBack(message), before ? WENT_BACK_S.mine : WENT_BACK_S.others, before ? { label: 'Take that back', run: () => takeBack(before) } : undefined);
      // Later it would take back what somebody has written since. The copy stays in History.
      forget?.();
      forget = before ? onceChanged(script.script, () => withoutButton(id)) : undefined;
      setHistoryKey((k) => k + 1);
    });
    script.undo.onNothing = (what, none) => {
      if (what === 'undo' && hasGoneBack) say(NOTHING_TO.undoAfterGoingBack);
      else if (!none) say(NOTHING_TO[what]);
    };
    return () => {
      stop();
      forget?.();
      script.undo.onNothing = null;
    };
  }, [script, project.id, say, stay, withoutButton]);
  useEffect(() => {
    if (!editor) return;
    script.undo.onChange = (was) => showChange(editor.view, was);
    return () => void (script.undo.onChange = null);
  }, [script, editor]);

  // "Ben has changed the page setup." It is said once the pages are the new ones.
  const setupBy = useRef<string | null>(null);
  useEffect(() => script.onLive((message) => void (message.type === 'project' && message.pagesBy && (setupBy.current = message.pagesBy))), [script]);
  const laidOut = useRef(profile);
  useEffect(() => {
    if (laidOut.current === profile || !editor) return;
    laidOut.current = profile;
    const by = setupBy.current;
    setupBy.current = null;
    const pages = pagesText(pagesOf(editor.state), '');
    // Whoever has done it only wants to know what came of it.
    const who = !by ? 'The page setup has been changed.' : by === user?.name ? '' : `${by} has changed the page setup.`;
    say([who, pages && `The script now has ${pages}.`].filter(Boolean).join(' ') || 'The page setup is saved.');
  }, [profile, editor, user?.name, say]);

  // The address from the bell, ?thread=<id>, opens the comments at that thread. It goes away once that has happened, so the
  // same thread can be asked for again. When comments could not be loaded, this waits until they are there.
  const thread = searchParams.get('thread');
  const threads = useRef(comments.threads);
  threads.current = comments.threads;
  const { failed: noComments, reload: loadComments, show: showThread, showWordsLater } = comments;
  useEffect(() => {
    if (!thread) return;
    let current = true;
    setCommentsOpen(true);
    const done = () => setSearchParams({}, { replace: true });
    void (async () => {
      const there = (list: readonly CommentThread[] | null) => list?.some(({ id }) => id === thread);
      const list = there(threads.current) ? threads.current : await loadComments();
      if (!current || !list) return;
      if (there(list)) {
        showThread(thread);
        showWordsLater(thread);
      } else say('That comment is not there any more.');
      done();
    })();
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread, noComments, loadComments, showThread, showWordsLater, say]);

  // Clicking a highlight in the script opens its thread.
  useEffect(() => {
    const onOpen = (e: Event) => {
      setCommentsOpen(true);
      showThread((e as CustomEvent<string>).detail);
    };
    window.addEventListener('wr:open-thread', onOpen);
    return () => window.removeEventListener('wr:open-thread', onOpen);
  }, [showThread]);

  const { begin: beginComment } = unsent;
  const startComment = useCallback(() => {
    if (!editor || !canComment) return;
    const anchors = anchorsOf(script.binding, editor.state, profile);
    if (!anchors) return;
    beginComment(anchors);
    setCommentsOpen(true);
  }, [editor, canComment, script, profile, beginComment]);

  // Whoever may not comment any more can still take along what they were writing.
  const isStranded = unsent.text !== '' && !can(project.myRole, 'comment');
  useEffect(() => {
    if (isStranded) setCommentsOpen(true);
  }, [isStranded]);

  // Floating "Comment" button near a non-empty selection. Where the words are is only known once the page has its new layout.
  const [, measureAgain] = useReducer((n: number) => n + 1, 0);
  const isBesidePanel = commentsOpen || (historyOpen && maySeeHistory);
  useLayoutEffect(() => {
    measureAgain();
    const onResize = () => measureAgain();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [zoom, focus, isBesidePanel]);
  const selectionFab = (() => {
    if (!editor || !canComment || document.activeElement?.closest('input, textarea, .comments-panel')) return null;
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
      // The line above page 1 comes and goes with the pages.
      const draw = () => flushSync(() => setModeState(m));
      if (!editor) return draw();
      keepSteady(editor.view, () => {
        draw();
        editor.view.dispatch(setViewMode(editor.state.tr, m));
      });
    },
    [editor],
  );

  /** The match of Find stays where it is in the window, or else the caret or the line at the top. */
  const zoomTo = (to: number) => {
    const area = scroller.current!;
    const draw = () => flushSync(() => setZoom(to));
    const match = area.querySelector('.search-current');
    const [window, was] = [area.getBoundingClientRect(), match?.getBoundingClientRect()];
    if (match && was!.bottom > window.top && was!.top < window.bottom) {
      draw();
      area.scrollTop += match.getBoundingClientRect().top - was!.top;
    } else if (editor) keepSteady(editor.view, draw);
    else draw();
  };

  const setFocusMode = (on: boolean, byMouse: boolean) => {
    const { activeElement } = document;
    flushSync(() => setFocus(on));
    // What has the keyboard can be hidden now, or gone.
    if (!activeElement || activeElement === document.body || activeElement.getClientRects().length) return;
    if (canEdit && (on || byMouse)) editor?.view.focus();
    else (on ? leaveButton : focusButton).current?.focus();
  };

  const saveText = savedText(state);
  const isOnItsWay = status === 'saving' || status === 'connecting';
  useEffect(() => {
    if (!askedToSave.current || isOnItsWay) return;
    askedToSave.current = false;
    say(saveText);
  }, [isOnItsWay, saveText, say]);

  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const find = mod && e.key.toLowerCase() === 'f';
    const save = mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's';
    const isBehind = covered || document.querySelector('[aria-modal=true]') !== null;
    // In front of the script, for example over the pages of a version, the browser's own search is the one that finds something.
    if (save || (find && !isBehind)) e.preventDefault();
    // A window in front of the script has the keys to itself.
    if (isBehind) return;
    if (find) setFindOpen(true);
    if (save) {
      say(saveText);
      askedToSave.current = isOnItsWay;
    }
    // On a Mac the Option key makes another sign of the letter.
    if (mod && e.altKey && (e.key.toLowerCase() === 'm' || (e.metaKey && e.code === 'KeyM'))) {
      e.preventDefault();
      startComment();
    }
    // Undo and Redo also work while the keyboard is on a button. Text fields have their own.
    const redo = e.key.toLowerCase() === 'y' || e.shiftKey;
    if (editor && canEdit && (e.metaKey || e.ctrlKey) && !e.altKey && /^[yz]$/i.test(e.key) && !(e.target instanceof Element && e.target.closest('input, textarea, [contenteditable], [role=dialog]'))) {
      e.preventDefault();
      script.undo[redo ? 'redo' : 'undo'](editor.state);
    }
    // Whoever leaves the script comes to the button of the message first, because that is soon gone.
    if (e.key === 'Tab' && !e.shiftKey && tabLeaves && editor?.view.dom.contains(e.target as Node)) {
      const button = document.querySelector<HTMLElement>('.toast .btn:not(.btn-icon)');
      if (button) e.preventDefault();
      button?.focus();
    }
    if (e.key === 'Escape') {
      if (findOpen) setFindOpen(false);
      else if (focus) setFocusMode(false, false);
      else if (e.target instanceof Node && editor?.view.dom.contains(e.target)) leaving.next();
    }
  };
  // Only once, so that it always comes before the windows that open later: when they hear of Esc, they are gone at once.
  useEffect(() => {
    const press = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);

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

  const blocks = editor ? docBlocks(editor.state.doc).blocks : [];
  const pageCount = editor ? pagesOf(editor.state) : 0;
  const sceneCount = blocks.filter((b) => b.type === 'sceneHeading' && b.text.trim()).length;

  // Whoever prints gets the pages, whatever is on the screen: the toolbar, a window or the draft view. Under the card it is somebody else, perhaps.
  usePrintable(() => (loaded && !covered ? { profile, sheets: sheets(script.script.read(), profile, { title: project.title, titlePage }).sheets } : null), titlePage ? project.title + Object.values(titlePage).join('') : '');
  const closeWindow = useCallback(() => setFileWindow(null), []);
  // It would come back by itself if this person may write again later.
  useEffect(() => {
    if (!canRename) setFileWindow((open) => (open === 'page setup' ? null : open));
  }, [canRename]);
  const file = (
    <FileMenu
      loaded={loaded}
      onTitlePage={canRename || titlePage ? () => setFileWindow('title page') : null}
      onPageSetup={canRename ? () => setFileWindow('page setup') : null}
      onDownload={() => setFileWindow('download')}
      // The list is gone from the screen by then.
      onPrint={() => (pageCount || titlePage ? void setTimeout(() => window.print()) : say('There is nothing to print yet.'))}
      onReadingLink={can(project.myRole, 'manage_members') ? () => setSharing('links') : null}
    />
  );

  const openThreads = comments.threads.filter((t) => t.status === 'open').length;
  const historyShown = historyOpen && maySeeHistory;
  const openHistory = () => {
    setCommentsOpenState(false);
    setHistoryOpen(true);
    setHistoryKey((k) => k + 1);
  };

  /**
   * A click on a button around the script leaves the keyboard in it, so one can go on writing. A click on a tool also leaves
   * it in Find, a comment or the name of a draft, and so does one in the header. Not on Comments and History, which can take
   * that field away. The title is saved when one leaves its field, so that does not count.
   */
  const keepWriting = (e: MouseEvent) => {
    const target = e.target as Element;
    const isInField = document.activeElement?.matches(':is(.findbar, .comments-panel) :is(input, textarea)') && target.closest('.toolbar, .leave-focus, .focus-file, .project-head > :not([aria-pressed])');
    if ((editor?.view.hasFocus() || isInField) && target.closest('button, a, summary') && !target.closest('[role=dialog], [draggable=true]')) e.preventDefault();
  };

  return (
    <div onMouseDown={keepWriting} className={`editor-screen${focus ? ' focus-mode' : ''}${mode === 'draft' ? ' draft-mode' : ''}${commentsOpen || historyShown ? ' with-comments' : ''}`}>
      <style ref={pageStyle} />
      <header className="project-head" inert={covered}>
        <Wordmark />
        <span className="faint" aria-hidden="true">
          /
        </span>
        <ProjectTitle project={project} canRename={canRename} onRenamed={onProjectChange} onLeft={() => editor?.view.focus()} />
        <span className="badge badge-accent">{FORMAT_LABELS[project.formatProfile]}</span>
        <span className="badge">{ROLE_LABELS[project.myRole]}</span>
        {project.archivedAt && (
          <span className="badge" title="It is not in the list of projects any more, only under “Show archived”.">
            Archived
          </span>
        )}
        <div className="grow" />
        <PresenceBar people={people} following={following} onFollow={setFollowing} />
        <div className="avatar-stack" title="In this project">
          {project.members.slice(0, FACES).map((m) => (
            <Avatar key={m.id} user={m} title={`${m.name} · ${ROLE_LABELS[m.role]}`} />
          ))}
          {project.members.length > FACES && (
            <span className="avatar" style={{ background: 'var(--surface-3)', color: 'var(--muted)' }}>
              +{project.members.length - FACES}
            </span>
          )}
        </div>
        <button className="btn" aria-pressed={commentsOpen} onClick={() => setCommentsOpen((o) => !o)} title="Comments">
          Comments{openThreads ? ` (${openThreads})` : ''}
        </button>
        {maySeeHistory && (
          <button className="btn" aria-pressed={historyShown} onClick={() => (historyShown ? setHistoryOpen(false) : openHistory())} title="Version history">
            History
          </button>
        )}
        <button className="btn" onClick={() => setSharing('people')}>
          Share
        </button>
        <NotificationBell />
        <AccountMenu />
      </header>

      <div inert={covered}>
        <Toolbar
          file={file}
          editor={editor}
          undo={script.undo}
          profile={profile}
          canEdit={canEdit}
          limits={roleLine(project.myRole, ownersOf(project.members, user?.id))}
          mode={mode}
          onMode={setMode}
          zoom={zoom}
          onZoom={zoomTo}
          onFind={() => setFindOpen(true)}
          onFocus={(byMouse) => setFocusMode(true, byMouse)}
          focusButton={focusButton}
          theme={theme}
          onTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          canComment={canComment}
          onComment={can(project.myRole, 'comment') ? startComment : null}
        />
        {findOpen && <FindBar editor={editor} undo={script.undo} profile={profile} canEdit={canEdit} asked={findAsked} onClose={() => setFindOpen(false)} onGo={stopFollowing} />}
        <ConfirmEmailNotice />
        <Notices notices={props.notices} onHistory={maySeeHistory ? openHistory : null} onClose={props.onNoticeClose} />
      </div>

      <div className="editor-body" inert={covered}>
        {focus && <div className="focus-file">{file}</div>}
        {focus && (
          <button className="btn btn-sm leave-focus" ref={leaveButton} onClick={(e) => setFocusMode(false, e.detail > 0)} title="Leave focus mode (Esc)">
            Leave focus mode
          </button>
        )}
        <Sidebar editor={editor} undo={script.undo} profile={profile} loaded={loaded} canEdit={canEdit} people={people} onGo={stopFollowing} say={say} />
        <div className="paper-scroll" ref={scroller} onClick={(e) => e.target === e.currentTarget && editor?.commands.focus()}>
          {!loaded &&
            (refusal === 'not-converted' ? (
              <div className="paper-loading" role="alert">
                <p>This script could not be converted to the present version, so it cannot be opened right now. Nothing in it is lost.</p>
                <p className="small muted">{maySeeHistory && 'Its versions can still be read in History. '}Please tell whoever looks after the server.</p>
              </div>
            ) : (
              <div className="paper-loading" role="status">
                <div className="spinner" />
                <p>Loading the script…</p>
                {state.slow && <p className="small muted">The server is not answering yet. This page keeps trying, and shows the script as soon as it is there.</p>}
              </div>
            ))}
          {loaded && mode === 'page' && <TitleLine page={titlePage} title={project.title} canEdit={canEdit} width={`${profile.page.widthIn * zoom}in`} hidden={focus} onOpen={() => setFileWindow('title page')} />}
          <div className="paper-wrap" hidden={!loaded} style={{ ['--zoom' as string]: zoom }}>
            <EditorContent editor={editor} />
          </div>
          {selectionFab && (
            <button className="btn btn-primary btn-sm comment-fab" style={{ left: selectionFab.left, top: selectionFab.top }} onMouseDown={(e) => e.preventDefault()} onClick={startComment}>
              Comment
            </button>
          )}
        </div>
        {historyShown && <HistoryPanel project={project} script={script} editor={editor} loaded={loaded} onClose={() => setHistoryOpen(false)} refreshKey={historyKey} />}
        {commentsOpen && (
          <CommentsPanel
            project={project}
            editor={editor}
            binding={script.binding}
            loaded={loaded}
            threads={comments.threads}
            failed={comments.failed}
            activeId={comments.activeId}
            wanted={comments.wanted}
            onSeen={comments.seen}
            onActive={comments.setActiveId}
            onShowWords={comments.showWords}
            onApply={comments.apply}
            unsent={unsent}
            say={say}
            onClose={() => setCommentsOpen(false)}
          />
        )}
      </div>

      <footer className={`statusbar${STATUS_DOT[status] === 'bad' ? ' alert' : ''}`} inert={covered}>
        <span className="save-status" role="status">
          <span className={`dot ${STATUS_DOT[status]}`} aria-hidden="true" />
          {statusText(state)}
        </span>
        {followed && <span>Following {followed.name} · scroll or type to stop</span>}
        {loaded && (
          <>
            <span>
              {pagesText(pageCount, 'Nothing written yet')}
              {pageCount > 0 && titlePage && <span className="and-title"> and a title page</span>}
            </span>
            <span>
              {sceneCount} {sceneCount === 1 ? 'scene' : 'scenes'}
            </span>
            {pageCount > 0 && <span title="About one page per minute of screen time">≈ {pageCount} min (estimate)</span>}
          </>
        )}
        <div className="grow" />
        {/* One takes the place of the other. The first one stays in the page, because it describes the script to a screen reader. */}
        {can(project.myRole, 'edit') && (
          <span className="keys" id={KEYS_ID} hidden={tabLeaves}>
            Esc, then Tab leaves the script. Enter and Tab move between elements.
          </span>
        )}
        <span role="status">{tabLeaves && 'Tab now leaves the script'}</span>
        <span>{mode === 'page' ? 'Page view' : 'Draft view'}</span>
      </footer>

      {refusal && refusal !== 'not-converted' && <Ended script={script} refusal={refusal} comment={unsent.text} />}
      {fileWindow === 'title page' && !covered && <TitlePageDialog script={script} title={project.title} profile={profile} onClose={closeWindow} />}
      {fileWindow === 'page setup' && !covered && canRename && <PageSetupDialog project={project} blocks={blocks} onSaved={(changed) => ((setupBy.current = user?.name ?? null), onProjectChange(changed))} onClose={closeWindow} />}
      {fileWindow === 'download' && !covered && <DownloadDialog project={project} script={script} version={null} onClose={(done) => (closeWindow(), done && say(done))} onTitlePage={canEdit ? () => setFileWindow('title page') : undefined} />}
      {sharing && !covered && <ShareDialog project={project} view={sharing} onClose={() => setSharing(null)} onChange={onProjectChange} onLeft={props.onLeft} />}
      <Toasts
        toasts={covered ? [] : can(project.myRole, 'restore_version') ? toasts : toasts.map((toast) => ({ ...toast, button: undefined }))}
        onClose={closeToast}
        onLeft={() => editor?.view.focus()}
      />
    </div>
  );
}
