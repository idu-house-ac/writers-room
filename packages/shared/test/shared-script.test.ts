import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Copies, IdSet, Pen, ScriptDoc, diffText, differingMarks, findPlace, findStretch, idAt, idFromText, idToText, inBoth, indexOfId, joinIds, leftOf, longestRising, notIn, partition, piecesOf, runsText, sliceIds, tidy, isUntidy } from '../src/script';
import type { CharId, Deed, IdRun, MarkName, Piece, ScriptLine } from '../src/script';
import type { ElementType } from '../src';

const line = (id: string, text: string, element: ElementType = 'action'): ScriptLine => ({ id, element, runs: text ? [{ text }] : [] });

/** Somebody with their own copy of the script. */
class Writer {
  readonly doc = new Y.Doc();
  readonly script = new ScriptDoc(this.doc);
  deeds: Deed[] = [];

  constructor(from?: Writer) {
    if (from) this.get(from);
  }

  get(from: Writer): void {
    Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(from.doc, Y.encodeStateVector(this.doc)));
  }

  do(work: (pen: Pen) => void): Deed[] {
    const deeds: Deed[] = [];
    this.doc.transact(() => work(new Pen(this.script, deeds)));
    return deeds;
  }

  ids(id: string, from = 0, to = Infinity): IdRun[] {
    return sliceIds(this.script.line(id)!.ids, from, to);
  }

  char(id: string, at: number): CharId {
    return idAt(this.script.line(id)!.ids, at)!;
  }

  /** The line above another one. */
  above(id: string): string | null {
    const { lines } = this.script;
    return lines[lines.indexOf(this.script.line(id)!) - 1]?.id ?? null;
  }

  /** Change the text of one line. */
  write(id: string, text: string): Deed[] {
    const { element, ...rest } = this.script.line(id)!;
    return this.do((pen) => pen.apply({ above: this.above(id), before: [id], after: [{ id, element, pieces: piecesOf({ element, ...rest }, [{ text }]) }] }));
  }

  /** Press Enter in a line. */
  split(id: string, at: number, into: string): Deed[] {
    const { runs, element } = this.script.line(id)!;
    const text = runsText(runs);
    const part = (from: number, to = Infinity): Piece[] => (text.slice(from, to) ? [{ ids: this.ids(id, from, to), runs: [{ text: text.slice(from, to) }] }] : []);
    return this.do((pen) => pen.apply({ above: this.above(id), before: [id], after: [{ id, element, pieces: part(0, at) }, { id: into, element, pieces: part(at) }] }));
  }

  /** Press Backspace at the start of the second line. */
  join(id: string, next: string): Deed[] {
    const pieces = [id, next].flatMap((l): Piece[] => (this.ids(l).length ? [{ ids: this.ids(l), runs: this.script.line(l)!.runs }] : []));
    return this.do((pen) => pen.apply({ above: this.above(id), before: [id, next], after: [{ id, element: this.script.line(id)!.element, pieces }] }));
  }

  takeOut(...ids: string[]): Deed[] {
    return this.do((pen) => pen.apply({ above: this.above(ids[0]!), before: ids, after: [] }));
  }

  undo(deeds: Deed[]): Deed[] {
    return this.do((pen) => pen.takeBack(deeds));
  }

  get text(): string {
    return this.script.lines.map((l) => runsText(l.runs)).join(' / ');
  }
}

const write = (...lines: ScriptLine[]): Writer => {
  const first = new Writer();
  first.doc.transact(() => new Pen(first.script, null, 'placed').rewrite(lines));
  return first;
};

/** Two people who start with the same script. */
const two = (...lines: ScriptLine[]): [Writer, Writer] => {
  const ann = write(...lines);
  return [ann, new Writer(ann)];
};

const sync = (a: Writer, b: Writer): string => {
  a.get(b);
  b.get(a);
  a.get(b);
  expect(a.text).toBe(b.text);
  const fresh = new ScriptDoc(a.doc);
  expect(fresh.read()).toEqual(a.script.read());
  fresh.destroy();
  return a.text;
};

