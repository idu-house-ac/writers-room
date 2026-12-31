// At some places the browser knows two spots for one place in the text. There the caret would stand still for one press
// of an arrow key, or be seen at the top of the next page although it belongs at the end of this one.
import type { Node as Doc } from '@tiptap/pm/model';
import { AllSelection, Plugin, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { isFirefox, isMac } from '../lib/browser';
import { lineBreaksKey } from './lineBreaks';
import { pageBreaksOf, withoutPageBreaks } from './pagination';
import { collaborators, hideColleagues } from './presence';
import { hearCaret } from './steady';

/** The page break at the caret, when a page ends there behind a space. */
function pageEndAt(view: EditorView): Element | undefined {
  const { doc, selection } = view.state;
  const { $head, head } = selection;
  if (!$head.parentOffset || doc.textBetween(head - 1, head) !== ' ' || !pageBreaksOf(view.state).includes(head)) return undefined;
  return pageBreaksIn(view, $head.before()).find((element) => view.posAtDOM(element, 0, -1) === head);
}

const pageBreaksIn = (view: EditorView, line: number) => [...(view.nodeDOM(line) as Element).querySelectorAll('.page-break')];

/**
 * Where a page ends in the middle of a line, the browser puts a caret that belongs at its end behind the last space, and
 * shows it at the top of the next page. So it goes in front of that space.
 */
function stayOnPage(view: EditorView, isChoosing: boolean): void {
  const { anchor, head } = view.state.selection;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, isChoosing ? anchor : head - 1, head - 1)).scrollIntoView());
}

/** Behind the last word of a page. A click between two pages leaves the caret where it is, and that can be anywhere. */
function click(view: EditorView, y: number): void {
  hearCaret(view);
  step = null;
  const { empty, head } = view.state.selection;
  const end = empty && pageEndAt(view);
  if (!end) return;
  const row = view.coordsAtPos(head - 1);
  if (y > row.top - (row.bottom - row.top) / 2 && y < end.getBoundingClientRect().top) stayOnPage(view, false);
}

/** The step to the short last row of a page: from where, and to where. The browser forgets the column when the caret is put there. */
let step: { doc: Doc; from: number; to: number; isUp: boolean } | null = null;

/** To the row above or below, when a page ends near there. The browser puts the caret in front of the page break for the last row of the page, and behind it for the first row of the next one. */
function toNextRow(view: EditorView, isUp: boolean, isChoosing: boolean): boolean {
  const { doc, selection } = view.state;
  // With words chosen, the browser goes on from where the choice was led to last; on a Mac from the side that lies in this direction.
  const $from = isChoosing || !isMac ? selection.$head : isUp ? selection.$from : selection.$to;
  const breaks = pageBreaksIn(view, $from.before());
  if (!breaks.length) return false;
  const caret = view.dom.ownerDocument.getSelection();
  const row = view.coordsAtPos($from.pos);
  const near = 1.5 * (row.bottom - row.top);
  // Behind the last word of a row, the same place is also the beginning of the next one.
  const from = view.coordsAtPos($from.pos, -1).top < row.top ? $from.pos - 1 : $from.pos;
  // Firefox forgets the column when it is told to move the caret, so everything else is left to the browser.
  const isNear = breaks.some((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return isUp ? bottom < row.bottom && bottom > row.top - near : top > row.top && top < row.bottom + near;
  });
  const last = step?.doc === doc && step.to === $from.pos ? step : null;
  if ((!isNear && !last) || !caret?.focusNode) return false;
  if (last) {
    const { node, offset } = view.domAtPos(last.from);
    if (isChoosing) caret.extend(node, offset);
    else caret.collapse(node, offset);
  }
  for (let rows = !last ? 1 : last.isUp === isUp ? 2 : 0; rows; rows--) caret.modify(isChoosing ? 'extend' : 'move', isUp ? 'backward' : 'forward', 'line');
  const range = view.dom.ownerDocument.createRange();
  const next = breaks.find((element) => (range.selectNode(element), range.comparePoint(caret.focusNode!, caret.focusOffset) < 0));
  hearCaret(view);
  if (next && next === pageEndAt(view)) {
    stayOnPage(view, isChoosing);
    const to = view.state.selection.head;
    step = from === to ? null : { doc, from, to, isUp };
  } else view.dispatch(view.state.tr.scrollIntoView());
  return true;
}

