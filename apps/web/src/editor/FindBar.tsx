import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Editor } from '@tiptap/core';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { shownInPlace, type FormatProfile } from '@writers-room/shared';
import { elementOf } from './elements';
import { goIntoScript, showPlace } from './place';
import { aimSearch, chooseCurrent, currentMatch, replaceAll, replaceCurrent, searchKey, setSearch, stepSearch, type Match, type SearchChoices } from './search';
import type { ScriptUndo } from './sync/undo';

/** What is selected, as the page shows it, if it is in one line. */
const chosenWords = ({ selection: { $from, $to } }: EditorState, profile: FormatProfile): string =>
  $from.parent.isTextblock && $from.sameParent($to) ? shownInPlace(profile, elementOf($from.parent), $from.parent.textContent).slice($from.parentOffset, $to.parentOffset).trim() : '';

/**
 * Where somebody was last, apart from this bar: in the script, or in a field such as that of a comment. A button that is
 * pressed has the keyboard for a moment, but nobody goes on writing there. Those who only read have no keyboard in the
 * script, so a click in it counts as well.
 */
let wasIn: Element | null = null;
const remember = ({ target }: Event) => {
  const place = target instanceof Element && target.closest('input, textarea, .paper');
  if (place && !place.closest('.findbar')) wasIn = place;
};
document.addEventListener('focusin', remember);
document.addEventListener('mousedown', remember, true);

/** Gives the keyboard back to where somebody was, so that the rest of a comment does not end up in the script. */
function goBack(view: EditorView): void {
  // The title is saved as soon as one leaves its field, and then there is only its button.
  const isTitle = wasIn?.matches('[aria-label="Project title"]') && !wasIn.isConnected;
  const field = isTitle ? document.querySelector('.title-button') : wasIn;
  if (field instanceof HTMLElement && field !== view.dom) field.focus();
  if (!field || document.activeElement !== field) goIntoScript(view);
}

/** What Replace has done just now, as steps of Undo, and how many of them were taken back. */
interface Replaced {
  done: readonly object[];
  undone: number;
}

const SAME = 'Nothing to change.';
const CAPITALS = 'Nothing changed: capitals stay, unless Match case is on.';