describe('numbers of characters', () => {
  it('cuts, joins and compares runs', () => {
    const runs: IdRun[] = [[1, 0, 5], [2, 10, 3], [1, 5, 2]];
    expect(joinIds([[1, 0, 2]], [[1, 2, 3]], [[2, 0, 1]])).toEqual([[1, 0, 5], [2, 0, 1]]);
    expect(sliceIds(runs, 3, 7)).toEqual([[1, 3, 2], [2, 10, 2]]);
    expect(indexOfId(runs, [1, 6])).toBe(9);
    expect(indexOfId(runs, [2, 13])).toBe(-1);
    expect(idAt(runs, 5)).toEqual([2, 10]);
    expect(idAt(runs, 10)).toBeNull();
    expect(inBoth(runs, [[2, 11, 9], [1, 4, 2]])).toEqual([[1, 4, 1], [2, 11, 2], [1, 5, 1]]);
    expect(notIn(runs, [[2, 11, 9], [1, 4, 2]])).toEqual([[1, 0, 4], [2, 10, 1], [1, 6, 1]]);
    const set = new IdSet([[1, 3, 2], [1, 0, 1], [1, 1, 1]]);
    expect(partition([[1, 0, 6]], set)).toEqual([
      { run: [1, 0, 2], shared: true },
      { run: [1, 2, 1], shared: false },
      { run: [1, 3, 2], shared: true },
      { run: [1, 5, 1], shared: false },
    ]);
  });

  it('finds what can stay where it is', () => {
    expect(longestRising([3, 0, 1, 2, 5, 4])).toHaveLength(4);
    expect(longestRising([])).toEqual([]);
    expect(longestRising([2, 1, 0])).toHaveLength(1);
  });

  it('follows text that was put back, and counts it once when two people did so', () => {
    const copies = new Copies([
      { was: [[1, 0, 5]], now: [[2, 0, 5]] },
      { was: [[2, 1, 2]], now: [[3, 0, 2]] },
      { was: [[1, 3, 4]], now: [[4, 0, 4]] },
    ]);
    expect(copies.now([[1, 0, 9]])).toEqual([[2, 0, 1], [3, 0, 2], [2, 3, 2], [4, 2, 2], [1, 7, 2]]);
    expect(copies.end([2, 2])).toEqual([3, 1]);
    // The ones that are too many stand for those that count.
    expect(copies.extra).toEqual([[4, 0, 2]]);
    expect(copies.end([4, 1])).toEqual([2, 4]);
    // All of them know what they were at first.
    expect(copies.first([[3, 0, 2], [4, 0, 4], [7, 0, 1]])).toEqual([[1, 1, 6], [7, 0, 1]]);
  });

  it('also counts it once when one of them erased it and put it back again', () => {
    const copies = new Copies([
      { was: [[1, 0, 5]], now: [[2, 0, 5]] },
      { was: [[1, 0, 5]], now: [[4, 0, 5]] },
      { was: [[4, 0, 5]], now: [[4, 9, 5]] },
      { was: [[2, 0, 5]], now: [[2, 9, 5]] },
    ]);
    expect(copies.extra).toEqual([[4, 0, 5], [4, 9, 5]]);
    expect(copies.end([4, 11])).toEqual([2, 11]);
    expect(copies.end([1, 2])).toEqual([2, 11]);
  });

  it('is not put off by nonsense', () => {
    const copies = new Copies([
      { was: [[1, 0, 5]], now: [[1, 0, 5]] },
      { was: [[2, 0, 1]], now: [[3, 0, 1]] },
      { was: [[3, 0, 1]], now: [[2, 0, 1]] },
      { was: [[5, 0, 2]], now: [[6, 0, 1]] },
      { was: 'x', now: null },
      null,
    ] as never);
    expect(copies.end([1, 1])).toEqual([1, 1]);
    expect(copies.end([2, 0])).toEqual([3, 0]);
    expect(copies.end([5, 0])).toEqual([5, 0]);
  });

  it('does not grow without end when broken data says the same many times', () => {
    // Each of these would make the lists several times as long as the one before.
    const same = { was: [[1, 0, 2], [1, 5, 2]], now: [[2, 0, 4]] };
    const twice = Array.from({ length: 60 }, (_, i) => ({ was: [[i + 2, 0, 2 ** i], [i + 2, 0, 2 ** i]], now: [[i + 3, 0, 2 ** (i + 1)]] }));
    const all = Array.from({ length: 60 }, (_, i) => ({ was: Array.from({ length: i + 1 }, (_, k) => [100 + k, 0, 2 ** k]), now: [[101 + i, 0, 2 ** (i + 1) - 1]] }));
    const began = performance.now();
    const copies = new Copies([...Array.from({ length: 60 }, () => same), ...twice, { was: [[1, 9, 1]], now: [[100, 0, 1]] }, ...all] as never);
    expect(copies.extra).toEqual([]);
    expect(copies.now([[1, 0, 10]])).toHaveLength(5);
    expect(performance.now() - began).toBeLessThan(1000);
  });
});

