import { describe, expect, it } from 'vitest';
import { FEATURE_PROFILE } from '../src/format/feature';
import { readPlainText, writePlainText } from '../src/files/plainText';
import type { FileLine } from '../src/files/script';
import { runsText } from '../src/script/runs';

const line = (element: FileLine['element'], text: string): FileLine => ({ element, runs: [{ text }] });
const SCRIPT = [
  line('action', 'FADE IN:'),
  line('sceneHeading', 'INT. LIGHTHOUSE - NIGHT'),
  line('action', 'Rain on the glass. MARTHA (60s) turns the big lamp with both hands, slowly, as if it were asleep and she did not want to wake it.'),
  line('character', 'MARTHA'),
  line('parenthetical', '(to the lamp)'),
  line('dialogue', 'One more night. Then they can put a machine in here and you and I will both have the evenings to ourselves.'),
  line('action', 'A knock. She does not turn round.'),
  line('character', 'TOMAS (O.S.)'),
  line('dialogue', 'It is open water out there!'),
  line('character', 'MARTHA'),
  line('dialogue', 'It always was.'),
  line('transition', 'CUT TO:'),
  line('sceneHeading', 'EXT. LIGHTHOUSE - CONTINUOUS'),
  line('action', 'TOMAS, soaked, a lantern in his hand. Behind him the sea comes up the steps one by one, in no hurry at all.'),
  line('character', 'TOMAS'),
  line('dialogue', 'Martha!'),
];
const plain = (text: string, names?: string[]) => readPlainText(text, names).lines.map(({ element, runs }) => [element, runsText(runs)]);
const wanted = SCRIPT.map(({ element, runs }) => [element, runsText(runs)]);
const shown = SCRIPT.map(({ runs }) => runsText(runs));

