// Text that was erased and put back, by several people who do not know of each other yet.
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Copies, IdSet, countIds, inBoth, joinIds, notIn, sliceIds, type Copy, type IdRun } from '../src/script/index';

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const LETTERS: IdRun[] = [[1, 0, 10]];

/** Three people put stretches of ten letters back; everybody hears of it sooner or later, and the server tidies in between. */
function play(seed: number) {
  const next = random(seed);
  const dice = (n: number) => Math.floor(next() * n);
  const docs = [0, 1, 2, 3].map((i) => {
    const doc = new Y.Doc();
    doc.clientID = 10 + ((seed >> (2 * i)) % 4) * 10 + i;
    return doc;
  });
  const list = (doc: Y.Doc) => doc.getArray<Copy>('copies');
  const copiesOf = (doc: Y.Doc) => new Copies(list(doc).toArray());
  const tell = (from: Y.Doc, to: Y.Doc) => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
  const server = docs[3]!;
  let clock = 0;
  let tidied: IdRun[] = [];
  let clashes = 0;
  for (let step = 0; step < 14; step++) {
    const person = docs[dice(3)]!;
    const what = dice(5);
    if (what < 3) {
      const from = dice(10);
      const length = 1 + dice(10 - from);
      list(person).push([{ was: copiesOf(person).now(sliceIds(LETTERS, from, from + length)) as IdRun[], now: [[2, clock, length]] }]);
      clock += length;
    } else if (what === 3) {
      tell(person, server);
      const { extra } = copiesOf(server);
      if (extra.length) clashes++;
      tidied = joinIds(tidied, extra);
    } else tell(server, person);
  }
  for (const doc of docs) tell(doc, server);
  for (const doc of docs) tell(server, doc);
  return { copies: docs.map(copiesOf), tidied, clashes, all: clock };
}

describe('text that was put back more than once', () => {
  it('never counts as gone because of what had been tidied away before', () => {
    let clashes = 0;
    for (let seed = 1; seed <= 1000; seed++) {
      const { copies, tidied, clashes: some, all } = play(seed);
      clashes += some;
      const [first] = copies;
      const now = first!.now(LETTERS);
      expect(countIds(now), `letters, seed ${seed}`).toBe(10);
      expect(inBoth(now, tidied), `tidied away, seed ${seed}`).toEqual([]);
      expect(inBoth(now, first!.extra), `not shown, seed ${seed}`).toEqual([]);
      // Everybody comes to the same result.
      for (const other of copies) expect([other.now(LETTERS), other.extra], `seed ${seed}`).toEqual([now, first!.extra]);
      // Whatever does not count is not shown, or was put back again since.
      const rest = notIn(notIn([[2, 0, all]], now), first!.extra);
      const again = new IdSet(rest);
      expect(again.size, `seed ${seed}`).toBe(countIds(rest));
      for (const [client, from, length] of rest) for (let i = 0; i < length; i++) expect(first!.end([client, from + i]), `seed ${seed}`).not.toEqual([client, from + i]);
    }
    expect(clashes).toBeGreaterThan(150);
  });
});
