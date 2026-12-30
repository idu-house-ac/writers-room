// Pure ProseMirror commands for Enter, Tab and element switching. They take an EditorState and work
// without a DOM, so the transition table from BRIEF.md is unit-tested directly (see commands.test.ts).
import { Plugin, PluginKey, Selection, TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Node as PmNode, ResolvedPos } from '@tiptap/pm/model';
import { ELEMENT_TYPES, hasTime, SCENE_PREFIX, type ElementType, type FormatProfile } from '@writers-room/shared';
import { LINE, elementOf } from './elements';
import { collaborators } from './presence';
import { wasAtEnd } from './sync/binding';
import { FROM_SCRIPT, PLACED } from './sync/ids';

export interface BlockInfo {
  type: ElementType;
  node: PmNode;
  /** Position before the block node. */
  before: number;
  /** Position after the block node. */
  after: number;
  /** Cursor offset within the block's text. */
  offset: number;
  empty: boolean;
  atEnd: boolean;
}

function blockAt($pos: ResolvedPos): BlockInfo | null {
  const node = $pos.parent;
  if ($pos.depth !== 1 || node.type.name !== LINE) return null;
  return {
    type: elementOf(node),
    node,
    before: $pos.before(1),
    after: $pos.after(1),
    offset: $pos.parentOffset,
    empty: node.content.size === 0,
    atEnd: $pos.parentOffset === node.content.size,
  };
}

/** The line the cursor is in, or null when the selection spans lines. */
export function currentBlock(state: EditorState): BlockInfo | null {
  const { $from, $to } = state.selection;
  return $from.index(0) === $to.index(0) && $to.depth === 1 ? blockAt($from) : null;
}

/** The lines that are selected, by where they begin. Selecting up to the beginning of a line does not select that line. */
function selectedLines({ doc, selection: { $from, $to } }: EditorState): { node: PmNode; pos: number }[] {
  const lines: { node: PmNode; pos: number }[] = [];
  const first = $from.depth ? $from.index(0) : 0;
  let last = $to.depth ? $to.index(0) : doc.childCount - 1;
  if (last > first && $to.depth && $to.parentOffset === 0) last--;
  doc.forEach((node, pos, i) => {
    if (i >= first && i <= last && node.type.name === LINE) lines.push({ node, pos });
  });
  return lines;
}

/** What the line with the caret is, or all the selected lines when they are the same. */
export function selectedElement(state: EditorState): ElementType | null {
  const [first, ...others] = selectedLines(state).map(({ node }) => elementOf(node));
  return first && others.every((type) => type === first) ? first : null;
}

/** Where Enter on an EMPTY block takes it (converted in place). Action gets a fresh action line. */
export const EMPTY_ENTER_TARGET: Record<ElementType, ElementType> = {
  sceneHeading: 'action',
  action: 'action',
  character: 'action',
  parenthetical: 'dialogue',
  dialogue: 'action',
  transition: 'action',
  shot: 'action',
  centered: 'action',
};

/** What an empty line is that Enter puts in front of a line with text. Nobody wants a second scene heading or cue there. */
const LINE_ABOVE: Partial<Record<ElementType, ElementType>> = { sceneHeading: 'action', character: 'action', transition: 'action', shot: 'action', parenthetical: 'dialogue' };

/**
 * Lines that Enter makes a transition of, also in small letters. Not before the line is finished: "Cut to: the kitchen."
 * is a sentence. FADE IN: stays at the left, as it is printed.
 */
const TRANSITION = /^(?:(?:(?:smash|match|jump|hard|quick|time|flash|crash) )?cut(?: back)?|intercut|(?:slow |quick )?(?:dissolve|fade|wipe)|cross ?fade) to:$/i;
/** After these comes no new scene, but what is heard over black, or THE END. */
const ENDING = /^(?:fade out|(?:fade|(?:smash )?cut|smash) to black)\s?[.:]?$/i;

/** A dash after the place, with no time of day behind it. */
const LOOSE_DASH = /\s+[-–—]\s*$/;

/** End of the block, or just before the auto-closed ")" of a parenthetical. */
function atLogicalEnd({ type, node, offset, atEnd }: BlockInfo): boolean {
  return atEnd || (type === 'parenthetical' && node.textBetween(offset, node.content.size) === ')');
}

