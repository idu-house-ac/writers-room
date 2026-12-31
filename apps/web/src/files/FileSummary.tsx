import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { extractCharacters, extractScenes, FORMAT_LABELS, FORMAT_PROFILES, getProfile, paginate, runsText, sheets, USUAL_HEADING_SPACE, type FormatProfileId, type ProjectSummary } from '@writers-room/shared';
import { newLineId } from '@writers-room/shared/script';
import type { LeftOut } from '@writers-room/shared/files-in';
import { api, errorMessage } from '../api';
import { copyText } from '../components/copy';
import { Fitted, fitInto, useRoom } from '../sheets/fit';
import { Sheets } from '../sheets/Sheets';
import type { BroughtScript } from './readFile';

const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;
/** Many more than anybody reads here. All of them can be copied. */
const SHOWN = 200;
/** More lines than there are on a first page, however short they are. */
const FIRST = 120;

type Item = LeftOut['items'][number];

function LeftOutThing({ thing, whereOf }: { thing: LeftOut; whereOf: (item: Item) => string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { text, items } = thing;
  return (
    <li>
      <div className="row between" style={{ alignItems: 'flex-start' }}>
        <span id={id}>{text}</span>
        {items.length > 0 && (
          <button type="button" className="btn btn-sm" aria-expanded={open} aria-describedby={id} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
      {open && (
        <ul className="left-words" tabIndex={0} aria-labelledby={id}>
          {items.slice(0, SHOWN).map((item, i) => (
            <li key={i}>
              {item.words && <p>{item.words}</p>}
              {whereOf(item) && <p className="small muted">{whereOf(item)}</p>}
            </li>
          ))}
          {items.length > SHOWN && <li className="small muted">… and {(items.length - SHOWN).toLocaleString('en-US')} more. “Copy all of this” takes all of them.</li>}
        </ul>
      )}
    </li>
  );
}

interface Props {
  file: string;
  script: BroughtScript;
  /** The project is being made. */
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onBack: () => void;
  onCreated: (project: ProjectSummary) => void;
}

/** What is in a file, before it becomes a project. Nothing has gone to the server yet. */
export function FileSummary({ file, script, busy, setBusy, onBack, onCreated }: Props) {
  const { lines, titlePage, left, kind, unsure } = script;
  const headingSpace = script.headingSpace ?? USUAL_HEADING_SPACE;
  const [title, setTitle] = useState(script.title);
  const [formatProfile, setFormatProfile] = useState<FormatProfileId>('feature');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const id = useId();

  const headline = useRef<HTMLHeadingElement>(null);
  useEffect(() => headline.current?.focus(), []);

  const profile = getProfile({ formatProfile, headingSpace });
  const blocks = useMemo(() => lines.map(({ element, runs }) => ({ type: element, text: runsText(runs) })), [lines]);
  const { pages, pageOfBlock } = useMemo(() => paginate(blocks, profile), [blocks, profile]);
  const [scenes, people] = useMemo(() => [extractScenes(blocks).length, extractCharacters(blocks).length], [blocks]);
  // The first page shows best whether the file was understood. The title page, if there is one, comes below it.
  const first = useMemo(() => {
    const drawn = sheets(lines.slice(0, FIRST), profile, { title: title.trim() || 'Untitled', titlePage }).sheets;
    return drawn.slice(0, drawn[0]?.number === null ? 2 : 1).reverse();
  }, [lines, profile, title, titlePage]);
  const [preview, room] = useRoom<HTMLDivElement>();

  const whereOf = ({ scene, line }: Item) => (line === null ? '' : [scene, pageOfBlock[line] && `page ${pageOfBlock[line]}`].filter(Boolean).join(', ') || 'At the beginning');
  const words = useRef<HTMLTextAreaElement>(null);
  async function copyAll(button: HTMLElement) {
    const all = left.map(({ text, items }) => [text, ...items.map((item) => `- ${[item.words.replace(/\n/g, '\n  '), whereOf(item) && `(${whereOf(item)})`].filter(Boolean).join(' ')}`)].join('\n'));
    words.current!.value = [`${file}: what was not taken over`, ...all].join('\n\n');
    const done = await copyText(words.current!.value, words.current);
    setCopied(done ? 'yes' : 'no');
    if (done) button.focus();
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { project } = await api<{ project: ProjectSummary }>('/projects', {
        method: 'POST',
        body: { title, formatProfile, headingSpace, titlePage, from: 'file', lines: lines.map((line) => ({ id: newLineId(), ...line })) },
      });
      onCreated(project);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="file-summary" onSubmit={create}>
      <div className="stack" style={{ gap: 16 }}>
        <div>
          <h3 ref={headline} tabIndex={-1}>
            What is in the file
          </h3>
          <p className="small muted">{file}</p>
          <p style={{ marginTop: 6 }}>
            {count(pages.length, 'page')} · {count(scenes, 'scene')} · {count(people, 'character')}
          </p>
        </div>
        {!scenes && lines.length > 0 && <p className="notice">No scene headings were found. It can come in as plain lines, and you choose the elements yourself.</p>}
        {kind === 'txt' && scenes > 0 && <p className="notice">This is plain text, so headings, names and speeches were found by how they look. Go through the script afterwards and see whether everything is right.{lines[0]?.element !== 'sceneHeading' && ' If the file has a title page, its lines are now the first ones of the script.'}</p>}
        {unsure.length > 0 && (
          <p className="notice">
            Some accents may be wrong, because this file does not say how its letters are written. Look at these: <b>{unsure.join(', ')}</b>
          </p>
        )}
        <div className="field">
          <label htmlFor={`${id}title`}>Title</label>
          <input id={`${id}title`} className="input" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${id}format`}>Format</label>
          <select id={`${id}format`} className="select" value={formatProfile} onChange={(e) => setFormatProfile(e.target.value as FormatProfileId)}>
            {FORMAT_PROFILES.map((each) => (
              <option key={each} value={each}>
                {FORMAT_LABELS[each]}
              </option>
            ))}
          </select>
        </div>
        <section className="left-out stack" aria-labelledby={`${id}left`}>
          <h3 id={`${id}left`}>What was not taken over</h3>
          {left.length === 0 ? (
            <p>Everything in the file was taken over.</p>
          ) : (
            <>
              <ul>
                {left.map((thing) => (
                  <LeftOutThing key={thing.what} thing={thing} whereOf={whereOf} />
                ))}
              </ul>
              <div className="row wrap">
                <button type="button" className="btn btn-sm" onClick={(e) => void copyAll(e.currentTarget)}>
                  Copy all of this
                </button>
                <span className="small muted" role="status">
                  {copied === 'yes' ? 'Copied.' : copied === 'no' ? 'Your browser did not copy it. Select the words below and copy them yourself.' : ''}
                </span>
              </div>
              <textarea ref={words} className={copied === 'no' ? 'input words' : 'sr-only'} readOnly rows={6} aria-label="What was not taken over" tabIndex={copied === 'no' ? 0 : -1} aria-hidden={copied !== 'no'} />
              <p className="small muted">Your file stays as it is. Nothing in it is lost.</p>
            </>
          )}
        </section>
      </div>
      <section aria-labelledby={`${id}first`} className="first-pages stack">
        <h3 id={`${id}first`}>{first.length > 1 ? 'The first page, and below it the title page' : 'The first page'}</h3>
        <div ref={preview} tabIndex={0} role="group" aria-labelledby={`${id}first`}>
          {room > 0 && first.length > 0 && (
            <Fitted fit={fitInto(room, profile)} profile={profile}>
              <Sheets sheets={first} profile={profile} />
            </Fitted>
          )}
        </div>
      </section>
      <div className="stack file-end">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row between wrap">
          <p className="small muted">It becomes a new project, and you will be its Owner.</p>
          <div className="row">
            <button type="button" className="btn btn-ghost" onClick={onBack} disabled={busy}>
              Back
            </button>
            <button className="btn btn-primary" aria-disabled={busy}>
              {busy ? 'Creating…' : 'Create project'}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
