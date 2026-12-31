import { describe, expect, it } from 'vitest';
import { leftOut } from '../src/files/leftOut';
import { readScriptFile } from '../src/files/in';
import { readPlainText, writePlainText, type PlainTextOptions } from '../src/files/plainText';
import type { FileLine } from '../src/files/script';
import { FEATURE_PROFILE } from '../src/format/feature';
import { runsText } from '../src/script/runs';
import { numbers } from './awkward';

const inShort = (lines: readonly FileLine[]) => lines.map(({ element, runs }) => `${element}: ${runsText(runs)}`);
const read = (...rows: string[]) => {
  const { lines, left } = readPlainText(rows.join('\n'));
  return { lines: inShort(lines), left: left.map(({ what, text }) => `${what}: ${text}`) };
};

describe('words of a script that look like the numbers of pages', () => {
  const BANK = ['INT. BANK - DAY', '', 'Two cops storm in.', '', 'COP 1', 'Hands up!', '', 'COP 2', 'Now!', '', 'COP 1', 'I said up!', '', 'TELLER', 'They are up.'];
  it.each([['with empty lines', BANK], ['without', BANK.filter(Boolean)]])('names with a number, %s', (_, rows) => {
    const { lines, left } = read(...rows);
    expect(lines).toEqual(['sceneHeading: INT. BANK - DAY', 'action: Two cops storm in.', 'character: COP 1', 'dialogue: Hands up!', 'character: COP 2', 'dialogue: Now!', 'character: COP 1', 'dialogue: I said up!', 'character: TELLER', 'dialogue: They are up.']);
    expect(left).toEqual([]);
  });
  it('answers that are only a number, and counting down', () => {
    expect(read('INT. SHED - DAY', '', 'MARTHA', 'How old are you?', '', 'TOMAS', '42.', '', 'MARTHA', 'And she?', '', 'TOMAS', '(beat)', '7', '', 'MARTHA', '3.', '2.', '1.', '', 'She jumps.')).toEqual({
      lines: ['sceneHeading: INT. SHED - DAY', 'character: MARTHA', 'dialogue: How old are you?', 'character: TOMAS', 'dialogue: 42.', 'character: MARTHA', 'dialogue: And she?', 'character: TOMAS', 'parenthetical: (beat)', 'dialogue: 7', 'character: MARTHA', 'dialogue: 3.', 'dialogue: 2.', 'dialogue: 1.', 'action: She jumps.'],
      left: [],
    });
  });
  it('cards that are only a number', () => {
    const cards = (numbers: readonly string[], above: string) => read('INT. SHED - DAY', '', 'Rain.', ...numbers.flatMap((n) => ['', above, '', n, '', 'INT. SHED - DAY', '', 'MARTHA', 'Is it over?', '', 'TOMAS', 'Not yet.']));
    for (const [numbers, above] of [[['3', '2', '1'], 'CUT TO:'], [['2', '3', '4', '5'], 'FADE TO BLACK.'], [['12', '14', '16'], 'EXT. STREET - DAY'], [['0 0', '1 1', '2 2'], 'CUT TO:']] as const) {
      const { lines, left } = cards(numbers, above);
      expect(lines.filter((line) => /^action: \d/.test(line)), above).toEqual(numbers.map((n) => `action: ${n}`));
      expect(left, above).toEqual([]);
    }
    // Without any empty lines a countdown is still none of the margin, where numbers rise.
    expect(read(...['7', '5', '3', '1'].flatMap((n) => ['INT. LIFT - DAY', n, 'Nobody moves.'])).left).toEqual([]);
    expect(read(...['7', '8', '9', '9A', '10'].flatMap((n) => ['INT. LIFT - DAY', n, 'Nobody moves.'])).left).toEqual(['7', '8', '9', '9A', '10'].map((n) => `sceneNumber: ${n}`));
  });
  it('titles that are counted in any language, beside the headings of scenes', () => {
    const talk = Array.from({ length: 6 }, () => ['', 'LEO', 'I left it on the boat.', '', 'ADA', 'He always does.']).flat();
    for (const title of [(n: number) => `KAPITEL ${n}`, (n: number) => `SESSION ${n}`, (n: number) => `${n} DAYS LATER`, (n: number) => `${n} October`]) {
      const titles = [3, 4, 5, 6, 7, 8].map(title);
      const { lines, left } = read(...titles.flatMap((words) => ['', words, '', 'INT. SHED - DAY', '', 'Rain.', ...talk]));
      expect(lines.filter((line) => /\d/.test(line)), titles[0]).toEqual(titles.map((words) => `action: ${words}`));
      expect(left, titles[0]).toEqual([]);
    }
  });
  it('a voice that counts', () => {
    const talk = Array.from({ length: 6 }, () => ['', 'LEO', 'I left it on the boat.', '', 'ADA', 'He always does.']).flat();
    const { lines, left } = read('INT. SHED - DAY', ...[1, 2, 3, 4, 5].flatMap((n) => ['', 'KID (O.S.)', `${n}.`, ...talk]));
    expect(lines.filter((line) => /\d/.test(line))).toEqual([1, 2, 3, 4, 5].map((n) => `dialogue: ${n}.`));
    expect(left).toEqual([]);
  });
  it('stars that are no marks of a revision', () => {
    const rows = ['INT. SHED - DAY', '', 'MARTHA', 'What the ****', '', 'TOMAS', 'You piece of ****', '', 'MARTHA', 'Oh ****', '', '* * *', '', 'Rain.', '', '* * *', '', 'Snow.', '', '* * *'];
    const { lines, left } = read(...rows);
    expect(lines.filter((line) => line.includes('*'))).toEqual(['dialogue: What the ****', 'dialogue: You piece of ****', 'dialogue: Oh ****', 'action: * * *', 'action: * * *', 'action: * * *']);
    expect(left).toEqual([]);
  });
  it('lines that count something, however far apart they are', () => {
    const rain = Array.from({ length: 24 }, (_, i) => ['', `It rains for the ${i + 1}th hour, and the harbour is empty again.`]).flat();
    for (const what of ['SUPER: DAY', 'Take', 'Strike', 'CHAPTER']) {
      const { lines, left } = read('INT. SHED - DAY', '', `${what} 1`, ...rain, '', `${what} 2`, ...rain, '', `${what} 3`, ...rain, '', `${what} 4`, '', 'END.');
      expect(lines.filter((line) => /^action: \D+ \d$/.test(line)), what).toEqual([1, 2, 3, 4].map((n) => `action: ${what} ${n}`));
      expect(left, what).toEqual([]);
    }
  });
  it('sentences that end in a page, a draft or a date, pages apart from each other', () => {
    const talk = (n: number) => Array.from({ length: n }, () => ['', 'LEO', 'I left it on the boat.', '', 'ADA', 'He always does.']).flat();
    for (const say of [(n: number) => `Please open your books on page ${n}.`, (n: number) => `He prints draft ${n}.`, (n: number) => `INSERT - DIARY, PAGE ${n}`, (n: number) => `SUPER: 3/4/26, DAY ${n}`, (n: number) => `Clue ${n}`]) {
      const rows = [1, 2, 3, 4].flatMap((n) => ['', 'MISS HART', say(n), ...talk(8), '', say(n + 10), ...talk(8)]);
      for (const text of [rows, rows.filter(Boolean)]) {
        const { left } = read('INT. CLASSROOM - DAY', ...text);
        expect(left, say(1)).toEqual([]);
      }
    }
  });
  it('chapters, which begin with 1 on the first page, and a number before a page break that is the last word of a speech', () => {
    const talk = Array.from({ length: 9 }, () => ['', 'LEO', 'I left it on the boat.', '', 'ADA', 'He always does.']).flat();
    expect(read('INT. SHED - DAY', '', '1.', ...talk, '', '2.', ...talk, '', '3.', ...talk).left).toEqual([]);
    const { lines, left } = read('INT. SHED - DAY', ...talk, '', 'LEO', 'I have counted them all and there are exactly', '42.', '\f', 'ADA', 'Lamps?', ...talk);
    expect(lines).toContain('dialogue: I have counted them all and there are exactly 42.');
    expect(left).toEqual([]);
  });
  it('the number of a room at the end of a heading that has a scene number in front', () => {
    expect(read('11 INT. SHED', 'Rain.', '', '12 INT. ROOM 12', 'A bed.', '', '13 INT. ROOM 14', 'No bed.').lines.filter((line) => line.startsWith('scene'))).toEqual(['sceneHeading: INT. SHED', 'sceneHeading: INT. ROOM 12', 'sceneHeading: INT. ROOM 14']);
  });
});

