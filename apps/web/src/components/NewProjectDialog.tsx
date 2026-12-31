import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { FORMAT_LABELS, FORMAT_PROFILES, type FormatProfileId, type ProjectSummary } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { FileSummary } from '../files/FileSummary';
import { readFile, type BroughtScript } from '../files/readFile';
import { Choice } from './Choice';
import { Dialog } from './Dialog';
import '../files/files.css';

interface Props {
  /** `file`: with a script from another program. */
  start: 'empty' | 'file';
  /** What somebody has dropped on the page. */
  dropped: readonly File[] | null;
  /** A file is over the page. */
  over: boolean;
  onClose: () => void;
  /** `opened`: it came from a file, and whoever brought it has waited for it. */
  onCreated: (project: ProjectSummary, opened: boolean) => void;
}

export function NewProjectDialog({ start: startWith, dropped, over, onClose, onCreated }: Props) {
  const [start, setStart] = useState(startWith);
  /** Until somebody chooses something else, the keyboard goes to where they go on. */
  const [asOpened, setAsOpened] = useState(true);
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState<FormatProfileId>('feature');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The file that is being read, or that was read. */
  const [file, setFile] = useState<{ name: string; script: BroughtScript | null } | null>(null);
  const id = useId();
  const begin = (what: Props['start']) => {
    setStart(what);
    setAsOpened(false);
    setError(null);
  };

  /** Whoever closes the window while the project is being made finds it in the list. */
  const here = useRef(true);
  const reading = useRef<AbortController | null>(null);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      reading.current?.abort();
    };
  }, []);

  async function read(files: readonly File[]) {
    const [first] = files;
    // While a project is being made nothing takes its place.
    if (!first || busy) return;
    reading.current?.abort();
    const stop = (reading.current = new AbortController());
    begin('file');
    setFile(null);
    if (files.length > 1) return setError('These are several files. Bring in one script after the other.');
    setFile({ name: first.name, script: null });
    try {
      const script = await readFile(first, stop.signal);
      if (!stop.signal.aborted) setFile({ name: first.name, script });
    } catch (err) {
      if (stop.signal.aborted) return;
      setFile(null);
      setError(errorMessage(err));
    }
  }
  useEffect(() => {
    if (dropped) void read(dropped);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped]);

  // The keyboard was on "Back", which is gone.
  const field = useRef<HTMLInputElement>(null);
  function back() {
    setFile(null);
    requestAnimationFrame(() => field.current?.focus());
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (start === 'file') return;
    setBusy(true);
    setError(null);
    try {
      const { project } = await api<{ project: ProjectSummary }>('/projects', { method: 'POST', body: { title, formatProfile: format } });
      onCreated(project, false);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (file?.script)
    return (
      <Dialog title="New project" wide={980} stays onClose={onClose}>
        <FileSummary file={file.name} script={file.script} busy={busy} setBusy={setBusy} onBack={back} onCreated={(project) => onCreated(project, here.current)} />
      </Dialog>
    );
  return (
    <Dialog title="New project" onClose={onClose}>
      <form className="stack" style={{ gap: 14 }} onSubmit={onSubmit}>
        <fieldset className="choices">
          <legend>Start with</legend>
          <Choice name={id} label="An empty script" about="You write from the first line." checked={start === 'empty'} onChoose={() => begin('empty')} />
          <Choice name={id} label="A file from another program" about="You see what is in it before the project is made." checked={start === 'file'} onChoose={() => begin('file')} />
        </fieldset>
        {start === 'empty' ? (
          <>
            <div className="field">
              <label htmlFor="np-title">Title</label>
              <input id="np-title" className="input" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={asOpened} placeholder="Working title" />
            </div>
            <div className="field">
              <label htmlFor="np-format">Format</label>
              <select id="np-format" className="select" value={format} onChange={(e) => setFormat(e.target.value as FormatProfileId)}>
                {FORMAT_PROFILES.map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_LABELS[f]}
                  </option>
                ))}
              </select>
              <p className="small faint">You will be its Owner. Invite the others with Share afterwards.</p>
            </div>
          </>
        ) : (
          <div className={`file-place${over ? ' over' : ''}`}>
            {/* Without a list of endings: phones know neither of these two kinds and would let nobody choose such a file. */}
            <input
              ref={field}
              id={`${id}file`}
              type="file"
              className="sr-only"
              autoFocus={asOpened}
              aria-describedby={`${id}kinds`}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                // The same file can be chosen again when it was changed.
                e.target.value = '';
                void read(files);
              }}
            />
            <label htmlFor={`${id}file`} className="btn btn-primary">
              Choose a file
            </label>
            <p id={`${id}kinds`} className="small muted">
              Final Draft (.fdx), Fountain (.fountain) or text (.txt). You can also drop it here.
            </p>
            <p role="status">{file && `Reading ${file.name}…`}</p>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          {start === 'empty' && (
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Creating…' : 'Create project'}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
