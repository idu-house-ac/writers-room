import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ProjectDetail } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { focusAgain } from '../lib/focus';

/** Everybody who has the script open hears of it from the server. */
export const rename = (projectId: string, title: string): Promise<ProjectDetail> =>
  api<{ project: ProjectDetail }>(`/projects/${projectId}`, { method: 'PATCH', body: { title } }).then((r) => r.project);

/** The title above a script. Whoever may rename the project does it right there. `onLeft`: whoever came with the mouse goes on writing. */
export function ProjectTitle({ project, canRename, onRenamed, onLeft }: { project: ProjectDetail; canRename: boolean; onRenamed: (project: ProjectDetail) => void; onLeft: () => void }) {
  const [editing, setEditing] = useState<{ byMouse: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (editing) return;
    back.current?.();
    back.current = null;
  }, [editing]);
  if (!canRename) {
    return (
      <h1 className="truncate" title={project.title}>
        {project.title}
      </h1>
    );
  }
  if (!editing) {
    return (
      <h1>
        {/* A click that comes from a key has no number. */}
        <button type="button" className="title-button" ref={button} title={`Rename ${project.title}`} onClick={(e) => setEditing({ byMouse: e.detail > 0 })}>
          <span className="truncate">{project.title}</span>
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
            <path d="M11.2 1.9l2.9 2.9-8.6 8.6-3.6.7.7-3.6zM9.4 3.7l2.9 2.9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
        </button>
      </h1>
    );
  }
  const close = (hasLeft: boolean) => {
    const { byMouse } = editing;
    // Whoever has left the field is somewhere else already.
    if (!hasLeft) back.current = () => (byMouse ? (document.activeElement ?? document.body) === document.body && onLeft() : focusAgain(button.current));
    setEditing(null);
  };
  return <TitleField project={project} onRenamed={onRenamed} onClose={close} />;
}

function TitleField({ project, onRenamed, onClose }: { project: ProjectDetail; onRenamed: (project: ProjectDetail) => void; onClose: (hasLeft: boolean) => void }) {
  // A colleague can rename it in the meantime. Whoever has not changed anything here does not put the old title back.
  const [was] = useState(project.title);
  const [title, setTitle] = useState(was);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const over = useRef(false);

  const close = (hasLeft: boolean) => {
    over.current = true;
    onClose(hasLeft);
  };
  async function save(leaving: boolean) {
    if (over.current || busy) return;
    const next = title.trim();
    if (next === was || (leaving && !next)) return close(leaving);
    setBusy(true);
    setError(null);
    try {
      onRenamed(await rename(project.id, next));
      close(leaving);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) void save(false);
    if (e.key !== 'Escape') return;
    // Only this field goes away. Find and focus mode stay as they are.
    e.stopPropagation();
    close(false);
  };
  return (
    <>
      <input
        className="input"
        value={title}
        maxLength={200}
        readOnly={busy}
        autoFocus
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTitle(e.target.value)}
        // Somebody who only looks something up in another window has not left the field.
        onBlur={(e) => document.activeElement !== e.target && void save(true)}
        onKeyDown={onKeyDown}
        aria-label="Project title"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'title-error' : undefined}
      />
      {error && (
        <span className="error" role="alert" id="title-error">
          {error}
        </span>
      )}
    </>
  );
}
