import type { MouseEvent, ReactNode, RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { ELEMENT_TYPES, type ElementType, type FormatProfile } from '@writers-room/shared';
import { Menu } from '../components/Menu';
import { selectedElement } from './commands';
import type { ViewMode } from './pagination';
import type { ScriptUndo } from './sync/undo';
import { MAX_ZOOM, MIN_ZOOM, nextZoom } from './zoom';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';

export function Toolbar(props: {
  /** The menu for the script as a whole. */
  file: ReactNode;
  editor: Editor | null;
  undo: ScriptUndo;
  profile: FormatProfile;
  canEdit: boolean;
  /** What this person can do here and whom to ask, when their role does not let them write. The tools for writing are not shown then. */
  limits: string | null;
  mode: ViewMode;
  onMode: (m: ViewMode) => void;
  zoom: number;
  onZoom: (z: number) => void;
  onFind: () => void;
  onFocus: (byMouse: boolean) => void;
  focusButton: RefObject<HTMLButtonElement | null>;
  theme: 'dark' | 'light';
  onTheme: () => void;
  canComment: boolean;
  /** Null for somebody whose role does not let them comment. */
  onComment: (() => void) | null;
}) {
  const { editor, undo, profile, canEdit } = props;
  /**
   * With the mouse one goes on in the script, with the keyboard on the button. A button that is off is not `disabled`:
   * that would take the keyboard away from it, and a click on it would take it away from the script.
   */
  const tool = (isOff: boolean, work: (byMouse: boolean) => void) => ({
    'aria-disabled': isOff,
    // A click that comes from a key has no number.
    onClick: (e: MouseEvent) => void (isOff || work(e.detail > 0)),
  });
  /** Whoever is writing in Find or in a panel goes on there. */
  const goIntoScript = () => void (document.activeElement?.matches('input, textarea') || editor?.view.focus());
  const back = (work: 'undo' | 'redo') => (byMouse: boolean) => {
    if (!editor) return;
    undo[work](editor.state);
    if (byMouse) goIntoScript();
  };
  const type = editor ? selectedElement(editor.state) : null;
  const label = type ? profile.elements[type].label : 'Several';
  const choose = (to: ElementType) => (goIntoScript(), editor?.commands.setElement(to));
  const marks = [
    ['bold', 'B', 'Bold'],
    ['italic', 'I', 'Italic'],
    ['underline', 'U', 'Underline'],
  ] as const;
  const setMark = (mark: 'bold' | 'italic' | 'underline') => (byMouse: boolean) => {
    if (byMouse) goIntoScript();
    editor?.commands.toggleMark(mark);
  };
  return (
    <div className="toolbar" role="toolbar" aria-label="Editor toolbar">
      {props.file}
      <span className="sep" />
      {props.limits ? (
        <p className="small limits">{props.limits}</p>
      ) : (
        <>
          <Menu
            label={`Element: ${label}`}
            title="Element of the current line"
            disabled={!editor || !canEdit}
            trigger={
              <span className="element-picker">
                {label}
                <span aria-hidden="true">▾</span>
              </span>
            }
          >
            {(close) =>
              ELEMENT_TYPES.map((t, i) => (
                <button key={t} role="menuitemradio" aria-checked={t === type} onClick={() => (close(), choose(t))}>
                  {profile.elements[t].label}
                  <kbd>
                    {MOD}+{i + 1}
                  </kbd>
                </button>
              ))
            }
          </Menu>
          <span className="sep" />
          <button className="btn btn-ghost btn-sm" {...tool(!canEdit || !undo.canUndo, back('undo'))} title={`Undo (${MOD}+Z)`}>
            Undo
          </button>
          <button className="btn btn-ghost btn-sm" {...tool(!canEdit || !undo.canRedo, back('redo'))} title={`Redo (${MOD}+Shift+Z)`}>
            Redo
          </button>
          <span className="sep" />
          {marks.map(([mark, letter, name]) => (
            <button key={mark} className={`btn btn-ghost btn-sm mark-${mark}`} {...tool(!canEdit, setMark(mark))} aria-label={name} aria-pressed={editor?.isActive(mark) ?? false} title={`${name} (${MOD}+${letter})`}>
              {letter}
            </button>
          ))}
          <span className="sep" />
        </>
      )}
      <div className="seg" role="group" aria-label="View">
        <button aria-pressed={props.mode === 'page'} onClick={() => props.onMode('page')} title="Pages as printed">
          Page
        </button>
        <button aria-pressed={props.mode === 'draft'} onClick={() => props.onMode('draft')} title="Continuous, no page breaks">
          Draft
        </button>
      </div>
      <span className="sep" />
      <button className="btn btn-ghost btn-sm" {...tool(props.zoom <= MIN_ZOOM, () => props.onZoom(nextZoom(props.zoom, -1)))} aria-label="Zoom out">
        −
      </button>
      <span className="small muted" style={{ minWidth: 40, textAlign: 'center' }}>
        {Math.round(props.zoom * 100)}%
      </span>
      <button className="btn btn-ghost btn-sm" {...tool(props.zoom >= MAX_ZOOM, () => props.onZoom(nextZoom(props.zoom, 1)))} aria-label="Zoom in">
        +
      </button>
      <div className="grow" />
      {props.onComment && (
        <button className="btn btn-ghost btn-sm" {...tool(!props.canComment || !editor || editor.state.selection.empty, props.onComment)} title={`Comment on the selection (${MOD}+Alt+M)`}>
          Comment
        </button>
      )}
      <button className="btn btn-ghost btn-sm" onClick={props.onFind} title={`${props.limits ? 'Find' : 'Find and replace'} (${MOD}+F)`}>
        Find
      </button>
      <button className="btn btn-ghost btn-sm" onClick={props.onTheme} title="Switch theme">
        {props.theme === 'dark' ? 'Light' : 'Dark'}
      </button>
      <button className="btn btn-ghost btn-sm" ref={props.focusButton} onClick={(e) => props.onFocus(e.detail > 0)} title="Focus mode (Esc to leave)">
        Focus
      </button>
    </div>
  );
}