/** To the end of this row, when a page ends further on in this line. */
function toEndOfRow(view: EditorView, isChoosing: boolean): boolean {
  const breaks = pageBreaksOf(view.state);
  const { from, $to } = view.state.selection;
  if (!breaks.some((pos) => pos > from && pos < $to.end())) return false;
  view.dom.ownerDocument.getSelection()?.modify(isChoosing ? 'extend' : 'move', 'forward', 'lineboundary');
  hearCaret(view);
  if (pageEndAt(view)) stayOnPage(view, isChoosing);
  else view.dispatch(view.state.tr.scrollIntoView());
  return true;
}

/** Firefox does not get out of a line to the right when a colleague's caret stands at its end. */
function toNextLine(view: EditorView, isChoosing: boolean): boolean {
  const { doc, selection: { $head, anchor, head }, tr } = view.state;
  if ($head.parentOffset < $head.parent.content.size || !collaborators(view.state).some(({ pos }) => pos === head)) return false;
  const next = Selection.findFrom(doc.resolve($head.after()), 1, true)?.head;
  if (next === undefined) return false;
  view.dispatch(tr.setSelection(TextSelection.create(doc, isChoosing ? anchor : next, next)).scrollIntoView());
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
 * For a letter that is being composed. Browsers get that wrong where a colleague's caret stands, and in place of chosen words
 * when they are more than one piece on the page, or when a page ends in them or right beside them. In Chrome (159) the letter
 * comes twice, or beside them, or takes other words with it, and the page goes on believing that somebody is composing. So the
 * colleagues and the page ends there are not shown until the letter is done, and only the first of the chosen letters is left
 * for the browser to replace. From that one the new letter gets its look, its comment and its element, as one from a single
 * key does. WebKit takes the chosen words out itself before it begins, and then only needs an empty place.
 */
function makeRoom(view: EditorView, event: CompositionEvent | InputEvent): void {
  if (!view.editable || view.composing) return;
  // A keyboard that changes a word that is there has chosen it just now.
  hearCaret(view);
  const { doc, selection, tr } = view.state;
  if (selection.empty) return void (hideColleagues(tr, view.state, selection.from, selection.to) && view.dispatch(tr));
  const chosen = view.dom.ownerDocument.getSelection();
  // The browser names the words that the letter replaces. It names none when a keyboard only marks a word that is there.
  const isEarly = event.type === 'beforeinput';
  if ((!event.data && !isEarly) || !chosen) return;
  const isAll = selection instanceof AllSelection;
  const [from, to] = isAll ? [1, doc.content.size - 1] : [selection.from, selection.to];
  const isWhole = !isAll && chosen.anchorNode === chosen.focusNode && chosen.anchorNode?.nodeType === Node.TEXT_NODE;
  const isAlone = !hideColleagues(tr, view.state, from, to) && !pageBreaksOf(view.state).some((pos) => pos > from && pos <= to);
  if (isWhole && isAlone) return;
  const [first = ''] = isEarly ? '' : doc.textBetween(from, Math.min(to, doc.resolve(from).end()));
  withoutPageBreaks(tr, view.state, from + 1, to).delete(from + first.length, to);
  // Like any letter over a whole script.
  if (isAll) tr.setNodeAttribute(0, 'element', 'action');
  tr.setSelection(TextSelection.create(tr.doc, from, from + first.length));
  if (!first) tr.ensureMarks(doc.nodeAt(from)?.marks ?? []);
  if (isEarly) event.preventDefault();
  view.dispatch(tr);
}

export function placesPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        compositionstart: (view, event) => (makeRoom(view, event), false),
        beforeinput: (view, event) => ((event as InputEvent).inputType === 'deleteByComposition' && makeRoom(view, event as InputEvent), false),
        click: (view, { clientY }) => (click(view, clientY), false),
      },
      handleKeyDown(view, { key, altKey, ctrlKey, metaKey, shiftKey }) {
        const { selection } = view.state;
        if (!/^(Arrow(Up|Down)|Shift)$/.test(key)) step = null;
        if (altKey || ctrlKey || view.composing || !(selection instanceof TextSelection)) return false;
        // On a Mac, End is not for the caret.
        if (isMac ? metaKey && key === 'ArrowRight' : !metaKey && key === 'End') return toEndOfRow(view, shiftKey);
        if (!metaKey && (key === 'ArrowUp' || key === 'ArrowDown')) return toNextRow(view, key === 'ArrowUp', shiftKey);
        if (!isFirefox || metaKey || (!selection.empty && !shiftKey) || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return false;
        if (key === 'ArrowRight' && toNextLine(view, shiftKey)) return true;
        return stepOver(view, key === 'ArrowLeft' ? 'left' : 'right', shiftKey);
      },
    },
  });
}
