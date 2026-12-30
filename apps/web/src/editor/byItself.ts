// What came by itself a moment ago, or was put in from the list: Backspace takes back just that, whatever colleagues
// write in the meantime. Each of these is a step of its own for Undo, so all there is to know is how many steps.
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { FROM_SCRIPT } from './sync/ids';
import type { ScriptUndo } from './sync/undo';

/** The last step for Undo at that moment, and how many of the last steps Backspace takes back. */
interface Note {
  last: object;
  steps: number;
}

const key = new PluginKey<Note | null>('by-itself');
type Page = Pick<EditorView, 'state' | 'dispatch'>;
type Steps = Pick<ScriptUndo, 'last' | 'undo'>;

/** Remembers it until this person does anything else. */
export const byItselfPlugin = (): Plugin<Note | null> =>
  new Plugin<Note | null>({
    key,
    state: {
      init: () => null,
      apply(tr, note) {
        const next = tr.getMeta(key) as Note | undefined;
        if (next) return next;
        return (tr.docChanged || tr.selectionSet) && !tr.getMeta(FROM_SCRIPT) ? null : note;
      },
    },
  });

/** Call this right after it has happened. */
export function cameByItself({ state, dispatch }: Page, { last }: Steps, steps = 1): void {
  if (last) dispatch(state.tr.setMeta(key, { last, steps }));
}

/** False when nothing has come by itself just now. */
export function takeBack(view: Page, undo: Steps): boolean {
  const note = key.getState(view.state);
  if (!note || note.last !== undo.last) return false;
  for (let i = 0; i < note.steps; i++) undo.undo(view.state);
  return true;
}
