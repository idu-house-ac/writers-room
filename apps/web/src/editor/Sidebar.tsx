import { useState, type KeyboardEvent } from 'react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { FormatProfile } from '@writers-room/shared';
import { docBlocks, LISTS, lineId, nextRow, rowsOf, sceneMove, sceneRanges } from './blocks';
import { paginationKey } from './pagination';
import { pointAt, showPlace } from './place';
import type { Collaborator } from './presence';
import { RenameCharacter } from './RenameCharacter';
import { findLine } from './sync/lines';
import type { ScriptUndo } from './sync/undo';
import { initials } from '../lib/time';

type Tab = 'scenes' | keyof typeof LISTS;

const HINTS = {
  characters: 'Characters appear here as you write character cues.',
  locations: 'Locations are read from your scene headings.',
};

/** Scenes are told by the line of their heading, because colleagues can change the list meanwhile. */
interface Drag {
  scene: string;
  over: string | null;
  after: boolean;
}

/** The arrow keys go from row to row, so that Tab leaves the list with one press. */
function onArrow(e: KeyboardEvent<HTMLElement>) {
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-row]')];
  const at = rows.findIndex((row) => row.contains(document.activeElement));
  const to = { ArrowDown: Math.min(at + 1, rows.length - 1), ArrowUp: Math.max(at - 1, 0), Home: 0, End: rows.length - 1 }[e.key];
  if (at < 0 || to === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const row = rows[to]!;
  (row.matches('[role=button]') ? row : row.querySelector('button'))?.focus();
}

