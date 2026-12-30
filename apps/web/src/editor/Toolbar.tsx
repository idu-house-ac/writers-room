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
  onFocus: () => void;
  theme: 'dark' | 'light';
  onTheme: () => void;
  canComment: boolean;
  /** Null for somebody whose role does not let them comment. */
  onComment: (() => void) | null;
}) {
  const { editor, undo, profile, canEdit } = props;
  const back = (work: 'undo' | 'redo') => {
    if (!editor) return;
    undo[work](editor.state);
    editor.view.focus();
  };
  const type = editor ? selectedElement(editor.state) : null;
  const label = type ? profile.elements[type].label : 'Several';
  const choose = (to: ElementType) => editor?.chain().focus().setElement(to).run();
  const marks = [
    ['bold', 'B', 'Bold', () => editor?.chain().focus().toggleBold().run()],
    ['italic', 'I', 'Italic', () => editor?.chain().focus().toggleItalic().run()],
    ['underline', 'U', 'Underline', () => editor?.chain().focus().toggleUnderline().run()],
  ] as const;
  return (
    <div className="toolbar" role="toolbar" aria-label="Editor toolbar">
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
          <button className="btn btn-ghost btn-sm" disabled={!canEdit || !undo.canUndo} onClick={() => back('undo')} title={`Undo (${MOD}+Z)`}>
            Undo
          </button>
          <button className="btn btn-ghost btn-sm" disabled={!canEdit || !undo.canRedo} onClick={() => back('redo')} title={`Redo (${MOD}+Shift+Z)`}>
            Redo
          </button>
          <span className="sep" />
          {marks.map(([mark, letter, name, toggle]) => (
            <button key={mark} className={`btn btn-ghost btn-sm mark-${mark}`} disabled={!canEdit} aria-label={name} aria-pressed={editor?.isActive(mark) ?? false} onClick={toggle} title={`${name} (${MOD}+${letter})`}>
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
      <button className="btn btn-ghost btn-sm" disabled={props.zoom <= MIN_ZOOM} onClick={() => props.onZoom(nextZoom(props.zoom, -1))} aria-label="Zoom out">
        −
      </button>
      <span className="small muted" style={{ minWidth: 40, textAlign: 'center' }}>
        {Math.round(props.zoom * 100)}%
      </span>
      <button className="btn btn-ghost btn-sm" disabled={props.zoom >= MAX_ZOOM} onClick={() => props.onZoom(nextZoom(props.zoom, 1))} aria-label="Zoom in">
        +
      </button>
      <div className="grow" />
      {props.onComment && (
        <button className="btn btn-ghost btn-sm" disabled={!props.canComment || !editor || editor.state.selection.empty} onClick={props.onComment} title={`Comment on the selection (${MOD}+Alt+M)`}>
          Comment
        </button>
      )}
      <button className="btn btn-ghost btn-sm" onClick={props.onFind} title={`${props.limits ? 'Find' : 'Find and replace'} (${MOD}+F)`}>
        Find
      </button>
      <button className="btn btn-ghost btn-sm" onClick={props.onTheme} title="Switch theme">
        {props.theme === 'dark' ? 'Light' : 'Dark'}
      </button>
      <button className="btn btn-ghost btn-sm" onClick={props.onFocus} title="Focus mode (Esc to leave)">
        Focus
      </button>
    </div>
  );
}