/** Whether these words stand in one pair of brackets, which "(softly) and (then)" do not. */
function isBracketed(text: string): boolean {
  if (!text.startsWith('(')) return false;
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') open++;
    else if (text[i] === ')' && --open === 0) return i === text.length - 1;
  }
  return false;
}

/**
 * Make another element of the line at `pos`. The line itself stays, so nobody else's place in it is lost. A parenthetical
 * has one pair of brackets, whatever it is made from, and takes them away again, unless they are the line's `own`.
 */
function convert(tr: Transaction, pos: number, to: ElementType, own = false): void {
  const node = tr.doc.nodeAt(pos)!;
  const from = elementOf(node);
  if (from === to) return;
  const text = node.textContent;
  const [start, end] = [pos + 1, pos + 1 + node.content.size];
  tr.setNodeAttribute(pos, 'element', to);
  if (to === 'parenthetical' && !isBracketed(text.trim())) {
    if (!text.endsWith(')') || text.includes('(')) tr.insertText(')', end);
    if (!text.startsWith('(') || text.includes(')')) tr.insertText('(', start);
  }
  if (from === 'parenthetical' && !own && isBracketed(text)) tr.delete(end - 1, end).delete(start, start + 1);
}

/** The same for what is selected, which is what is selected afterwards. `way`: see TabWay. */
function convertLines(tr: Transaction, lines: readonly { pos: number }[], to: ElementType, way?: TabWay | null): Transaction {
  const { selection } = tr;
  const steps = tr.steps.length;
  if (to === 'parenthetical') tr.setMeta(PLACED, true);
  // From the last to the first, so that the places of the others stay what they are.
  for (const { pos } of [...lines].reverse()) convert(tr, pos, to, way?.bracketed.has(tr.doc.nodeAt(pos)!.attrs.id as string));
  if (!(selection instanceof TextSelection)) return tr;
  const moved = tr.mapping.slice(steps);
  const { empty, from, to: until, anchor, head } = selection;
  if (empty) {
    const caret = tr.doc.resolve(moved.map(from, -1));
    return tr.setSelection(TextSelection.create(tr.doc, caret.pos + (caret.parent.textContent === '()' ? 1 - caret.parentOffset : 0)));
  }
  const [first, last] = [moved.map(from, -1), moved.map(until, 1)];
  return tr.setSelection(anchor < head ? TextSelection.create(tr.doc, first, last) : TextSelection.create(tr.doc, last, first));
}

/** A new line at `pos`, between two others. A parenthetical comes with its brackets, and the caret between them. */
function insertLine(tr: Transaction, pos: number, type: ElementType): Transaction {
  const { schema } = tr.doc.type;
  const inBrackets = type === 'parenthetical';
  tr.insert(pos, schema.nodes[LINE]!.create({ element: type }, inBrackets ? schema.text('()') : null));
  return tr.setSelection(TextSelection.create(tr.doc, pos + (inBrackets ? 2 : 1)));
}

/** Change the current line, or all selected ones, to another element. */
export function setElement(type: ElementType): Command {
  return (state, dispatch) => {
    const lines = selectedLines(state);
    const way = { seen: [type], at: 0, bracketed: bracketedIn(state, lines) };
    dispatch?.(convertLines(state.tr, lines, type, way).setMeta(tabWayKey, way).scrollIntoView());
    return true;
  };
}

/** Which of these lines have brackets that were typed: they had them before they became a parenthetical just now, or have them now. */
function bracketedIn(state: EditorState, lines: readonly { node: PmNode }[]): ReadonlySet<string> {
  const known = tabWayKey.getState(state)?.bracketed;
  const isOwn = ({ node }: { node: PmNode }) => (elementOf(node) === 'parenthetical' ? known?.has(node.attrs.id as string) : isBracketed(node.textContent));
  return new Set(lines.filter(isOwn).map(({ node }) => node.attrs.id as string));
}

/** What is selected goes first, as in every other editor. */
function withoutSelected({ tr }: EditorState): { tr: Transaction; block: BlockInfo | null } {
  if (!tr.selection.empty) tr.deleteSelection();
  if (!tr.selection.$from.depth) tr.setSelection(Selection.atStart(tr.doc));
  return { tr, block: blockAt(tr.selection.$from) };
}

