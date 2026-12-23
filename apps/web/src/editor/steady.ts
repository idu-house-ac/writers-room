// The page changes while somebody is working in it, because colleagues write. This keeps the place that
// is being looked at where it is on the screen, and the caret where this person has just put it.
import { Plugin, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { allLines, findLine } from './sync/lines';

/**
 * To be called before the page draws something that this person did not do. A browser tells the editor
 * of a new caret or selection a moment after the click or the key press. If something is drawn before
 * that, the editor puts the caret back to where it was: the click or the arrow key is lost, and a
 * selection that is being made with the mouse begins anew. So the editor is told right now.
 */
export function hearCaret(view: EditorView): void {
  view.dom.ownerDocument.dispatchEvent(new Event('selectionchange'));
}

/** What somebody does that the editor answers from the caret or the selection that it knows. */
const ACTIONS = ['mousedown', 'keydown', 'beforeinput', 'copy', 'cut', 'paste', 'dragstart'] as const;

/** Whether the caret is at the start of the first line. */
const isAtTop = ({ selection: { empty, head } }: EditorState) => empty && head === 1;

/**
 * The same goes for what this person does next. When the page is busy for a moment, an arrow key and a
 * letter arrive together. Without this the letter would replace the lines that were selected before.
 */
export function hearCaretPlugin(): Plugin {
  return new Plugin({
    view(view) {
      const { ownerDocument } = view.dom;
      const hear = () => {
        // While a letter is being composed, the caret is the business of the browser.
        if (!view.composing) hearCaret(view);
      };
      // On the document, before anything else: the buttons next to the text go by the selection as well.
      for (const action of ACTIONS) ownerDocument.addEventListener(action, hear, true);
      return {
        /**
         * When lines come in front of the first one, while the mouse has put the caret at its start, Chrome (159)
         * says that the caret is still in its line, but types in the one that is the first now. The editor sees
         * nothing to do then. Putting the caret where it says that it is makes both the same.
         */
        update(_view, before) {
          const { $head, empty } = view.state.selection;
          if (!isAtTop(before) || !empty || $head.parentOffset || !$head.index(0) || view.composing || !view.hasFocus()) return;
          const caret = ownerDocument.getSelection();
          if (caret?.anchorNode) caret.collapse(caret.anchorNode, caret.anchorOffset);
        },
        destroy: () => ACTIONS.forEach((action) => ownerDocument.removeEventListener(action, hear, true)),
      };
    },
  });
}

/** Something in view that stays put: how high it is now, and a way to measure it again. */
interface Landmark {
  top: number;
  again: () => number | null;
}

const caretBox = (view: EditorView) => {
  try {
    return view.coordsAtPos(view.state.selection.head);
  } catch {
    // It is not on the page yet.
    return null;
  }
};

const lineBox = (view: EditorView, pos: number) => {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
};

/** The caret when it can be seen, otherwise the first line that can be seen. */
function landmark(view: EditorView, { top, bottom }: DOMRect): Landmark | null {
  // While the script is empty there is nothing to look at, except for somebody who is about to write.
  // What comes in now is seen from its beginning.
  if (view.state.doc.content.size <= 2 && !view.hasFocus()) return null;
  const caret = caretBox(view);
  if (caret && caret.top >= top && caret.bottom <= bottom) return { top: caret.top, again: () => caretBox(view)?.top ?? null };
  const lines = allLines(view.state.doc);
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((lineBox(view, lines[mid]!.pos)?.bottom ?? Infinity) <= top) low = mid + 1;
    else high = mid;
  }
  const seen: { id: string | null; top: number }[] = [];
  for (const { id, pos } of lines.slice(low)) {
    const box = lineBox(view, pos);
    if (!box || box.top >= bottom) break;
    seen.push({ id, top: box.top });
  }
  if (!seen.length) return null;
  return {
    top: 0,
    // The first of them can be the one that was taken out.
    again: () => {
      for (const { id, top: was } of seen) {
        const line = findLine(view.state.doc, id);
        const box = line && lineBox(view, line.pos);
        if (box) return box.top - was;
      }
      return null;
    },
  };
}

/** Do something that can change the height of the page above the place somebody is looking at. */
export function keepSteady(view: EditorView, work: () => void): void {
  const area = view.dom.closest<HTMLElement>('.paper-scroll');
  const mark = area && landmark(view, area.getBoundingClientRect());
  if (!mark) return work();
  // Some browsers do something like it themselves, but only for the line at the very top.
  area.style.overflowAnchor = 'none';
  try {
    work();
    const top = mark.again();
    if (top !== null && Math.abs(top - mark.top) >= 0.5) area.scrollTop += top - mark.top;
  } finally {
    area.style.overflowAnchor = '';
  }
}