describe('comparing text', () => {
  it('finds the one change', () => {
    expect(diffText('the dog', 'the big dog')).toEqual({ start: 4, removed: 0, inserted: 'big ' });
    expect(diffText('same', 'same')).toBeNull();
    expect(diffText('aaa', 'aaaa')).toEqual({ start: 3, removed: 0, inserted: 'a' });
  });

  it('never cuts an emoji in half', () => {
    // These two share their first half.
    expect(diffText('a😀b', 'a😁b')).toEqual({ start: 1, removed: 2, inserted: '😁' });
    expect(diffText('😀', '😀😀')).toEqual({ start: 2, removed: 0, inserted: '😀' });
    // And these their second.
    expect(diffText('x\u{1F600}', 'x\u{1FA00}')).toEqual({ start: 1, removed: 2, inserted: '\u{1FA00}' });
  });

  it('finds where bold differs', () => {
    expect(differingMarks([{ text: 'abc' }], [{ text: 'a' }, { text: 'b', marks: ['bold'] }, { text: 'c' }], 'bold')).toEqual([[1, 2, true]]);
    expect(differingMarks([{ text: 'abc', marks: ['bold'] }], [{ text: 'abc' }], 'bold')).toEqual([[0, 3, false]]);
    expect(differingMarks([{ text: 'abc' }], [{ text: 'abc' }], 'italic')).toEqual([]);
  });
});

describe('what two people do at the same moment', () => {
  it('a word typed at the end of a line stays whole and on that line when somebody presses Enter there', () => {
    // Which of the two Yjs puts first depends on random numbers, so try many times.
    for (let i = 0; i < 200; i++) {
      const [ann, ben] = two(line('1', 'one'), line('2', 'two'));
      ann.split('1', 3, 'n');
      ann.write('n', 'ann');
      for (const text of ['oneb', 'onebe', 'oneben']) ben.write('1', text);
      expect(sync(ann, ben)).toBe('oneben / ann / two');
    }
  });

  it('typing right where somebody presses Enter stays with the first half', () => {
    for (let i = 0; i < 200; i++) {
      const [ann, ben] = two(line('1', 'one two'));
      ann.split('1', 3, 'n');
      ben.write('1', 'one! two');
      ben.write('1', 'one!? two');
      expect(sync(ann, ben)).toBe('one!? /  two');
    }
  });

  it('two words typed in the same place are both whole', () => {
    for (let i = 0; i < 200; i++) {
      const [ann, ben] = two(line('1', 'on'));
      for (const text of ['onA', 'onAn', 'onAnn']) ann.write('1', text);
      for (const text of ['onB', 'onBe', 'onBen']) ben.write('1', text);
      expect(['onAnnBen', 'onBenAnn']).toContain(sync(ann, ben));
    }
  });

  it('both press Enter in the same place: one new line', () => {
    const [ann, ben] = two(line('1', 'one two'), line('2', 'three'));
    ann.split('1', 3, 'a');
    ben.split('1', 3, 'b');
    expect(sync(ann, ben)).toBe('one /  two / three');
  });

  it('both press Enter at the end of a line: both get theirs', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two'));
    ann.split('1', 3, 'a');
    ben.split('1', 3, 'b');
    expect(sync(ann, ben)).toBe('one /  /  / two');
  });

  it('a line that somebody writes in comes back whole when it was taken out', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two'), line('3', 'three'));
    ann.takeOut('2');
    ben.write('2', 'two more');
    expect(sync(ann, ben)).toBe('one / two more / three');
  });

  it('a line that was joined and taken out comes back whole as well', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two'), line('3', 'three'));
    ann.join('1', '2');
    ben.get(ann);
    ann.takeOut('1');
    ben.write('1', 'onetwo more');
    expect(sync(ann, ben)).toBe('onetwo more / three');
  });

  it('the half that somebody splits off goes along when the line is taken out', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two and a half'), line('3', 'three'));
    ann.takeOut('2');
    ben.split('2', 3, 'n');
    expect(sync(ann, ben)).toBe('one / three');
    // But not when something is written in it.
    ben.do((pen) => pen.bringBack('n'));
    expect(sync(ann, ben)).toBe('one / two /  and a half / three');
  });

  it('joining a line to one that is taken out leaves it a line, and nothing else changes', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two'), line('3', 'three'), line('4', 'four'));
    ann.join('2', '3');
    ben.takeOut('2');
    expect(sync(ann, ben)).toBe('one / three / four');
    ann.write('3', 'three!');
    expect(sync(ann, ben)).toBe('one / three! / four');
  });

  it('text that both put back is there once', () => {
    const [ann, ben] = two(line('1', 'one two three'));
    const erased = ann.write('1', 'one three');
    ben.get(ann);
    ann.undo(erased);
    ben.undo(erased);
    expect(sync(ann, ben)).toBe('one two three');
  });

  it('text that both put back stays there once when it is erased, put back and split again', () => {
    for (let i = 0; i < 20; i++) {
      const [ann, ben] = two(line('1', 'one two three'));
      const erased = ann.write('1', 'one three');
      ben.get(ann);
      ann.undo(ann.undo(ann.undo(erased)));
      ben.undo(ben.undo(ben.undo(erased)));
      expect(sync(ann, ben)).toBe('one two three');
      ann.split('1', 4, 'n');
      expect(sync(ann, ben)).toBe('one  / two three');
    }
  });

  it('text that one of them put back and erased again can still be put back by the other', () => {
    const [ann, ben] = two(line('1', 'one two three'));
    const erased = ann.write('1', 'one three');
    ben.get(ann);
    ben.undo(erased);
    ben.write('1', 'one three');
    ann.get(ben);
    ann.undo(erased);
    expect(sync(ann, ben)).toBe('one two three');
  });

  it('two moves of the same lines: the later one counts, nothing is there twice', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two'), line('3', 'three'), line('4', 'four'));
    ann.do((pen) => pen.move(['3'], null));
    ben.do((pen) => pen.move(['3', '4'], '1'));
    expect(sync(ann, ben).split(' / ').sort()).toEqual(['four', 'one', 'three', 'two']);
  });

  it('a move that arrives before the lines it is about counts as soon as they are there', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two'), line('3', 'three'));
    const before = Y.encodeStateVector(ben.doc);
    ben.do((pen) => pen.move(['1'], '3'));
    expect(ben.text).toBe('two / three / one');
    const late = new Writer();
    Y.applyUpdate(late.doc, Y.encodeStateAsUpdate(ben.doc, before));
    expect(late.text).toBe('');
    late.get(ann);
    expect(late.text).toBe('two / three / one');
  });

  it('a line put in where lines are being moved stays with its neighbours', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two'), line('3', 'three'), line('4', 'four'));
    ann.do((pen) => pen.move(['2', '3'], '4'));
    ben.split('2', 3, 'n');
    ben.write('n', 'new');
    expect(sync(ann, ben)).toBe('one / four / two / new / three');
  });
});

