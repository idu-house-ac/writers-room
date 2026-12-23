// What goes to the clipboard is the text as the page shows it, so that capitals and blank lines
// arrive in e-mails and other programs too. The text as it was typed travels along, for pasting it
// into a script again (see `typedContent` in elements.ts).
import { DOMSerializer, Fragment, type Node as PmNode, type Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { shownText, type ElementType, type FormatProfile } from '@writers-room/shared';
import { LINE, elementOf } from './elements';

function linesOf(fragment: Fragment): PmNode[] {
  const lines: PmNode[] = [];
  fragment.forEach((node) => lines.push(node));
  return lines;
}

/** Plain text with the blank lines that the page has between its elements. */
export function plainText(slice: Slice, profile: FormatProfile): string {
  let text = '';
  linesOf(slice.content).forEach((line, i) => {
    const element = elementOf(line);
    if (i) text += '\n'.repeat(1 + profile.elements[element].blankLinesBefore);
    text += shownText(profile, element, line.textContent);
  });
  return text;
}

/** Shows capitals in copied HTML as letters, and keeps what was typed beside them. */
function showCapitals(line: PmNode, dom: HTMLElement, profile: FormatProfile): void {
  const shown = (text: string) => shownText(profile, elementOf(line), text);
  if (shown(line.textContent) === line.textContent) return;
  dom.dataset.typed = JSON.stringify(line.content.toJSON());
  const texts = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) texts.currentNode.nodeValue = shown(texts.currentNode.nodeValue!);
}

/** The text of a copied line for a line of another kind. What was copied as capitals stays capitals. */
function contentFor(to: ElementType, line: PmNode, profile: FormatProfile): Fragment {
  const from = elementOf(line);
  if (line.attrs.id === null || from === to || profile.elements[to].textCase === 'upper') return line.content;
  const { schema } = line.type;
  const nodes: PmNode[] = [];
  line.forEach((node) => nodes.push(node.isText ? schema.text(shownText(profile, from, node.text!), node.marks) : node));
  return Fragment.from(nodes);
}

/**
 * Put copied lines in place of what is selected. The text is the same as in every other editor. What
 * this adds: lines that arrive as a whole keep their element, and a line that was cut here comes back
 * as the same line, with its comments and with what colleagues have written in it since. The line
 * that the caret is in never changes its element because of what is pasted. When it is split, what
 * was behind the caret goes on behind the last pasted words, in a line of their kind.
 *
 * `whole`: the copied piece is one line from its beginning to its end. `back`: it goes back to where it
 * was cut, and then everything has to be as it was.
 */
export function pasteLines(state: EditorState, slice: Slice, profile: FormatProfile, whole: boolean, back = false): Transaction {
  const { tr } = state;
  const lines = linesOf(slice.content);
  if (!lines.length || lines.some((node) => node.type.name !== LINE)) return tr.replaceSelection(slice);
  const { $to, empty } = tr.selection;
  if (!empty) tr.deleteSelection();
  if (!tr.selection.$from.depth) tr.setSelection(Selection.atStart(tr.doc));
  const { $from: $at } = tr.selection;
  const target = $at.parent;
  const [first, last] = [lines[0]!, lines[lines.length - 1]!];
  // Only lines from a script know what they are; other text becomes what the line at the caret is.
  const known = first.attrs.id !== null;
  const line = $at.before(1);
  const here = elementOf(target);
  /** What the text behind the caret is a part of. */
  const behindIs = back ? elementOf(last) : empty || !$to.depth ? here : elementOf($to.parent);

  if (lines.length === 1) {
    if (known && whole && !target.content.size) {
      tr.replaceWith(line, $at.after(1), first);
      return tr.setSelection(TextSelection.create(tr.doc, line + first.nodeSize - 1));
    }
    const content = contentFor(here, first, profile);
    return tr.replaceWith($at.pos, $at.pos, content).setSelection(TextSelection.create(tr.doc, $at.pos + content.size));
  }

  // Copied up to the beginning of the next line: the last piece is only a line break.
  const ends = !last.content.size;
  if ($at.parentOffset === 0 && (known || target.content.size)) {
    if (!target.content.size && !ends) {
      tr.replaceWith(line, $at.after(1), lines);
      return tr.setSelection(TextSelection.create(tr.doc, line + sizeOf(lines) - 1));
    }
    const above = lines.slice(0, -1);
    const start = line + sizeOf(above) + 1;
    const content = contentFor(here, last, profile);
    tr.insert(line, above);
    if (content.size) tr.insert(start, content);
    else if (!target.content.size && behindIs !== here) tr.setNodeAttribute(start - 1, 'element', behindIs);
    return tr.setSelection(TextSelection.create(tr.doc, start + content.size));
  }

  // In the middle or at the end of a line: its rest goes behind the last pasted piece.
  const rest = target.content.cut($at.parentOffset);
  const content = contentFor(here, first, profile);
  const element = known && !ends ? elementOf(last) : behindIs;
  if (rest.size) tr.split($at.pos, 1, [{ type: target.type, attrs: { ...target.attrs, element } }]);
  const behind = $at.pos + content.size + 1;
  tr.insert($at.pos, content);
  if (rest.size) {
    const between = lines.slice(1, -1);
    if (between.length) tr.insert(behind, between);
    const start = behind + sizeOf(between) + 1;
    const end = contentFor(element, last, profile);
    if (end.size) tr.insert(start, end);
    return tr.setSelection(TextSelection.create(tr.doc, start + end.size));
  }
  const below = ends ? [...lines.slice(1, -1), target.type.create({ element })] : lines.slice(1);
  tr.insert(behind, below);
  return tr.setSelection(TextSelection.create(tr.doc, behind + sizeOf(below) - 1));
}

