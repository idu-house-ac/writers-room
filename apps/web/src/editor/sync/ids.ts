// Gives every line its permanent id. Lines that come from the shared script bring theirs along, so
// only edits made here are looked at.
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import type { StepMap } from '@tiptap/pm/transform';
import { newLineId } from '@writers-room/shared/script';
import { allLines, changedWindow, keptText } from './lines';

/** Set on transactions that bring a change of the shared script into the editor. */
export const FROM_SCRIPT = 'from-script';

/** Set on transactions that put in letters which nobody has typed: what a colleague is typing at the same place stays in front of them. */
export const PLACED = 'placed';

/**
 * Whether a line that is being pasted is one that was cut here. 'gone': it is not in the script.
 * 'returned': it is, because somebody wrote in it after it had been cut.
 */
export type CutState = (line: PmNode) => 'gone' | 'returned' | null;

export interface IdChanges {
  set: { pos: number; id: string }[];
  /** Lines that have to go, because they are being pasted somewhere else. */
  remove: { from: number; to: number }[];
  /** Lines that were cut here and are now being pasted. */
  pasted: string[];
}

/**
 * Which lines need another id after an edit. A line keeps its id where its text begins: Enter in the
 * middle of a line gives the second half a new id, Enter at the start of a line gives the new, empty
 * line above it one. A joined line has the id of the first line that still has text in it. A pasted
 * line only keeps its id if it had been cut here: then it is the same line in another place. For that
 * reason the empty line that stays behind when a whole line is cut (`cut`) is a new one.
 *
 * `placeholder`: the caret was in the empty line that only this page has. What is done there makes it a real one.
 */
export function assignIds(before: PmNode, after: PmNode, maps: readonly StepMap[], cutState: CutState, { cut = false, placeholder = false } = {}): IdChanges {
  const changes: IdChanges = { set: [], remove: [], pasted: [] };
  const window = changedWindow(before, after);
  /** Lines that had text before they were cut. */
  const emptied = new Set(cut ? window.before.filter((l) => l.node.content.size).map((l) => l.id) : []);
  const leftBehind = (l: { id: string | null; node: PmNode }) => !l.node.content.size && emptied.has(l.id);
  // Typing: one line that stays the same line.
  if (window.before.length === 1 && window.after.length === 1 && window.after[0]!.id && window.after[0]!.id === window.before[0]!.id && !leftBehind(window.after[0]!)) return changes;

  const first = window.after[0]?.index ?? 0;
  const old = new Set(window.before.map((l) => l.id));
  /** Lines with text that is still there, and the rows that have any text from before. */
  const alive = new Set<string>();
  const filled = new Set<number>();
  /** The line that the text of a row begins with, unless that has begun further up. */
  const begins = new Map<number, string>();
  for (const { line, now } of keptText(window.before, maps)) {
    const row = after.resolve(now).index(0) - first;
    if (!alive.has(line.id!) && !filled.has(row)) begins.set(row, line.id!);
    alive.add(line.id!);
    filled.add(row);
  }

  const used = new Set(begins.values());
  const outside = () => allLines(after).filter((l) => l.index < first || l.index >= first + window.after.length);
  /** Whether a pasted line can go on being the line that it was. */
  const canStay = (id: string, node: PmNode, row: number): boolean => {
    // Text from another line cannot go into it, only into a new one that begins right in front of that text.
    if (used.has(id) || filled.has(row)) return false;
    if (old.has(id)) return !alive.has(id);
    const state = cutState(node);
    if (!state) return false;
    const other = outside().find((l) => l.id === id);
    if (other && state !== 'returned') return false;
    if (other) changes.remove.push({ from: other.pos, to: other.pos + other.node.nodeSize });
    changes.pasted.push(id);
    return true;
  };
  window.after.forEach((line, i) => {
    let id = begins.get(i) ?? null;
    if (!id && line.id && !leftBehind(line) && canStay(line.id, line.node, i)) id = line.id;
    id ??= newLineId();
    used.add(id);
    if (id !== line.id) changes.set.push({ pos: line.pos, id });
  });
  // Enter makes two lines of it, and both are real now.
  if (placeholder && !window.before.length && window.after.length) {
    const { index, pos, node } = window.after[window.after.length - 1]!;
    const [above, below] = [after.maybeChild(first - 1), after.maybeChild(index + 1)];
    if (above && !above.attrs.id) changes.set.push({ pos: window.after[0]!.pos - above.nodeSize, id: newLineId() });
    if (below && !below.attrs.id) changes.set.push({ pos: pos + node.nodeSize, id: newLineId() });
  }
  return changes;
}

/** Also names the meta of a transaction that tells which cut lines are being pasted. */
export const lineIdsKey = new PluginKey('line-ids');

export function lineIdsPlugin(cutState: CutState): Plugin {
  return new Plugin({
    key: lineIdsKey,
    props: {
      handleDOMEvents: {
        // The browser composes a letter in the text itself. If the line got its id only with that letter, it would be
        // drawn anew underneath, and the letter would come twice. So the empty line that only this page has gets it now.
        compositionstart(view) {
          const { doc, selection, storedMarks, tr } = view.state;
          doc.nodesBetween(selection.from, selection.to, (line, pos) => {
            if (!line.attrs.id) tr.setNodeAttribute(pos, 'id', newLineId());
            return false;
          });
          if (view.editable && tr.docChanged) view.dispatch(tr.setStoredMarks(storedMarks));
          return false;
        },
      },
    },
    appendTransaction(transactions, oldState, newState) {
      // Skip what came from the shared script, also when another plugin added an edit of its own to it.
      let last = -1;
      transactions.forEach((tr, i) => {
        if (tr.getMeta(FROM_SCRIPT)) last = i;
      });
      const local = transactions.slice(last + 1);
      if (!local.some((tr) => tr.docChanged)) return null;
      const before = last < 0 ? oldState : transactions[last]!;
      const { $head } = before.selection;
      const { set, remove, pasted } = assignIds(before.doc, newState.doc, local.flatMap((tr) => tr.mapping.maps), cutState, {
        cut: local.some((tr) => tr.getMeta('uiEvent') === 'cut'),
        placeholder: $head.depth > 0 && !$head.parent.attrs.id,
      });
      if (!set.length && !remove.length && !pasted.length) return null;
      const tr: Transaction = newState.tr;
      if (pasted.length) tr.setMeta(lineIdsKey, pasted);
      for (const { pos, id } of set) tr.setNodeAttribute(pos, 'id', id);
      for (const { from, to } of [...remove].sort((a, b) => b.from - a.from)) tr.delete(from, to);
      // The look of the next letter, which is forgotten with every change.
      return tr.setStoredMarks(newState.storedMarks);
    },
  });
}
