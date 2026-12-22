// Finding a place in the script again after somebody typed, split, joined, moved or took out lines.
// Carets, colleagues' carets, comments and Undo all use this, so they agree about where a place went.
import type * as Y from 'yjs';
import { countIds, idAt, indexOfId } from './ids';
import { isStart, type Line, type Segment } from './layout';
import type { CharId, ScriptDoc } from './model';

export interface TextPlace {
  line: string;
  offset: number;
  /** 'here': the character is there. 'erased': this is where it used to be. 'removed': its whole line is gone, and this is the end of the line above. */
  state: 'here' | 'erased' | 'removed';
}

export const idOf = (item: Y.Item): CharId => [item.id.client, item.id.clock];

/** The character (or line start) in front of this one in the text that is still there. */
export function livingBefore(script: ScriptDoc, [client, clock]: CharId): CharId | null {
  let item = script.item([client, clock]);
  if (!item) return null;
  if (!item.deleted && item.id.clock < clock) return [client, clock - 1];
  while ((item = item.left)) if (!item.deleted && item.countable) return [item.id.client, item.id.clock + item.length - 1];
  return null;
}

/** The end of the nearest line above a place in the script, or the start of the first line. */
function above(script: ScriptDoc, segment: Segment): TextPlace | null {
  const { order, lines } = script.layout();
  for (let i = segment.place - 1; i >= 0; i--) {
    const { line } = order[i]!;
    if (line) return { line: line.id, offset: countIds(line.ids), state: 'removed' };
  }
  return lines[0] ? { line: lines[0].id, offset: 0, state: 'removed' } : null;
}

/** Where a character stands now, or stood before it was erased. `side` says which side of it is meant. */
export function findPlace(script: ScriptDoc, id: CharId, side: 'before' | 'after'): TextPlace | null {
  const at = script.copies().end(id);
  const segment = script.segmentOf(at);
  if (!segment) return null;
  const { line } = segment;
  if (!line) return above(script, segment);
  const item = script.item(at)!;
  if (isStart(item)) return { line: line.id, offset: segment.offset, state: 'here' };
  if (script.isAlive(at)) return { line: line.id, offset: segment.offset + indexOfId(segment.ids, at) + (side === 'after' ? 1 : 0), state: 'here' };
  let left: CharId | null = at;
  while ((left = livingBefore(script, left)) && !isStart(script.item(left)!)) {
    const i = indexOfId(segment.ids, left);
    if (i >= 0) return { line: line.id, offset: segment.offset + i + 1, state: 'erased' };
  }
  return { line: line.id, offset: segment.offset, state: 'erased' };
}

/**
 * Where a stretch of text is now, given its first and its last character (a comment's, for example).
 * null = nothing of it is left. Of a stretch over several lines that were moved apart, this is the part
 * in the first line.
 */
export function findStretch(script: ScriptDoc, first: CharId, last: CharId): { from: TextPlace; to: TextPlace } | null {
  const from = findPlace(script, first, 'before');
  let to = findPlace(script, last, 'after');
  if (!from || !to) return null;
  const { lines, byId } = script.layout();
  const row = (place: TextPlace) => lines.indexOf(byId.get(place.line)!);
  if (row(to) < row(from) && from.state === 'here' && to.state !== 'removed') to = { line: from.line, offset: countIds(byId.get(from.line)!.ids), state: 'here' };
  return row(from) < row(to) || (from.line === to.line && from.offset < to.offset) ? { from, to } : null;
}

/** A character number as it is kept with a comment. */
export const idToText = ([client, clock]: CharId): string => `${client}.${clock}`;

export function idFromText(text: string): CharId | null {
  const found = /^(\d{1,10})\.(\d{1,15})$/.exec(text);
  return found && [Number(found[1]), Number(found[2])];
}

/** The character that a place in a line comes right behind; at its beginning that is the line start. */
export function leftOf(line: Line, offset: number): CharId {
  return idAt(line.ids, offset - 1) ?? line.start;
}
