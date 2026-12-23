// Characters by the permanent number Yjs gives them, in runs of neighbours.
import type { CharId, IdRun } from './model';

/** Whether something that was stored is what it should be. */
export const isRuns = (value: unknown): value is IdRun[] =>
  Array.isArray(value) && value.every((run) => Array.isArray(run) && run.length === 3 && run.every((n) => Number.isSafeInteger(n) && n >= 0));

/** Add a run of ids to a list, joining it to the last one when they are neighbours. */
export function pushIds(runs: IdRun[], client: number, clock: number, length: number): void {
  if (length <= 0) return;
  const last = runs[runs.length - 1];
  if (last && last[0] === client && last[1] + last[2] === clock) last[2] += length;
  else runs.push([client, clock, length]);
}

/** Put lists of ids behind each other. */
export function joinIds(...lists: readonly (readonly IdRun[])[]): IdRun[] {
  const out: IdRun[] = [];
  for (const list of lists) for (const [client, clock, length] of list) pushIds(out, client, clock, length);
  return out;
}

export function countIds(runs: readonly IdRun[]): number {
  let n = 0;
  for (const run of runs) n += run[2];
  return n;
}

/** Position of an id in a list of runs, or -1. */
export function indexOfId(runs: readonly IdRun[], [client, clock]: CharId): number {
  let n = 0;
  for (const run of runs) {
    if (run[0] === client && clock >= run[1] && clock < run[1] + run[2]) return n + clock - run[1];
    n += run[2];
  }
  return -1;
}

/** The id at a position in a list of runs. */
export function idAt(runs: readonly IdRun[], index: number): CharId | null {
  if (index < 0) return null;
  for (const run of runs) {
    if (index < run[2]) return [run[0], run[1] + index];
    index -= run[2];
  }
  return null;
}

export function lastId(runs: readonly IdRun[]): CharId | null {
  const last = runs[runs.length - 1];
  return last ? [last[0], last[1] + last[2] - 1] : null;
}

/** The part of a list of runs between two positions. */
export function sliceIds(runs: readonly IdRun[], from: number, to = Infinity): IdRun[] {
  const out: IdRun[] = [];
  let pos = 0;
  for (const [client, clock, length] of runs) {
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + length);
    if (start < end) pushIds(out, client, clock + (start - pos), end - start);
    pos += length;
  }
  return out;
}

/** A list of runs, made ready for looking many others up in it. */
export class IdSet {
  private readonly byClient = new Map<number, [from: number, to: number][]>();

  constructor(runs: readonly IdRun[]) {
    for (const [client, clock, length] of runs) {
      const list = this.byClient.get(client);
      if (list) list.push([clock, clock + length]);
      else this.byClient.set(client, [[clock, clock + length]]);
    }
    for (const [client, list] of this.byClient) {
      list.sort((a, b) => a[0] - b[0]);
      const joined: [number, number][] = [];
      for (const [from, to] of list) {
        const last = joined[joined.length - 1];
        if (last && from <= last[1]) last[1] = Math.max(last[1], to);
        else joined.push([from, to]);
      }
      this.byClient.set(client, joined);
    }
  }

  /** How many characters are in it. */
  get size(): number {
    let n = 0;
    for (const list of this.byClient.values()) for (const [from, to] of list) n += to - from;
    return n;
  }

  has([client, clock]: CharId): boolean {
    for (const [from, to] of this.behind(client, clock)) return from <= clock && clock < to;
    return false;
  }

  /** The stretches of a client's numbers that reach beyond `clock`. */
  *behind(client: number, clock: number): Generator<[from: number, to: number]> {
    const list = this.byClient.get(client);
    if (!list) return;
    let low = 0;
    let high = list.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list[mid]![1] <= clock) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < list.length; i++) yield list[i]!;
  }
}

/** Split runs into the parts that are in `other` and the parts that are not, keeping their order. */
export function partition(runs: readonly IdRun[], other: readonly IdRun[] | IdSet): { run: IdRun; shared: boolean }[] {
  const set = other instanceof IdSet ? other : new IdSet(other);
  const out: { run: IdRun; shared: boolean }[] = [];
  for (const [client, clock, length] of runs) {
    const end = clock + length;
    let at = clock;
    for (const [from, to] of set.behind(client, clock)) {
      if (from >= end) break;
      if (from > at) out.push({ run: [client, at, from - at], shared: false });
      const start = Math.max(from, at);
      const stop = Math.min(to, end);
      out.push({ run: [client, start, stop - start], shared: true });
      at = stop;
    }
    if (at < end) out.push({ run: [client, at, end - at], shared: false });
  }
  return out;
}

/** The runs that are in both lists, in the order of the first. */
export function inBoth(runs: readonly IdRun[], other: readonly IdRun[] | IdSet): IdRun[] {
  return joinIds(partition(runs, other).filter((p) => p.shared).map((p) => p.run));
}

/** The runs of the first list that are not in the second. */
export function notIn(runs: readonly IdRun[], other: readonly IdRun[] | IdSet): IdRun[] {
  return joinIds(partition(runs, other).filter((p) => !p.shared).map((p) => p.run));
}

export function sameIds(a: readonly IdRun[], b: readonly IdRun[]): boolean {
  return a === b || (a.length === b.length && a.every((run, i) => run[0] === b[i]![0] && run[1] === b[i]![1] && run[2] === b[i]![2]));
}
