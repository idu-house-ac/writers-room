// The page changes while somebody is working in it, because colleagues write. This keeps the place that
// is being looked at where it is on the screen, and the caret where this person has just put it.
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { longestRising } from '@writers-room/shared/script';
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

/** The pages in which the mouse button is held down: something is being selected there, or is about to be. */
const held = new WeakSet<EditorView>();

function hold(view: EditorView): void {
  const { ownerDocument } = view.dom;
  // The page is not told when the button is let go somewhere else, but the next movement of the mouse shows it.
  const types = ['mouseup', 'dragend', 'mousemove'] as const;
  const end = ({ type, buttons }: MouseEvent) => {
    if (type === 'mousemove' && buttons) return;
    held.delete(view);
    for (const each of types) ownerDocument.removeEventListener(each, end, true);
  };
  held.add(view);
  for (const type of types) ownerDocument.addEventListener(type, end, true);
}

/** Whether the caret is at the start of the first line. */
const isAtTop = ({ selection: { empty, head } }: EditorState) => empty && head === 1;

/**
 * When what is chosen begins or ends beside the end of a page or a colleague's caret, and that is drawn anew, Chrome (159)
 * says that the same is chosen as before, but shows more and types over more: up to hundreds of letters. The editor sees
 * nothing to do then. Choosing what it says is chosen makes both the same.
 */
function chooseAgain(view: EditorView, before: EditorState): void {
  // Not after somebody's own step with Shift and an arrow: the browser remembers how far from the left they began.
  const isOwnStep = before.doc === view.state.doc && !before.selection.eq(view.state.selection);
  if (isOwnStep || view.composing || held.has(view) || !view.hasFocus()) return;
  const chosen = view.dom.ownerDocument.getSelection();
  if (!chosen?.anchorNode || !chosen.focusNode) return;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = chosen;
  if (anchorNode.nodeType === Node.ELEMENT_NODE || focusNode.nodeType === Node.ELEMENT_NODE) chosen.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
}

/**
 * The same goes for what this person does next. When the page is busy for a moment, an arrow key and a
 * letter arrive together. Without this the letter would replace the lines that were selected before.
 */
export function hearCaretPlugin(): Plugin {
  return new Plugin({
    props: { handleDOMEvents: { mousedown: (view) => (hold(view), false) } },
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
          if (!view.state.selection.empty) return chooseAgain(view, before);
          const { $head } = view.state.selection;
          if (!isAtTop(before) || $head.parentOffset || !$head.index(0) || view.composing || !view.hasFocus()) return;
          const caret = ownerDocument.getSelection();
          if (caret?.anchorNode) caret.collapse(caret.anchorNode, caret.anchorOffset);
        },
        destroy: () => ACTIONS.forEach((action) => ownerDocument.removeEventListener(action, hear, true)),
      };
    },
  });
}

type LineId = string | null;

/** Something in view that stays put: the caret or a line, how high it is now, and a way to measure it again. */
interface Landmark {
  line?: LineId;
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

const idsOf = (doc: PmNode): LineId[] => allLines(doc).map((line) => line.id);

/** Whether these are the same lines in the same order, whatever is in them. */
function sameLines(a: PmNode, b: PmNode): boolean {
  if (a === b) return true;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) if (a.child(i) !== b.child(i) && a.child(i).attrs.id !== b.child(i).attrs.id) return false;
  return true;
}

/** Lines that stand next to each other by then: some that were in the window, new ones, and that of the caret. */
interface Group {
  lines: LineId[];
  hasCaret: boolean;
  /** Whether they have been moved to another place, or have stayed where they were. Not known when all of them are new. */
  isMoved?: boolean;
}

/**
 * What the window stays with when the script changes from `had` to `now`: the caret, or a line. `seen` are the lines in
 * the window, `caret` is the number of the line that has the caret by then, or null when that cannot be seen. `moved` are
 * the lines that a colleague has moved to another place. When the caret is in one of them, the window only goes along if
 * they were most of what is in it.
 */
