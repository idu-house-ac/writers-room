import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { FORMAT_LABELS, FORMAT_PROFILES, onTeam, type FormatProfileId, type PeopleList, type ProjectSummary, type UserSummary } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth, useSignInEnds } from '../auth';
import { ConfirmEmailNotice } from '../components/ConfirmEmailNotice';
import { Invitations, useInvitations } from '../components/Invitations';
import { NewProjectDialog } from '../components/NewProjectDialog';
import { ArchiveProject, LeaveProject, ShareProject } from '../components/ProjectActions';
import { ProjectCard } from '../components/ProjectCard';
import { ownersOf } from '../components/sharing';
import { lostScripts } from '../components/LostScript';
import { LastBackup, ServerProblems, useServerStatus } from '../components/ServerNotes';
import { TopBar } from '../components/TopBar';
import { keptScripts, type KeptScript } from '../editor/browserCopy';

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
  const lost = useLost(projects);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [format, setFormat] = useState<FormatProfileId | 'all'>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  /** The project that somebody is sharing, leaving or archiving. */
  const [doing, setDoing] = useState<{ what: 'share' | 'leave' | 'archive'; project: ProjectSummary } | null>(null);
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

  async function load() {
    try {
      const r = await api<{ projects: ProjectSummary[] }>(`/projects${showArchived ? '?archived=1' : ''}`);
      setProjects(r.projects);
      setError(null);
    } catch (err) {
      if (!signInEnds(err)) setError(errorMessage(err));
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showArchived]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (projects ?? []).filter((p) => (format === 'all' || p.formatProfile === format) && (!q || p.title.toLowerCase().includes(q)));
  }, [projects, search, format]);

  async function act(path: string) {
    setError(null);
    try {
      await api(path, { method: 'POST' });
      await load();
    } catch (err) {
      if (!signInEnds(err)) setError(errorMessage(err));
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
            <h1>Projects</h1>
            <p className="muted small">Everything you are a member of, most recently edited first.</p>
          </div>
          {team ? (
            <div className="row">
              <button className="btn" disabled title="Importing Fountain and Final Draft files is not ready yet">
                Import
              </button>
              <button className="btn btn-primary" onClick={() => setCreating(true)}>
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

        {error && <p className="notice notice-error" role="alert" style={{ marginBottom: 16 }}>{error}</p>}

        {lost.map(({ id, project }) => (
          <p className="notice" style={{ marginBottom: 16 }} key={id}>
            <strong>{project.title}</strong> is missing here, because an older backup was put back. This browser still has the script. <Link to={`/projects/${id}`}>Look at it</Link>
          </p>
        ))}

        {projects === null && error ? (
          <button className="btn" onClick={load}>
            Try again
          </button>
        ) : projects === null ? (
          <div className="spinner" role="status" aria-label="Loading projects" />
        ) : visible.length === 0 ? (
          <div className="empty">
            {projects.length === 0 ? (
              <>
                <p>No projects yet.</p>
                <p className="small" style={{ marginTop: 6 }}>
                  {team ? (
                    'Start one, or wait until somebody invites you to theirs.'
                  ) : (
                    <>
                      The scripts that you are invited to appear here. If one is missing, ask whoever wrote to you to invite exactly this address: <b>{user?.email}</b>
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
                onShare={() => setDoing({ what: 'share', project: p })}
                onLeave={() => setDoing({ what: 'leave', project: p })}
                onArchive={() => setDoing({ what: 'archive', project: p })}
                onUnarchive={() => act(`/projects/${p.id}/unarchive`)}
                onDuplicate={() => act(`/projects/${p.id}/duplicate`)}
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
          onLeft={() => void load()}
          signInEnds={signInEnds}
        />
      )}
      {doing?.what === 'leave' && <LeaveProject project={doing.project} onClose={() => setDoing(null)} onLeft={() => void load()} signInEnds={signInEnds} />}
      {doing?.what === 'archive' && <ArchiveProject project={doing.project} onClose={() => setDoing(null)} onDone={() => void load()} signInEnds={signInEnds} />}

      {creating && (
        <NewProjectDialog
          onClose={() => setCreating(false)}
          onCreated={(p) => {
            setCreating(false);
            setProjects((list) => [p, ...(list ?? [])]);
          }}
        />
      )}
    </>
  );
}
