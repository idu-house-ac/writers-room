import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { fileName, FILE_KINDS, getProfile, isEmptyTitlePage, MOST_WATERMARK, sheets, type FileKind, type ProjectSummary, type ScriptFile, type SnapshotDetail } from '@writers-room/shared';
import { api, ApiError, apiFile, errorMessage } from '../api';
import { Choice } from '../components/Choice';
import { Dialog } from '../components/Dialog';
import { NOT_IN_IT, notInIt } from '../components/sharing';
import type { OpenScript, ScriptState } from '../editor/collab';
import { focusAgain } from '../lib/focus';
import { fileDay } from '../lib/time';
import { usePrintable } from '../sheets/print';
import { makeFile, saveFile } from './save';
import './files.css';

const KINDS: Record<FileKind, { label: string; about: string }> = {
  pdf: { label: 'PDF', about: 'For reading and printing. The pages are the same as here.' },
  fdx: { label: 'Final Draft (.fdx)', about: 'To go on writing in Final Draft and most other screenwriting programs.' },
  fountain: { label: 'Fountain (.fountain)', about: 'Plain text that many screenwriting programs can open.' },
  txt: { label: 'Plain text (.txt)', about: 'For emails and notes.' },
};

/** So long nobody has to hear that the last words are still on their way, and so long after "Wait". */
const STORING_MS = { first: 4_000, again: 15_000 };
/** A PDF of a usual script takes less than a second. */
const LONG_MS = 5_000;

/** Resolves as soon as the server has everything that was written here. */
function whenStored(script: OpenScript, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const look = () => {
      if (script.unsaved) return;
      stop();
      resolve();
    };
    const stop = script.subscribe(look);
    signal.addEventListener('abort', () => (stop(), reject(signal.reason)), { once: true });
    look();
  });
}

const nobody = () => () => undefined;

export interface DownloadProps {
  project: Pick<ProjectSummary, 'id' | 'title' | 'formatProfile' | 'headingSpace'>;
  /** The script, when it is open in this page. Without it, everything comes from the server. */
  script: OpenScript | null;
  /** A version from the history instead of the script as it is now. */
  version: { id: string; name: string; createdAt: string } | null;
  /** `done`: what to tell somebody whose file is there. The window is gone by then. */
  onClose: (done?: string) => void;
  /** Leads to the window for the title page, for those who may write one. */
  onTitlePage?: () => void;
}

