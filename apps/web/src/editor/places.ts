// At some places the browser knows two spots for one place in the text. There the caret would stand still for one press
// of an arrow key, or be seen at the top of the next page although it belongs at the end of this one.
import { AllSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { lineBreaksKey } from './lineBreaks';
import { pageBreaksOf, withoutPageBreaks } from './pagination';
import { hideColleagues } from './presence';
import { hearCaret } from './steady';

const { platform, userAgent } = typeof navigator === 'undefined' ? { platform: '', userAgent: '' } : navigator;
export const isMac = /Mac|iPhone|iPad/.test(platform);
const isFirefox = /Firefox\//.test(userAgent);
const isChrome = /Chrome\//.test(userAgent);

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

/** Behind the last word of a page. */
function click(view: EditorView, y: number): void {
  hearCaret(view);
  const end = view.state.selection.empty && pageEndAt(view);
  if (end && y < end.getBoundingClientRect().top) stayOnPage(view, false);
}

/** To the row above or below, when a page ends in this line. The browser puts the caret in front of the page break for the last row of the page, and behind it for the first row of the next one. */
function toNextRow(view: EditorView, isUp: boolean, isChoosing: boolean): boolean {
  const { $head, empty } = view.state.selection;
  if (!empty && !isChoosing) return false;
  const breaks = pageBreaksIn(view, $head.before());
  const caret = view.dom.ownerDocument.getSelection();
  if (!breaks.length || !caret?.focusNode) return false;
  caret.modify(isChoosing ? 'extend' : 'move', isUp ? 'backward' : 'forward', 'line');
  const range = view.dom.ownerDocument.createRange();
  const next = breaks.find((element) => (range.selectNode(element), range.comparePoint(caret.focusNode!, caret.focusOffset) < 0));
  hearCaret(view);
  if (next && next === pageEndAt(view)) stayOnPage(view, isChoosing);
  else view.dispatch(view.state.tr.scrollIntoView());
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
 * For a letter that is composed in place of chosen words. Chrome (159) gets that wrong when they are more than one piece on
 * the page, or when a colleague's caret or the end of a page stands in them or right beside them: the letter comes twice, or
 * beside them, or takes other words with it, and the page goes on believing that somebody is composing. So the colleagues and
 * the page ends there are not shown until the letter is done, and only the first of the chosen letters is left for the browser
 * to replace. From that one the new letter gets its look, its comment and its element, as one from a single key does.
 */
function makeRoom(view: EditorView, { data }: CompositionEvent): void {
  const { doc, selection, tr } = view.state;
  const chosen = view.dom.ownerDocument.getSelection();
  // The browser names the words that the letter replaces. It names none when a keyboard only marks a word that is there.
  if (!isChrome || !data || !view.editable || view.composing || selection.empty || !chosen) return;
  const isAll = selection instanceof AllSelection;
  const [from, to] = isAll ? [1, doc.content.size - 1] : [selection.from, selection.to];
  const isWhole = !isAll && chosen.anchorNode === chosen.focusNode && chosen.anchorNode?.nodeType === Node.TEXT_NODE;
  const isAlone = !hideColleagues(tr, view.state, from, to) && !pageBreaksOf(view.state).some((pos) => pos > from && pos <= to);
  if (isWhole && isAlone) return;
  const [first = ''] = doc.textBetween(from, Math.min(to, doc.resolve(from).end()));
  withoutPageBreaks(tr, view.state, from + 1, to).delete(from + first.length, to);
  // Like any letter over a whole script.
  if (isAll) tr.setNodeAttribute(0, 'element', 'action');
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from, from + first.length)));
}

export function placesPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        compositionstart: (view, event) => (makeRoom(view, event), false),
        click: (view, { clientY }) => (click(view, clientY), false),
      },
      handleKeyDown(view, { key, altKey, ctrlKey, metaKey, shiftKey }) {
        const { selection } = view.state;
        if (altKey || ctrlKey || view.composing || !(selection instanceof TextSelection)) return false;
        // On a Mac, End is not for the caret.
        if (isMac ? metaKey && key === 'ArrowRight' : !metaKey && key === 'End') return toEndOfRow(view, shiftKey);
        if (!metaKey && (key === 'ArrowUp' || key === 'ArrowDown')) return toNextRow(view, key === 'ArrowUp', shiftKey);
        if (!isFirefox || metaKey || (!selection.empty && !shiftKey) || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return false;
        return stepOver(view, key === 'ArrowLeft' ? 'left' : 'right', shiftKey);
      },
    },
  });
}
