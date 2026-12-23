// Text that was erased and put back (by Undo, or by going back to a version) has new numbers, but it
// is still the same text. Carets, comments, Undo and the lines that were taken out go by this.
import type { CharId, Copy, IdRun } from './model';
import { IdSet, countIds, idAt, inBoth, isRuns, joinIds, pushIds, sliceIds } from './ids';

export class Copies {
  /** The number that a character had at first, for those that were put back. */
  private readonly origin = new Table();
  /** The number that a character has now, by the one that it had at first. */
  private readonly current = new Table();
  /** How long the longest stretch is that a character was ever put back in, as the first of the numbers. */
  private readonly size = new Table();
  /**
   * Two people can put the same text back at the same moment. The longer stretch counts, so that words
   * stay whole, or else the one that comes first in the list. These characters of the others are not
   * shown. The same goes for what was made of those afterwards.
   *
   * They get tidied away. So what has lost once must never count later, whatever arrives by then: that
   * is why a part that is put back again goes on counting as much as the whole stretch did.
   */
  readonly extra: readonly IdRun[];
  /** How many copies there were. */
  readonly count: number;

  constructor(all: readonly Copy[]) {
    this.count = all.length;
    const extra: IdRun[] = [];
    for (const copy of all) {
      if (!isCopy(copy)) continue;
      const { was, now } = copy;
      const first = this.first(was);
      // A character comes into being once, and is one other character again. Broken data that says
      // something else could make these lists grow without end.
      if (this.origin.has(now) || !allDifferent(now) || !allDifferent(first) || inBoth(first, now).length) continue;
      const known = this.current.get(first);
      const count = countIds(now);
      const size = this.size.get(was, notPutBack).map(([before, , length]): IdRun => [Math.max(before, count), 0, length]);
      this.origin.set(now, first);
      this.size.set(now, size);
      let at = 0;
      for (const [mine, theirs] of sideBySide(was, known)) {
        const same = mine[0] === theirs[0] && mine[1] === theirs[1];
        for (const [[ours, , part], [other]] of sideBySide(sliceIds(size, at, at + mine[2]), this.size.get([theirs], notPutBack))) {
          const counts = same || ours > other;
          const numbers = sliceIds(now, at, at + part);
          if (counts) this.current.set(sliceIds(first, at, at + part), numbers);
          if (!same) extra.push(...(counts ? sliceIds(known, at, at + part) : numbers));
          at += part;
        }
      }
    }
    this.extra = joinIds(extra);
  }

  /** The numbers that these characters had at first. */
  first(ids: readonly IdRun[]): readonly IdRun[] {
    return this.origin.get(ids);
  }

  /** The numbers that these characters have now. */
  now(ids: readonly IdRun[]): readonly IdRun[] {
    return this.current.get(this.first(ids));
  }

  /** The number that a character has now. */
  end([client, clock]: CharId): CharId {
    return idAt(this.now([[client, clock, 1]]), 0)!;
  }
}

/** Stretches of characters, and what is noted for them: as many other characters. */
class Table {
  /** For every client in rising order; no two of them overlap. */
  private readonly byClient = new Map<number, { from: number; to: number; ids: readonly IdRun[] }[]>();

  /** What is noted for these characters. All others stand for themselves, or for what `other` says. */
  get(ids: readonly IdRun[], other?: (run: IdRun) => IdRun): readonly IdRun[] {
    if (!this.byClient.size) return other ? ids.map(other) : ids;
    const out: IdRun[] = [];
    const keep = (client: number, from: number, to: number) => {
      if (from < to) pushIds(out, ...(other ? other([client, from, to - from]) : ([client, from, to - from] as const)));
    };
    for (const [client, clock, length] of ids) {
      const list = this.byClient.get(client) ?? [];
      const end = clock + length;
      let at = clock;
      for (let i = position(list, clock); i < list.length && list[i]!.from < end; i++) {
        const { from, to, ids: noted } = list[i]!;
        keep(client, at, from);
        const start = Math.max(from, at);
        const stop = Math.min(to, end);
        for (const run of sliceIds(noted, start - from, stop - from)) pushIds(out, ...run);
        at = stop;
      }
      keep(client, at, end);
    }
    return out;
  }

  /** Note something for these characters, whatever was noted before. */
  set(ids: readonly IdRun[], noted: readonly IdRun[]): void {
    let offset = 0;
    for (const [client, from, length] of ids) {
      const to = from + length;
      let list = this.byClient.get(client);
      if (!list) this.byClient.set(client, (list = []));
      const first = position(list, from);
      let last = first;
      while (last < list.length && list[last]!.from < to) last++;
      const rest = list.slice(first, last).flatMap((old) => [
        { from: old.from, to: Math.min(old.to, from), ids: sliceIds(old.ids, 0, from - old.from) },
        { from: Math.max(old.from, to), to: old.to, ids: sliceIds(old.ids, to - old.from) },
      ]);
      const parts = [...rest, { from, to, ids: sliceIds(noted, offset, offset + length) }].filter((part) => part.from < part.to);
      list.splice(first, last - first, ...parts.sort((a, b) => a.from - b.from));
      offset += length;
    }
  }

  /** Whether something is noted for any of these characters. */
  has(ids: readonly IdRun[]): boolean {
    return ids.some(([client, clock, length]) => {
      const list = this.byClient.get(client) ?? [];
      return (list[position(list, clock)]?.from ?? Infinity) < clock + length;
    });
  }
}

/** Where the first entry is that reaches beyond a clock. */
function position(list: readonly { to: number }[], clock: number): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid]!.to <= clock) low = mid + 1;
    else high = mid;
  }
  return low;
}

const notPutBack = ([, , length]: IdRun): IdRun => [0, 0, length];

/** Cut two equally long lists into parts that are in one piece in both. */
function sideBySide(a: readonly IdRun[], b: readonly IdRun[]): [IdRun, IdRun][] {
  const out: [IdRun, IdRun][] = [];
  for (let i = 0, j = 0, at = 0, bt = 0; i < a.length && j < b.length; ) {
    const [client, clock, length] = a[i]!;
    const [other, start, count] = b[j]!;
    const next = Math.min(length - at, count - bt);
    if (next) out.push([[client, clock + at, next], [other, start + bt, next]]);
    at += next;
    bt += next;
    if (at === length) [i, at] = [i + 1, 0];
    if (bt === count) [j, bt] = [j + 1, 0];
  }
  return out;
}

const allDifferent = (ids: readonly IdRun[]): boolean => ids.length < 2 || countIds(ids) === new IdSet(ids).size;

function isCopy(value: unknown): value is Copy {
  const copy = value as Partial<Copy> | null;
  return Boolean(copy && isRuns(copy.was) && isRuns(copy.now) && countIds(copy.was) === countIds(copy.now));
}
