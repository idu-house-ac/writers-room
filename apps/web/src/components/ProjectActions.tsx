import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { ProjectDetail, ProjectSummary } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { Words } from '../editor/Notices';
import { Dialog } from './Dialog';
import { clearCopies, type LeftWords } from './leftCopies';
import { Question } from './Question';
import { rename } from './ProjectTitle';
import { ShareDialog } from './ShareDialog';
import { archiveQuestion, leaveQuestion, notInIt } from './sharing';

interface Props {
  project: ProjectSummary;
  onClose: () => void;
  /** Takes care of it when nobody is signed in any more. */
  signInEnds: (err: unknown) => boolean;
  /** Somebody has removed this person from the project since the list was loaded. */
  onGone: () => void;
}

/** After somebody has left a project, nothing of its script stays in this browser. Words of theirs that the server never got are shown first. */
function useLeft({ project, onClose }: Props, onLeft: () => void) {
  const me = useAuth().user?.id ?? '';
  const [words, setWords] = useState<LeftWords | null>(null);
  const left = async () => {
    onLeft();
    const found = await clearCopies(project.id, me).catch(() => null);
    if (found) setWords(found);
    else onClose();
  };
  const shown = words && (
    <Dialog title={`You have left ${project.title}`} onClose={onClose}>
      <p>This browser has words of yours that may never have reached the server. Copy them if you want to keep them.</p>
      <Words text={words.text} onCopied={words.forget} />
    </Dialog>
  );
  return { left, shown };
}

/** The list of projects does not know the invitations, so they are asked for first. */
export function ShareProject(props: Props & { onChange: (project: ProjectDetail) => void; onLeft: () => void }) {
  const { project, onClose, onChange, onGone, signInEnds } = props;
  const gone = useRef(onGone);
  gone.current = onGone;
  const { left, shown } = useLeft(props, props.onLeft);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    return api<{ project: ProjectDetail }>(`/projects/${project.id}`).then(
      (r) => setDetail(r.project),
      (err) => (notInIt(err) ? gone.current() : signInEnds(err) || setError(errorMessage(err))),
    );
  }, [project.id, signInEnds]);
  useEffect(() => void load(), [load]);

  if (shown) return shown;
  if (detail) {
    const change = (next: ProjectDetail) => {
      setDetail(next);
      onChange(next);
    };
    return <ShareDialog project={detail} onClose={onClose} onChange={change} onLeft={() => void left()} onGone={onGone} signInEnds={signInEnds} />;
  }
  return (
    <Dialog title={`Share ${project.title}`} onClose={onClose} wide>
      {error ? (
        <div className="stack">
          <p className="error" role="alert">
            {error}
          </p>
          <div>
            <button className="btn btn-sm" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      ) : (
        <div className="spinner" role="status" aria-label="Loading" />
      )}
    </Dialog>
  );
}

export function LeaveProject(props: Props & { onLeft: () => void }) {
  const { project, onClose, onGone, signInEnds } = props;
  const { user } = useAuth();
  const me = user?.id ?? '';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { left, shown } = useLeft(props, props.onLeft);

  async function leave() {
    setBusy(true);
    setError(null);
    try {
      await api(`/projects/${project.id}/members/${me}`, { method: 'DELETE' });
      await left();
    } catch (err) {
      if (notInIt(err)) onGone();
      else if (!signInEnds(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (shown) return shown;
  return (
    <Dialog title="Leave project" onClose={onClose}>
      <Question text={leaveQuestion(project.title, project.myRole, me, null)} yes="Leave" danger busy={busy} error={error} onYes={() => void leave()} onNo={onClose} />
    </Dialog>
  );
}

export function RenameProject({ project, onClose, onRenamed, onGone, signInEnds }: Props & { onRenamed: (project: ProjectDetail) => void }) {
  const [was] = useState(project.title);
  const [title, setTitle] = useState(was);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (title.trim() === was) return onClose();
    setBusy(true);
    setError(null);
    try {
      onRenamed(await rename(project.id, title.trim()));
      onClose();
    } catch (err) {
      if (notInIt(err)) return onGone();
      if (!signInEnds(err)) setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Rename ${was}`} onClose={onClose}>
      <form className="stack" style={{ gap: 14 }} onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor="rename-title">Title</label>
          <input id="rename-title" className="input" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.target.select()} autoFocus />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function ArchiveProject({ project, onClose, onDone, onGone, signInEnds }: Props & { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function archive() {
    setBusy(true);
    setError(null);
    try {
      await api(`/projects/${project.id}/archive`, { method: 'POST' });
      onDone();
      onClose();
    } catch (err) {
      if (notInIt(err)) return onGone();
      if (!signInEnds(err)) setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Archive ${project.title}?`} onClose={onClose}>
      <Question text={archiveQuestion(project.members.filter((m) => !m.closed).length, project.readers)} yes="Archive" busy={busy} error={error} onYes={() => void archive()} onNo={onClose} />
    </Dialog>
  );
}
