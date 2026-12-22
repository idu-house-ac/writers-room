// Text that was erased and put back (by Undo, or by going back to a version) has new numbers.
// Carets, comments and Undo itself follow it with this.
import type { CharId, Copy, IdRun } from './model';
import { countIds, idAt, isRuns, joinIds, sliceIds } from './ids';

/** What became of the characters [from, to) of a client. */
interface Entry {
  from: number;
  to: number;
  now: IdRun[];
  /** These characters are one copy too many, and `now` are the ones that count instead. */
  extra: boolean;
}

export class Copies {
  /** For every client in rising order; no two of them overlap. */
  private readonly byClient = new Map<number, Entry[]>();
  /**
   * Two people can put the same text back at the same moment. Everybody counts the one that comes
   * first in the list, and these characters of the other ones are not shown. The same goes for what
   * was made of those afterwards.
   */
  readonly extra: readonly IdRun[];
  /** How many copies there were. */
  readonly count: number;

  constructor(all: readonly Copy[]) {
    this.count = all.length;
    const extra: IdRun[] = [];
    for (const copy of all) {
      if (!isCopy(copy)) continue;
      let at = 0;
      for (const [client, clock, length] of copy.was) {
        const end = clock + length;
        let from = clock;
        const add = (to: number) => {
          if (from < to) this.add(client, { from, to, now: sliceIds(copy.now, at + from - clock, at + to - clock), extra: false });
          from = to;
        };
        for (const known of this.within(client, clock, end)) {
          add(Math.max(known.from, from));
          const to = Math.min(known.to, end);
          const now = sliceIds(copy.now, at + from - clock, at + to - clock);
          extra.push(...now);
          let offset = from - known.from;
          for (const [other, start, count] of now) {
            this.add(other, { from: start, to: start + count, now: sliceIds(known.now, offset, offset + count), extra: true });
            offset += count;
          }
          from = to;
        }
        add(end);
        at += length;
      }
    }
    this.extra = joinIds(extra);
  }

  /** Where the first of a client's entries is that reaches beyond a clock. */
  private position(list: readonly Entry[], clock: number): number {
    let low = 0;
    let high = list.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list[mid]!.to <= clock) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  private within(client: number, from: number, to: number): Entry[] {
    const list = this.byClient.get(client) ?? [];
    const out: Entry[] = [];
    for (let i = this.position(list, from); i < list.length && list[i]!.from < to; i++) out.push(list[i]!);
    return out;
  }

  private add(client: number, entry: Entry): void {
    const list = this.byClient.get(client);
    if (list) list.splice(this.position(list, entry.from), 0, entry);
    else this.byClient.set(client, [entry]);
  }

  private find([client, clock]: CharId): Entry | undefined {
    const list = this.byClient.get(client);
    const entry = list?.[this.position(list, clock)];
    return entry && entry.from <= clock ? entry : undefined;
  }

  /** What a character became when it was put back. */
  next(id: CharId): CharId | null {
    const entry = this.find(id);
    return entry ? idAt(entry.now, id[1] - entry.from) : null;
  }

  /** The last number that a character got. */
  end(id: CharId): CharId {
    // Broken data could go round in a circle; no chain is longer than this.
    for (let left = 2 * this.count; left > 0; left--) {
      const next = this.next(id);
      if (!next) break;
      id = next;
    }
    return id;
  }

  /** Whether any of these characters has another number by now. */
  has(client: number, from: number, to: number): boolean {
    const list = this.byClient.get(client);
    const entry = list?.[this.position(list, from)];
    return Boolean(entry && entry.from < to);
  }

  isExtra(id: CharId): boolean {
    return this.extra.length > 0 && Boolean(this.find(id)?.extra);
  }
}

function isCopy(value: unknown): value is Copy {
  const copy = value as Partial<Copy> | null;
  return Boolean(copy && isRuns(copy.was) && isRuns(copy.now) && countIds(copy.was) === countIds(copy.now));
}
