// Exact edits of the shared text, by permanent numbers instead of positions.
//
// Y.Text's own `insert` moves to the right past erased characters. A word would be torn apart then
// when a colleague types where something has just been erased. Here new text comes right behind the
// character it was typed after, and nothing can get in between.
import * as Y from 'yjs';
import { inBoth } from './ids';
import { isStart } from './layout';
import { MARKS, type CharId, type IdRun, type MarkName, type ScriptDoc } from './model';
import { cutsPair } from './text';

const firstOf = ({ text }: ScriptDoc) => (text as unknown as { _start: Y.Item | null })._start;

/** The piece of the text that ends with this character. An emoji is never cut in half: nobody could read the halves. */
export function endingAt(script: ScriptDoc, [client, clock]: CharId): Y.Item {
  const { id, content } = script.item([client, clock])!;
  if (content instanceof Y.ContentString && cutsPair(content.str, clock + 1 - id.clock)) clock++;
  return Y.getItemCleanEnd(script.doc._transaction!, script.doc.store, Y.createID(client, clock)) as Y.Item;
}

/** These characters as a piece of their own. */
export function cutOut(script: ScriptDoc, client: number, from: number, to: number): Y.Item {
  const tx = script.doc._transaction!;
  const piece = Y.getItemCleanStart(tx, Y.createID(client, from)) as Y.Item;
  if (from + piece.length > to) Y.getItemCleanStart(tx, Y.createID(client, to));
  return piece;
}

/** Put something right behind `left`; null = at the beginning. */
export function insertBehind(script: ScriptDoc, left: Y.Item | null, content: Y.ContentString | Y.ContentType | Y.ContentFormat): Y.Item {
  const { doc, text } = script;
  const right = left ? left.right : firstOf(script);
  const id = Y.createID(doc.clientID, Y.getState(doc.store, doc.clientID));
  const item = new Y.Item(id, left, left && left.lastId, right, right && right.id, text, null, content);
  item.integrate(doc._transaction!, 0);
  return item;
}

/**
 * Where a new line start goes: behind everything that stands there without being shown. Somebody who
 * is typing at the end of what was erased stays on the line that they were on, and what two people
 * have put back at the same moment does not become part of the new line.
 */
export function pastHidden(script: ScriptDoc, left: Y.Item | null): Y.Item | null {
  const { extra } = script.copies();
  let at = left;
  for (let next = at ? at.right : firstOf(script); next && !isStart(next); next = next.right) {
    if (!next.deleted && !(next.content instanceof Y.ContentFormat)) {
      const { client, clock } = next.id;
      const twice = extra.length ? inBoth([[client, clock, next.length]], extra)[0] : undefined;
      if (twice?.[1] !== clock) break;
      if (twice[2] < next.length) return endingAt(script, [client, clock + twice[2] - 1]);
    }
    at = next;
  }
  return at;
}

/** Which marks are switched on right behind this piece of the text. `known` tells it for a line start, if it can. */
export function marksBehind(item: Y.Item, known: (start: Y.Item) => readonly MarkName[] | undefined): MarkName[] {
  const found = new Map<string, boolean>();
  let before: readonly MarkName[] | undefined;
  for (let at: Y.Item | null = item; at && !before && found.size < MARKS.length; at = at.left) {
    if (isStart(at)) before = known(at);
    if (at.deleted || !(at.content instanceof Y.ContentFormat)) continue;
    const { key, value } = at.content;
    if (MARKS.includes(key as MarkName) && !found.has(key)) found.set(key, Boolean(value));
  }
  return MARKS.filter((mark) => found.get(mark) ?? before?.includes(mark));
}

/** Whether there is nothing to be seen between two pieces of the text. */
export function isNext(a: Y.Item, b: Y.Item): boolean {
  let at = a.right;
  while (at && at !== b && (at.deleted || at.content instanceof Y.ContentFormat)) at = at.right;
  return at === b;
}

/**
 * Switch a mark on or off for the pieces from `first` to `last`, within one line. `was`: whether it is on
 * in front of them. What stands behind them keeps the look that it has. Y.Text has a `format` for this,
 * but that counts through the whole script every time.
 */
export function setMark(script: ScriptDoc, first: Y.Item, last: Y.Item, mark: MarkName, on: boolean, was: boolean): void {
  const says = (item: Y.Item): Y.ContentFormat | null => (!item.deleted && item.content instanceof Y.ContentFormat && item.content.key === mark ? item.content : null);
  // Yjs switches a mark off with null, which its types leave out.
  const put = (left: Y.Item | null, value: boolean) => insertBehind(script, left, new Y.ContentFormat(mark, (value || null) as true));
  let after = was;
  for (let at = first; at !== last; at = at.right!) {
    const marker = says(at);
    if (!marker) continue;
    after = Boolean(marker.value);
    at.delete(script.doc._transaction!);
  }
  // Another marker right behind them says already how it goes on.
  let next = last.right;
  while (next && !says(next) && (next.deleted || next.content instanceof Y.ContentFormat)) next = next.right;
  if (after !== on && !(next && says(next))) put(last, after);
  if (was !== on) put(first.left, on);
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
  eachPiece(script, ids, (item, from, to) => {
    if (!item.deleted && !isStart(item)) cutOut(script, item.id.client, from, to).delete(script.doc._transaction!);
  });
}
