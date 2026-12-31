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

  it('knows who speaks in this script', () => {
    expect(readPlainText('MARTHA\nNot tonight.').isScript).toBe(false);
    expect(readPlainText('MARTHA\nNot tonight.', ['Martha'])).toEqual({ isScript: true, lines: [line('character', 'MARTHA'), line('dialogue', 'Not tonight.')] });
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
  ['nothing', '\n\n'],
])('leaves alone: %s', (_: string, text: string) => {
  expect(readPlainText(text).isScript).toBe(false);
});