export function staysWith(
  seen: readonly LineId[],
  had: readonly LineId[],
  now: readonly LineId[],
  caret: number | null,
  moved: ReadonlySet<LineId>,
): 'caret' | { line: LineId } | null {
  const inWindow = new Set(seen);
  const places = new Map<LineId, number>(had.map((id, i) => [id, i]));
  const isOld = (id: LineId) => places.has(id);
  // When two people move something at the same moment, a line can go along that neither of them has moved.
  const rest = now.filter((id) => isOld(id) && !moved.has(id));
  const stayed = new Set<LineId>(longestRising(rest.map((id) => places.get(id)!)).map((i) => rest[i]!));
  const groups: Group[] = [];
  let group: Group | null = null;
  for (const [i, id] of now.entries()) {
    if (isOld(id) && !inWindow.has(id) && i !== caret) {
      group = null;
      continue;
    }
    const isMoved: boolean | undefined = isOld(id) ? !stayed.has(id) : group?.isMoved;
    if (!group || (group.isMoved !== undefined && group.isMoved !== isMoved)) groups.push((group = { lines: [], hasCaret: false }));
    group.isMoved = isMoved;
    if (inWindow.has(id)) group.lines.push(id);
    if (i === caret) group.hasCaret = true;
  }
  const own = groups.find(({ hasCaret }) => hasCaret);
  const most = groups.reduce<Group | null>((a, b) => (a && a.lines.length >= b.lines.length ? a : b), null);
  const isInPlace = own && (own.isMoved === undefined ? isBesideTheWindow(caret!) : !own.isMoved);
  if (own && (own === most || isInPlace)) return 'caret';
  return most?.lines.length ? { line: most.lines[0]! } : null;

  /** Whether a new line has come next to what stood right above or below the window. */
  function isBesideTheWindow(line: number): boolean {
    const start = had.indexOf(seen[0] ?? null);
    const above = now.slice(0, line).reverse().find(isOld);
    const below = now.slice(line).find(isOld);
    return above === had[start - 1] || below === had[start + seen.length];
  }
}

/** The lines in the window, and how high they are. */
export function linesIn(view: EditorView, { top, bottom }: DOMRect): Map<LineId, number> {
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

/** The line with which the window has stayed the last time, and how far down the page it was by then. */
const lastLines = new WeakMap<EditorView, { line: LineId; scrollTop: number }>();

/** The caret when it can be seen, or else a line, see `staysWith`. */
function landmark(view: EditorView, area: HTMLElement, next: Next, { isTyping, byUndo, moved }: Required<How>): Landmark | null {
  const { doc, selection } = view.state;
  // While the script is empty there is nothing to look at, except for somebody who is about to write.
  // What comes in now is seen from its beginning.
  if (doc.content.size <= 2 && !view.hasFocus()) return null;
  const window = area.getBoundingClientRect();
  const caret = caretBox(view);
  const middle = caret && (caret.top + caret.bottom) / 2;
  // Undo puts the caret back to where it was, which can be somewhere else in the script.
  const goesAway = byUndo && selection.$head.parent.attrs.id !== next.selection.$head.parent.attrs.id;
  const canSee = !goesAway && middle !== null && middle >= window.top && middle <= window.bottom;
  const byCaret = () => ({ top: caret!.top, again: () => caretBox(view)?.top ?? null });
  const isSame = sameLines(doc, next.doc);
  if (canSee && (isTyping || held.has(view) || isSame)) return byCaret();
  const seen = linesIn(view, window);
  const last = lastLines.get(view);
  // What comes in above that line afterwards has not been looked at yet, and the page breaks are only worked out then.
  const stays =
    last && isSame && last.scrollTop === area.scrollTop && seen.has(last.line)
      ? last
      : staysWith([...seen.keys()], idsOf(doc), idsOf(next.doc), canSee ? next.selection.$head.index(0) : null, moved);
  if (stays === 'caret') return byCaret();
  return (
    stays && {
      line: stays.line,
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

interface How {
  isTyping?: boolean;
  /** This person takes something back, or does it again. */
  byUndo?: boolean;
  /** Lines that a colleague has moved to another place. */
  moved?: ReadonlySet<LineId>;
}

/**
 * Do something that can change the height of the page above the place somebody is looking at. `next` is the script as it
 * will be then. The window does not follow the lines that a colleague has moved to another place, except for the one
 * that this person is typing in, or has the mouse in while selecting.
 */
export function keepSteady(view: EditorView, work: () => void, next: Next = view.state, { isTyping = false, byUndo = false, moved = new Set() }: How = {}): void {
  const area = view.dom.closest<HTMLElement>('.paper-scroll');
  const mark = area && landmark(view, area, next, { isTyping, byUndo, moved });
  if (!mark) return work();
  // Some browsers do something like it themselves, but only for the line at the very top.
  area.style.overflowAnchor = 'none';
  try {
    work();
    const top = mark.again();
    if (top !== null && Math.abs(top - mark.top) >= 0.5) area.scrollTop += top - mark.top;
    if (mark.line === undefined) lastLines.delete(view);
    else lastLines.set(view, { line: mark.line, scrollTop: area.scrollTop });
  } finally {
    area.style.overflowAnchor = '';
  }
}