describe('undo', () => {
  it('leaves what others wrote inside', () => {
    const [ann, ben] = two(line('1', 'one'));
    const enter = ann.split('1', 3, 'n');
    const typed = ann.write('n', 'mine');
    ben.get(ann);
    ben.write('n', 'mi-yours-ne');
    ann.get(ben);
    ann.undo(typed);
    expect(sync(ann, ben)).toBe('one / -yours-');
    ann.undo(enter);
    expect(sync(ann, ben)).toBe('one / -yours-');
  });

  it('puts erased text back in place after the line was split, joined and moved', () => {
    const [ann, ben] = two(line('1', 'one two three'), line('2', 'four'), line('3', 'five'));
    const erased = ann.write('1', 'one three');
    ben.get(ann);
    ben.split('1', 4, 'n');
    ben.do((pen) => pen.move(['1', 'n'], '3'));
    sync(ann, ben);
    const redo = ann.undo(erased);
    expect(sync(ann, ben).replaceAll(' / ', '')).toBe('fourfiveone two three');
    ann.undo(redo);
    expect(sync(ann, ben)).toBe('four / five / one  / three');
  });

  it('brings everything back that was erased in one go, with bold and joined lines', () => {
    const bold: MarkName[] = ['bold'];
    const lines: ScriptLine[] = [line('1', 'one'), { id: '2', element: 'dialogue', runs: [{ text: 'tw' }, { text: 'o', marks: bold }] }, line('3', 'three')];
    const ann = write(...lines);
    const deeds = ann.do((pen) =>
      pen.apply({ above: null, before: ['1', '2', '3'], after: [{ id: '1', element: 'action', pieces: [{ ids: ann.ids('1', 0, 1), runs: [{ text: 'o' }] }, { ids: ann.ids('3', 3), runs: [{ text: 'ee' }] }] }] }),
    );
    expect(ann.text).toBe('oee');
    ann.undo(deeds);
    expect(ann.script.read()).toEqual(lines);
  });

  it('does nothing when a colleague has removed what it is about', () => {
    const [ann, ben] = two(line('1', 'one'), line('2', 'two'));
    const typed = ann.write('2', 'two!');
    ben.get(ann);
    ben.write('2', 'two');
    ann.get(ben);
    expect(ann.undo(typed)).toEqual([]);
    const element = ann.do((pen) => pen.setElement('1', 'character'));
    ben.get(ann);
    ben.do((pen) => pen.setElement('1', 'dialogue'));
    ann.get(ben);
    ann.undo(element);
    expect(ann.script.line('1')!.element).toBe('dialogue');
  });

  it('makes one line of two again after another line break has come and gone in front of it', () => {
    const [ann, ben] = two(line('1', 'one two three'));
    const enter = ann.split('1', 8, 'n');
    ben.get(ann);
    ben.split('1', 4, 'm');
    ben.write('m', '');
    ben.join('1', 'm');
    expect(sync(ann, ben)).toBe('one  / three');
    const redo = ann.undo(enter);
    expect(sync(ann, ben)).toBe('one three');
    ann.undo(redo);
    expect(sync(ann, ben)).toBe('one  / three');
  });

  it.each([false, true])('the same when half of what was pasted in front of it has been taken out (put back before: %s)', (putBack) => {
    const [ann, ben] = two(line('1', 'one two'));
    const [left, right] = [0, 4].map((at): Piece => ({ ids: ann.ids('1', at, at + 4), runs: [{ text: 'one two'.slice(at, at + 4) }] }));
    const pasted = ann.do((pen) =>
      pen.apply({ above: null, before: ['1'], after: [{ id: '1', element: 'action', pieces: [left!, { runs: [{ text: 'Hall' }] }] }, { id: 'n', element: 'action', pieces: [{ runs: [{ text: 'Bar ' }] }, right!] }] }),
    );
    ben.get(ann);
    if (putBack) ben.undo(ben.write('1', 'one '));
    ben.split('1', 6, 'm');
    ben.takeOut('m');
    expect(sync(ann, ben)).toBe('one Ha / Bar two');
    ann.undo(pasted);
    expect(sync(ann, ben)).toBe('one two');
  });

  it('leaves two lines joined when what was typed over them was split', () => {
    const ann = write(line('1', 'one '), line('2', 'two'));
    ann.join('1', '2');
    const step = [ann.write('1', 'xy'), ann.split('1', 1, 'n')].flat();
    expect(ann.text).toBe('x / y');
    const redo = ann.undo(step);
    expect(ann.text).toBe('one two');
    ann.undo(redo);
    expect(ann.text).toBe('x / y');
  });

  it('leaves a line joined to a letter that comes back in another place than the one it is stored in', () => {
    const ann = write(line('1', 'top'), line('2', 'one two'));
    ann.join('1', '2');
    const [left, right] = ([[0, 2], [5, 10]] as const).map(([from, to]): Piece => ({ ids: ann.ids('1', from, to), runs: [{ text: 'topone two'.slice(from, to) }] }));
    const typed = (text: string): Piece => ({ runs: [{ text }] });
    const pasted = ann.do((pen) => pen.apply({ above: null, before: ['1'], after: [{ id: '1', element: 'action', pieces: [left!, typed('A')] }, { id: 'n', element: 'action', pieces: [typed('B'), right!] }] }));
    const rest: Piece = { ids: ann.ids('n', 2), runs: [{ text: ' two' }] };
    const again = ann.do((pen) => pen.apply({ above: null, before: ['1', 'n'], after: [{ id: '1', element: 'action', pieces: [typed('xy')] }, { id: 'n', element: 'action', pieces: [typed('z'), rest] }] }));
    const step = [pasted, again, ann.split('1', 1, 'm')].flat();
    expect(ann.text).toBe('x / y / z two');
    const redo = ann.undo(step);
    expect(ann.text).toBe('topone two');
    ann.undo(redo);
    expect(ann.text).toBe('x / y / z two');
  });

  it('brings nothing back that the same step had written and erased, also when a line break has come and gone in front of it', () => {
    const ann = write(line('1', 'one two'));
    const step = [ann.write('1', 'one 1two'), ann.write('1', 'xy'), ann.split('1', 1, 'n')].flat();
    expect(ann.text).toBe('x / y');
    const redo = ann.undo(step);
    expect(ann.text).toBe('one two');
    ann.undo(redo);
    expect(ann.text).toBe('x / y');
  });

  it('puts words back in their order when they come back one after the other, and a line break has come and gone in front of them', () => {
    const ann = write(line('1', 'one two'));
    const over = ann.write('1', '12two');
    const again = [ann.write('1', '1345'), ann.split('1', 2, 'n')].flat();
    expect(ann.text).toBe('13 / 45');
    ann.undo(again);
    expect(ann.text).toBe('12two');
    ann.undo(over);
    expect(ann.text).toBe('one two');
  });

  it('makes one line of two again when somebody has taken out what was pasted between them', () => {
    const [ann, ben] = two(line('1', 'one two'));
    const [left, right] = [0, 4].map((at): Piece => ({ ids: ann.ids('1', at, at + 4), runs: [{ text: 'one two'.slice(at, at + 4) }] }));
    const typed = (text: string): Piece => ({ runs: [{ text }] });
    const pasted = ann.do((pen) =>
      pen.apply({ above: null, before: ['1'], after: [{ id: '1', element: 'action', pieces: [left!, typed('A')] }, { id: 'm', element: 'action', pieces: [typed('B')] }, { id: 'n', element: 'action', pieces: [typed('C'), right!] }] }),
    );
    ben.get(ann);
    const out = ben.takeOut('m');
    expect(sync(ann, ben)).toBe('one A / Ctwo');
    const redo = ann.undo(pasted);
    expect(sync(ann, ben)).toBe('one two');
    ann.undo(redo);
    expect(sync(ann, ben)).toBe('one A / Ctwo');
    ben.undo(out);
    expect(sync(ann, ben)).toBe('one A / B / Ctwo');
  });

  it('comes to an end when a line of a paste was moved in front of the first one, joined to it and emptied', () => {
    const [ann, ben] = two(line('1', 'one two'));
    const [left, right] = [0, 4].map((at): Piece => ({ ids: ann.ids('1', at, at + 4), runs: [{ text: 'one two'.slice(at, at + 4) }] }));
    const typed = (text: string): Piece => ({ runs: [{ text }] });
    const pasted = ann.do((pen) =>
      pen.apply({ above: null, before: ['1'], after: [{ id: '1', element: 'action', pieces: [left!, typed('A')] }, { id: 'm', element: 'action', pieces: [typed('B')] }, { id: 'n', element: 'action', pieces: [typed('C'), right!] }] }),
    );
    ben.get(ann);
    ben.do((pen) => pen.move(['m'], null));
    ben.join('m', '1');
    expect(sync(ann, ben)).toBe('Bone A / Ctwo');
    ben.write('m', 'BA');
    sync(ann, ben);
    ann.undo(pasted);
    expect(sync(ann, ben)).toBe('two');
  });

  it('puts lines that were moved from different places back where each of them was', () => {
    const ann = write(...[1, 2, 3, 4, 5, 6].map((n) => line(`${n}`, `${n}`)));
    const deeds = ann.do((pen) => pen.move(['2', '5'], '6'));
    expect(ann.text).toBe('1 / 3 / 4 / 6 / 2 / 5');
    ann.undo(deeds);
    expect(ann.text).toBe('1 / 2 / 3 / 4 / 5 / 6');
  });
});