/** Where somebody is writing. */
interface Writing {
  /** The line with the caret. */
  line: string | null;
  /**
   * The lines that this person has begun since they last put the caret anywhere, and the names, headings and parentheticals
   * from before that nothing was written behind yet. What stands below them has nothing to do with them: it was there
   * before. A line that is only emptied while it is corrected is not one of these.
   */
  begun: ReadonlySet<string | null>;
  /** They have changed the words of the line since the caret came into it. */
  isChanged: boolean;
}

const writingKey = new PluginKey<Writing>('writing');

/** Behind these, Enter goes on in what stands below already. */
const GOES_ON_BELOW: readonly ElementType[] = ['sceneHeading', 'character', 'parenthetical'];

/** The line below the one with the caret. */
export const idBelow = ({ doc, selection: { $to } }: EditorState) => ($to.depth ? ((doc.nodeAt($to.after(1))?.attrs.id ?? null) as string | null) : null);

/** What somebody adds to a speech belongs to it. */
const isSpeech = (line: PmNode) => elementOf(line) === 'dialogue' || elementOf(line) === 'parenthetical';

/** Knows whether a line is being written for the first time, or corrected. */
export function writingPlugin(): Plugin<Writing> {
  const lineOf = ({ selection: { $head } }: EditorState) => ($head.depth ? $head.parent : null);
  const arrive = (state: EditorState, was?: Writing): Writing => {
    const line = lineOf(state);
    const id = (line?.attrs.id ?? null) as string | null;
    const begun = new Set(line && !line.content.size ? [id] : []);
    if (was?.begun.size)
      state.doc.forEach((each, _pos, i) => {
        const [one, next] = [each.attrs.id as string | null, state.doc.maybeChild(i + 1)?.attrs.id as string | null];
        if (one && GOES_ON_BELOW.includes(elementOf(each)) && was.begun.has(one) && !was.begun.has(next)) begun.add(one);
      });
    return { line: id, begun, isChanged: false };
  };
  return new Plugin<Writing>({
    key: writingKey,
    state: {
      init: (_config, state) => arrive(state),
      apply(tr, was, old, state) {
        if (!tr.docChanged && !tr.selectionSet) return was;
        const line = lineOf(state);
        const id = (line?.attrs.id ?? null) as string | null;
        const isSame = id === was.line;
        // Undo goes back to lines that were begun just now, and a colleague only moves the caret to another line when this one goes.
        if (tr.getMeta(FROM_SCRIPT)) return isSame ? was : { ...was, line: id, isChanged: false };
        if (!tr.docChanged) return isSame ? was : arrive(state, was);
        // A new line gets its id in a second step.
        if (was.line === null && !isSame) return { ...was, line: id, begun: new Set([...was.begun].map((each) => each ?? id)) };
        const before = lineOf(old);
        const isAnother = !isSame || (line && before && elementOf(line) !== elementOf(before));
        // An older line that is made a heading begins a new scene, whether "int." is typed over it or its element is changed first.
        const isTypedOver = isSame && line && elementOf(line) === 'sceneHeading';
        // A parenthetical that is put in front of a speech belongs to it, however new the two are.
        const isInFront = !isSame && was.line !== null && idBelow(state) === was.line;
        const isBegun = line && isAnother && (isSpeech(line) ? was.begun.has(was.line) && !isInFront : !line.content.size || isTypedOver);
        // Every new line has no id at first, so what is known about the last one says nothing about this one.
        const others = isSame ? was.begun : new Set([...was.begun].filter((each) => each !== null));
        return { line: id, begun: isBegun ? new Set([...others, id]) : others, isChanged: isSame && (was.isChanged || line?.textContent !== before?.textContent) };
      },
    },
  });
}

/** Whether the line with the caret was there before, together with what stands below it. */
const isOlder = (state: EditorState): boolean => {
  const writing = writingKey.getState(state);
  return !writing?.begun.has(writing.line);
};

/**
 * Enter after a suggestion. When an older cue or heading is corrected, what follows stands below it already, and one goes on there.
 */
