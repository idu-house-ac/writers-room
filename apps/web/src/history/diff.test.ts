import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_TITLE_PAGE, FEATURE_PROFILE, type ElementType, type MarkName, type SheetLine } from '@writers-room/shared';
import { asShown, diffScripts, diffSummary, diffTitlePages, diffWords } from './diff';

/** "The *bell* rings": the word between the stars has the mark. */
function line(element: ElementType, text: string, mark: MarkName = 'bold'): SheetLine {
  return { element, runs: text.split('*').flatMap((part, i) => (!part ? [] : [i % 2 ? { text: part, marks: [mark] } : { text: part }])) };
}
const action = (text: string, mark?: MarkName) => line('action', text, mark);

describe('diffWords', () => {
  it('marks removed and added words', () => {
    expect(diffWords('the cat sat', 'the dog sat down')).toEqual([
      { op: 'same', text: 'the ' },
      { op: 'del', text: 'cat' },
      { op: 'add', text: 'dog' },
      { op: 'same', text: ' sat' },
      { op: 'add', text: ' down' },
    ]);
  });
  it('handles identical and empty strings', () => {
    expect(diffWords('x', 'x')).toEqual([{ op: 'same', text: 'x' }]);
    expect(diffWords('', 'new')).toEqual([{ op: 'add', text: 'new' }]);
  });
});

describe('diffScripts', () => {
  const read = (before: SheetLine[], after: SheetLine[]) => diffScripts(before, after).map(({ op, pieces }) => [op, (pieces.some((p) => p.op !== 'del') ? pieces.filter((p) => p.op !== 'del') : pieces).map((p) => p.runs.map(({ text }) => text).join('')).join('')]);

  it('aligns lines and pairs replacements', () => {
    const before = [line('sceneHeading', 'INT. A - DAY'), action('One.'), action('Two.'), action('Three.')];
    const after = [line('sceneHeading', 'INT. A - DAY'), action('One, changed.'), action('Three.'), action('Four.')];
    expect(read(before, after)).toEqual([
      ['same', 'INT. A - DAY'],
      ['change', 'One, changed.'],
      ['del', 'Two.'],
      ['same', 'Three.'],
      ['add', 'Four.'],
    ]);
    expect(diffScripts(before, after)[1]!.pieces).toEqual([
      { op: 'del', runs: [{ text: 'One.' }] },
      { op: 'add', runs: [{ text: 'One, changed.' }] },
    ]);
  });
  it('takes a line that has become another element for a new one', () => {
    expect(diffScripts([action('BOB')], [line('character', 'BOB')]).map((x) => x.op)).toEqual(['del', 'add']);
  });
  it('compares a changed speech with itself, also when the line above it is gone', () => {
    const before = [action('He waits.'), line('character', 'TOMAS'), line('dialogue', 'One sock.')];
    const after = [line('character', 'NADIA'), line('dialogue', 'Two socks.')];
    expect(read(before, after)).toEqual([
      ['del', 'He waits.'],
      ['change', 'NADIA'],
      ['change', 'Two socks.'],
    ]);
  });
  it('takes headings in capitals and in small letters for the same', () => {
    const [a, b] = [line('sceneHeading', 'int. bar - *day*'), line('sceneHeading', 'INT. BAR - *DAY*')].map((l) => asShown([l], FEATURE_PROFILE));
    expect(diffScripts(a!, b!)).toEqual([{ op: 'same', element: 'sceneHeading', marks: [], pieces: [{ op: 'same', runs: [{ text: 'INT. BAR - ' }, { text: 'DAY', marks: ['bold'] }] }] }]);
  });
});

describe('bold, italics and underlines', () => {
  const said = (before: SheetLine, after: SheetLine) => diffScripts([before], [after]).map(({ op, marks }) => [op, ...marks]);

  it('are a change of the line, and it is said which one', () => {
    expect(said(action('The bell rings.'), action('The *bell* rings.'))).toEqual([['marks', 'now bold']]);
    expect(said(action('The *bell* rings.', 'italic'), action('The bell rings.'))).toEqual([['marks', 'no longer in italics']]);
    expect(said(action('The bell rings.'), action('*The bell rings.*', 'underline'))).toEqual([['marks', 'now underlined']]);
    expect(said(action('The *bell* rings.'), action('The *bell* rings.', 'underline'))).toEqual([['marks', 'no longer bold', 'now underlined']]);
    expect(said(action('The *bell* rings.'), action('*The* bell rings.'))).toEqual([['marks', 'other words bold']]);
  });
  it('are shown on the very words that look different now', () => {
    expect(diffScripts([action('The bell *rings.*')], [action('The *bell rings.*')])[0]!.pieces).toEqual([
      { op: 'same', runs: [{ text: 'The ' }] },
      { op: 'marks', runs: [{ text: 'bell ', marks: ['bold'] }], was: [{ text: 'bell ' }] },
      { op: 'same', runs: [{ text: 'rings.', marks: ['bold'] }] },
    ]);
  });
  it('do not count where nobody can see them', () => {
    expect(said(action('The *bell* rings.'), action('The *bell *rings.'))).toEqual([['same']]);
    expect(said(action('The *bell* rings.', 'underline'), action('The *bell *rings.', 'underline'))).toEqual([['marks', 'now underlined']]);
  });
  it('stay on the words of a line that has other words as well', () => {
    const [block] = diffScripts([action('The *old* bell rings.')], [action('The bell *rings.*')]);
    expect(block).toEqual({
      op: 'change',
      element: 'action',
      marks: ['now bold'],
      pieces: [
        { op: 'same', runs: [{ text: 'The ' }] },
        { op: 'del', runs: [{ text: 'old', marks: ['bold'] }, { text: ' ' }] },
        { op: 'same', runs: [{ text: 'bell ' }] },
        { op: 'marks', runs: [{ text: 'rings.', marks: ['bold'] }], was: [{ text: 'rings.' }] },
      ],
    });
  });
});

