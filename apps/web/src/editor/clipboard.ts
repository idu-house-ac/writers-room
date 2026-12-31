// What goes to the clipboard is the text as the page shows it, so that capitals and blank lines
// arrive in e-mails and other programs too. The text as it was typed travels along, for pasting it
// into a script again (see `typedContent` in elements.ts).
import { DOMSerializer, Fragment, Slice, type Node as PmNode, type ResolvedPos } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { pastedText, shownText, type ElementType, type FileLine, type FormatProfile, type PastedText } from '@writers-room/shared';
import { docBlocks, lineId, LISTS } from './blocks';
import { withShownCapitals } from './capitals';
import { LINE, elementOf } from './elements';
import { paginationKey } from './pagination';
import { bindingOf, wasAtEnd } from './sync/binding';
import { changedWindow, nodeRuns, textNodes } from './sync/lines';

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
 * `whole`: the copied piece is made of lines from their beginning to their end. Several of them, or one with
 * its line break, stay lines of their own: in place of an empty line, above a line with the caret in front of it, and
 * below one with the caret at its end, also when a colleague has written on there since. `back`: it goes back to where
 * it was cut, and then everything has to be as it was.
 */
export function pasteLines(state: EditorState, slice: Slice, profile: FormatProfile, whole: boolean, back: LastCut | null = null): Transaction {
  const { tr } = state;
  const lines = linesOf(slice.content);
  if (!lines.length || lines.some((node) => node.type.name !== LINE)) return tr.replaceSelection(slice);
  const { $to, empty } = tr.selection;
  const atEnd = empty && wasAtEnd(state);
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
  if (known && whole && (!back || back.gap !== null)) {
    const all = ends ? lines.slice(0, -1) : lines;
    const { size } = target.content;
    // The caret goes behind the line break that was copied, too.
    const behind = ends && size > 0 && $at.parentOffset === 0;
    const place = back?.gap ?? (size && (atEnd || $at.parentOffset === size) ? $at.after(1) : $at.parentOffset === 0 ? line : null);
    if (place !== null) {
      if (size || back) tr.insert(place, all);
      else tr.replaceWith(line, $at.after(1), all);
      return tr.setSelection(TextSelection.create(tr.doc, place + sizeOf(all) + (behind ? 1 : -1)));
    }
  }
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

/**
 * Put a script from another program in place of what is selected. Its lines stay lines of their own wherever the caret is, so
 * that no heading ends up in a line of action: in the middle of a line they go between its two halves, and both of those stay
 * what they are. `select`: they are selected afterwards.
 */
export function pasteScript(state: EditorState, script: readonly FileLine[], select = false): Transaction {
  const { tr, schema } = state;
  const lines = script.map(({ element, runs }) => schema.nodes[LINE]!.create({ element }, textNodes(schema, runs)));
  const { $to, empty } = tr.selection;
  const atEnd = empty && wasAtEnd(state);
  if (!empty) tr.deleteSelection();
  if (!tr.selection.$from.depth) tr.setSelection(Selection.atStart(tr.doc));
  const { $from: $at } = tr.selection;
  const { size } = $at.parent.content;
  /** What the text behind the caret is a part of. */
  const element = elementOf(empty || !$to.depth ? $at.parent : $to.parent);
  let place = $at.before(1);
  if (!size) tr.replaceWith(place, $at.after(1), lines);
  else {
    if (atEnd || $at.parentOffset === size) place = $at.after(1);
    else if ($at.parentOffset) {
      tr.split($at.pos, 1, [{ type: $at.parent.type, attrs: { ...$at.parent.attrs, element } }]);
      place = $at.pos + 1;
    } else if (element !== elementOf($at.parent)) tr.setNodeAttribute(place, 'element', element);
    tr.insert(place, lines);
  }
  const end = place + sizeOf(lines) - 1;
  return tr.setSelection(TextSelection.create(tr.doc, select ? place + 1 : end, end));
}

const sizeOf = (lines: readonly PmNode[]) => lines.reduce((sum, line) => sum + line.nodeSize, 0);

/** Whether these are lines from their beginning to their end, or up to the beginning of the next one. */
export const isWhole = (slice: Slice, { $from, $to }: Selection) => $from.parentOffset === 0 && ($to.parentOffset === $to.parent.content.size || (slice.content.childCount > 1 && $to.parentOffset === 0));

/** Whether an empty line would stay behind when these are cut, although several lines were selected from beginning to end. */
const leavesLine = ({ $from, $to }: Selection) => $from.index(0) !== $to.index(0) && $from.parentOffset === 0 && $to.parentOffset > 0 && $to.parentOffset === $to.parent.content.size;

/** Take out the empty line that is left where the caret is. Says where the lines stood. An empty script has one line, for an action. */
function closeGap(tr: Transaction): number | null {
  const { $from } = tr.selection;
  const gap = $from.before(1);
  if (tr.doc.childCount === 1) {
    if (elementOf($from.parent) !== 'action') tr.setNodeAttribute(gap, 'element', 'action');
    return null;
  }
  tr.delete(gap, $from.after(1));
  tr.setSelection(Selection.near(tr.doc.resolve(gap), gap < tr.doc.content.size ? 1 : -1));
  return gap;
}

/** Stays when the editor reads HTML, and is a line break again afterwards (see `plainCharacters` in packages/shared). */
const LINE_BREAK = '\u2028';

const isMarkedWhole = (html: string | undefined) => /<p[^>]* data-whole="true"/.test(html ?? '');

type Page = Pick<EditorView, 'state' | 'dispatch'>;

/** The lines that were cut last, by their ids. */
interface LastCut {
  lines: string;
  /** Where the caret was afterwards. */
  pos: number;
  /** Where whole lines stood, between two others. */
  gap: number | null;
  /** An empty line is still there where they were. */
  leaves: boolean;
  /** It was the whole script. Then there is no place between two lines to go back to, and anything can be written there first. */
  all?: boolean;
}

const cutKey = new PluginKey<LastCut | null>('cut');
const idsOf = (slice: Slice) => JSON.stringify(linesOf(slice.content).map((line) => line.attrs.id as unknown));

/** Whether the caret is still right in front of the place between two lines, or right behind it. */
const isBeside = ($caret: ResolvedPos, gap: number) => $caret.depth === 1 && (($caret.parentOffset === 0 && $caret.before(1) === gap) || ($caret.parentOffset === $caret.parent.content.size && $caret.after(1) === gap));

/** Paste lines where the caret is. `select`: they are selected afterwards. */
export function putIn(page: Page, slice: Slice, profile: FormatProfile, whole: boolean, select: boolean): void {
  const { from, empty, $from } = page.state.selection;
  const cut = cutKey.getState(page.state);
  const isBack = empty && cut?.pos === from && cut.lines === idsOf(slice) && (cut.all ? page.state.doc.content.size === 2 : cut.gap === null || isBeside($from, cut.gap));
  const tr = pasteLines(page.state, slice, profile, whole, isBack ? cut : null);
  if (select) {
    // Whole lines have gone below the one with the caret at its end.
    const isBelow = $from.parentOffset > 0 && tr.doc.resolve(from).parentOffset === tr.doc.resolve(from).parent.content.size;
    tr.setSelection(TextSelection.create(tr.doc, isBelow ? from + 2 : from, tr.selection.head));
  }
  page.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
}

/** Something that has been pasted from another program, and looks like a script. */
export interface Pasted {
  /** Whether it is one now. Otherwise its lines are plain ones, because it was not sure. */
  isScript: boolean;
  /** What it is as a script. */
  script: readonly FileLine[];
  /** The headers and the numbers of pages that are not in it. */
  headers: readonly string[];
  numbers: readonly string[];
  /** The lines that it is in now, by their ids. */
  ids: readonly (string | null)[];
  /** Puts the same text in where the caret is, in the other way. */
  other: () => void;
}

/** What comes from other editors has no ids. */
const isFromHere = (slice: Slice) => linesOf(slice.content).some((line) => line.type.name === LINE && lineId(line) !== null);

/** The text of another program, as its look was understood (`slice`) and as it came. */
function textFrom(slice: Slice, data: DataTransfer | null): PastedText {
  const shown: PmNode[][] = [];
  // A piece of a paragraph can come without it.
  let loose: PmNode[] | null = null;
  slice.content.forEach((node) => {
    if (!node.isInline) return void ((loose = null), shown.push([node]));
    if (!loose) shown.push((loose = []));
    loose.push(node);
  });
  const lines = shown.map((nodes) => nodeRuns(nodes[0]!.isInline ? Fragment.from(nodes) : nodes[0]!.content));
  return pastedText(lines, data?.getData('text/plain') || lines.map((runs) => runs.map((run) => run.text).join('')).join('\n'), Boolean(data?.getData('text/html')));
}

/** Paste text from another program where the caret is. Says what has come of it if it looks like a script. `plain`: somebody has asked for the bare lines. */
export function putInText(page: Page, text: PastedText, profile: FormatProfile, plain: boolean, select: boolean): Pasted | null {
  const { doc, schema } = page.state;
  const names = LISTS.characters.names(docBlocks(doc).blocks).map(({ name }) => name);
  const isLong = text.lines.filter((runs) => runs.length).length > 1;
  const found = isLong && !plain ? text.read(names) : null;
  const asLines = () => {
    const lines = text.lines.map((runs) => schema.nodes[LINE]!.create(null, textNodes(schema, runs)));
    if (lines.length) putIn(page, new Slice(Fragment.from(lines), 1, 1), profile, false, select);
  };
  const asScript = (script: readonly FileLine[]) => page.dispatch(pasteScript(page.state, script, select).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
  const isScript = found?.isScript ?? false;
  if (isScript) asScript(found!.lines);
  else asLines();
  if (!found || !(isScript || found.hasHeading)) return null;
  const { lines: script, headers, numbers } = isScript ? found : text.read(names, true);
  if (!isScript && !script.some(({ element }) => element === 'sceneHeading')) return null;
  return { isScript, script, headers, numbers, ids: changedWindow(doc, page.state.doc).after.map(({ id }) => id), other: isScript ? asLines : () => asScript(script) };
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
  const leaves = leavesLine(selection);
  const tr = page.state.tr.deleteSelection();
  if (leaves) closeGap(tr);
  page.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(to)))).setMeta('uiEvent', 'cut').setMeta(cutKey, null));
  putIn(page, slice, profile, whole, true);
}

