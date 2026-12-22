// Lines and page breaks come and go above the place somebody is looking at, because colleagues write
// there. This keeps that place where it is on the screen.
import type { EditorView } from '@tiptap/pm/view';
import { allLines, findLine } from './sync/lines';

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
