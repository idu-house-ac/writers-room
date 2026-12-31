// At some places the browser knows two spots for one place in the text. There the caret would stand still for one press
// of an arrow key, or be seen at the top of the next page after a press of End.
import { Plugin, TextSelection, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { lineBreaksKey } from './lineBreaks';
import { pageBreaksOf } from './pagination';
import { hearCaret } from './steady';

const { platform, userAgent } = typeof navigator === 'undefined' ? { platform: '', userAgent: '' } : navigator;
export const isMac = /Mac|iPhone|iPad/.test(platform);
const isFirefox = /Firefox\//.test(userAgent);

/**
 * Where End goes from here when a page ends below this row, in the middle of a line: in front of the last space of the
 * page. Behind it begins the next page. `isInRow` tells whether a place is in the same row as the caret.
 */
export function endOfPage(state: EditorState, isInRow: (pos: number) => boolean): number | null {
  const { $head } = state.selection;
  const next = pageBreaksOf(state).find((pos) => pos > $head.pos);
  if (!next || next >= $head.end() || state.doc.textBetween(next - 1, next) !== ' ' || !isInRow(next - 1)) return null;
  return next - 1;
}

function isInRowOfCaret(view: EditorView, pos: number): boolean {
  const caret = view.coordsAtPos(view.state.selection.head);
  const there = view.coordsAtPos(pos);
  return there.top < caret.bottom && there.bottom > caret.top;
}

/** Firefox stops on both sides of the signs that tell it where a row may end. Nobody sees them, so that takes one press more. */
function stepOver(view: EditorView, direction: 'left' | 'right', isChoosing: boolean): boolean {
  const { head } = view.state.selection;
  const caret = view.dom.ownerDocument.getSelection();
  if (!caret?.focusNode || !lineBreaksKey.getState(view.state)!.find(head, head).some(({ from }) => from === head)) return false;
  const isStill = () => view.posAtDOM(caret.focusNode!, caret.focusOffset) === head;
  for (let presses = 0; presses < 3 && isStill(); presses++) caret.modify(isChoosing ? 'extend' : 'move', direction, 'character');
  hearCaret(view);
  view.dispatch(view.state.tr.scrollIntoView());
  return true;
}

export function placesPlugin(): Plugin {
  return new Plugin({
    props: {
      handleKeyDown(view, { key, altKey, ctrlKey, metaKey, shiftKey }) {
        const { selection } = view.state;
        if (altKey || ctrlKey || view.composing || !(selection instanceof TextSelection) || (!selection.empty && !shiftKey)) return false;
        if (metaKey ? isMac && key === 'ArrowRight' : key === 'End') {
          const end = endOfPage(view.state, (pos) => isInRowOfCaret(view, pos));
          if (end === null) return false;
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, shiftKey ? selection.anchor : end, end)).scrollIntoView());
          return true;
        }
        if (!isFirefox || metaKey || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return false;
        return stepOver(view, key === 'ArrowLeft' ? 'left' : 'right', shiftKey);
      },
    },
  });
}