export function enterAfterSuggestion(profile: FormatProfile): Command {
  return (state, dispatch, view) => {
    const block = currentBlock(state);
    const below = block?.atEnd && isOlder(state) ? state.doc.nodeAt(block.after) : null;
    const isNext = below && (elementOf(below) === profile.elements[block!.type].enterTo || (block!.type === 'character' && isSpeech(below)));
    if (!isNext) return enterCommand(profile)(state, dispatch, view);
    // Behind the words of a parenthetical, so that the next Enter goes on to the speech.
    const words = elementOf(below) === 'parenthetical' ? below.textContent.replace(/\)$/, '').length : 0;
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, block!.after + 1 + words)).scrollIntoView());
    return true;
  };
}

/** Whether Enter ends the correction of an older name. Then it is the same whether the new one was picked or typed in full. */
export function hasCorrectedName(state: EditorState): boolean {
  const block = state.selection.empty ? currentBlock(state) : null;
  return block?.type === 'character' && !block.empty && Boolean(writingKey.getState(state)?.isChanged) && isOlder(state);
}

/** Whether Enter would split a parenthetical here. */
export function isInBrackets(state: EditorState): boolean {
  const block = state.selection.empty ? currentBlock(state) : null;
  return block?.type === 'parenthetical' && !isBlank(block) && !atLogicalEnd(block) && !wasAtEnd(state);
}

/** The speech right below a parenthetical, where one goes on after it. */
function speechBelow(state: EditorState, tr: Transaction, { type, after }: BlockInfo): number | null {
  const next = type === 'parenthetical' && isOlder(state) ? tr.doc.nodeAt(after) : null;
  return next && elementOf(next) === 'dialogue' ? after + 1 : null;
}

/** A parenthetical has both its brackets when Enter or Tab leaves it, whatever became of them while it was changed. */
function closeBrackets(tr: Transaction, block: BlockInfo): BlockInfo {
  const { type, node, before } = block;
  const text = node.textContent;
  const words = text.trim();
  const count = (bracket: string) => words.split(bracket).length - 1;
  const more = count('(') - count(')');
  // "(beat) again" is left as it was typed.
  if (type !== 'parenthetical' || !words || (words.startsWith('(') && (more === 0 || words.endsWith(')')))) return block;
  const start = before + 1 + text.indexOf(words);
  if (more >= 0) tr.insertText(')', start + words.length);
  if (more <= 0) tr.insertText('(', start);
  tr.setMeta(PLACED, true);
  const closed = tr.doc.nodeAt(before)!;
  return { ...block, node: closed, after: before + closed.nodeSize };
}

/**
 * Enter:
 *  - empty block: convert it in place (EMPTY_ENTER_TARGET), or add a new action line after an action
 *  - cursor at the end, or where that was before a colleague wrote on: new block of the element's `enterTo` type
 *  - cursor in front of the text: an empty line above; the line with the text stays what it is
 *  - cursor inside: split; the second half keeps the element type. Behind the beginning of a scene heading or a transition
 *    it is an action, as it was before somebody wrote that in front of it.
 */
