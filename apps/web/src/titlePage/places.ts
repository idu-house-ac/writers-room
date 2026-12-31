// Two people write in the same field of the title page. Where a caret goes when letters of a colleague come in, and what
// becomes of a word that was still being composed when they did.
import type { TextChange } from '@writers-room/shared/script';

/** What Yjs says about a change of a shared text: so many letters stay, these come in, so many go. */
export type Letters = readonly { retain?: number; insert?: unknown; delete?: number }[];

const lengthOf = (insert: unknown) => (typeof insert === 'string' ? insert.length : 1);

/**
 * Where a place between two letters is after a change. It stays behind the letter in front of it, so what comes in right there
 * stands behind it. `behind`: the place goes behind that instead.
 */
export function placeAfter(place: number, change: Letters, behind = false): number {
  let was = 0;
  let now = 0;
  for (const { retain = 0, insert, delete: gone = 0 } of change) {
    if (insert !== undefined) {
      if (was === place && !behind) return now;
      now += lengthOf(insert);
      continue;
    }
    const length = retain + gone;
    const step = Math.min(length, place - was);
    was += step;
    if (retain) now += step;
    if (step < length) return now;
  }
  return now + place - was;
}

export type Choice = readonly [from: number, to: number];

/** The same for what is selected. Letters that come in beside it do not get into it: the next key press would erase them. */
export function choiceAfter([from, to]: Choice, change: Letters): Choice {
  if (from === to) return [placeAfter(from, change), placeAfter(from, change)];
  const start = placeAfter(from, change, true);
  return [start, Math.max(start, placeAfter(to, change))];
}

/** Behind the last thing that came in or went. */
export function endOf(change: Letters): number {
  let now = 0;
  let end = 0;
  for (const { retain = 0, insert } of change) {
    if (insert !== undefined) end = now += lengthOf(insert);
    else if (retain) now += retain;
    else end = now;
  }
  return end;
}

/**
 * Somebody has changed a text (`own`) while colleagues have changed it too (`since`), and `now` is what those have made of it.
 * Gives the text with both, and where a place in the text of that person is in it.
 */
export function carry(now: string, own: TextChange, since: readonly Letters[]): { text: string; placeOf: (place: number) => number } {
  const { start, removed, inserted } = own;
  const through = (place: number, behind = false) => since.reduce((at, change) => placeAfter(at, change, behind), place);
  // Only the letters go that this person had in front of them, not those that came in between.
  const gone = new Set<number>();
  for (let letter = start; letter < start + removed; letter++) {
    const at = through(letter, true);
    if (through(letter + 1) > at) gone.add(at);
  }
  const at = through(start);
  const rest = Array.from({ length: now.length }, (_, i) => (gone.has(i) ? '' : now[i]!));
  const placeOf = (place: number) => {
    if (place <= start) return through(place);
    if (place <= start + inserted.length) return at + place - start;
    const was = through(place - inserted.length + removed);
    return was + inserted.length - [...gone].filter((letter) => letter < was).length;
  };
  return { text: rest.slice(0, at).join('') + inserted + rest.slice(at).join(''), placeOf };
}
