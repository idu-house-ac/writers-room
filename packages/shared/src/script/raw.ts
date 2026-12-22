// Exact edits of the shared text, by permanent numbers instead of positions.
//
// Y.Text's own `insert` moves to the right past erased characters. A word would be torn apart then
// when a colleague types where something has just been erased. Here new text comes right behind the
// character it was typed after, and nothing can get in between.
import * as Y from 'yjs';
import { isStart } from './layout';
import { MARKS, type CharId, type IdRun, type MarkName, type ScriptDoc } from './model';

const firstOf = ({ text }: ScriptDoc) => (text as unknown as { _start: Y.Item | null })._start;

/** The piece of the text that ends with this character. */
export function endingAt(script: ScriptDoc, [client, clock]: CharId): Y.Item {
  return Y.getItemCleanEnd(script.doc._transaction!, script.doc.store, Y.createID(client, clock)) as Y.Item;
}

/** Put something right behind `left`; null = at the beginning. */
export function insertBehind(script: ScriptDoc, left: Y.Item | null, content: Y.ContentString | Y.ContentType): Y.Item {
  const { doc, text } = script;
  const right = left ? left.right : firstOf(script);
  const id = Y.createID(doc.clientID, Y.getState(doc.store, doc.clientID));
  const item = new Y.Item(id, left, left && left.lastId, right, right && right.id, text, null, content);
  item.integrate(doc._transaction!, 0);
  return item;
}

/**
 * Where a new line start goes: behind what was erased there as well. Somebody who is typing at the
 * end of what was erased stays on the line that they were on.
 */
export function pastErased(script: ScriptDoc, left: Y.Item | null): Y.Item | null {
  let at = left;
  for (let next = at ? at.right : firstOf(script); next && (next.deleted || next.content instanceof Y.ContentFormat); next = next.right) at = next;
  return at;
}

/** Which marks are switched on right behind this piece of the text. */
export function marksBehind(item: Y.Item): MarkName[] {
  const found = new Map<string, boolean>();
  for (let at: Y.Item | null = item; at && found.size < MARKS.length; at = at.left) {
    if (at.deleted || !(at.content instanceof Y.ContentFormat)) continue;
    const { key, value } = at.content;
    if (MARKS.includes(key as MarkName) && !found.has(key)) found.set(key, Boolean(value));
  }
  return MARKS.filter((mark) => found.get(mark));
}

/** Position of a piece of the text, the way Y.Text counts. */
export function indexOf(item: Y.Item): number {
  let index = 0;
  for (let left = item.left; left; left = left.left) if (!left.deleted && left.countable) index += left.length;
  return index;
}

/** Go through the pieces that these characters are stored in; `from` and `to` are the clocks in each. */
export function eachPiece(script: ScriptDoc, ids: readonly IdRun[], visit: (item: Y.Item, from: number, to: number) => void): void {
  for (const [client, clock, length] of ids) {
    const end = Math.min(clock + length, Y.getState(script.doc.store, client));
    for (let from = clock; from < end; ) {
      const item = script.item([client, from]);
      const to = item ? Math.min(end, item.id.clock + item.length) : from + 1;
      if (item) visit(item, from, to);
      from = to;
    }
  }
}

/** Delete characters. Line starts are never deleted. */
export function eraseText(script: ScriptDoc, ids: readonly IdRun[]): void {
  const tx = script.doc._transaction!;
  eachPiece(script, ids, (item, from, to) => {
    if (item.deleted || isStart(item)) return;
    const { client } = item.id;
    const piece = Y.getItemCleanStart(tx, Y.createID(client, from)) as Y.Item;
    if (from + piece.length > to) Y.getItemCleanStart(tx, Y.createID(client, to));
    piece.delete(tx);
  });
}