describe('going back to a version', () => {
  const start = [line('a', 'INT. HOUSE', 'sceneHeading'), line('b', 'Hello there'), line('c', 'You', 'character'), line('d', 'Yes 😀 no', 'dialogue')];

  it('makes the script read like it again, whatever happened', () => {
    for (const numbered of [true, false]) {
      const ann = write(...start);
      const version = numbered ? ann.script.version() : ann.script.read();
      ann.write('b', 'Hel there, all');
      ann.join('b', 'c');
      ann.split('d', 3, 'n');
      ann.do((pen) => pen.move(['n'], null));
      ann.takeOut('a');
      ann.do((pen) => pen.setElement('d', 'shot'));
      ann.do((pen) => pen.rewrite(JSON.parse(JSON.stringify(version))));
      expect(ann.script.read()).toEqual(start);
    }
  });

  it('knows by the numbers which letters are the old ones', () => {
    const ann = write(...start);
    const version = ann.script.version();
    const [h, there] = [ann.char('b', 0), ann.char('b', 6)];
    ann.write('b', 'Hello Hello there');
    ann.write('b', 'Hello ');
    ann.split('b', 3, 'n');
    ann.do((pen) => pen.rewrite(version));
    expect(ann.script.read()).toEqual(start);
    expect(ann.char('b', 0)).toEqual(h);
    expect(findPlace(ann.script, there, 'before')).toEqual({ line: 'b', offset: 6, state: 'here' });
  });

  it('leaves what somebody is typing at that moment', () => {
    const [ann, ben] = two(...start);
    const version = ann.script.version();
    ann.write('b', 'Hello there and more');
    ann.takeOut('c');
    ben.write('c', 'You two');
    ann.do((pen) => pen.rewrite(version));
    expect(sync(ann, ben)).toBe('INT. HOUSE / Hello there / You two / Yes 😀 no');
  });

  it('also takes apart what somebody joined and took out while a colleague worked in it', () => {
    for (const [a, b] of [[5, 9], [9, 5]] as const) {
      for (const meanwhile of [(ann: Writer) => ann.takeOut('c'), (ann: Writer) => ann.write('c', 'See you, Ann')]) {
        const [ann, ben] = two(...start);
        [ann.doc.clientID, ben.doc.clientID] = [a, b];
        const version = ann.script.version();
        meanwhile(ann);
        ben.write('c', 'See you, Ben');
        ben.join('b', 'c');
        ben.takeOut('b');
        sync(ann, ben);
        ann.do((pen) => pen.rewrite(version));
        const reads = (lines: readonly ScriptLine[]) => lines.map(({ element, runs }) => ({ element, runs }));
        expect(reads(ann.script.read())).toEqual(reads(start));
      }
    }
  });

  it('leaves a line as it is that was taken out with words that the version does not have', () => {
    const texts = 'INT. HOUSE / Hello there / You / Yes 😀 no';
    const cases: [string, (ann: Writer) => void, string][] = [
      ['with words of its own', (ann) => ann.write('b', 'Hello there, all'), 'Hello there, all'],
      ['in which nothing is left of what the version has', (ann) => ann.write('b', 'Good day'), 'Good day'],
      ['that another one with new words was joined to', (ann) => (ann.write('c', 'You two'), ann.join('b', 'c')), 'Hello thereYou two'],
    ];
    for (const [what, change, words] of cases) {
      for (const numbered of [true, false]) {
        const ann = write(...start);
        const version = numbered ? ann.script.version() : ann.script.read();
        change(ann);
        ann.takeOut('b');
        ann.do((pen) => pen.rewrite(version));
        expect(ann.text, what).toBe(texts);
        // Going back once more has nothing to do any more.
        const before = Y.encodeStateAsUpdate(ann.doc);
        ann.do((pen) => pen.rewrite(version));
        expect(Y.encodeStateAsUpdate(ann.doc), what).toEqual(before);
        ann.do((pen) => pen.bringBack('b'));
        expect(ann.script.lines.map((l) => runsText(l.runs)), what).toContain(words);
      }
    }
  });

  it('does not write anything when nothing is different', () => {
    const ann = write(...start);
    const before = Y.encodeStateAsUpdate(ann.doc);
    ann.do((pen) => pen.rewrite(ann.script.version()));
    ann.do((pen) => pen.rewrite(ann.script.read()));
    expect(Y.encodeStateAsUpdate(ann.doc)).toEqual(before);
  });
});