describe('what a page needs and a script does not', () => {
  const speech = (name: string, ...rows: string[]) => ['', name, ...rows];
  /** So much that a page is about full. */
  const talk = (n: number) => Array.from({ length: n }, (_, i) => [...speech('MARTHA', `The boat is late, for the ${i + 1}th time.`), ...speech('TOMAS', 'It always was.')]).flat();
  it('page numbers, with page breaks and without', () => {
    for (const end of ['\f', '']) {
      const { lines, left } = read('INT. SHED - DAY', ...talk(8), '', `${end}2.`, ...talk(8), '', `${end}3.`, ...talk(8));
      expect(lines, JSON.stringify(end)).toHaveLength(1 + 3 * 8 * 4);
      expect(left).toEqual(['paper: 2.', 'paper: 3.']);
    }
  });
  it('a page number that has come below a name, only when it is the one that is missing', () => {
    const text = (...middle: string[]) => ['INT. SHED - DAY', ...talk(8), '', '2.', ...talk(8), ...middle, ...talk(8), '', '4.', ...talk(8), '', '5.', ...talk(1)].join('\n');
    const missing = readPlainText(text('', 'NADIA', '3.', 'We go home.'));
    expect(inShort(missing.lines).filter((line) => /NADIA|home|: 3/.test(line))).toEqual(['character: NADIA', 'dialogue: We go home.']);
    expect(missing.left.map((one) => one.text)).toEqual(['2.', '3.', '4.', '5.']);
    const answers = readPlainText(text('', '3.', ...talk(3), '', 'NADIA', '3.', ...talk(2), '', 'NADIA', '12.'));
    expect(inShort(answers.lines).filter((line) => /: \d/.test(line))).toEqual(['dialogue: 3.', 'dialogue: 12.']);
    expect(answers.left.map((one) => one.text)).toEqual(['2.', '3.', '4.', '5.']);
  });
  it('headers with a date, a draft or the same words, and what is written about them', () => {
    const { lines, left } = readPlainText(['INT. SHED - DAY', ...talk(8), 'THE KEEPER', 'Blue Revision 3/4/26   2.', ...talk(8), 'THE KEEPER', 'Blue Revision 3/4/26   3.', ...talk(8), 'THE KEEPER', 'Blue Revision 3/4/26   4.', ...talk(1)].join('\n'));
    expect(lines).toHaveLength(1 + 3 * 8 * 4 + 4);
    expect(leftOut(left, lines).map(({ text }) => text)).toEqual(['6 lines that look like page numbers, headers of pages or (MORE) were left out: Blue Revision 3/4/26 2., THE KEEPER']);
  });
  /** Pages of a script with a header at the top, and perhaps at the foot. The page after the first one begins with a line of action if `isMixed`. */
  const pagesWith = (header: (page: number) => string[], pages: number, { foot = false, isMixed = false } = {}) => {
    const flat = talk(8).filter(Boolean);
    const page = (n: number) => [...(n > 1 ? header(n) : []), ...(isMixed && n === 2 ? ['Rain beats on the roof.'] : []), ...flat, ...(foot ? header(n) : [])];
    return { text: ['INT. SHED - DAY', ...Array.from({ length: pages }, (_, i) => page(i + 1)).flat()].join('\n'), lines: 1 + pages * flat.length + (isMixed ? 1 : 0) };
  };
  it.each<[string, (page: number) => string[], number, Parameters<typeof pagesWith>[2]?]>([
    ['the title and the number', (n) => [`THE LONG BOAT ${n}.`], 5],
    ['the same at the top and at the foot', (n) => [`THE LONG BOAT ${n}.`], 5, { foot: true }],
    ['the number and the title', (n) => [`${n}. The Long Boat`], 5],
    ['the title in a line above the number', (n) => ['THE LONG BOAT', `${n}.`], 5],
    ['a revision without a full stop, above a name and once above action', (n) => [`BLUE REVISION ${n}`], 12, { isMixed: true }],
    ['a revision with a place for its date', (n) => [`Blue Rev. (mm/dd/yy) ${n}.`], 5],
    ['the month in words', (n) => [`THE LONG BOAT - March 4 2026 ${n}.`], 5],
    ['the colour changes with the pages', (n) => [`${n % 2 ? 'BLUE' : 'PINK'} REVISION 3/4/26 ${n}.`], 5],
  ])('headers without page breaks: %s', (_, header, pages, options) => {
    const { text, lines } = pagesWith(header, pages, options);
    const now = readPlainText(text);
    expect(inShort(now.lines).filter((line) => /BOAT|Boat|REVISION|Rev\.|\d$|\d\.$/.test(line))).toEqual([]);
    expect(now.lines).toHaveLength(lines);
  });
  it('numbers that a viewer gives behind a repeated name, two at once and at the edge of the text', () => {
    const flat = talk(8).filter(Boolean);
    const text = ['INT. SHED - DAY', '15.', ...flat, '15.', '16.', ...flat, "TOMAS (CONT'D)", '16.', '17.', ...flat, '17.', '18.', ...flat, "MARTHA (CONT'D)", '18.', '19.', 'Rain.'];
    const { lines, left } = read(...text);
    expect(lines.filter((line) => /\d\.$/.test(line))).toEqual([]);
    expect(left.filter((line) => /\d/.test(line))).toEqual(['15.', '15.', '16.', '16.', '17.', '17.', '18.', '18.', '19.'].map((n) => `paper: ${n}`));
  });
  it('one number in the middle of a sentence, and one between a repeated name and its speech', () => {
    expect(read('INT. SHED - DAY', 'MARTHA', 'I never said that it would be', '12.', 'easy to find her.', 'TOMAS', 'You did.')).toEqual({
      lines: ['sceneHeading: INT. SHED - DAY', 'character: MARTHA', 'dialogue: I never said that it would be easy to find her.', 'character: TOMAS', 'dialogue: You did.'],
      left: ['paper: 12.'],
    });
    expect(read('INT. SHED - DAY', 'MARTHA', 'I waited.', "TOMAS (CONT'D)", '12.', 'You did not.', 'MARTHA', 'I did.').lines).toEqual(['sceneHeading: INT. SHED - DAY', 'character: MARTHA', 'dialogue: I waited.', "character: TOMAS (CONT'D)", 'dialogue: You did not.', 'character: MARTHA', 'dialogue: I did.']);
    // The same words behind each of them are no header.
    const { lines } = read('INT. SHED - DAY', ...[2, 3, 4, 5].flatMap((n) => [...talk(8).filter(Boolean), "MARTHA (CONT'D)", `${n}.`, 'What did you do with the key?']));
    expect(lines.filter((line) => line.endsWith('the key?'))).toHaveLength(4);
  });
  it('the stars of a revision, also when they come right behind the words', () => {
    const { lines, left } = read('INT. SHED - DAY *', '', 'Rain on the roof, and nobody *', 'waits. *', '', 'MARTHA *', 'He is late. *');
    expect(lines).toEqual(['sceneHeading: INT. SHED - DAY', 'action: Rain on the roof, and nobody waits.', 'character: MARTHA', 'dialogue: He is late.']);
    expect(left.every((line) => line.startsWith('revision'))).toBe(true);
    expect(read('INT. SHED - DAY', '', 'Rain. *', '', '* Or snow.').lines).toContain('action: Rain. *');
  });
  it('one number beside (MORE), also when the speech goes on in small letters', () => {
    const rows = ['INT. SHED - DAY', 'MARTHA', 'You came back. I knew you would', '(MORE)', '2.', "MARTHA (CONT'D)", 'come back, whatever they told me.', 'TOMAS', 'The boat was late.', 'MARTHA', 'Go home.'];
    const wanted = ['sceneHeading: INT. SHED - DAY', 'character: MARTHA', 'dialogue: You came back. I knew you would come back, whatever they told me.', 'character: TOMAS', 'dialogue: The boat was late.', 'character: MARTHA', 'dialogue: Go home.'];
    for (const text of [rows, rows.map((row) => (row === '2.' ? '\f2.' : row))]) expect(read(...text)).toEqual({ lines: wanted, left: ['paper: (MORE)', 'paper: 2.', "paper: MARTHA (CONT'D)"] });
  });
  it('but in doubt a number stays', () => {
    expect(read('INT. SHED - DAY', '', 'Martha looks at the door.', '', '12', '', 'She writes it down.')).toMatchObject({ lines: ['sceneHeading: INT. SHED - DAY', 'action: Martha looks at the door.', 'action: 12', 'action: She writes it down.'], left: [] });
  });
  it('is on the list of a file, which is never said to be taken over as a whole then', () => {
    const file = (text: string) => readScriptFile('a.txt', new TextEncoder().encode(text));
    expect(file('INT. BANK - DAY\n\nCOP 1\nTake 1.\n\nCOP 2\n42.\n').left).toEqual([]);
    expect(leftOut(file('INT. BANK - DAY\n\nCOP 1\nOne more\n(MORE)\n\n\f12.\n\nCOP 1\nnight.\n').left, [])).toMatchObject([{ what: 'paper', text: expect.stringMatching(/^3 lines .* left out: /) }]);
  });
});