export function enterCommand(profile: FormatProfile): Command {
  return (state, dispatch) => {
    const { tr, block } = withoutSelected(state);
    if (!block) return false;
    const below = speechBelow(state, tr, block);
    if (isBlank(block)) {
      const target = EMPTY_ENTER_TARGET[block.type];
      if (below !== null) tr.setSelection(TextSelection.create(tr.doc, below)).delete(block.before, block.after);
      else if (target !== block.type) convertLines(tr, [{ pos: block.before }], target);
      else insertLine(tr, block.after, target);
    } else if (atLogicalEnd(block) || wasAtEnd(state)) {
      const closed = closeBrackets(tr, block);
      if (below !== null) tr.setSelection(TextSelection.create(tr.doc, closed.after + 1));
      else moveOn(state, tr, closed, profile.elements[block.type].enterTo);
    } else if (block.offset === 0 || (block.type === 'parenthetical' && block.node.textBetween(0, block.offset) === '(')) {
      // The line with the text goes on being the same one (see sync/ids.ts), also with the caret right behind its bracket.
      tr.split(block.before + 1).setNodeAttribute(block.before, 'element', LINE_ABOVE[block.type] ?? block.type);
    } else {
      tr.split(tr.selection.from);
      const { $from } = tr.selection;
      if (block.type === 'parenthetical') {
        const above = blockAt(tr.doc.resolve(block.before + 1))!;
        // What stands behind "(beat)" is the speech. Otherwise each half has its own brackets.
        if (isBracketed(above.node.textContent.trim())) tr.setNodeAttribute($from.before(1), 'element', 'dialogue');
        else {
          closeBrackets(tr, blockAt($from)!);
          closeBrackets(tr, above);
        }
      }
      if (block.type === 'sceneHeading' || block.type === 'transition') tr.setNodeAttribute($from.before(1), 'element', SCENE_PREFIX.test($from.parent.textContent) ? 'sceneHeading' : 'action');
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Go on in a new line below a finished one. */
function moveOn(state: EditorState, tr: Transaction, block: BlockInfo, next: ElementType): void {
  const { type, before } = block;
  let { after } = block;
  // A colleague may be about to write the time of day.
  const isAlone = !collaborators(state).some(({ pos }) => pos !== null && pos > before && pos < after);
  const dash = type === 'sceneHeading' && block.atEnd && isAlone ? LOOSE_DASH.exec(block.node.textContent) : null;
  if (dash) {
    tr.delete(after - 1 - dash[0].length, after - 1);
    after -= dash[0].length;
  }
  insertLine(tr, after, type === 'transition' && ENDING.test(block.node.textContent) ? 'action' : next);
}

/** The line with the caret at its end, when it is an action that reads like a transition. */
export function readsLikeTransition(state: EditorState): string | null {
  const block = state.selection.empty ? currentBlock(state) : null;
  const text = block?.node.textContent ?? '';
  return block?.type === 'action' && block.atEnd && (TRANSITION.test(text) || ENDING.test(text)) ? (block.node.attrs.id as string | null) : null;
}

/** After Enter behind such a line: make a transition of it, and what follows a transition of the new line. */
export function transitionAbove(id: string): Command {
  return (state, dispatch) => {
    const block = currentBlock(state);
    const above = block && state.doc.resolve(block.before).nodeBefore;
    if (!block?.empty || above?.attrs.id !== id) return false;
    const tr = state.tr.setNodeAttribute(block.before - above.nodeSize, 'element', 'transition');
    if (!ENDING.test(above.textContent)) tr.setNodeAttribute(block.before, 'element', 'sceneHeading');
    dispatch?.(tr);
    return true;
  };
}

/**
 * Shift+Enter: another line of the same element. In a speech there is no space between the two, so this is how verses and
 * lists are written. In the middle of a line it is the same as Enter.
 */
export function sameElementCommand(profile: FormatProfile): Command {
  return (state, dispatch, view) => {
    const { tr, block } = withoutSelected(state);
    if (!block) return false;
    if (!block.empty && !atLogicalEnd(block) && !wasAtEnd(state)) return enterCommand(profile)(state, dispatch, view);
    dispatch?.(insertLine(tr, closeBrackets(tr, block).after, block.type).scrollIntoView());
    return true;
  };
}

/** A block counts as empty when it has no text, or is a parenthetical holding only its brackets. */
export function isBlank(info: BlockInfo): boolean {
  return info.empty || (info.type === 'parenthetical' && info.node.textContent === '()');
}

/** The element beside this one in the Mod+1..8 order (wrapping). */
export function cycleElement(type: ElementType, step: 1 | -1): ElementType {
  const i = ELEMENT_TYPES.indexOf(type);
  return ELEMENT_TYPES[(i + step + ELEMENT_TYPES.length) % ELEMENT_TYPES.length]!;
}

/** What a line has been while Tab was pressed again and again, and what it is now. */
interface TabWay {
  seen: readonly ElementType[];
  at: number;
  /** Lines whose brackets were typed. Going there and back leaves them as they were. */
  bracketed: ReadonlySet<string>;
}

export const tabWayKey = new PluginKey<TabWay | null>('tab-way');

/** Remembers where Tab has been with a line until something else happens. */
export function tabWayPlugin(): Plugin<TabWay | null> {
  return new Plugin<TabWay | null>({
    key: tabWayKey,
    state: {
      init: () => null,
      apply(tr, way) {
        const next = tr.getMeta(tabWayKey) as TabWay | undefined;
        if (next) return next;
        return (tr.docChanged || tr.selectionSet) && !tr.getMeta(FROM_SCRIPT) ? null : way;
      },
    },
  });
}

/** Tab goes where it is most often wanted first, and then through all the others, so that every element can be reached. Shift+Tab goes back. */
function onward(state: EditorState, type: ElementType, step: 1 | -1, first: ElementType): Pick<TabWay, 'seen' | 'at'> {
  const way = tabWayKey.getState(state);
  const { seen, at } = way?.seen[way.at] === type ? way : { seen: [type], at: 0 };
  const to = at + step;
  if (seen[to]) return { seen, at: to };
  if (seen.length === ELEMENT_TYPES.length) return { seen, at: step > 0 ? 0 : seen.length - 1 };
  let next = step > 0 && seen.length === 1 ? first : cycleElement(type, step);
  while (seen.includes(next)) next = cycleElement(next, step);
  return step > 0 ? { seen: [...seen, next], at: to } : { seen: [next, ...seen], at: 0 };
}

/** What is still missing of a scene heading that ends at the caret, or null when Tab goes on to the next line. */
function restOfHeading(text: string): string | null {
  const prefix = SCENE_PREFIX.exec(text);
  if (!prefix) return null;
  const place = text.slice(prefix[0].length);
  if (!place) return /\s$/.test(text) ? null : /\.$|i\/e$/i.test(text) ? ' ' : '. ';
  return hasTime(text) || LOOSE_DASH.test(place) ? null : place.endsWith(' ') ? '- ' : ' - ';
}

/**
 * Tab, and with `step` -1 Shift+Tab:
 *  - an empty line, a line with the cursor in front of it, or selected lines of the same kind: the next element (see `onward`)
 *  - cursor at the end of a scene heading that lacks something: the dash in front of the time of day
 *  - cursor elsewhere in a filled line: new block after it of the element's `tabTo` type; a filled character cue gets a
 *    parenthetical. Shift+Tab does nothing there.
 * `onMixed`: told when the selected lines are different elements, and nothing is changed.
 */
export function tabCommand(profile: FormatProfile, step: 1 | -1 = 1, onMixed?: () => void): Command {
  return (state, dispatch) => {
    const { selection } = state;
    const lines = selectedLines(state);
    const type = selectedElement(state);
    if (!type) {
      if (dispatch) onMixed?.();
      return true;
    }
    const { tr } = state;
    const block = currentBlock(state);
    const text = block?.node.textContent ?? '';
    if (!block || isBlank(block) || (block.offset === 0 && (selection.empty ? !wasAtEnd(state) : selection.$to.parentOffset === text.length))) {
      const way = { ...onward(state, type, step, profile.elements[type].tabTo), bracketed: bracketedIn(state, lines) };
      convertLines(tr, lines, way.seen[way.at]!, way).setMeta(tabWayKey, way);
    } else {
      if (step < 0) return true;
      const more = type === 'sceneHeading' && block.atEnd && selection.empty ? restOfHeading(text) : null;
      if (more) tr.insertText(more);
      else moveOn(state, tr, closeBrackets(tr, block), block.type === 'character' ? 'parenthetical' : profile.elements[block.type].tabTo);
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Typing ")" just before an existing ")" skips over it, and "(" right after the one that is there already does nothing: a parenthetical comes with both. */
export function typedBracket(state: EditorState, text: string): Transaction | null {
  const block = currentBlock(state);
  if (!block || block.type !== 'parenthetical' || !state.selection.empty) return null;
  const { $from } = state.selection;
  if (text === '(') return block.node.textContent === '()' && block.offset === 1 ? state.tr : null;
  if (text !== ')' || !$from.nodeAfter?.text?.startsWith(')')) return null;
  return state.tr.setSelection(TextSelection.create(state.doc, $from.pos + 1));
}

/** Backspace between the brackets of a new parenthetical makes an empty speech of it, which the next one takes away. */
export function backspaceInBrackets(): Command {
  return (state, dispatch) => {
    const block = currentBlock(state);
    if (!block || !state.selection.empty || block.empty || !isBlank(block) || block.offset !== 1) return false;
    dispatch?.(convertLines(state.tr, [{ pos: block.before }], 'dialogue').scrollIntoView());
    return true;
  };
}

/** Backspace at the very top of the script: an empty line there becomes an action line. */
export function backspaceAtTop(): Command {
  return (state, dispatch) => {
    const block = currentBlock(state);
    if (!block || !state.selection.empty || state.selection.from !== 1) return false;
    if (block.empty && block.type !== 'action') dispatch?.(convertLines(state.tr, [{ pos: block.before }], 'action'));
    return true;
  };
}