describe('places', () => {
  it('follow a letter through Enter, joining, moving, erasing and Undo', () => {
    const ann = write(line('1', 'one two'), line('2', 'three'), line('3', 'four'));
    const w = ann.char('1', 5);
    const at = () => findPlace(ann.script, w, 'before');
    expect(at()).toEqual({ line: '1', offset: 5, state: 'here' });
    ann.split('1', 4, 'n');
    expect(at()).toEqual({ line: 'n', offset: 1, state: 'here' });
    ann.do((pen) => pen.move(['n'], '3'));
    ann.join('3', 'n');
    expect(ann.text).toBe('one  / three / fourtwo');
    expect(at()).toEqual({ line: '3', offset: 5, state: 'here' });
    const erased = ann.write('3', 'four');
    expect(at()).toEqual({ line: '3', offset: 4, state: 'erased' });
    ann.undo(erased);
    expect(at()).toEqual({ line: '3', offset: 5, state: 'here' });
    ann.takeOut('3');
    expect(at()).toEqual({ line: '2', offset: 5, state: 'removed' });
  });

  it('of a commented stretch: it stays on words that replace others, and goes when they are erased', () => {
    const ann = write(line('1', 'my BOB is here'), line('2', 'two'), line('3', 'three'));
    const stretch = (from: CharId, to: CharId) => {
      const found = findStretch(ann.script, from, to);
      if (!found) return null;
      const { from: a, to: b } = found;
      return a.line === b.line ? runsText(ann.script.line(a.line)!.runs).slice(a.offset, b.offset) : `${a.line}:${a.offset}-${b.line}:${b.offset}`;
    };
    const [b, o, e] = [ann.char('1', 3), ann.char('1', 5), ann.char('1', 13)];
    expect(stretch(b, o)).toBe('BOB');
    const replaced = ann.write('1', 'my Rita is here');
    expect(stretch(b, o)).toBe('Rita');
    expect(stretch(b, e)).toBe('Rita is here');
    ann.undo(replaced);
    expect(stretch(b, o)).toBe('BOB');
    ann.write('1', 'my is here');
    expect(stretch(b, o)).toBe(null);
    expect(stretch(b, e)).toBe('is here');
    // Over several lines, also when the first one is taken out or the last one is moved to the top.
    const [first, last] = [ann.char('2', 1), ann.char('3', 2)];
    expect(stretch(first, last)).toBe('2:1-3:3');
    ann.do((pen) => pen.move(['3'], null));
    expect(stretch(first, last)).toBe('wo');
    ann.do((pen) => pen.move(['3'], '2'));
    ann.takeOut('2');
    expect(stretch(first, last)).toBe('1:10-3:3');
    ann.takeOut('3');
    expect(stretch(first, last)).toBe(null);
  });

  it('can be written down and read again', () => {
    expect(idFromText(idToText([4294967295, 12]))).toEqual([4294967295, 12]);
    for (const text of ['', '1', '1.x', '1.2.3', 'AAEC', '1.-2']) expect(idFromText(text)).toBe(null);
  });

  it('tell which letter is on the left', () => {
    const ann = write(line('1', 'one'));
    const one = ann.script.line('1')!;
    expect(leftOf(one, 0)).toEqual(one.start);
    expect(leftOf(one, 2)).toEqual(ann.char('1', 1));
  });
});