const sizeOf = (lines: readonly PmNode[]) => lines.reduce((sum, line) => sum + line.nodeSize, 0);

const isWhole = (slice: Slice, { $from, $to }: Selection) => slice.content.childCount === 1 && $from.parentOffset === 0 && $to.parentOffset === $to.parent.content.size;

const isWholeLine = (html: string | undefined) => /<p[^>]* data-whole="true"/.test(html ?? '');

type Page = Pick<EditorView, 'state' | 'dispatch'>;

/** The lines that were cut last, by their ids, and where that was. */
interface LastCut {
  lines: string;
  pos: number;
}

const cutKey = new PluginKey<LastCut | null>('cut');
const idsOf = (slice: Slice) => JSON.stringify(linesOf(slice.content).map((line) => line.attrs.id as unknown));

/** Paste lines where the caret is. `select`: they are selected afterwards. */
function putIn(page: Page, slice: Slice, profile: FormatProfile, whole: boolean, select: boolean): void {
  const { from, empty } = page.state.selection;
  const cut = cutKey.getState(page.state);
  const tr = pasteLines(page.state, slice, profile, whole, empty && cut?.pos === from && cut.lines === idsOf(slice));
  if (select) tr.setSelection(TextSelection.create(tr.doc, from, tr.selection.head));
  page.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
}

/**
 * Move what is selected somewhere else, the way that cutting and pasting does it. Dragging takes a
 * while, and colleagues write in the meantime, so it is what is selected now.
 */
export function moveSelected(page: Page, to: number, profile: FormatProfile): void {
  const { selection } = page.state;
  if (selection.empty || (to >= selection.from && to <= selection.to)) return;
  const slice = selection.content();
  const whole = isWhole(slice, selection);
  const tr = page.state.tr.deleteSelection();
  page.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(to)))).setMeta('uiEvent', 'cut').setMeta(cutKey, null));
  putIn(page, slice, profile, whole, true);
}

/** `step`: called around cutting and pasting, so that each is one step for Undo. */
export function clipboardPlugin(profile: FormatProfile, step: () => void): Plugin {
  let serializer: DOMSerializer | null = null;
  let whole = false;
  return new Plugin<LastCut | null>({
    key: cutKey,
    state: {
      init: () => null,
      apply(tr, cut, { selection }) {
        if (tr.getMeta(cutKey) === null || tr.getMeta('paste')) return null;
        if (tr.getMeta('uiEvent') === 'cut') return { lines: idsOf(selection.content()), pos: tr.selection.from };
        return cut && tr.docChanged ? { ...cut, pos: tr.mapping.map(cut.pos) } : cut;
      },
    },
    props: {
      transformCopied(slice, { state: { selection } }) {
        whole = isWhole(slice, selection);
        return slice;
      },
      clipboardTextSerializer: (slice) => plainText(slice, profile),
      // ProseMirror only calls `serializeFragment` of this.
      clipboardSerializer: {
        serializeFragment(fragment: Fragment, options?: { document?: Document }) {
          const lines = linesOf(fragment);
          if (lines[0]) serializer ??= DOMSerializer.fromSchema(lines[0].type.schema);
          const dom = serializer ? serializer.serializeFragment(fragment, options) : document.createDocumentFragment();
          lines.forEach((line, i) => {
            const el = dom.childNodes[i];
            if (line.type.name === LINE && el instanceof HTMLElement) showCapitals(line, el, profile);
          });
          if (whole && dom.firstChild instanceof HTMLElement) dom.firstChild.dataset.whole = 'true';
          return dom;
        },
      } as unknown as DOMSerializer,
      handleDOMEvents: {
        cut: () => (step(), false),
      },
      handlePaste(view, event, slice) {
        if (!slice.content.size) return false;
        step();
        putIn(view, slice, profile, isWholeLine(event.clipboardData?.getData('text/html')), false);
        step();
        return true;
      },
      handleDrop(view, event, slice, moved) {
        const place = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (!place || !slice.content.size) return false;
        step();
        view.focus();
        if (moved) moveSelected(view, place.pos, profile);
        else {
          view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(place.pos))));
          putIn(view, slice, profile, isWholeLine(event.dataTransfer?.getData('text/html')), true);
        }
        step();
        return true;
      },
    },
  });
}
