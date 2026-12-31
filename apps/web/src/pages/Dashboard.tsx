import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { FORMAT_LABELS, FORMAT_PROFILES, onTeam, type FormatProfileId, type PeopleList, type ProjectSummary, type UserSummary } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth, useSignInEnds } from '../auth';
import { ConfirmEmailNotice } from '../components/ConfirmEmailNotice';
import { Dialog } from '../components/Dialog';
import { Invitations, useInvitations } from '../components/Invitations';
import { NewProjectDialog } from '../components/NewProjectDialog';
import { ArchiveProject, LeaveProject, RenameProject, ShareProject } from '../components/ProjectActions';
import { ProjectCard } from '../components/ProjectCard';
import { Said } from '../components/Said';
import { listOf, NOT_IN_IT, notInIt, ownersOf } from '../components/sharing';
import { lostScripts } from '../components/LostScript';
import { LastBackup, ServerProblems, useServerStatus } from '../components/ServerNotes';
import { TopBar } from '../components/TopBar';
import { DownloadDialog } from '../files/DownloadDialog';
import { useFileDrop } from '../files/useFileDrop';
import { keptScripts, type KeptScript } from '../editor/browserCopy';
import { focusAgain, inView } from '../lib/focus';

/** Whoever comes back to this window sees the projects as they are now, but not more often than this. */
const AGAIN_MS = 5_000;

/** A script that somebody has just left is stored and its pages are counted at once, or two seconds later when others are still in it. */
const COUNTED_MS = [1_500, 4_000];

type Format = FormatProfileId | 'all';
const hasFormat = (format: Format, project: ProjectSummary) => format === 'all' || project.formatProfile === format;
const isFound = (search: string, project: ProjectSummary) => project.title.toLowerCase().includes(search.trim().toLowerCase());

