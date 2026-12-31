import { describe, expect, it } from 'vitest';
import { breakPlaces, cellsOf, signsOf, wrapText, type BreakHint } from '../src/format/wrap';

const texts = (s: string, w: number) => wrapText(s, w).map((l) => l.text);

describe('wrapText', () => {
  it('keeps short text on one line', () => {
    expect(texts('Hello there.', 60)).toEqual(['Hello there.']);
    expect(texts('', 60)).toEqual(['']);
  });

  it('breaks at spaces and lets spaces hang past the edge', () => {
    expect(texts('one two three four', 8)).toEqual(['one two', 'three', 'four']);
    expect(texts('abcdefgh ijkl', 8)).toEqual(['abcdefgh', 'ijkl']);
    expect(texts('abcdefg ijkl', 8)).toEqual(['abcdefg', 'ijkl']);
  });

  it('breaks after a hyphen between letters', () => {
    expect(texts('mother-in-law arrives', 10)).toEqual(['mother-in-', 'law', 'arrives']);
  });

  it('hard-breaks a word longer than the column', () => {
    expect(texts('abcdefghijklmnop', 6)).toEqual(['abcdef', 'ghijkl', 'mnop']);
  });

  it('reports character offsets that tile the text', () => {
    const s = 'The quick brown fox jumps over the lazy dog, twice.';
    const lines = wrapText(s, 12);
    expect(lines[0]!.start).toBe(0);
    for (let i = 1; i < lines.length; i++) expect(lines[i]!.start).toBe(lines[i - 1]!.end);
    expect(lines[lines.length - 1]!.end).toBe(s.length);
    expect(lines.map((l) => s.slice(l.start, l.end).trimEnd())).toEqual(lines.map((l) => l.text));
  });

  it('never produces a line wider than the column, apart from hanging spaces', () => {
    const s = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.';
    for (const w of [5, 13, 35, 60]) {
      for (const l of texts(s, w)) expect(l.length).toBeLessThanOrEqual(w);
    }
  });

  it('begins in the middle and stops early', () => {
    const s = 'one two three four five';
    expect(wrapText(s, 8, 8).map(({ text }) => text)).toEqual(['three', 'four', 'five']);
    expect(wrapText(s, 8, 0, 2)).toEqual(wrapText(s, 8).slice(0, 2));
    expect(wrapText(s, 8, s.length)).toHaveLength(1);
  });
});

/** The text with a "·" wherever a line may end. */
const marked = (text: string) => {
  const places = new Set(breakPlaces(text));
  return Array.from({ length: text.length }, (_, i) => (places.has(i) ? '·' : '') + text[i]).join('');
};

describe('where a line may end', () => {
  it.each([
    // Behind a dash, never in front of one and never inside "--".
    'word—·word', 'word--·word', 'word---·1987', 'He ·was--·well, ·gone.', '“wait—” ·he', '"wait--" ·he', '“—·no', 'x–·y',
    // Behind the hyphen of a word that has two halves, but numbers and endings stay in one piece.
    'well-·worn', 'mother-·in-·law', '10-12', '555-0123', 'A-1', '-ing', '1–2',
    // Dots, and what belongs together in a script.
    'word…·word', '…and', 'word...word', 'INT./EXT. ·BAR', 'and/or', '24/7', '(beat)word', 'No?·Yes', 'No!Yes', 'a,b',
    // Money, addresses, and an e-mail address.
    '$20', '50%', '€5–·£3', 'me@example.org',
    // Languages without spaces between the words. Small signs do not begin a line.
    '漢·字', 'コー·ヒー', '「は·い」',
    // A space that is not to be a break.
    'No.\u00a05', 'Привет—·мир', 'Adéọlá--·Ọ̀ṣun',
  ])('%s', (example) => {
    expect(marked(example.replaceAll('·', ''))).toBe(example);
  });

  it('ends a line behind the dash when the next word has no room', () => {
    expect(texts('She waits--nobody comes.', 12)).toEqual(['She waits--', 'nobody', 'comes.']);
    expect(texts('She waits—nobody comes.', 12)).toEqual(['She waits—', 'nobody', 'comes.']);
    expect(texts('It is not over--', 15)).toEqual(['It is not', 'over--']);
  });

  it('tells the browser only where a line would end somewhere else otherwise', () => {
    const hints = (text: string, width: number) => {
      const found: BreakHint[] = [];
      wrapText(text, width, 0, Infinity, found);
      return found.map(({ at, to, kind }) => `${kind} ${text.slice(0, at)}|${text.slice(at, to)}`);
    };
    expect(hints('It is not over--', 60)).toEqual([]);
    // Every browser would put "10-" on the first line.
    expect(hints('Count to 10-12', 12)).toEqual(['hold Count to 10-|1']);
    expect(hints('It was 555—again', 11)).toEqual([]);
    expect(hints('Then it was 1987—again', 16)).toEqual(['hold Then it was 1987|—']);
  });
});

describe('the width of a text', () => {
  it('counts signs as people see them', () => {
    expect(cellsOf('INT. BAR - DAY')).toBe(14);
    // An accent that is a character of its own takes no room, and a picture that is made of several takes that of one.
    expect(['Ọ̀ṣun', 'e\u0301', '😀', '👨‍👩‍👧', '👍🏽', '🇩🇪', '漢字'].map(cellsOf)).toEqual([4, 1, 2, 2, 2, 2, 4]);
    expect(signsOf('a👍🏽é').map(({ from, to }) => [from, to])).toEqual([[0, 1], [1, 5], [5, 6]]);
    expect(texts('漢字漢字漢字', 5)).toEqual(['漢字', '漢字', '漢字']);
    expect(texts('👨‍👩‍👧👨‍👩‍👧', 2)).toEqual(['👨‍👩‍👧', '👨‍👩‍👧']);
  });

  it('keeps every character and every width, whatever stands beside what', () => {
    const signs = ['word', 'a', ' ', '  ', '-', '--', '—', '…', '"', '“', '”', '(', ')', '?', '!', '/', '1987', '€', '漢', 'ー', '😀', '👨‍👩‍👧', 'e\u0301', '\u00a0', '\u200b', '☎️', '🇩🇪', 'א'];
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 3000; round++) {
      const text = Array.from({ length: 1 + random(30) }, () => signs[random(signs.length)]!).join('');
      const width = 2 + random(30);
      const lines = wrapText(text, width);
      expect(lines.map(({ start, end }) => text.slice(start, end)).join('')).toBe(text);
      // Spaces hang over the edge, also when a sign that nobody sees stands behind them.
      for (const line of lines) expect(cellsOf(line.text.replace(/[ \u200b]+$/, ''))).toBeLessThanOrEqual(width);
      expect(signsOf(text).map(({ from, to }) => text.slice(from, to)).join('')).toBe(text);
      expect(signsOf(text).reduce((sum, { cells }) => sum + cells, 0)).toBe(cellsOf(text));
      const from = lines[1]?.start;
      if (from !== undefined) expect(wrapText(text, width, 0, 1)).toEqual([lines[0]]);
    }
  });
});