/** `step`: called around cutting and pasting, so that each is one step for Undo. `onPasted`: told about what comes from another program and looks like a script. */
export function clipboardPlugin(profile: FormatProfile, step: () => void, onPasted?: (pasted: Pasted) => void): Plugin {
  let serializer: DOMSerializer | null = null;
  let whole = false;
  /** Ctrl+Shift+V: only the bare words are wanted. */
  let plain = false;
  /** Text that is dropped here is selected afterwards. */
  const put = (view: EditorView, slice: Slice, data: DataTransfer | null, select: boolean) => {
    if (isFromHere(slice)) return putIn(view, slice, profile, isMarkedWhole(data?.getData('text/html')), select);
    const pasted = putInText(view, textFrom(slice, data), profile, plain, select);
    if (pasted) onPasted?.(pasted);
  };
  return new Plugin<LastCut | null>({
    key: cutKey,
    state: {
      init: () => null,
      apply(tr, cut, { selection }) {
        const next = tr.getMeta(cutKey) as LastCut | null | undefined;
        if (next !== undefined) return next;
        if (tr.getMeta('paste')) return null;
        if (tr.getMeta('uiEvent') === 'cut') return { lines: idsOf(selection.content()), pos: tr.selection.from, gap: null, leaves: leavesLine(selection) };
        return cut && tr.docChanged ? { ...cut, pos: tr.mapping.map(cut.pos), gap: cut.gap === null ? null : tr.mapping.map(cut.gap) } : cut;
      },
    },
    appendTransaction(_transactions, _before, state) {
      const cut = cutKey.getState(state);
      if (!cut?.leaves || state.selection.$from.parent.content.size) return null;
      const { tr } = state;
      const gap = closeGap(tr);
      return tr.setMeta(cutKey, { ...cut, gap, pos: tr.selection.from, leaves: false, all: gap === null });
    },
    props: {
      transformCopied(slice, { state }) {
        const { selection } = state;
        // Also when a colleague is writing on behind the last line. What is cut takes that along (see `toEnd` in binding.ts).
        whole = isWhole(slice, selection) || Boolean(bindingOf(state)?.isAllOf(state));
        return slice;
      },
      clipboardTextSerializer: (slice, { state }) => plainText(slice, paginationKey.getState(state)?.profile ?? profile),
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
      // One of these two comes before everything that is pasted or dropped.
      transformPastedText: (text, asked) => ((plain = asked), text),
      transformPastedHTML(html) {
        plain = false;
        if (html.includes(' data-element="')) return html;
        // The editor would put the words on both sides of a line break, and of the edge of a table cell, together.
        return withShownCapitals(
          html
            .replace(/<br class="?Apple-interchange-newline"?>/gi, '')
            .replace(/\s{0,99}<br\b[^>]*>\s{0,99}/gi, LINE_BREAK)
            .replace(/<\/t[dh]>(\s{0,99}<\/tr>)?/gi, (end, row) => (row ? LINE_BREAK : ' ') + end),
        );
      },
      handlePaste(view, event, slice) {
        if (!slice.content.size) return false;
        step();
        put(view, slice, event.clipboardData, false);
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
          put(view, slice, event.dataTransfer, true);
        }
        step();
        return true;
      },
    },
  });
}