/** A script as a file to take along. */
export function DownloadDialog({ project, script, version, onClose, onTitlePage }: DownloadProps) {
  const group = useId();
  /** Only the script as it is now depends on what was written here a moment ago. */
  const open = version ? null : script;
  const state = useSyncExternalStore<ScriptState | null>(open?.subscribe ?? nobody, () => open?.getState() ?? null);
  const isOffline = state?.status === 'offline';
  const [kind, setKind] = useState<FileKind>('pdf');
  const isPdf = kind === 'pdf';
  // Null: only the server knows whether there is one.
  const hasTitlePage = open ? !isEmptyTitlePage(open.script.titlePage()) : null;
  const [withTitlePage, setWithTitlePage] = useState(hasTitlePage ?? true);
  const [sceneNumbers, setSceneNumbers] = useState(false);
  const [marked, setMarked] = useState(false);
  const [mark, setMark] = useState('');
  const watermark = marked ? mark.replace(/\s+/g, ' ').trim() : '';

  const [step, setStep] = useState<'storing' | 'making' | null>(null);
  /** It takes longer than somebody would expect without a word. */
  const [long, setLong] = useState(false);
  /** How often somebody has said that they wait for that. */
  const [waited, setWaited] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<{ stop: AbortController; goOn: () => void } | null>(null);
  useEffect(() => () => running.current?.stop.abort(), []);
  useEffect(() => {
    setLong(false);
    if (!step) return;
    const timer = setTimeout(() => setLong(true), step === 'making' ? LONG_MS : waited ? STORING_MS.again : STORING_MS.first);
    return () => clearTimeout(timer);
  }, [step, waited]);
  const isWaiting = step === 'storing' && long && !isOffline;
  const main = useRef<HTMLButtonElement>(null);
  // The buttons of the message go away with it, also when one of them was pressed with the keyboard.
  useEffect(() => {
    if (!isWaiting) focusAgain(main.current);
  }, [isWaiting]);

  /** The script that is open, or the version once it is here. */
  const older = useRef<ScriptFile | null>(null);
  const scriptNow = (): ScriptFile | null => (open ? { title: project.title, lines: open.script.read(), titlePage: open.script.titlePage(), setup: project } : older.current);
  usePrintable(() => {
    const now = scriptNow();
    if (!now) return null;
    const profile = getProfile(now.setup);
    return { profile, watermark, sheets: sheets(now.lines, profile, { title: now.title, titlePage: withTitlePage ? now.titlePage : null, sceneNumbers }).sheets };
  });

  /** What has to be put right first, in words. */
  function wrong(what: 'download' | 'print'): string | null {
    if (open && !open.script.read().some(({ runs }) => runs.some(({ text }) => text.trim())) && !hasTitlePage) return `There is nothing to ${what} yet.`;
    if (!isPdf || !marked) return null;
    if (!watermark) return 'Write the name that stands across every page, or switch that off.';
    return Array.from(watermark).length > MOST_WATERMARK ? `The name across the pages is too long. There is room for ${MOST_WATERMARK} characters.` : null;
  }

  async function download(e: FormEvent) {
    e.preventDefault();
    if (step || (isPdf && isOffline)) return;
    const problem = wrong('download');
    setError(problem);
    if (problem) return;
    const finish = (file: Blob, name: string) => {
      saveFile(file, name);
      onClose(`The ${isPdf ? 'PDF' : 'file'} is in your downloads: ${name}`);
    };
    const now = open && scriptNow();
    if (now && kind !== 'pdf') return finish(makeFile(kind, now), fileName(now, kind, fileDay()));

    const stop = new AbortController();
    try {
      if (open?.unsaved) {
        setWaited(0);
        setStep('storing');
        await new Promise<void>((resolve, reject) => {
          running.current = { stop, goOn: resolve };
          whenStored(open, stop.signal).then(resolve, reject);
        });
      }
      running.current = { stop, goOn: () => undefined };
      setStep('making');
      const day = version ? fileDay(version.createdAt, true) : fileDay();
      const choices = new URLSearchParams({
        format: kind,
        day,
        titlePage: !isPdf || withTitlePage ? '1' : '0',
        ...(isPdf && sceneNumbers && { sceneNumbers: '1' }),
        ...(isPdf && watermark && { watermark }),
        ...(version && { version: version.id }),
      });
      const { blob, name } = await apiFile(`/projects/${project.id}/export?${choices}`, stop.signal);
      if (!stop.signal.aborted) finish(blob, name ?? fileName({ title: project.title, titlePage: null }, kind, day));
    } catch (err) {
      if (stop.signal.aborted) return;
      // What the server itself says about it is meant for people, unless it does not know either.
      const known = err instanceof ApiError && (err.status < 500 || err.code === 'busy');
      setError(notInIt(err) && !version ? NOT_IN_IT : known ? errorMessage(err) : `The ${isPdf ? 'PDF' : 'file'} could not be made. Your script is not affected. Try again.`);
    } finally {
      running.current = null;
      setStep(null);
    }
  }

  async function print() {
    const problem = wrong('print');
    setError(problem);
    if (problem || step) return;
    try {
      if (version && !older.current) {
        const { snapshot } = await api<{ snapshot: SnapshotDetail }>(`/projects/${project.id}/snapshots/${version.id}`);
        older.current = { title: project.title, lines: snapshot.lines, titlePage: snapshot.titlePage, setup: project };
      }
      window.print();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const tick = (label: string, checked: boolean, onTick: (checked: boolean) => void, disabled = false) => (
    <label className="tick">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onTick(e.target.checked)} /> {label}
    </label>
  );
  const isStopped = isPdf && isOffline;
  const doing = step === 'storing' ? 'Storing your last words…' : step === 'making' ? `Making the ${isPdf ? 'PDF' : 'file'}…` : null;
  return (
    <Dialog title={`Download ${project.title}${version ? `, ${version.name}` : ''}`} onClose={() => onClose()}>
      <form className="stack" style={{ gap: 16 }} onSubmit={(e) => void download(e)}>
        <fieldset className="choices">
          <legend className="sr-only">Kind of file</legend>
          {FILE_KINDS.map((each) => (
            <Choice
              key={each}
              name={group}
              {...KINDS[each]}
              checked={each === kind}
              autoFocus={each === kind}
              onChoose={() => {
                // Whoever waits for the server chooses something else instead.
                if (step === 'storing') running.current?.stop.abort();
                setKind(each);
                setError(null);
              }}
            />
          ))}
        </fieldset>
        {isPdf && (
          <fieldset className="choices">
            <legend className="sr-only">The PDF</legend>
            <div className="row wrap">
              {tick(`With the title page${hasTitlePage === null ? ', if there is one' : ''}`, withTitlePage, setWithTitlePage, hasTitlePage === false)}
              {hasTitlePage === false && (
                <span className="small muted">
                  There is no title page yet.{' '}
                  {onTitlePage && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={onTitlePage}>
                      Fill it in
                    </button>
                  )}
                </span>
              )}
            </div>
            {tick('Scene numbers in the margins', sceneNumbers, setSceneNumbers)}
            {tick('A name across every page', marked, setMarked)}
            {marked && (
              <div className="field" style={{ marginLeft: 26 }}>
                <label htmlFor={`${group}-mark`}>Name</label>
                <input id={`${group}-mark`} className="input" value={mark} onChange={(e) => setMark(e.target.value)} placeholder="For example the name of whoever gets it" autoComplete="off" autoFocus />
              </div>
            )}
          </fieldset>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div role="status">
          {doing && <span className="sr-only">{doing}</span>}
          {isStopped && (
            <p className="notice">
              {step === 'storing' ? 'You are offline. The PDF is made as soon as you are connected again.' : 'You are offline, so a PDF cannot be made now.'} The other kinds work, and so does Print.
            </p>
          )}
          {isWaiting && (
            <div className="notice stack">
              <p>The server does not have your last words yet. The PDF would be without them.</p>
              <div className="row wrap">
                <button type="button" className="btn btn-sm" onClick={() => setWaited((n) => n + 1)}>
                  Wait
                </button>
                <button type="button" className="btn btn-sm" onClick={() => running.current?.goOn()}>
                  Download it without them
                </button>
              </div>
            </div>
          )}
          {step === 'making' && long && <p className="small muted">This takes a little longer. Perhaps others are making a PDF too.</p>}
        </div>
        <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={() => onClose()}>
            Cancel
          </button>
          {isPdf && (open || version) && (
            <button type="button" className="btn" aria-disabled={step !== null} onClick={() => void print()}>
              Print
            </button>
          )}
          <button ref={main} className="btn btn-primary" aria-disabled={step !== null || isStopped}>
            {doing ?? 'Download'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
