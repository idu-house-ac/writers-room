import { useMemo, useState, type FormEvent } from 'react';
import { getProfile, HEADING_SPACES, paginate, USUAL_HEADING_SPACE, type HeadingSpace, type ProjectDetail, type ScriptBlock } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { Choice } from '../components/Choice';
import { Dialog } from '../components/Dialog';
import { pagesText } from '../lib/pages';
import '../files/files.css';

const WORDS: Record<HeadingSpace, string> = { 2: 'Two, as in most scripts', 1: 'One' };

/** How the pages of a project are laid out. It counts for everybody, so nothing happens before "Save". `blocks`: the script as it is now. */
export function PageSetupDialog({ project, blocks, onSaved, onClose }: { project: ProjectDetail; blocks: ScriptBlock[]; onSaved: (project: ProjectDetail) => void; onClose: () => void }) {
  const now = project.headingSpace ?? USUAL_HEADING_SPACE;
  /** Nothing is chosen at first, so that the window shows it when a colleague changes this in the meantime. */
  const [chosen, choose] = useState<HeadingSpace | null>(null);
  const space = chosen ?? now;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasText = blocks.some(({ text }) => text.trim());
  const pages = useMemo(() => HEADING_SPACES.map((headingSpace) => paginate(blocks, getProfile({ ...project, headingSpace })).pages.length), [blocks, project]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (space === now) return onClose();
    setBusy(true);
    setError(null);
    try {
      onSaved((await api<{ project: ProjectDetail }>(`/projects/${project.id}`, { method: 'PATCH', body: { headingSpace: space } })).project);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title="Page setup" onClose={onClose}>
      <form className="stack" style={{ gap: 14 }} onSubmit={(e) => void save(e)}>
        <fieldset className="choices">
          <legend>Blank lines above a scene heading</legend>
          {HEADING_SPACES.map((each, i) => (
            <Choice key={each} name="heading-space" label={WORDS[each]} about={hasText && pagesText(pages[i]!, '')} checked={each === space} autoFocus={each === space} onChoose={() => choose(each)} />
          ))}
        </fieldset>
        <p>
          This changes the pages for everybody in the project, also in PDFs, in History and for reading links that always show the newest script. A link to one draft keeps the pages it
          was sent with.
        </p>
        <p className="small muted">The paper is US Letter.</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" aria-disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