/** Scripts in which names, speeches and lines of action have numbers. */
function numberedScript(random: () => number): FileLine[] {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const n = () => `${1 + Math.floor(random() * 12)}`;
  const names = [`COP ${n()}`, `COP ${n()}`, `GUARD #${n()}`, 'MARTHA', 'TOMAS (O.S.)', `AGENT ${40 + Number(n())}`];
  const long = () => Array.from({ length: 3 + Math.floor(random() * 30) }, () => pick(['the', 'boat', 'comes', 'late', 'and', 'nobody', 'waits', 'on', 'pier', n(), 'tonight,', 'Martha', 'said'])).join(' ');
  const line = (element: FileLine['element'], text: string): FileLine => ({ element, runs: [{ text }] });
  const all: FileLine[] = [];
  let [day, take] = [0, 0];
  for (let scene = 0; scene < 12; scene++) {
    all.push(line('sceneHeading', pick([`INT. ROOM ${n()} - DAY`, `EXT. PIER ${n()} - NIGHT`, `INT. BANK - DAY ${n()}`, `INT. ROOM ${n()}`, 'EXT. HARBOUR. EVENING.'])));
    for (let i = 2 + Math.floor(random() * 9); i; i--) {
      if (random() < 0.4) all.push(line('action', pick([`SUPER: DAY ${++day}`, `Take ${++take}.`, `She draws a ${n()}.`, `Strike ${n()}`, `Rain. ${long()}.`, `Then ${long()}.`])));
      else {
        all.push(line('character', pick(names)));
        if (random() < 0.2) all.push(line('parenthetical', pick(['(beat)', `(counts to ${n()})`])));
        all.push(line('dialogue', pick([`${n()}.`, n(), `${n()}, ${n()}, ${n()}`, `Number ${n()}`, `Well, ${long()}.`, `No, ${long()}?`])));
      }
    }
  }
  return all;
}
/** The same on pages that say their number. */
function onPaper(text: string, random: () => number, end: '\f' | ''): { text: string; pages: number } {
  const rows = text.split('\n');
  const [header, before] = [random() < 0.5 ? 'THE KEEPER' : 'Blue Revision 3/4/26', random() < 0.5];
  const out: string[] = [];
  let page = 1;
  while (rows.length) {
    out.push(...rows.splice(0, 46 + Math.floor(random() * 8)));
    // No page ends with a name.
    while (rows.length && !(out.at(-1) === '' && rows[0] !== '')) out.push(rows.shift()!);
    if (!rows.length) break;
    page++;
    if (random() < 0.3) out.push('', '(CONTINUED)');
    out.push('', `${end}${before ? `${header}${' '.repeat(40)}${page}.` : `${' '.repeat(50)}${page}.`}`, '');
    if (random() < 0.3) out.push('CONTINUED:', '');
  }
  return { text: out.join('\n'), pages: page - 1 };
}
const wordsOf = (text: string) => text.toUpperCase().split(/\s+/).filter(Boolean);
/** Those of `all` that `some` has less often. */
function missing(all: readonly string[], some: readonly string[]): string[] {
  const count = new Map<string, number>();
  for (const word of some) count.set(word, (count.get(word) ?? 0) + 1);
  return all.filter((word) => (count.set(word, (count.get(word) ?? 0) - 1), count.get(word)! < 0));
}

