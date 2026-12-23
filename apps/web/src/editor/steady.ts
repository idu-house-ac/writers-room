// The page changes while somebody is working in it, because colleagues write. This keeps the place that
// is being looked at where it is on the screen, and the caret where this person has just put it.
import type { Node as PmNode } from '@tiptap/pm/model';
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

type LineId = string | null;

const idsOf = (doc: PmNode): LineId[] => allLines(doc).map((line) => line.id);

/** Whether these are the same lines in the same order, whatever is in them. */
function sameLines(a: PmNode, b: PmNode): boolean {
  if (a === b) return true;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) if (a.child(i) !== b.child(i) && a.child(i).attrs.id !== b.child(i).attrs.id) return false;
  return true;
}

/**
 * What the window stays with when the script changes from `had` to `now`: the caret, or a line. `seen` are the lines in
 * the window, `caret` is the number of the line that has the caret by then, or null when that cannot be seen. When a
 * colleague moves the scene of the caret to another place, the window only goes along if that was most of what is in it.
 */
export function staysWith(seen: readonly LineId[], had: readonly LineId[], now: readonly LineId[], caret: number | null): 'caret' | { line: LineId } | null {
  const inWindow = new Set(seen);
  const before = new Set(had);
  /** Lines that stand next to each other by then: some that were in the window, new ones, and that of the caret. */
  interface Group {
    lines: LineId[];
    hasCaret: boolean;
    /** What stands above and below them, out of what was there before. */
    above?: LineId;
    below?: LineId;
  }
  const groups: Group[] = [{ lines: [], hasCaret: false }];
  now.forEach((id, i) => {
    const group = groups[groups.length - 1]!;
    if (i === caret) group.hasCaret = true;
    if (inWindow.has(id)) group.lines.push(id);
    else if (i !== caret && before.has(id)) {
      group.below = id;
      if (group.lines.length || group.hasCaret) groups.push({ lines: [], hasCaret: false });
      groups[groups.length - 1]!.above = id;
    }
  });
  const own = groups.find((group) => group.hasCaret);
  const most = groups.reduce((a, b) => (b.lines.length > a.lines.length ? b : a));
  const start = had.indexOf(seen[0] ?? null);
  const isInPlace = own && (own.above === had[start - 1] || own.below === had[start + seen.length]);
  if (own && (own === most || isInPlace)) return 'caret';
  return most.lines.length ? { line: most.lines[0]! } : null;
}

/** The lines in the window, and how high they are. */
function linesIn(view: EditorView, { top, bottom }: DOMRect): Map<LineId, number> {
  const lines = allLines(view.state.doc);
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((lineBox(view, lines[mid]!.pos)?.bottom ?? Infinity) <= top) low = mid + 1;
    else high = mid;
  }
  const seen = new Map<LineId, number>();
  for (const { id, pos } of lines.slice(low)) {
    const box = lineBox(view, pos);
    if (!box || box.top >= bottom) break;
    seen.set(id, box.top);
  }
  return seen;
}

/** The caret when it can be seen, or else a line, see `staysWith`. */
function landmark(view: EditorView, window: DOMRect, next: Next): Landmark | null {
  const { doc } = view.state;
  // While the script is empty there is nothing to look at, except for somebody who is about to write.
  // What comes in now is seen from its beginning.
  if (doc.content.size <= 2 && !view.hasFocus()) return null;
  const caret = caretBox(view);
  const canSee = caret && caret.top >= window.top && caret.bottom <= window.bottom;
  const byCaret = () => ({ top: caret!.top, again: () => caretBox(view)?.top ?? null });
  if (canSee && sameLines(doc, next.doc)) return byCaret();
  const seen = linesIn(view, window);
  const stays = staysWith([...seen.keys()], idsOf(doc), idsOf(next.doc), canSee ? next.selection.$head.index(0) : null);
  if (stays === 'caret') return byCaret();
  return (
    stays && {
      top: seen.get(stays.line)!,
      again: () => {
        const line = findLine(view.state.doc, stays.line);
        return (line && lineBox(view, line.pos)?.top) ?? null;
      },
    }
  );
}

/** What the editor is about to show. */
type Next = Pick<EditorState, 'doc' | 'selection'>;

/**
 * Do something that can change the height of the page above the place somebody is looking at. When it changes the
 * script and `next` says so, the window does not follow a line that a colleague has moved to another place.
 */
export function keepSteady(view: EditorView, work: () => void, next: Next = view.state): void {
  const area = view.dom.closest<HTMLElement>('.paper-scroll');
  const mark = area && landmark(view, area.getBoundingClientRect(), next);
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