describe('two long versions', () => {
  afterEach(() => vi.unstubAllGlobals());
  let seed = 7;
  const random = (below: number) => (seed = (seed * 16807) % 2147483647) % below;
  /** Many lines are there more than once, as names are. */
  const script = (length: number) => Array.from({ length }, () => (random(2) ? line('character', `NAME ${random(9)}`) : action(`Line ${random(length)}`)));
  const longest = (a: string[], b: string[]) => {
    let row = new Array<number>(b.length + 1).fill(0);
    for (const item of a) {
      const next = [0];
      b.forEach((other, j) => next.push(item === other ? row[j]! + 1 : Math.max(row[j + 1]!, next[j]!)));
      row = next;
    }
    return row.at(-1);
  };

  it('are lined up as well as short ones', () => {
    const keys = (lines: SheetLine[]) => lines.map(({ element, runs }) => element + runs[0]!.text);
    const before = script(1500);
    const after = before.flatMap((l) => (random(8) ? [l] : random(2) ? [] : [action(`New ${random(99)}`), l]));
    for (const [a, b] of [[before, after], [after.slice(300), before], [before, script(1100)]] as const) {
      const blocks = diffScripts(a, b);
      expect(blocks.filter(({ op }) => op === 'same')).toHaveLength(longest(keys(a), keys(b))!);
      // Nothing is lost, and nothing is there twice.
      const textOf = (skip: 'add' | 'del') => blocks.map(({ pieces }) => pieces.filter(({ op }) => op !== skip).flatMap(({ runs }) => runs.map(({ text }) => text)).join('')).filter(Boolean);
      expect(textOf('add')).toEqual(a.map(({ runs }) => runs[0]!.text));
      expect(textOf('del')).toEqual(b.map(({ runs }) => runs[0]!.text));
    }
  });
  it('take no more room than is good for a phone', () => {
    let cells = 0;
    class Counted extends Uint32Array {
      constructor(length: number) {
        super(length);
        cells += length;
      }
    }
    vi.stubGlobal('Uint32Array', Counted);
    // The first line and the last one are different, and many in between.
    const before = script(5000);
    diffScripts([action('A'), ...before, action('B')], [action('C'), ...before.filter(() => random(20)), action('D')]);
    // One table for everything had 25 million.
    expect(cells).toBeLessThan(8_000_000);
  });
});

describe('the sentence above it', () => {
  const summary = (before: SheetLine[], after: SheetLine[]) => diffSummary(diffScripts(before, after));
  it('says how many lines are different, and how many of them only look different', () => {
    const before = [action('One.'), action('Two.'), action('Three.'), action('Four.')];
    expect(summary(before, before)).toBe('All lines are the same');
    expect(summary(before, [action('*One.*'), ...before.slice(1)])).toBe('1 changed (only bold, italics or underline), 0 added, 0 removed line');
    expect(summary(before, [action('*One.*'), action('Two and a half.'), ...before.slice(2), action('Five.')])).toBe('2 changed (1 of them only bold, italics or underline), 1 added, 0 removed lines');
  });
});

describe('title pages', () => {
  const page = { ...EMPTY_TITLE_PAGE, title: 'The Long Night', draft: 'First draft' };
  it('are compared field by field', () => {
    expect(diffTitlePages(page, { ...page, draft: 'Second draft', contact: 'Agency\n2 Road' })).toEqual([
      { label: 'Draft', was: 'First draft', now: 'Second draft' },
      { label: 'Contact', was: '', now: 'Agency\n2 Road' },
    ]);
    expect(diffTitlePages(page, { ...page })).toEqual([]);
  });
  it('are not said to be new when there were none yet', () => expect(diffTitlePages(null, page)).toEqual([]));
});