describe('a script that comes as plain text', () => {
  const paper = writePlainText({ lines: SCRIPT, titlePage: null }, FEATURE_PROFILE);
  it.each([
    ['with its places', paper],
    ['two lines above headings', writePlainText({ lines: SCRIPT, titlePage: null }, FEATURE_PROFILE, { aboveHeadings: 2 })],
    ['with scene numbers', writePlainText({ lines: SCRIPT, titlePage: null }, FEATURE_PROFILE, { sceneNumbers: true })],
    ['Windows line breaks', paper.replaceAll('\n', '\r\n')],
    ['with tabs', paper.replace(/^ {22}/gm, '\t\t\t\t').replace(/^ {16}/gm, '\t\t\t').replace(/^ {10}/gm, '\t\t')],
    ['from a PDF, without places', paper.replace(/^ +/gm, '').replace(/\n+/g, '\n')],
    ['one paragraph per line', shown.join('\n')],
    ['an empty line everywhere', shown.join('\n\n')],
    ['from a web page: an empty line everywhere but below headings', SCRIPT.map((_, i) => (SCRIPT[i - 1]?.element === 'sceneHeading' ? '\n' : i ? '\n\n' : '') + shown[i]).join('')],
    ['no-break spaces of a word processor', shown.map((text) => text.replaceAll(' ', '\u00a0')).join('\n\u00a0\n')],
    ['signs that nobody sees', shown.map((text) => `\u200b${text.replaceAll('st', 's\u00adt')}\u200b`).join('\n\ufeff\n')],
    ['line breaks within one paragraph', shown.join('\u2028')],
    ['an empty line where the page has one', SCRIPT.map(({ element }, i) => (['dialogue', 'parenthetical'].includes(element) ? '\n' : i ? '\n\n' : '') + shown[i]).join('')],
  ])('%s', (_: string, text: string) => {
    expect(plain(text)).toEqual(wanted);
    expect(readPlainText(text).isScript).toBe(true);
  });

  it('puts a speech together that a page break cut', () => {
    const cut = ['INT. SHED - DAY', '', '                      MARTHA', '          One more night. Then they can put', '                      (MORE)', '', '                                                   12.', '', "                      MARTHA (CONT'D)", '          a machine in here.', '', 'She sits down.'].join('\n');
    expect(plain(cut)).toEqual([['sceneHeading', 'INT. SHED - DAY'], ['character', 'MARTHA'], ['dialogue', 'One more night. Then they can put a machine in here.'], ['action', 'She sits down.']]);
  });

  it('takes out what only the paper needs', () => {
    const text = ['12   INT. SHED - DAY                                     12', '', 'She sits', '                                    (CONTINUED)', '\f                 BLUE REVISION 3/4/26                 41.', '12   CONTINUED:                                            12', '', 'down on the bench.            *', '', '13A  EXT. SHED - DAY                                    13A', '', 'Rain.'].join('\n');
    expect(plain(text)).toEqual([['sceneHeading', 'INT. SHED - DAY'], ['action', 'She sits down on the bench.'], ['sceneHeading', 'EXT. SHED - DAY'], ['action', 'Rain.']]);
  });

  it('puts a heading together that is broken over two lines', () => {
    const text = '                 INT. THE OLD LIGHTHOUSE ON THE FAR SIDE OF THE LITTLE\n                 HARBOUR - NIGHT\n\n                 Rain on the glass of the big lamp, and nobody to see\n                 it turn.';
    expect(plain(text)).toEqual([['sceneHeading', 'INT. THE OLD LIGHTHOUSE ON THE FAR SIDE OF THE LITTLE HARBOUR - NIGHT'], ['action', 'Rain on the glass of the big lamp, and nobody to see it turn.']]);
  });

  it('takes a heading that ends with a full stop', () => {
    const heading = (text: string) => plain(`${text}\n\nMartha drinks.\n\nMARTHA\nAnother.`)[0]![0];
    for (const text of ['INT. BAR. EVENING.', 'EXT. STREET. DAY.', 'INT. BAR. MORNING.', 'INT. BAR.', 'INT./EXT. MARTHA’S CAR (MOVING). DUSK.', 'Int. The bar - Evening.', 'Int. The bar - later. Noon.']) expect(heading(text), text).toBe('sceneHeading');
    for (const text of ['Int. means that it is inside - always.', 'Ext. 12 - best before noon.', 'INT. BAR...', 'INT. BAR?', 'EXT. AND INT. ARE NOT THE SAME!']) expect(heading(text), text).toBe('action');
  });

  it('keeps bold and italics on the words that had them, wherever those come to stand', () => {
    const text = '12  INT. SHED - DAY  12\n\nMartha reads the long, long letter that came with the\nmorning boat.';
    // "long letter" is bold and "morning" is in italics.
    const letters = text.replace(/\s/g, '');
    const has = (word: string, letter: number) => letter >= letters.indexOf(word) && letter < letters.indexOf(word) + word.length;
    const { lines } = readPlainText(text, [], { marksOf: (letter) => (has('longletter', letter) ? ['bold'] : has('morning', letter) ? ['italic'] : []) });
    expect(lines).toEqual([line('sceneHeading', 'INT. SHED - DAY'), { element: 'action', runs: [{ text: 'Martha reads the long, ' }, { text: 'long letter', marks: ['bold'] }, { text: ' that came with the ' }, { text: 'morning', marks: ['italic'] }, { text: ' boat.' }] }]);
  });

  it('takes half a heading for one when somebody has said that it is a script', () => {
    const text = 'Int. shed\nMartha waits for the boat.\nExt. harbour\nRain.';
    expect(readPlainText(text)).toMatchObject({ isScript: false, hasHeading: true });
    expect(readPlainText(text, [], { asked: true }).lines.map(({ element }) => element)).toEqual(['sceneHeading', 'action', 'sceneHeading', 'action']);
  });

  it('does not take a long sentence for half a heading', () => {
    const text = `Ext. ${'is what they call the outside, and I never knew why. '.repeat(3)}\nBest\nT.`;
    expect(readPlainText(text)).toMatchObject({ isScript: false, hasHeading: false });
  });

  describe('names', () => {
    const TALK = Array.from({ length: 4 }, () => ['MARTHA', 'You are late.', 'TOMAS', '(quietly)', 'The boat was late. I ran all the way.']).flat();
    const SPOKEN = ['MARTHA', 'TOMAS', 'MARTHA', 'TOMAS', 'MARTHA', 'TOMAS', 'MARTHA', 'TOMAS'];
    const names = (rows: readonly string[]) => readPlainText(rows.join('\n')).lines.filter(({ element }) => element === 'character').map(({ runs }) => runsText(runs));
    it.each([
      ['above headings', ['INT. SHED - DAY', 'EXT. PIER - DAY', 'INT. SHED - NIGHT', 'EXT. PIER - NIGHT'].flatMap((heading) => ['', heading, 'MARTHA', 'You are late.', 'TOMAS', 'The boat was late.', 'MARTHA', 'It always is.', 'TOMAS', 'I ran all the way.'])],
      ['around action', ['INT. SHED - DAY', '', 'She waits.', '', ...TALK, '', 'He sits down.', '', ...TALK, '', 'She gets up.', '', 'EXT. PIER - DAY']],
    ])('are found when there are empty lines only %s', (_, rows) => {
      expect(names(rows)).toEqual([...SPOKEN, ...SPOKEN]);
    });
    it('can have small letters, or words in them that also stand in headings', () => {
      for (const name of ['McKENNA', 'DeSHAWN', 'FRAU WEIß', 'NIGHT PORTER', 'MR. BLACK']) {
        const { lines } = readPlainText(['INT. SHED - DAY', '', 'Rain.', ...Array.from({ length: 3 }, () => ['', name, 'You are late.', '', 'TOMAS', 'I know.']).flat()].join('\n'));
        expect(lines.filter(({ element }) => element === 'character').map(({ runs }) => runsText(runs)), name).toEqual([name, 'TOMAS', name, 'TOMAS', name, 'TOMAS']);
      }
    });
    it('are no scenes that were taken out', () => {
      expect(names(['12 OMITTED', '13 INT. SHED - DAY', 'She waits.', 'MARTHA', 'You are late.', '14 OMITTED', '15 EXT. PIER - DAY', 'Gulls.', 'OMITTED', 'The boat is gone.', 'OMITTED', 'The boat is back.', 'MARTHA', 'You are early.'])).toEqual(['MARTHA', 'MARTHA']);
      const { lines, left } = readPlainText(['12 INT. SHED - DAY 12', 'She waits.', 'MARTHA', 'You are late.', '13 OMITTED 13', '14 OMITTED 14', '15 EXT. PIER - DAY 15', 'Gulls.', 'MARTHA', 'You are early.'].join('\n'));
      expect(lines.map(({ element, runs }) => `${element}: ${runsText(runs)}`)).toEqual(['sceneHeading: INT. SHED - DAY', 'action: She waits.', 'character: MARTHA', 'dialogue: You are late.', 'sceneHeading: OMITTED', 'sceneHeading: OMITTED', 'sceneHeading: EXT. PIER - DAY', 'action: Gulls.', 'character: MARTHA', 'dialogue: You are early.']);
      expect(left.map(({ text }) => text)).toEqual(['12', '13', '14', '15']);
    });
  });
  describe('scenes that were taken out', () => {
    const read = (...rows: string[]) => readPlainText(rows.join('\n'));
    const shown = (...rows: string[]) => read(...rows).lines.map(({ element, runs }) => `${element}: ${runsText(runs)}`);
    it('make no script of a list of what is new', () => {
      expect(read('What is new:', '', '4 OMITTED', '7 New speech for Martha', '12 OMITTED', '15 Now at night', '16 OMITTED', '', 'Please tell everybody.').isScript).toBe(false);
      expect(read('1. OMIT THE SECOND KISS', '2. MAKE THE FIGHT SHORTER', '3. OMIT THE DOG').isScript).toBe(false);
    });
    it('are not every line that begins with a number and that word', () => {
      expect(shown('INT. ARCHIVE - DAY', '', '7 OMITTED NAMES', '', 'TOMAS', '3 OMITTED PAGES, and nobody saw it?')).toEqual(['sceneHeading: INT. ARCHIVE - DAY', 'action: 7 OMITTED NAMES', 'character: TOMAS', 'dialogue: 3 OMITTED PAGES, and nobody saw it?']);
    });
    it('can say more when the number comes once more behind that', () => {
      expect(shown('12 INT. SHED - DAY 12', '', 'She waits.', '', '13 OMITTED - MOVED TO 27 13', '', '14 EXT. PIER - DAY 14', '', 'Gulls.')).toEqual(['sceneHeading: INT. SHED - DAY', 'action: She waits.', 'sceneHeading: OMITTED - MOVED TO 27', 'sceneHeading: EXT. PIER - DAY', 'action: Gulls.']);
    });
    it('can have their number on one side and the others on both, or be several at once', () => {
      expect(shown('12 INT. SHED - DAY 12', '', 'She waits.', '', '13 OMITTED', '', '14 OMITTED', '', '15-17 OMITTED 15-17', '', '18 EXT. PIER - DAY 18', '', 'Gulls.')).toEqual(['sceneHeading: INT. SHED - DAY', 'action: She waits.', 'sceneHeading: OMITTED', 'sceneHeading: OMITTED', 'sceneHeading: OMITTED', 'sceneHeading: EXT. PIER - DAY', 'action: Gulls.']);
    });
    it('can stand last on a page, above its number', () => {
      const pages = [2, 3, 4].flatMap((page) => [`${page} INT. SHED - DAY ${page}`, 'She waits for the last boat.', ...Array.from({ length: 12 }, () => ['MARTHA', 'You are late.', 'TOMAS', 'The boat was late.']).flat(), `${page}A OMITTED ${page}A`, `${page}.`]);
      expect(shown(...pages, '5 EXT. PIER - DAY 5', 'Gulls.').filter((line) => /\d/.test(line))).toEqual([]);
    });
  });
  it('knows who speaks in this script', () => {
    expect(readPlainText('MARTHA\nNot tonight.').isScript).toBe(false);
    expect(readPlainText('MARTHA\nNot tonight.', ['Martha'])).toEqual({ isScript: true, hasHeading: false, lines: [line('character', 'MARTHA'), line('dialogue', 'Not tonight.')], left: [], headers: [], numbers: [] });
  });
});

