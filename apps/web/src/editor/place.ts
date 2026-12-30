// Takes the window to a place in the script: a match, a scene, the words of a comment, what Undo has changed.
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { linesIn } from './steady';
import { allLines, type EditorLine } from './sync/lines';

/** Where in the window a place comes to that could not be seen before, measured from the top. */
const HEIGHT = { third: 1 / 3, top: 1 / 10 };

/** So much of the beginning can be seen at least, in pixels. */
const LETTERS = 20;

/**
 * The editor only scrolls by itself while the keyboard is in the script, and it never is for somebody who only reads,
 * or who types in the search field. This does it for everybody. What can be seen already stays where it is.
 * `where`: a match or some words come to the upper third of the window, the beginning of a scene to its top.
 * Returns whether the window has moved. What is larger than the window never fits in, but by then it does not move any more.
 */
export function showPlace(view: EditorView, from: number, to = from, where: keyof typeof HEIGHT = 'third'): boolean {
  const area = view.dom.closest<HTMLElement>('.paper-scroll');
  if (!area) return false;
  const size = view.state.doc.content.size;
  let start: { top: number; bottom: number; left: number };
  let end: { bottom: number; right: number };
  try {
    start = view.coordsAtPos(Math.min(from, size), 1);
    end = view.coordsAtPos(Math.min(to, size), -1);
  } catch {
    // It is not on the page yet.
    return false;
  }
  const { scrollTop, scrollLeft } = area;
  const box = area.getBoundingClientRect();
  // The rows at the very edge are easily missed.
  const edge = Math.min(2 * (start.bottom - start.top), box.height / 6);
  const lowest = where === 'top' ? box.top + box.height / 2 : box.bottom - edge;
  const isSeen = start.top >= box.top + (where === 'top' ? 0 : edge) && Math.min(end.bottom, start.top + box.height / 2) <= lowest;
  if (!isSeen) area.scrollTop += start.top - box.top - box.height * HEIGHT[where];
  // The end can be in the next row, far to the left of the beginning.
  const right = box.left + area.clientWidth;
  if (start.left < box.left || start.left + LETTERS > right || end.right > right) area.scrollLeft += start.left - box.left - box.width / 4;
  return Math.abs(area.scrollTop - scrollTop) >= 1 || Math.abs(area.scrollLeft - scrollLeft) >= 1;
}

/** Shows what is different from what was there before, unless some of it can be seen already. Undo and Redo can change something far away. */
export function showChange(view: EditorView, was: PmNode): void {
  const area = view.dom.closest<HTMLElement>('.paper-scroll');
  const { doc, selection } = view.state;
  const first = doc.content.findDiffStart(was.content);
  if (!area || first === null) return;
  const before = new Map(allLines(was).map(({ id, node }, i, all) => [id, { node, above: all[i - 1]?.id }]));
  const lines = allLines(doc);
  /** Whether a line is new, reads differently, or stands below another one than before. */
  const isChanged = ({ id, node }: EditorLine, i: number) => {
    const had = before.get(id);
    return !had || had.above !== lines[i - 1]?.id || !had.node.eq(node);
  };
  const seen = linesIn(view, area.getBoundingClientRect());
  const changed = lines.filter(isChanged);
  const isSeen = changed.some(({ id }) => seen.has(id));
  const caret = changed.find(({ pos, node }) => selection.head > pos && selection.head < pos + node.nodeSize);
  if (caret && (!isSeen || seen.has(caret.id))) showPlace(view, selection.head);
  else if (!isSeen) showPlace(view, first);
}

/**
 * Puts the keyboard into the script. Those who may not write have no keyboard there, but they see what is selected,
 * for example to comment on it.
 */
export function goIntoScript(view: EditorView): void {
  if (view.editable) return view.focus();
  const { from, to } = view.state.selection;
  const [start, end] = [view.domAtPos(from), view.domAtPos(to)];
  const { activeElement } = document;
  if (activeElement instanceof HTMLElement) activeElement.blur();
  document.getSelection()?.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
}

/** Lets a line stand out for a moment. Those who may not write have no caret that shows which one is meant. */
export function pointAt(view: EditorView, line: number): void {
  const dom = view.nodeDOM(line);
  // Not with a class: the editor would take it for a change of the script.
  if (dom instanceof HTMLElement) dom.animate([{ backgroundColor: 'color-mix(in srgb, var(--accent) 45%, transparent)' }, { backgroundColor: 'transparent' }], 1200);
}
