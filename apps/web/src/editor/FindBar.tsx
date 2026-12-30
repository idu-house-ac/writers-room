import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Editor } from '@tiptap/core';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { goIntoScript, showPlace } from './place';
import { aimSearch, chooseCurrent, currentMatch, replaceAll, replaceCurrent, searchKey, setSearch, stepSearch, type SearchChoices } from './search';
import type { ScriptUndo } from './sync/undo';

/** What is selected, if it is in one line. */
const chosenWords = ({ doc, selection: { $from, $to } }: EditorState): string =>
  $from.parent.isTextblock && $from.sameParent($to) ? doc.textBetween($from.pos, $to.pos).trim() : '';

/** How often Replace was pressed just now, and how often that was taken back. */
const NONE = { done: 0, undone: 0 };

export function FindBar(props: {
  editor: Editor | null;
  undo: ScriptUndo;
  canEdit: boolean;
  /** Another number each time that Find is asked for, also when it is open already. */
  asked: number;
  onClose: () => void;
  /** The window goes to a match. */
  onGo: () => void;
}) {
  const { editor, undo, canEdit, asked, onClose, onGo } = props;
  const [query, setQuery] = useState(() => (editor ? chosenWords(editor.state) : ''));
  const [replacement, setReplacement] = useState('');
  const [said, setSaid] = useState('');
  const bar = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** As long as nothing else is done, Undo in here is about these. */
  const replaced = useRef(NONE);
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
  const show = () => {
    const match = editor && currentMatch(editor.state);
    if (!match) return;
    onGo();
    showPlace(editor.view, match.from, match.to);
    if (cameFrom.current) cameFrom.current.now = area()!.scrollTop;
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

  // Asked again from inside the bar, it is about the words that are there.
  const [answered, setAnswered] = useState(asked);
  useEffect(() => {
    if (asked === answered) return;
    const isOutside = !bar.current!.contains(document.activeElement);
    const words = editor && isOutside ? chosenWords(editor.state) : '';
    if (isOutside) begin();
    if (words) look(words);
    setAnswered(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  useEffect(() => {
    input.current!.focus();
    input.current!.select();
  }, [answered]);

  // Whatever is done elsewhere, Undo in here is not about Replace any more.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!bar.current?.contains(e.target as Node)) replaced.current = NONE;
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

  /** Each press of Replace is one step for Undo. */
  const replace = (tr: Transaction | null | undefined) => {
    if (!tr) return false;
    cameFrom.current = null;
    undo.pause();
    dispatch(tr);
    undo.pause();
    replaced.current = { done: replaced.current.done + 1, undone: 0 };
    return true;
  };
  const replaceOne = () => {
    if (!editor || !replace(replaceCurrent(editor.state, replacement))) return;
    setSaid('Replaced.');
    dispatch(chooseCurrent(editor.state));
    show();
  };
  const replaceEvery = () => {
    const { length } = found().matches;
    if (editor && replace(replaceAll(editor.state, replacement))) setSaid(`Replaced ${length}.`);
  };

  /** Undo right after Replace is about the script, and not about what is typed in here. */
  const takeBack = (e: KeyboardEvent): boolean => {
    const key = e.key.toLowerCase();
    if (!editor || !(e.metaKey || e.ctrlKey) || e.altKey || (key !== 'z' && key !== 'y')) return false;
    const what = key === 'y' || e.shiftKey ? 'redo' : 'undo';
    const { done, undone } = replaced.current;
    if (!canEdit || !(done || undone)) return false;
    if (!(what === 'undo' ? done : undone)) {
      // The browser would take back something that was typed in one of the fields now.
      setSaid(what === 'undo' ? 'Nothing more to take back.' : 'Nothing more to replace again.');
      return true;
    }
    replaced.current = what === 'undo' ? { done: done - 1, undone: undone + 1 } : { done: done + 1, undone: undone - 1 };
    const { doc } = editor.state;
    undo[what](editor.state);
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
      goIntoScript(editor.view);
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
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) replaced.current = NONE;
      }}
    >
      <input
        ref={input}
        className="input"
        placeholder="Find"
        value={query}
        onChange={(e) => {
          replaced.current = NONE;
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
              replaced.current = NONE;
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