it.each<[string, PlainTextOptions, boolean, 'none' | '\f' | '']>([
  ['as it is exported here', {}, true, 'none'],
  ['with scene numbers', { sceneNumbers: true }, true, 'none'],
  ['without places', {}, false, 'none'],
  ['on pages with page breaks', {}, true, '\f'],
  ['on pages with scene numbers', { sceneNumbers: true }, true, '\f'],
  ['on pages without places', {}, false, '\f'],
  ['on pages, without page breaks', {}, true, ''],
  ['on pages, without page breaks and places', {}, false, ''],
])('every word of a script with many numbers is in the lines or on the list: %s', (_, options, hasPlaces, end) => {
  for (let seed = 1; seed <= 60; seed++) {
    const random = numbers(seed);
    const lines = numberedScript(random);
    const exported = writePlainText({ lines, titlePage: null }, FEATURE_PROFILE, options);
    const paper = end === 'none' ? { text: exported, pages: 0 } : onPaper(exported, random, end);
    const text = hasPlaces ? paper.text : paper.text.replace(/^ +/gm, '');
    const now = readPlainText(text);
    const words = wordsOf(now.lines.map(({ runs }) => runsText(runs)).join(' '));
    expect(missing(wordsOf(text), [...words, ...now.left.flatMap((one) => wordsOf(one.text))]), `seed ${seed}`).toEqual([]);
    // What is on the list are the numbers of the pages, not words of the script.
    if (!options.sceneNumbers) expect(missing(wordsOf(exported), words), `seed ${seed}: words of the script`).toEqual([]);
    if (end === 'none') expect(now.left.filter(({ what }) => what === 'paper')).toEqual([]);
  }
});
