// Gives every line its permanent id. Lines that come from the shared script bring theirs along, so
// only edits made here are looked at.
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Mapping, type StepMap } from '@tiptap/pm/transform';
import { newLineId } from '@writers-room/shared/script';
import { allLines, changedWindow } from './lines';

/** Set on transactions that bring a change of the shared script into the editor. */
export const FROM_SCRIPT = 'from-script';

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
 */
export function assignIds(before: PmNode, after: PmNode, maps: readonly StepMap[], cutState: CutState, cut = false): IdChanges {
  const changes: IdChanges = { set: [], remove: [], pasted: [] };
  const window = changedWindow(before, after);
  const same = (l: { id: string | null }, i: number) => l.id && l.id === window.before[i]!.id;
  /** Lines that had text before they were cut. */
  const emptied = new Set(cut ? window.before.filter((l) => l.node.content.size).map((l) => l.id) : []);
  const leftBehind = (l: { id: string | null; node: PmNode }) => !l.node.content.size && emptied.has(l.id);
  if (window.before.length === window.after.length && window.after.every(same) && !window.after.some(leftBehind)) return changes;

  // The lines whose text is still there, by the first line it is in now.
  const mapping = new Mapping([...maps]);
  const first = window.after[0]?.index ?? 0;
  const texts = new Map<number, string[]>();
  const old = new Set<string>();
  for (const { id, pos, node } of window.before) {
    if (!id) continue;
    old.add(id);
    const start = mapping.map(pos + 1, 1);
    const end = mapping.map(pos + 1 + node.content.size, -1);
    if (start >= end) continue;
    const row = after.resolve(start);
    // A place between two lines belongs to the text behind it.
    const index = (row.depth ? row.index(0) + (row.parentOffset === row.parent.content.size ? 1 : 0) : row.index(0)) - first;
    texts.set(index, [...(texts.get(index) ?? []), id]);
  }

  const used = new Set<string>();
  const chosen = window.after.map((line, i) => {
    const id = texts.get(i)?.find((candidate) => !used.has(candidate)) ?? null;
    if (id) used.add(id);
    return id;
  });
  const outside = () => allLines(after).filter((l) => l.index < first || l.index >= first + window.after.length);
  /** Whether a pasted line can go on being the line that it was. */
  const canStay = (id: string, node: PmNode): boolean => {
    if (used.has(id)) return false;
    if (old.has(id)) return true;
    const state = cutState(node);
    if (!state) return false;
    const other = outside().find((l) => l.id === id);
    if (other && state !== 'returned') return false;
    if (other) changes.remove.push({ from: other.pos, to: other.pos + other.node.nodeSize });
    changes.pasted.push(id);
    return true;
  };
  window.after.forEach((line, i) => {
    let id = chosen[i] ?? null;
    if (!id && line.id && !leftBehind(line) && canStay(line.id, line.node)) id = line.id;
    id ??= newLineId();
    used.add(id);
    if (id !== line.id) changes.set.push({ pos: line.pos, id });
  });
  return changes;
}

/** Also names the meta of a transaction that tells which cut lines are being pasted. */
export const lineIdsKey = new PluginKey('line-ids');

export function lineIdsPlugin(cutState: CutState): Plugin {
  return new Plugin({
    key: lineIdsKey,
    appendTransaction(transactions, oldState, newState) {
      // Skip what came from the shared script, also when another plugin added an edit of its own to it.
      let last = -1;
      transactions.forEach((tr, i) => {
        if (tr.getMeta(FROM_SCRIPT)) last = i;
      });
      const local = transactions.slice(last + 1);
      if (!local.some((tr) => tr.docChanged)) return null;
      const before = last < 0 ? oldState.doc : transactions[last]!.doc;
      const cut = local.some((tr) => tr.getMeta('uiEvent') === 'cut');
      const { set, remove, pasted } = assignIds(before, newState.doc, local.flatMap((tr) => tr.mapping.maps), cutState, cut);
      if (!set.length && !remove.length && !pasted.length) return null;
      const tr: Transaction = newState.tr;
      if (pasted.length) tr.setMeta(lineIdsKey, pasted);
      for (const { pos, id } of set) tr.setNodeAttribute(pos, 'id', id);
      for (const { from, to } of [...remove].sort((a, b) => b.from - a.from)) tr.delete(from, to);
      return tr;
    },
  });
}