export function Sidebar(props: {
  editor: Editor | null;
  undo: ScriptUndo;
  profile: FormatProfile;
  loaded: boolean;
  canEdit: boolean;
  people: readonly Collaborator[];
  /** The window goes to another place. */
  onGo: () => void;
  say: (message: string) => void;
}) {
  const { editor, undo, profile, loaded, canEdit, people, onGo, say } = props;
  const [tab, setTab] = useState<Tab>('scenes');
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The row that Tab goes to. */
  const [stop, setStop] = useState<string | null>(null);
  /** The line that a click on a character or a place has gone to last. */
  const [shown, setShown] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  if (!editor || !loaded) return <aside className="sidebar" />;
  const { doc, selection } = editor.state;
  const { blocks, nodes } = docBlocks(doc);
  const pagination = paginationKey.getState(editor.state)?.result;
  const pageOf = (row: number) => pagination?.pageOfBlock[row];
  const cursor = selection.from;

  /**
   * Takes the window to a line, and the caret as well. After a click with the mouse one can write there at once.
   * The line is looked up again, because colleagues may have written since the list was drawn.
   */
  const goTo = (id: string | null, where: 'top' | 'third', byMouse: boolean) => {
    const line = findLine(editor.state.doc, id);
    if (!line) return;
    const at = line.pos + 1;
    onGo();
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
    if (byMouse && canEdit) editor.view.focus();
    showPlace(editor.view, at, at, where);
    pointAt(editor.view, line.pos);
  };

  const endDrag = () => {
    setDrag(null);
    // The mouse has taken the keyboard away from the script.
    editor.view.focus();
  };
  const drop = (target: string, { scene, after }: Drag) => {
    const move = sceneMove(editor.state.doc, scene, target, after ? 'after' : 'before');
    if (move) undo.run((pen) => pen.move(move.lines, move.behind));
    endDrag();
  };

  /** One row for each character or place. A click goes to the next line of that character, or the next scene in that place. */
  const list = (what: keyof typeof LISTS) => {
    const { element, nameOf, names } = LISTS[what];
    const all = names(blocks);
    if (!all.length) return <p className="hint">{HINTS[what]}</p>;
    const reached = all.some(({ name }) => name === stop) ? stop : all[0]!.name;
    // As long as the caret is still in the line that a click has gone to, the row says which one it is.
    const row = selection.$from.depth ? selection.$from.index(0) : 0;
    const here = shown !== null && lineId(nodes[row]!) === shown && blocks[row]!.type === element ? nameOf(blocks[row]!.text) : null;
    const position = here === null ? '' : `${rowsOf(doc, what, here).indexOf(row) + 1} of ${all.find(({ name }) => name === here)?.count}`;
    const next = (name: string, byMouse: boolean) => {
      const { doc, selection } = editor.state;
      const to = nextRow(doc, rowsOf(doc, what, name), selection.from, shown);
      if (to === undefined) return;
      const id = lineId(doc.child(to));
      setShown(id);
      goTo(id, what === 'locations' ? 'top' : 'third', byMouse);
    };
    return (
      <>
        {all.map(({ name, count }) => (
          <div className={`list-row${name === here ? ' active' : ''}`} key={name} data-row={name}>
            {/* The mouse leaves the keyboard in the script. A click that comes from a key has no number. */}
            <button className="go" tabIndex={name === reached ? 0 : -1} onMouseDown={(e) => e.preventDefault()} onClick={(e) => next(name, e.detail > 0)} title={name}>
              <span className="name">{name}</span>
              <span className="count">{name === here ? position : `${count} ${what === 'characters' ? 'cue' : 'scene'}${count === 1 ? '' : 's'}`}</span>
            </button>
            {canEdit && what === 'characters' && (
              <button className="btn btn-ghost btn-sm" tabIndex={name === reached ? 0 : -1} onMouseDown={(e) => e.preventDefault()} onClick={() => setRenaming(name)} aria-label={`Rename ${name}`}>
                Rename
              </button>
            )}
          </div>
        ))}
        <p className="sr-only" role="status">
          {here && `${here}, ${position}`}
        </p>
      </>
    );
  };

  const scenes = sceneRanges(doc);
  const activeScene = scenes.findIndex((s, i) => cursor >= s.from && (i === scenes.length - 1 || cursor < scenes[i + 1]!.from));
  const sceneStop = scenes.find((s) => s.id === stop) ?? scenes[activeScene] ?? scenes[0];

  return (
    <aside className="sidebar" aria-label="Script navigator">
      <div className="tabs" role="tablist">
        {(['scenes', 'characters', 'locations'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t[0]!.toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      <div className="list" onKeyDown={onArrow} onFocus={(e) => setStop(e.target.closest<HTMLElement>('[data-row]')?.dataset.row ?? null)}>
        {tab === 'scenes' &&
          (scenes.length === 0 ? (
            <p className="hint">No scenes yet. Type INT. or EXT. at the start of a line to begin one.</p>
          ) : (
            scenes.map((s, i) => (
              // Not a real button, because Firefox does not let those be dragged.
              <div
                key={s.id ?? 'new'}
                className={`scene-item${i === activeScene ? ' active' : ''}${drag && drag.over === s.id ? (drag.after ? ' drop-after' : ' drop-before') : ''}`}
                role="button"
                tabIndex={s === sceneStop ? 0 : -1}
                aria-current={i === activeScene || undefined}
                data-row={s.id ?? ''}
                onClick={() => goTo(s.id, 'top', true)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  goTo(s.id, 'top', false);
                }}
                draggable={canEdit && s.id !== null}
                onDragStart={(e) => {
                  if (s.id) setDrag({ scene: s.id, over: null, after: false });
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (!drag || !s.id) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const after = e.clientY > rect.top + rect.height / 2;
                  if (drag.over !== s.id || drag.after !== after) setDrag({ ...drag, over: s.id, after });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drag && s.id) drop(s.id, drag);
                }}
                onDragEnd={endDrag}
                title={`${s.heading}\n${canEdit ? 'Click to jump, drag to reorder' : 'Click to jump'}`}
              >
                <span className="num">{s.number}</span>
                <span className="heading">
                  {s.heading || '(untitled scene)'}
                  {(() => {
                    const next = scenes[i + 1];
                    const here = people.filter((p) => p.pos !== null && p.pos >= s.from && (!next || p.pos < next.from));
                    if (!here.length) return null;
                    const seen = new Set<string>();
                    return (
                      <span className="dots" aria-label={`Here: ${here.map((p) => p.name).join(', ')}`}>
                        {here.filter((p) => !seen.has(p.id) && seen.add(p.id)).map((p) => (
                          <span key={p.id} className="dot" style={{ background: p.color }} title={`${p.name} (${initials(p.name)}) is in this scene`} />
                        ))}
                      </span>
                    );
                  })()}
                </span>
                <span className="pg">p. {pageOf(s.block) ?? '–'}</span>
              </div>
            ))
          ))}
        {tab !== 'scenes' && list(tab)}
      </div>
      {renaming !== null && canEdit && (
        <RenameCharacter key={renaming} editor={editor} undo={undo} profile={profile} name={renaming} pageOf={pageOf} onClose={() => setRenaming(null)} onDone={say} />
      )}
    </aside>
  );
}
