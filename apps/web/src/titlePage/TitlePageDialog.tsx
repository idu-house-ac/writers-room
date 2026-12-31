import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { can, TITLE_PAGE_FIELDS, TITLE_PAGE_LABELS, TITLE_PAGE_LIMITS, USUAL_CREDIT, type FormatProfile, type TitlePageField } from '@writers-room/shared';
import { Dialog } from '../components/Dialog';
import type { OpenScript } from '../editor/collab';
import { savedText, statusText } from '../editor/statusText';
import { wentBack } from '../history/names';
import { TitleField, titleUndo, type Full } from './field';
import { TitleSheet } from './TitleSheet';
import { useTitlePage } from './useTitlePage';
import './titlePage.css';

/** In grey, as long as nothing is written there. */
const EXAMPLES: Record<TitlePageField, string> = {
  title: '',
  credit: USUAL_CREDIT,
  authors: 'Dana Reed & Ben Adams',
  basedOn: 'Based on the novel by …',
  draft: 'Second draft',
  date: new Date().toLocaleDateString('en-US', { dateStyle: 'long' }),
  contact: '',
};
const HELP: Partial<Record<TitlePageField, string>> = {
  title: 'Empty: the name of the project.',
  credit: `Empty: \u201c${USUAL_CREDIT}\u201d.`,
  contact: 'Address, phone or email, or those of an agent. Bottom left on the page.',
};
const NO_ROOM: Record<Full, string> = {
  none: 'There is no more room for this on the title page.',
  some: 'There is no more room for this on the title page. The end of it was left out.',
};

type History = (what: 'undo' | 'redo') => void;

/** React only draws the field. What is in it is the business of `TitleField`: a word that is being composed must not be touched. */
function Field({ name, script, example, history, first }: { name: TitlePageField; script: OpenScript; example: string; history: History; first: boolean }) {
  const el = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const id = useId();
  const [full, setFull] = useState<Full | null>(null);
  const latest = useRef(history);
  latest.current = history;
  useLayoutEffect(() => {
    const field = new TitleField(name, el.current!, script.script, { mayWrite: () => can(script.role, 'edit'), full: setFull, history: (what) => latest.current(what) });
    return () => field.destroy();
  }, [name, script]);
  const help = HELP[name];
  const Tag = TITLE_PAGE_LIMITS[name].lines === 1 ? 'input' : 'textarea';
  return (
    <div className="field">
      <label htmlFor={id}>{TITLE_PAGE_LABELS[name]}</label>
      <Tag id={id} ref={el} className="input" placeholder={example} autoComplete="off" autoFocus={first} aria-describedby={`${help ? `${id}-help ` : ''}${id}-full`} />
      {help && (
        <p className="small muted" id={`${id}-help`}>
          {help}
        </p>
      )}
      <div id={`${id}-full`} role="status">
        {full && <p className="error">{NO_ROOM[full]}</p>}
      </div>
    </div>
  );
}

/** For everybody in the project. Those who may write get the fields, and see beside them what comes of it. */
export function TitlePageDialog({ script, title, profile, onClose }: { script: OpenScript; /** Of the project. */ title: string; profile: FormatProfile; onClose: () => void }) {
  const state = useSyncExternalStore(script.subscribe, script.getState);
  const page = useTitlePage(script.script);
  const { editable } = state;
  const [couldEdit] = useState(editable);
  /** What a key press has asked for, until something else is written. */
  const [said, setSaid] = useState<{ text: string | null; count: number } | null>(null);
  /** Without a text: whether everything is saved. */
  const say = (text: string | null) => setSaid((last) => ({ text, count: (last?.count ?? 0) + 1 }));
  useEffect(() => script.script.onTitlePage(() => setSaid(null)), [script]);
  /** Somebody has gone back to a version. It can have another title page, and then these fields are not what was written here. */
  const [restored, setRestored] = useState<string | null>(null);
  useEffect(() => script.onLive((message) => message.type === 'restore' && setRestored(wentBack(message))), [script]);

  // The field that somebody was in is gone. The keyboard stays in the window.
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (couldEdit && !editable) done.current?.focus();
  }, [couldEdit, editable]);

  const history: History = (what) => {
    if (!titleUndo(script.script)[what]()) say(`Nothing to ${what} here.`);
  };
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (key === 's' && !e.shiftKey) say(null);
    if (!editable || (key !== 'z' && key !== 'y')) return;
    // Neither the browser nor the script behind the window takes anything back.
    e.preventDefault();
    history(key === 'y' || e.shiftKey ? 'redo' : 'undo');
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);

  let about: ReactNode = null;
  if (editable) about = 'It is saved while you type.';
  else if (couldEdit) about = 'You can still read the title page, but not change it any more.';
  return (
    <Dialog title="Title page" onClose={onClose} wide={editable ? 960 : 640}>
      <p className="small muted" role={couldEdit && !editable ? 'alert' : undefined}>
        {about}
      </p>
      <div role="status">{restored && <p className="notice small">{restored}</p>}</div>
      <div className={`title-page${editable ? '' : ' only-sheet'}`}>
        {editable && (
          <div className="stack title-fields">
            {TITLE_PAGE_FIELDS.map((name, i) => (
              <Field key={name} name={name} script={script} example={name === 'title' ? title : EXAMPLES[name]} history={history} first={i === 0} />
            ))}
          </div>
        )}
        <div>
          {editable && <p className="small muted">This is how it looks</p>}
          <TitleSheet page={page} title={title} profile={profile} hidden={editable} />
        </div>
      </div>
      <div className="dialog-foot">
        <span className="small muted grow" role="status">
          <span key={said?.count}>{said ? (said.text ?? savedText(state)) : statusText(state)}</span>
        </span>
        <button className="btn btn-primary" ref={done} onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