describe('what is stored', () => {
  it('keeps emoji and other letters outside the usual range whole', () => {
    const [ann, ben] = two(line('1', 'a😀b'), line('2', '日本 é ß'));
    ann.write('1', 'a😁b');
    ben.write('1', 'a😀b👩‍🚀');
    ben.split('2', 2, 'n');
    expect(sync(ann, ben)).toBe('a😁b👩‍🚀 / 日本 /  é ß');
    expect(ann.text).not.toContain('\ufffd');
  });

  it('reads the same whatever arrives first', () => {
    const [ann, ben] = two(line('1', 'one two'), line('2', 'three'), line('3', 'four'), line('4', 'five'));
    // Both put the same word back, one of them moves lines, the other joins two and takes one out.
    const erased = ann.write('1', 'one ');
    ben.get(ann);
    ann.undo(erased);
    ben.undo(erased);
    ann.do((pen) => pen.move(['1'], '4'));
    ben.join('2', '3');
    ben.takeOut('4');
    const text = sync(ann, ben);
    expect(ann.script.copies().extra.length).toBeGreaterThan(0);
    const all = Y.decodeStateVector(Y.encodeStateVector(ann.doc));
    for (const last of all.keys()) {
      const late = new Writer();
      Y.applyUpdate(late.doc, Y.encodeStateAsUpdate(ann.doc, Y.encodeStateVector(new Map([[last, all.get(last)!]]))));
      late.script.layout();
      late.get(ann);
      expect(late.text).toBe(text);
      expect(late.script.read()).toEqual(ann.script.read());
    }
  });

  it('is only tidied in ways that nobody sees', () => {
    const [ann, ben] = two(line('1', 'one two'), line('2', 'three'));
    const erased = ann.write('1', 'one');
    ben.get(ann);
    ann.undo(erased);
    ben.undo(erased);
    ann.takeOut('2');
    ben.write('2', 'three!');
    const text = sync(ann, ben);
    expect(isUntidy(ann.script)).toBe(true);
    ann.doc.transact(() => tidy(ann.script));
    expect(isUntidy(ann.script)).toBe(false);
    expect(sync(ann, ben)).toBe(text);
  });

  it('never makes the script unreadable, whatever is in it', () => {
    const ann = write(line('1', 'one'), line('2', 'two'), line('3', 'three'));
    const [one, two, three] = ann.script.layout().segments;
    ann.doc.transact(() => {
      ann.script.moves.push([null, 7, { at: 'x' }, { at: 1, lines: [['1']], after: '' }, { at: 2, lines: [['no', 'such']], after: 'line' }, { at: Infinity, lines: [['1', '2']], after: '' }] as never[]);
      ann.script.copied.push([null, { was: 'x' }, { was: [[1, 2, 3]], now: [] }, { was: [[-1, 0, 1]], now: [[1, 1, 1]] }] as never[]);
      one!.map.set('off', 'nonsense');
      two!.map.set('off', { to: [1, 2, 3] });
      three!.map.set('off', { gone: 'x' });
      two!.map.set('element', 'song');
      ann.script.text.insertEmbed(0, { image: 'x' });
      ann.script.text.insert(0, 'before everything');
    });
    expect(ann.text).toBe('one / two / three');
    expect(ann.script.line('2')!.element).toBe('action');
    // Two lines with the same id both stay.
    ann.doc.transact(() => two!.map.set('id', '1'));
    expect(ann.text).toBe('one / two / three');
    expect(new Set(ann.script.lines.map((l) => l.id)).size).toBe(3);
    ann.doc.transact(() => two!.map.set('id', '2'));
    expect(ann.script.lines.map((l) => l.id)).toEqual(['1', '2', '3']);
  });
});
