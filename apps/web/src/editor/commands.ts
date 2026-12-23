// Pure ProseMirror commands for Enter, Tab and element switching. They take an EditorState and work
// without a DOM, so the transition table from BRIEF.md is unit-tested directly (see commands.test.ts).
import { Selection, TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Node as PmNode, ResolvedPos } from '@tiptap/pm/model';
import { ELEMENT_TYPES, type ElementType, type FormatProfile } from '@writers-room/shared';
import { LINE, elementOf } from './elements';
import { wasAtEnd } from './sync/binding';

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

/** End of the block, or just before the auto-closed ")" of a parenthetical. */
function atLogicalEnd({ type, node, offset, atEnd }: BlockInfo): boolean {
  return atEnd || (type === 'parenthetical' && node.textBetween(offset, node.content.size) === ')');
}

/** The line itself stays: only its element changes, so nobody else's place in it is lost. */
function convertInPlace(tr: Transaction, block: BlockInfo, type: ElementType): Transaction {
  return tr.setNodeAttribute(block.before, 'element', type);
}

function insertBlockAfter(tr: Transaction, block: BlockInfo, type: ElementType, text = '', cursorOffset = text.length): Transaction {
  const { schema } = tr.doc.type;
  tr.insert(block.after, schema.nodes[LINE]!.create({ element: type }, text ? schema.text(text) : null));
  return tr.setSelection(TextSelection.create(tr.doc, block.after + 1 + cursorOffset));
}

/** Change the current line, or all selected ones, to another element. */
export function setElement(type: ElementType): Command {
  return (state, dispatch) => {
    const { $from, $to } = state.selection;
    const { tr } = state;
    state.doc.nodesBetween($from.depth ? $from.before(1) : 0, $to.depth ? $to.after(1) : state.doc.content.size, (node, pos) => {
      if (node.type.name === LINE && elementOf(node) !== type) tr.setNodeAttribute(pos, 'element', type);
      return false;
    });
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/**
 * Enter:
 *  - empty block: convert it in place (EMPTY_ENTER_TARGET), or add a new action line after an action
 *  - cursor at the end, or where that was before a colleague wrote on: new block of the element's `enterTo` type
 *  - cursor inside: split; the second half keeps the element type
 * Selected text goes first, as in every other editor.
 */
export function enterCommand(profile: FormatProfile): Command {
  return (state, dispatch) => {
    const { tr } = state;
    if (!tr.selection.empty) tr.deleteSelection();
    if (!tr.selection.$from.depth) tr.setSelection(Selection.atStart(tr.doc));
    const block = blockAt(tr.selection.$from);
    if (!block) return false;
    if (block.empty) {
      const target = EMPTY_ENTER_TARGET[block.type];
      if (target !== block.type) convertInPlace(tr, block, target);
      else insertBlockAfter(tr, block, target);
    } else if (atLogicalEnd(block) || wasAtEnd(state)) {
      insertBlockAfter(tr, block, profile.elements[block.type].enterTo);
    } else {
      tr.split(tr.selection.from);
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** A block counts as empty when it has no text, or is a parenthetical holding only its brackets. */
export function isBlank(info: BlockInfo): boolean {
  return info.empty || (info.type === 'parenthetical' && info.node.textContent === '()');
}

/** Next element in the Mod+1..8 order (wrapping), used when cycling an empty line with Tab. */
export function cycleElement(type: ElementType, step: 1 | -1): ElementType {
  const i = ELEMENT_TYPES.indexOf(type);
  return ELEMENT_TYPES[(i + step + ELEMENT_TYPES.length) % ELEMENT_TYPES.length]!;
}

/** Convert an empty block to another element; parentheticals get their brackets, cursor between. */
function convertEmpty(tr: Transaction, block: BlockInfo, target: ElementType): Transaction {
  const start = block.before + 1;
  if (!block.empty) tr.delete(start, block.after - 1); // drop "()" of a blank parenthetical
  convertInPlace(tr, block, target);
  if (target === 'parenthetical') tr.insertText('()', start);
  return tr.setSelection(TextSelection.create(tr.doc, target === 'parenthetical' ? start + 1 : start));
}

/**
 * Tab:
 *  - empty line: cycle to the next element in Mod+1..8 order (Shift+Tab cycles back)
 *  - cursor at the start of a filled line: cycle that line's element (the text moves to the next format)
 *  - cursor elsewhere in a filled line: new block after it of the element's `tabTo` type; a filled
 *    character cue gets a parenthetical
 *  - a new parenthetical comes with its brackets, cursor between them
 */
export function tabCommand(profile: FormatProfile): Command {
  return (state, dispatch) => {
    const block = currentBlock(state);
    if (!block) return false;
    const { tr } = state;
    if (isBlank(block)) {
      convertEmpty(tr, block, cycleElement(block.type, 1));
    } else if (block.offset === 0 && state.selection.empty) {
      convertInPlace(tr, block, cycleElement(block.type, 1));
    } else {
      const target: ElementType = block.type === 'character' ? 'parenthetical' : profile.elements[block.type].tabTo;
      if (target === 'parenthetical') insertBlockAfter(tr, block, target, '()', 1);
      else insertBlockAfter(tr, block, target);
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Shift+Tab: an empty line cycles backwards; a filled line steps its element back one place. */
export function shiftTabCommand(): Command {
  return (state, dispatch) => {
    const block = currentBlock(state);
    if (!block) return false;
    const target = cycleElement(block.type, -1);
    const tr = isBlank(block) ? convertEmpty(state.tr, block, target) : convertInPlace(state.tr, block, target);
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Typing ")" just before an existing ")" skips over it (parentheticals are auto-closed). */
export function skipClosingParen(): Command {
  return (state, dispatch) => {
    const block = currentBlock(state);
    if (!block || block.type !== 'parenthetical' || !state.selection.empty) return false;
    const { $from } = state.selection;
    if (!$from.nodeAfter?.text?.startsWith(')')) return false;
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.pos + 1)));
    return true;
  };
}

/** Backspace at the very top of the script: an empty line there becomes an action line. */
export function backspaceAtTop(): Command {
  return (state, dispatch) => {
    const block = currentBlock(state);
    if (!block || !state.selection.empty || state.selection.from !== 1) return false;
    if (block.empty && block.type !== 'action') dispatch?.(convertInPlace(state.tr, block, 'action'));
    return true;
  };
}