export function FindBar(props: {
  editor: Editor | null;
  undo: ScriptUndo;
  profile: FormatProfile;
  canEdit: boolean;
  /** Another number each time that Find is asked for, also when it is open already. */
  asked: number;
  onClose: () => void;
  /** The window goes to a match. */
  onGo: () => void;
}) {
  const { editor, undo, profile, canEdit, asked, onClose, onGo } = props;
  const [query, setQuery] = useState(() => (editor ? chosenWords(editor.state, profile) : ''));
  const [replacement, setReplacement] = useState('');
  const [said, setSaid] = useState('');
  const bar = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** As long as nothing else is done, Undo in here is about this. */
  const replaced = useRef<Replaced | null>(null);
  /** Where the window was when Find was asked for, and where it has gone since. Null once somebody has gone on to a match: then that is where they want to be. */
  const cameFrom = useRef<{ top: number; now: number } | null>(null);
  const area = () => editor?.view.dom.closest<HTMLElement>('.paper-scroll');
  const begin = () => {
    const top = area()?.scrollTop;
    cameFrom.current = top === undefined ? null : { top, now: top };
  };

  /** As it is by now. What is drawn below can be a moment older. */
  const found = () => (editor && searchKey.getState(editor.state)) ?? { matches: [], current: 0, choices: { matchCase: false, wholeWords: false } };
  const { matches, current, choices } = found();
  const total = matches.length;

  const dispatch = (tr: Transaction) => editor?.view.dispatch(tr);
  /** Takes the window to the current match, and says whether it had to move for that. */
  const show = (): boolean => {
    const match = editor && currentMatch(editor.state);
    if (!match) return false;
    onGo();
    const hasMoved = showPlace(editor.view, match.from, match.to);
    if (cameFrom.current) cameFrom.current.now = area()!.scrollTop;
    return hasMoved;
  };
  const look = (words: string, how: SearchChoices = found().choices) => {
    if (!editor) return;
    setQuery(words);
    setSaid('');
    dispatch(setSearch(editor.state.tr, words, how));
    show();
  };

  useEffect(() => {
    if (!editor) return;
    begin();
    if (query) look(query);
    return () => {
      if (!editor.isDestroyed) editor.view.dispatch(setSearch(editor.state.tr, ''));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // Asked again from inside the bar, it is about the words that are there. An effect of the layout is done before the next
  // key arrives: a moment later the first letter would be selected as well, and the second one would take its place.
  const [answered, setAnswered] = useState(asked);
  useLayoutEffect(() => {
    if (asked === answered) return;
    const isOutside = !bar.current!.contains(document.activeElement);
    const words = editor && isOutside ? chosenWords(editor.state, profile) : '';
    if (isOutside) begin();
    if (words) look(words);
    setAnswered(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  useLayoutEffect(() => {
    input.current!.focus();
    input.current!.select();
  }, [answered]);

  // Whatever is done elsewhere, Undo in here is not about Replace any more.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!bar.current?.contains(e.target as Node)) replaced.current = null;
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, []);

  const step = (n: 1 | -1) => {
    if (!editor || !currentMatch(editor.state)) return;
    setSaid('');
    cameFrom.current = null;
    dispatch(stepSearch(editor.state, n));
    show();
  };
  const toggle = (choice: keyof SearchChoices) => look(query, { ...found().choices, [choice]: !found().choices[choice] });

  /** Each press of Replace that changes something is one step for Undo. Says so if it does not. */
  const replace = (tr: Transaction, places: readonly Match[], done: string) => {
    const { doc } = editor!.state;
    const { last } = undo;
    cameFrom.current = null;
    undo.pause();
    dispatch(tr);
    undo.pause();
    const before = replaced.current ?? { done: [], undone: 0 };
    replaced.current = undo.last && undo.last !== last ? { done: [...before.done, undo.last], undone: 0 } : before;
    if (tr.docChanged) setSaid(done);
    else setSaid(places.every(({ from, to }) => doc.textBetween(from, to) === replacement) ? SAME : CAPITALS);
  };
  const replaceOne = () => {
    if (!editor || !currentMatch(editor.state)) return;
    const { isAway, current: before } = searchKey.getState(editor.state)!;
    if (isAway) dispatch(aimSearch(editor.state));
    // Only what somebody has seen is changed. If it was out of the window, or another one was marked, it is shown first.
    if (show() || found().current !== before) {
      cameFrom.current = null;
      setSaid('Press again to replace it.');
      return;
    }
    replace(replaceCurrent(editor.state, replacement)!, [currentMatch(editor.state)!], 'Replaced.');
    dispatch(chooseCurrent(editor.state));
    show();
  };
  const replaceEvery = () => {
    const tr = editor && replaceAll(editor.state, replacement);
    if (tr) replace(tr, found().matches, `Replaced ${tr.steps.length}.`);
  };

  /** Undo right after Replace is about the script, and not about what is typed in here. */
  const takeBack = (e: KeyboardEvent): boolean => {
    const key = e.key.toLowerCase();
    if (!editor || !(e.metaKey || e.ctrlKey) || e.altKey || (key !== 'z' && key !== 'y')) return false;
    const what = key === 'y' || e.shiftKey ? 'redo' : 'undo';
    const { last } = undo;
    // Somebody can also have gone on in the script without leaving the bar: a click on Replace leaves the keyboard there.
    if (replaced.current?.done.length && replaced.current.done.at(-1) !== last) replaced.current = null;
    if (!canEdit || !replaced.current) return false;
    const { done, undone } = replaced.current;
    // When a colleague has taken out a line since, there can be less to bring again than was taken back.
    if (!(what === 'undo' ? done.length : undone && undo.canRedo)) {
      // The browser would take back something that was typed in one of the fields now.
      setSaid(what === 'undo' ? 'Nothing more to take back.' : 'Nothing more to replace again.');
      return true;
    }
    const { doc } = editor.state;
    undo[what](editor.state);
    if (what === 'undo') replaced.current = { done: done.slice(0, -1), undone: undone + 1 };
    else replaced.current = { done: undo.last && undo.last !== last ? [...done, undo.last] : done, undone: undone - 1 };
    // When a colleague has changed it since, nothing happens, and the page says so.
    setSaid(editor.state.doc.eq(doc) ? '' : what === 'undo' ? 'Taken back.' : 'Replaced again.');
    dispatch(aimSearch(editor.state));
    show();
    return true;
  };

  const close = () => {
    const at = document.activeElement ?? document.body;
    // Whoever has gone back to the script already goes on writing where they are.
    if (editor && (at === document.body || bar.current?.contains(at))) {
      const from = cameFrom.current;
      if (!from) dispatch(chooseCurrent(editor.state));
      goBack(editor.view);
      if (!from) show();
      // Nobody went on to a match, so everything is as it was before, unless they have moved the window by hand.
      else if (area()!.scrollTop === from.now) area()!.scrollTop = from.top;
    }
    onClose();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
    else if (!takeBack(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  /** Enter in a field. The one that ends a letter from an input method does not count. */
  const onEnter = (work: (e: KeyboardEvent) => void) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    work(e);
  };

  return (
    // The mouse on a button leaves the keyboard in the field, or in the script.
    <div
      className="findbar"
      role="search"
      ref={bar}
      onKeyDown={onKeyDown}
      onMouseDown={(e) => (e.target as Element).closest('button') && e.preventDefault()}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) replaced.current = null;
      }}
    >
      <input
        ref={input}
        className="input"
        placeholder="Find"
        value={query}
        onChange={(e) => {
          replaced.current = null;
          look(e.target.value);
        }}
        onKeyDown={onEnter((e) => step(e.shiftKey ? -1 : 1))}
        aria-label="Find"
      />
      <button className="btn btn-ghost btn-sm" onClick={() => step(-1)} aria-disabled={!total} aria-label="Previous match" title="Previous match (Shift+Enter)">
        ↑
      </button>
      <button className="btn btn-ghost btn-sm" onClick={() => step(1)} aria-disabled={!total} aria-label="Next match" title="Next match (Enter)">
        ↓
      </button>
      <button className="btn btn-ghost btn-sm" aria-pressed={choices.matchCase} onClick={() => toggle('matchCase')} aria-label="Match case" title="Match case: capitals and small letters have to be the same">
        Aa
      </button>
      <button className="btn btn-ghost btn-sm" aria-pressed={choices.wholeWords} onClick={() => toggle('wholeWords')} title="Do not find it inside other words">
        Whole words
      </button>
      {canEdit && (
        <>
          <span className="sep" />
          <input
            className="input"
            placeholder="Replace with"
            value={replacement}
            onChange={(e) => {
              replaced.current = null;
              setReplacement(e.target.value);
            }}
            onKeyDown={onEnter(replaceOne)}
            aria-label="Replace with"
          />
          <button className="btn btn-sm" aria-disabled={!total} onClick={replaceOne}>
            Replace
          </button>
          <button className="btn btn-sm" aria-disabled={!total} onClick={replaceEvery}>
            Replace all
          </button>
        </>
      )}
      <span className="count" role="status">
        {said} {total ? `${current + 1} of ${total}` : query && (said ? 'No more matches' : 'No matches')}
      </span>
      <div className="grow" />
      <button className="btn btn-ghost btn-sm" onClick={close} aria-label="Close find" title="Close (Esc)">
        ✕
      </button>
    </div>
  );
}