it.each([
  ['one line', 'INT. SHED - DAY'],
  ['a sentence', 'She said that INT. means interior.'],
  ['paragraphs', 'Martha is sixty. She has lived in the lighthouse all her life.\n\nTomas comes from the mainland. He is afraid of water.\n\nThey have not spoken for nine years.'],
  ['notes with headings in capitals', 'CHARACTERS\nMartha is sixty and never leaves.\n\nPLACES\nThe lighthouse, the shed, the harbour.\n\nQUESTIONS\nWhy does he come back?'],
  ['chapters', 'CHAPTER ONE\n\nIt rained.\n\nCHAPTER TWO\n\nIt rained again.\n\nCHAPTER ONE\n\nOnce more.'],
  ['a shopping list', 'MILK\nBREAD\nEGGS\nMILK'],
  ['an e-mail', 'Hi,\n\nwe start at 9 AM. PLEASE be on time!\n\nCALL SHEET\nsee attachment\n\nBest\nM.'],
  ['a wrapped e-mail', 'I have read the new pages and I think the second act is much stronger\nnow. What I still miss is a reason for Tomas to come back. INT. or EXT.,\nit does not matter to me where they meet, as long as they do.'],
  ['a chat', 'Martha: are you there?\nTomas: yes\nMartha: ok'],
  ['a poem', 'O SEA\nyou were here first\nO SEA\nyou will be here last'],
  ['a song', 'VERSE 1\nThe tide is out, the lamp is low\n\nCHORUS\nTurn, turn, turn\n\nVERSE 2\nThe tide is in\n\nCHORUS\nTurn, turn, turn'],
  ['a call sheet', 'CALL SHEET\nDay 3 of 20\nCALL TIME\n7 AM\nLOCATION\nHarbour, pier 4\nCALL TIME\n9 AM'],
  ['minutes of a meeting', 'PRESENT\nDana, Tomas\nACTIONS\nDana: write to the harbour (by Friday)\nACTIONS\nTomas: buy rope'],
  ['who is in it', 'MARTHA (60s)\nKeeper of the light.\n\nTOMAS (50s)\nComes from the mainland.'],
  ['a warning', 'WARNING\nDo not open.\nWARNING\nHigh voltage.'],
  ['an interview', 'Q\nWhere were you born?\nA\nOn the island.\nQ\nAnd then?\nA\nThen I stayed.'],
  ['a table', 'NAME\tROLE\tAGE\nMARTHA\tkeeper\t60\nTOMAS\tsailor\t50'],
  ['e-mails about scenes', 'On Monday, Dana wrote:\n> INT. or EXT.? I do not care.\n> D.\n\nInt. please - it rains.\n\nT.'],
  ['a telephone number', 'Dear Dana,\n\nhere is my number.\n\nTel. 555 0100\nExt. 12\n\nBest,\nTomas'],
  ['a sentence in capitals', 'EST. 1987.\n\nWe have been open every day since then, and we still are.'],
  ['nothing', '\n\n'],
])('leaves alone: %s', (_: string, text: string) => {
  expect(readPlainText(text).isScript).toBe(false);
});

it('is not kept busy for long by odd lines', () => {
  const long = ['1', '12 ', 'A ', ' ', '(', 'A (V.O. ', 'INT. A - ', '*', '. ', "(CONT'D"].map((piece) => piece.repeat(20_000 / piece.length));
  const start = performance.now();
  for (const piece of long) readPlainText(`MARTHA\n12  ${piece}\nINT. A - DAY\n${piece}x`);
  expect(performance.now() - start).toBeLessThan(3000);
});