/** The projects of which this browser may have words that the server does not have. */
function useWaiting(): ReadonlySet<string> {
  const { user } = useAuth();
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  const id = user?.id;
  useEffect(() => {
    if (!id) return;
    let current = true;
    const look = async () => {
      const found = new Set((await keptScripts()).flatMap((kept) => (kept.unsent.some(({ by }) => by === id) ? kept.id : [])));
      if (!current) return;
      setWaiting(found);
      timer = setTimeout(look, found.size ? 2_000 : 10_000);
    };
    // A script that was left a moment ago is most likely still being sent.
    let timer = setTimeout(look, 2_000);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [id]);
  return waiting;
}

/** Scripts that this person has had open in this browser, and that went when a backup was put back. */
function useLost(projects: ProjectSummary[] | null): readonly KeptScript[] {
  const { user } = useAuth();
  const [lost, setLost] = useState<readonly KeptScript[]>([]);
  const { id: me, email } = user ?? {};
  useEffect(() => {
    if (!projects || !me || !email) return;
    let current = true;
    const look = async () => {
      const others = new Map((await keptScripts()).map((kept) => [kept.id, kept]));
      for (const { id } of projects) others.delete(id);
      // One that is only archived is not missing.
      if (others.size) for (const { id } of (await api<{ projects: ProjectSummary[] }>('/projects?archived=1')).projects) others.delete(id);
      const found: KeptScript[] = [];
      for (const kept of others.values()) if ((await lostScripts(kept.id, { id: me, email })).length) found.push(kept);
      if (current) setLost(found);
    };
    look().catch(console.error);
    return () => {
      current = false;
    };
  }, [projects, me, email]);
  return lost;
}

/** After an update an administrator has to say who is on the team. */
function useToCheck(): boolean {
  const forMe = useAuth().user?.standing === 'admin';
  const [toCheck, setToCheck] = useState(false);
  useEffect(() => {
    if (!forMe) return setToCheck(false);
    let current = true;
    api<PeopleList>('/people').then(
      (list) => current && setToCheck(list.toCheck),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [forMe]);
  return toCheck;
}

export function DashboardPage() {
  const { user } = useAuth();
  const signInEnds = useSignInEnds();
  const toCheck = useToCheck();
  const { hidden } = useInvitations();
  const team = onTeam(user?.standing);
  const server = useServerStatus();
  const waiting = useWaiting();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  /** How many are archived, when there are no others. */
  const [archived, setArchived] = useState(0);
  const lost = useLost(projects);
  /** What went wrong with something that somebody did here. It stays until they do something else. */
  const [error, setError] = useState<string | null>(null);
  /** Why there is no list, or an old one. It goes as soon as the list could be loaded. */
  const [listError, setListError] = useState<string | null>(null);
  /** What came of the last thing that somebody has done here. */
  const [done, setDone] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [format, setFormat] = useState<Format>('all');
  const [showArchived, setShowArchived] = useState(false);
  /** The same for whoever has waited for an answer meanwhile. */
  const withArchived = useRef(showArchived);
  withArchived.current = showArchived;
  /** The window for a new project, and the files that were dropped on this page. */
  const [creating, setCreating] = useState<{ start: 'empty' | 'file'; dropped: File[] | null } | null>(null);
  const navigate = useNavigate();
  /** The project that somebody is sharing, downloading, leaving or archiving, or is not in any more, as it turned out. */
  const [doing, setDoing] = useState<{ what: 'share' | 'rename' | 'download' | 'leave' | 'archive' | 'gone'; project: ProjectSummary } | null>(null);
  const [presence, setPresence] = useState<Record<string, UserSummary[]>>({});

  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      try {
        const r = await api<{ presence: Record<string, UserSummary[]> }>('/presence');
        if (!stopped) setPresence(r.presence);
      } catch {
        /* Offline: keep the last answer. When nobody is signed in any more, `useSignInEnds` hears of it. */
      }
    };
    void poll();
    const t = setInterval(poll, 10_000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, []);

  const asked = useRef(0);
  /** There is a list to show. */
  const listed = useRef(false);
  /** `unasked`: somebody has only come back to this window. When that does not work, the list stays as it is, without a word. */
  async function load(unasked = false) {
    const turn = ++asked.current;
    const showArchived = withArchived.current;
    if (!unasked) setError(null);
    const find = async (also: boolean) => (await api<{ projects: ProjectSummary[] }>(`/projects${also ? '?archived=1' : ''}`)).projects;
    try {
      const found = await find(showArchived);
      // Somebody whose projects are all archived must not read that they have none.
      const hidden = found.length || showArchived ? 0 : (await find(true)).length;
      // An older answer does not replace a newer one.
      if (turn !== asked.current) return;
      listed.current = true;
      setProjects(found);
      setArchived(hidden);
      setListError(null);
    } catch (err) {
      if (!signInEnds(err) && turn === asked.current && !(unasked && listed.current)) setListError(errorMessage(err));
    }
  }
  useEffect(() => {
    let last = Date.now();
    const again = () => {
      if (document.visibilityState === 'hidden' || Date.now() - last < AGAIN_MS) return;
      last = Date.now();
      void load(true);
    };
    void load();
    const soon = COUNTED_MS.map((ms) => setTimeout(() => void load(true), ms));
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      soon.forEach(clearTimeout);
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showArchived]);

  /** The list as it was before one of its cards had to go. Whoever uses the keyboard was on that card. */
  const before = useRef<ProjectSummary[] | null>(null);
  const headline = useRef<HTMLHeadingElement>(null);
  function oneLess() {
    before.current = projects;
    void load();
  }
  useEffect(() => {
    if (doing || !before.current || before.current === projects) return;
    before.current = null;
    focusAgain(headline.current);
  }, [doing, projects]);

  /** Somebody has removed them since the list was loaded. */
  function gone(project: ProjectSummary) {
    setDoing({ what: 'gone', project });
    oneLess();
  }

  const visible = useMemo(() => (projects ?? []).filter((p) => hasFormat(format, p) && isFound(search, p)), [projects, search, format]);

  /** A project that is new, or has a new title. It is shown, whatever was being looked for. */
  function showOne(project: ProjectSummary) {
    // An answer that is still on its way does not know it.
    asked.current++;
    setProjects((list) => list && [project, ...list.filter(({ id }) => id !== project.id)]);
    setSearch((now) => (isFound(now, project) ? now : ''));
    setFormat((now) => (hasFormat(now, project) ? now : 'all'));
    void load(true);
  }

  function create(start: 'empty' | 'file', dropped: File[] | null = null) {
    setError(null);
    setDone(null);
    setCreating({ start, dropped });
  }
  // Only the team starts projects. Where another window is open, a file is not meant for this page.
  const over = useFileDrop(team && !doing ? (files) => create('file', files) : null);

  function begin(what: 'share' | 'rename' | 'download' | 'leave' | 'archive', project: ProjectSummary) {
    setError(null);
    setDone(null);
    setDoing({ what, project });
  }

  // The new card is right below it, however far down the one was that was copied.
  const doneBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (done) inView(doneBox.current);
  }, [done]);

  async function act(project: ProjectSummary, what: 'unarchive' | 'duplicate') {
    setError(null);
    setDone(null);
    try {
      const { project: answer } = await api<{ project: ProjectSummary }>(`/projects/${project.id}/${what}`, { method: 'POST' });
      if (what === 'unarchive') {
        if (answer.readers?.length) setDone(`\u201c${answer.title}\u201d is back. The reading ${answer.readers.length === 1 ? 'link' : 'links'} for ${listOf(answer.readers)} ${answer.readers.length === 1 ? 'works' : 'work'} again.`);
        return await load();
      }
      showOne(answer);
      setDone(`\u201c${answer.title}\u201d has the script as it is now. People, comments and earlier versions were not copied.`);
    } catch (err) {
      if (notInIt(err)) gone(project);
      else if (!signInEnds(err)) setError(errorMessage(err));
    }
  }

  // Whom a guest can ask: an Owner of the project that was edited last.
  const toAsk = (projects ?? []).flatMap((p) => ownersOf(p.members, user?.id))[0] ?? 'whoever invited you';

  return (
    <>
      <TopBar search={search} onSearch={setSearch} />
      <main className="page">
        <ServerProblems status={server} />
        <div className="page-notes">
          {toCheck && (
            <p className="notice">
              New: only your team can start projects and invite people. Look whether the update has put the right people on it. <Link to="/people">See who is on your team</Link>
            </p>
          )}
          <ConfirmEmailNotice butAddress={hidden > 0} />
          <Invitations />
        </div>
        <div className="page-head">
          <div>
            <h1 ref={headline} tabIndex={-1}>
              Projects
            </h1>
            <p className="muted small">Everything you are a member of, most recently edited first.</p>
          </div>
          {team ? (
            <div className="row">
              <button className="btn" onClick={() => create('file')}>
                Import a script
              </button>
              <button className="btn btn-primary" onClick={() => create('empty')}>
                New project
              </button>
            </div>
          ) : (
            Boolean(projects?.length) && <p className="small muted">New projects are started by the team. Ask {toAsk} if you need one.</p>
          )}
        </div>

        <div className="row between wrap" style={{ marginBottom: 18 }}>
          <div className="chips" role="group" aria-label="Filter by format">
            <button className="chip" aria-pressed={format === 'all'} onClick={() => setFormat('all')}>
              All
            </button>
            {FORMAT_PROFILES.map((f) => (
              <button key={f} className="chip" aria-pressed={format === f} onClick={() => setFormat(f)}>
                {FORMAT_LABELS[f]}
              </button>
            ))}
          </div>
          <label className="toggle">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
          </label>
        </div>

        {(error ?? listError) && <p className="notice notice-error" role="alert" style={{ marginBottom: 16 }}>{error ?? listError}</p>}

        <div ref={doneBox} style={{ marginBottom: done ? 16 : 0 }}>
          <Said done={done} />
        </div>

        {lost.map(({ id, project }) => (
          <p className="notice" style={{ marginBottom: 16 }} key={id}>
            <strong>{project.title}</strong> is missing here, because an older backup was put back. This browser still has the script. <Link to={`/projects/${id}`}>Look at it</Link>
          </p>
        ))}

        {projects === null && listError ? (
          <button className="btn" onClick={() => void load()}>
            Try again
          </button>
        ) : projects === null ? (
          <div className="spinner" role="status" aria-label="Loading projects" />
        ) : visible.length === 0 ? (
          <div className="empty">
            {projects.length === 0 && archived > 0 ? (
              <>
                <p>{archived === 1 ? 'Your project is archived.' : `Your ${archived} projects are archived.`}</p>
                <button className="btn" style={{ marginTop: 12 }} onClick={() => setShowArchived(true)}>
                  Show {archived === 1 ? 'it' : 'them'}
                </button>
              </>
            ) : projects.length === 0 ? (
              <>
                <p>No projects yet.</p>
                <p className="small" style={{ marginTop: 6 }}>
                  {team ? (
                    'Start one, or wait until somebody invites you to theirs.'
                  ) : (
                    <>
                      New projects are started by the team. The scripts that you are invited to appear here. If one is missing, ask whoever wrote to you to invite exactly this address: <b>{user?.email}</b>
                    </>
                  )}
                </p>
              </>
            ) : (
              <p>No projects match.</p>
            )}
          </div>
        ) : (
          <div className="grid">
            {visible.map((p) => (
              <ProjectCard
                key={p.id}
                project={p}
                here={presence[p.id] ?? []}
                waiting={waiting.has(p.id)}
                onShare={() => begin('share', p)}
                onRename={() => begin('rename', p)}
                onDownload={() => begin('download', p)}
                onLeave={() => begin('leave', p)}
                onArchive={() => begin('archive', p)}
                onUnarchive={() => act(p, 'unarchive')}
                onDuplicate={() => act(p, 'duplicate')}
              />
            ))}
          </div>
        )}

        <LastBackup status={server} />
      </main>

      {doing?.what === 'share' && (
        <ShareProject
          project={doing.project}
          onClose={() => setDoing(null)}
          onChange={(changed) => setProjects((list) => list?.map((p) => (p.id === changed.id ? changed : p)) ?? null)}
          onLeft={oneLess}
          onGone={() => gone(doing.project)}
          signInEnds={signInEnds}
        />
      )}
      {doing?.what === 'rename' && <RenameProject project={doing.project} onClose={() => setDoing(null)} onRenamed={showOne} onGone={() => gone(doing.project)} signInEnds={signInEnds} />}
      {doing?.what === 'download' && (
        <DownloadDialog
          project={doing.project}
          script={null}
          version={null}
          onClose={(done) => {
            setDoing(null);
            if (done) setDone(done);
          }}
        />
      )}
      {doing?.what === 'leave' && <LeaveProject project={doing.project} onClose={() => setDoing(null)} onLeft={oneLess} onGone={() => gone(doing.project)} signInEnds={signInEnds} />}
      {doing?.what === 'archive' && <ArchiveProject project={doing.project} onClose={() => setDoing(null)} onDone={oneLess} onGone={() => gone(doing.project)} signInEnds={signInEnds} />}
      {doing?.what === 'gone' && (
        <Dialog title={doing.project.title} onClose={() => setDoing(null)}>
          <p role="alert">{NOT_IN_IT}</p>
        </Dialog>
      )}

      {creating && (
        <NewProjectDialog
          {...creating}
          over={over}
          onClose={() => setCreating(null)}
          onCreated={(p, open) => {
            if (open) return void navigate(`/projects/${p.id}`);
            setCreating(null);
            showOne(p);
          }}
        />
      )}
      {over && !creating && <p className="drop-here">Drop the file here, and see what is in it</p>}
    </>
  );
}
