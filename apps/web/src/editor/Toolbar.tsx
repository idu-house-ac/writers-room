import type { Editor } from '@tiptap/core';
import { ELEMENT_TYPES, type ElementType, type FormatProfile } from '@writers-room/shared';
import { currentBlock } from './commands';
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
  const block = editor ? currentBlock(editor.state) : null;
  const type: ElementType | '' = block?.type ?? '';
  return (
    <div className="toolbar" role="toolbar" aria-label="Editor toolbar">
      {props.limits ? (
        <p className="small limits">{props.limits}</p>
      ) : (
        <>
          <label className="sr-only" htmlFor="element-picker">
            Element
          </label>
          <select
            id="element-picker"
            className="select"
            value={type}
            disabled={!editor || !canEdit}
            onChange={(e) => editor?.chain().focus().setElement(e.target.value as ElementType).run()}
            title="Element of the current line"
          >
            {type === '' && <option value="">—</option>}
            {ELEMENT_TYPES.map((t, i) => (
              <option key={t} value={t}>
                {profile.elements[t].label}  ({MOD}+{i + 1})
              </option>
            ))}
          </select>
          <span className="sep" />
          <button className="btn btn-ghost btn-sm" disabled={!canEdit || !undo.canUndo} onClick={() => back('undo')} title={`Undo (${MOD}+Z)`}>
            Undo
          </button>
          <button className="btn btn-ghost btn-sm" disabled={!canEdit || !undo.canRedo} onClick={() => back('redo')} title={`Redo (${MOD}+Shift+Z)`}>
            Redo
          </button>
          <span className="sep" />
          <button className="btn btn-ghost btn-sm" disabled={!canEdit} aria-pressed={editor?.isActive('bold')} onClick={() => editor?.chain().focus().toggleBold().run()} title={`Bold (${MOD}+B)`}>
            <b>B</b>
          </button>
          <button className="btn btn-ghost btn-sm" disabled={!canEdit} aria-pressed={editor?.isActive('italic')} onClick={() => editor?.chain().focus().toggleItalic().run()} title={`Italic (${MOD}+I)`}>
            <i>I</i>
          </button>
          <button className="btn btn-ghost btn-sm" disabled={!canEdit} aria-pressed={editor?.isActive('underline')} onClick={() => editor?.chain().focus().toggleUnderline().run()} title={`Underline (${MOD}+U)`}>
            <u>U</u>
          </button>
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
