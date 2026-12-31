// At some places the browser knows two spots for one place in the text. There the caret would stand still for one press
// of an arrow key, or be seen at the top of the next page after a press of End.
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { lineBreaksKey } from './lineBreaks';
import { pageBreaksOf } from './pagination';
import { hearCaret } from './steady';

const { platform, userAgent } = typeof navigator === 'undefined' ? { platform: '', userAgent: '' } : navigator;
export const isMac = /Mac|iPhone|iPad/.test(platform);
const isFirefox = /Firefox\//.test(userAgent);

/**
 * To the end of this row. Where a page ends in the middle of a line, the browser puts the caret behind the last space of
 * the page. The next page begins there, so it goes in front of that space.
 */
function toEndOfRow(view: EditorView, isChoosing: boolean): boolean {
  const breaks = pageBreaksOf(view.state);
  const { from, $to } = view.state.selection;
  if (!breaks.some((pos) => pos > from && pos < $to.end())) return false;
  view.dom.ownerDocument.getSelection()?.modify(isChoosing ? 'extend' : 'move', 'forward', 'lineboundary');
  hearCaret(view);
  const { doc, selection, tr } = view.state;
  const { head } = selection;
  if (breaks.includes(head) && doc.textBetween(head - 1, head) === ' ') tr.setSelection(TextSelection.create(doc, isChoosing ? selection.anchor : head - 1, head - 1));
  view.dispatch(tr.scrollIntoView());
  return true;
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
        if (altKey || ctrlKey || view.composing || !(selection instanceof TextSelection)) return false;
        // On a Mac, End is not for the caret.
        if (isMac ? metaKey && key === 'ArrowRight' : !metaKey && key === 'End') return toEndOfRow(view, shiftKey);
        if (!isFirefox || metaKey || (!selection.empty && !shiftKey) || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return false;
        return stepOver(view, key === 'ArrowLeft' ? 'left' : 'right', shiftKey);
      },
    },
  });
}
