import { memo, useCallback, useId, useMemo, useState, type FormEvent } from 'react';
import type { Editor } from '@tiptap/core';
import { columnChars, extractCharacters, type FormatProfile } from '@writers-room/shared';
import { Dialog } from '../components/Dialog';
import { docBlocks } from './blocks';
import { goIntoScript } from './place';
import { newName, renameCharacter, usesOf, type LetterAt, type Mention } from './rename';
import { bindingOf } from './sync/binding';
import type { ScriptUndo } from './sync/undo';

const places = (n: number) => `${n} ${n === 1 ? 'place' : 'places'}`;

/** Asks for the new name of a character, and shows which places in the script change with it. Colleagues can go on writing meanwhile. */
export function RenameCharacter(props: {
  editor: Editor;
  undo: ScriptUndo;
  profile: FormatProfile;
  /** In capitals. */
  name: string;
  /** The page that a line begins on. */
  pageOf: (row: number) => number | undefined;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { editor, undo, profile, name, pageOf, onClose, onDone } = props;
  const [typed, setTyped] = useState(name);
  /** What somebody has ticked or unticked, by the id of the place. After "None", what a colleague writes meanwhile is not ticked either. */
  const [picks, setPicks] = useState<{ none: boolean; places: ReadonlyMap<string, boolean> }>({ none: false, places: new Map() });
  const field = useId();

  const { doc } = editor.state;
  const letterAt = useCallback<LetterAt>((of, pos) => bindingOf(editor.state)?.point(of, pos).right?.join(':') ?? null, [editor]);
  const { cues, mentions } = useMemo(() => usesOf(doc, name, profile, letterAt), [doc, name, profile, letterAt]);
  const isTicked = ({ id, ticked }: Mention) => picks.places.get(id) ?? (!picks.none && ticked);
  const onTick = useCallback((id: string, ticked: boolean) => setPicks((p) => ({ ...p, places: new Map(p.places).set(id, ticked) })), []);

  const to = newName(typed);
  const isNew = to !== null && to.capitals !== name;
  const other = isNew ? extractCharacters(docBlocks(doc).blocks).find((character) => character.name === to.capitals) : undefined;
  const count = cues.length + mentions.filter(isTicked).length;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    // A colleague may have written since this was drawn.
    const now = usesOf(editor.state.doc, name, profile, letterAt);
    if (!isNew || !now.cues.length) return;
    const changing = [...now.cues, ...now.mentions.filter(isTicked)];
    undo.pause();
    editor.view.dispatch(renameCharacter(editor.state, changing, to));
    undo.pause();
    // Before the window goes, or it would put the keyboard back to where it was.
    goIntoScript(editor.view);
    onDone(`${name} is now ${to.capitals}. ${places(changing.length)} changed.`);
    onClose();
  };

  const old = newName(name)?.name ?? name;
  const list = (title: string, isOtherCue: boolean) => {
    const those = mentions.filter((mention) => mention.isOtherCue === isOtherCue);
    return (
      those.length > 0 && (
        <section aria-label={title}>
          <h4>{title}</h4>
          <ul>
            {those.map((mention) => (
              <Place key={mention.id} {...mention} ticked={isTicked(mention)} page={pageOf(mention.row)} onTick={onTick} />
            ))}
          </ul>
        </section>
      )
    );
  };

  return (
    <Dialog title={`Rename ${name}`} onClose={onClose} wide>
      <form className="stack rename" onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor={field}>New name</label>
          <input
            id={field}
            className="input"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onFocus={(e) => e.target.select()}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${field}-cues`}
          />
        </div>
        <p className="small muted" id={`${field}-cues`}>
          {!cues.length
            ? `Nobody in the script is called ${name} any more. A colleague has changed it meanwhile.`
            : `${cues.length === 1 ? 'The one cue changes' : cues.length === 2 ? 'Both cues change' : `All ${cues.length} cues change`}.`}
          {isNew && cues.length > 0 && ` ${name} becomes ${to.capitals}${old === name ? '' : `, and ${old} becomes ${to.name}`}.`}
        </p>
        <div className="stack said" role="status">
          {!to && <p className="notice">Type a name.</p>}
          {to && !isNew && typed !== name && <p className="notice">That is the name already.</p>}
          {other && (
            <p className="notice">
              There already is a {other.name}, with {other.cues} {other.cues === 1 ? 'cue' : 'cues'}. The two would become one character.
            </p>
          )}
          {isNew && to.capitals.length > columnChars(profile, 'character') && <p className="notice">This name is too long for one line above a speech. It would take two lines or more.</p>}
        </div>
        {mentions.length ? (
          <>
            <div className="row">
              <h3 className="grow">{name} is also in these places</h3>
              <span className="small muted">
                {mentions.filter(isTicked).length} of {mentions.length} ticked
              </span>
              <span className="row" role="group" aria-label="Tick">
                <button type="button" className="btn btn-sm" onClick={() => setPicks({ none: false, places: new Map(mentions.map(({ id }) => [id, true])) })}>
                  All
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setPicks({ none: true, places: new Map() })}>
                  None
                </button>
              </span>
            </div>
            <p className="small muted">What is ticked changes too. Look for ordinary words that only read the same.</p>
            <div className="rename-list">
              {list('Other cues', true)}
              {list('In the text', false)}
            </div>
          </>
        ) : (
          <p className="small muted">{name} is nowhere else in the script.</p>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!isNew || !cues.length}>
            Rename in {places(count)}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

type PlaceProps = Pick<Mention, 'id' | 'before' | 'text' | 'after' | 'ticked'> & { page: number | undefined; onTick: (id: string, ticked: boolean) => void };

/** One row. There can be hundreds of them, so they are only drawn again when they change. */
const Place = memo(function Place({ id, before, text, after, ticked, page, onTick }: PlaceProps) {
  return (
    <li>
      <label>
        <input type="checkbox" checked={ticked} onChange={(e) => onTick(id, e.target.checked)} />
        <span className="words-around">
          {before}
          <mark>{text}</mark>
          {after}
        </span>
        {page && <span className="pg">p. {page}</span>}
      </label>
    </li>
  );
});
