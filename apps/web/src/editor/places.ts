// At some places the browser knows two spots for one place in the text. There the caret would stand still for one press
// of an arrow key, or be seen at the top of the next page although it belongs at the end of this one.
import { AllSelection, Plugin, TextSelection, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { lineBreaksKey } from './lineBreaks';
import { pageBreaksOf } from './pagination';
import { hearCaret } from './steady';

const { platform, userAgent } = typeof navigator === 'undefined' ? { platform: '', userAgent: '' } : navigator;
export const isMac = /Mac|iPhone|iPad/.test(platform);
const isFirefox = /Firefox\//.test(userAgent);
const isChrome = /Chrome\//.test(userAgent);

/**
 * Where a page ends in the middle of a line, the browser puts a caret that belongs at its end behind the last space, and
 * shows it at the top of the next page. So it goes in front of that space.
 */
function stayOnPage(view: EditorView, isChoosing: boolean): void {
  const { doc, selection, tr } = view.state;
  const { anchor, head } = selection;
  if (endsPage(view.state, head)) tr.setSelection(TextSelection.create(doc, isChoosing ? anchor : head - 1, head - 1));
  view.dispatch(tr.scrollIntoView());
}

const endsPage = (state: EditorState, pos: number) => state.doc.textBetween(pos - 1, pos) === ' ' && pageBreaksOf(state).includes(pos);

/** The row of the letter behind a place, or of the one in front of it at the end of a line. WebKit also knows a spot for the first letter of a row at the end of the row above. */
const rowOf = (view: EditorView, pos: number) => view.coordsAtPos(Math.min(pos + 1, view.state.doc.resolve(pos).end()), -1);

/** Says whether the caret is at the end of a row now. That is the same place as the beginning of the next row. */
function click(view: EditorView, y: number): boolean {
  hearCaret(view);
  const { empty, head } = view.state.selection;
  if (!empty || y >= rowOf(view, head).top) return false;
  if (endsPage(view.state, head)) stayOnPage(view, false);
  return true;
}

/** Up from the first row of a page, or down to its last one, when the page begins or ends in the middle of a line. */
function toLastRow(view: EditorView, isUp: boolean, isChoosing: boolean, isAtRowEnd: boolean): boolean {
  const { $head, head, empty } = view.state.selection;
  if (!empty && !isChoosing) return false;
  const breaks = pageBreaksOf(view.state).filter((pos) => pos > $head.start() && pos < $head.end());
  if (!breaks.length) return false;
  const { top, bottom } = isAtRowEnd ? view.coordsAtPos(head, -1) : rowOf(view, head);
  const end = breaks.find((pos) => {
    if (isUp) return Math.abs(rowOf(view, pos).top - top) < 4;
    const below = view.coordsAtPos(pos - 1, -1).top - top;
    return below > 4 && below < 2 * (bottom - top);
  });
  if (end === undefined) return false;
  view.dom.ownerDocument.getSelection()?.modify(isChoosing ? 'extend' : 'move', isUp ? 'backward' : 'forward', 'line');
  hearCaret(view);
  if (view.state.selection.head !== end || head === end) view.dispatch(view.state.tr.scrollIntoView());
  else stayOnPage(view, isChoosing);
  return true;
}

/** To the end of this row, when a page ends further on in this line. */
function toEndOfRow(view: EditorView, isChoosing: boolean): boolean {
  const breaks = pageBreaksOf(view.state);
  const { from, $to } = view.state.selection;
  if (!breaks.some((pos) => pos > from && pos < $to.end())) return false;
  view.dom.ownerDocument.getSelection()?.modify(isChoosing ? 'extend' : 'move', 'forward', 'lineboundary');
  hearCaret(view);
  stayOnPage(view, isChoosing);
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

/**
 * When a colleague's caret or the end of a page stands in what is chosen, or right beside it, Chrome (159) takes that for a
 * part of it. A letter that is being composed then comes beside the chosen words instead of in their place, and the page
 * goes on believing that somebody is composing. So the chosen words go first.
 */
function makeRoom(view: EditorView, { data }: CompositionEvent): void {
  const { doc, selection, tr } = view.state;
  const chosen = view.dom.ownerDocument.getSelection();
  // The browser names the words that the letter replaces. It names none when a keyboard only marks a word that is there.
  if (!isChrome || !data || !view.editable || view.composing || selection.empty || !chosen?.rangeCount) return;
  if (selection instanceof AllSelection) {
    // The first line stays, because the letter needs one that is there already. Like any letter over a whole script it is action.
    tr.delete(1, doc.content.size - 1).setNodeAttribute(0, 'element', 'action');
    tr.setSelection(TextSelection.create(tr.doc, 1));
  } else if (chosen.getRangeAt(0).cloneContents().querySelector('.ProseMirror-widget')) tr.deleteSelection();
  else return;
  // It is not bold in place of bold words, because the browser would put the first letter there twice.
  view.dispatch(tr.setStoredMarks(null));
}

export function placesPlugin(): Plugin {
  /** Whether the caret was put at the end of a row just now. */
  let isAtRowEnd = false;
  return new Plugin({
    props: {
      handleDOMEvents: {
        compositionstart: (view, event) => (makeRoom(view, event), false),
        click: (view, { clientY }) => ((isAtRowEnd = click(view, clientY)), false),
      },
      handleKeyDown(view, { key, altKey, ctrlKey, metaKey, shiftKey }) {
        const { selection } = view.state;
        const wasAtRowEnd = isAtRowEnd;
        if (key !== 'Shift') isAtRowEnd = false;
        if (altKey || ctrlKey || view.composing || !(selection instanceof TextSelection)) return false;
        // On a Mac, End is not for the caret.
        if (isMac ? metaKey && key === 'ArrowRight' : !metaKey && key === 'End') {
          isAtRowEnd = true;
          return toEndOfRow(view, shiftKey);
        }
        if (!metaKey && (key === 'ArrowUp' || key === 'ArrowDown')) return toLastRow(view, key === 'ArrowUp', shiftKey, wasAtRowEnd);
        if (!isFirefox || metaKey || (!selection.empty && !shiftKey) || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return false;
        return stepOver(view, key === 'ArrowLeft' ? 'left' : 'right', shiftKey);
      },
    },
  });
}
