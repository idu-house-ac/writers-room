import { describe, expect, it } from 'vitest';
import { leftOut, readScriptFile, UnreadableFile } from '../src/files/in';
import { SCRIPT_LIMITS, toFdx, toFountain, toText, type ScriptFile } from '../src/files/index';
import { readFountain } from '../src/files/fountainRead';
import type { FileLine } from '../src/files/script';
import { EMPTY_TITLE_PAGE, titlePageOf } from '../src/format/titlePage';
import { runsText } from '../src/script/runs';

const bytes = (words: string) => new TextEncoder().encode(words);
const open = (name: string, content: string | number[]) => readScriptFile(name, typeof content === 'string' ? bytes(content) : new Uint8Array(content));
const why = (name: string, content: string | number[]) => {
  try {
    open(name, content);
  } catch (error) {
    if (error instanceof UnreadableFile) return error.why;
    throw error;
  }
  return null;
};

describe('a round trip', () => {
  const FOUNTAIN = `Title: The Long Way Home
Credit: Written by
Author: Ann Other
Draft: Second draft
Draft date: 3 May 2026
Contact:
    Ann Other
    ann@example.org

FADE IN:


INT. LIGHTHOUSE - NIGHT

Rain. **MARTHA** (60s) turns the _big_ lamp.

MARTHA
(to the lamp)
One *more* night.
Then we sleep.

TOMAS (O.S.)
Open water!

CUT TO:


.THE SEA

> THE END <
`;
  it.each([['fountain', toFountain], ['fdx', toFdx]] as const)('as %s: nothing changes', (kind, write) => {
    const first = open('long way.fountain', FOUNTAIN);
    expect(first).toMatchObject({ kind: 'fountain', title: 'The Long Way Home', headingSpace: 2, left: [], unsure: [] });
    const script: ScriptFile = { title: first.title, lines: first.lines, titlePage: first.titlePage, setup: { formatProfile: 'feature', headingSpace: first.headingSpace! } };
    const file = write(script);
    const second = open(`x.${kind}`, file);
    expect(second).toEqual({ ...first, kind });
    expect(write({ ...script, lines: second.lines, titlePage: second.titlePage })).toBe(file);
    if (kind === 'fountain') expect(file).toBe(FOUNTAIN);
  });
  it('small letters stay as they are where a file can say that something is shown in capitals', () => {
    const lines = open('a.fountain', 'int. shed - day\n\n@McTavish\nYes.').lines;
    const back = (write: typeof toFdx) => open('b.fountain', write({ title: 'x', lines, titlePage: null, setup: { formatProfile: 'feature', headingSpace: 2 } })).lines.map(({ runs }) => runsText(runs));
    expect(back(toFdx)).toEqual(['int. shed - day', 'McTavish', 'Yes.']);
    expect(back(toFountain)).toEqual(['INT. SHED - DAY', 'MCTAVISH', 'Yes.']);
  });
  it('as text: every word, at its place', () => {
    const { lines, titlePage } = open('a.fountain', FOUNTAIN);
    const text = toText({ title: 'x', lines, titlePage, setup: { formatProfile: 'feature', headingSpace: 2 } });
    expect(text).toBe(`                     The Long Way Home

                         Written by

                         Ann Other

Second draft

3 May 2026

Ann Other
ann@example.org


FADE IN:


INT. LIGHTHOUSE - NIGHT

Rain. MARTHA (60s) turns the big lamp.

                      MARTHA
                (to the lamp)
          One more night.
          Then we sleep.

                      TOMAS (O.S.)
          Open water!

                                                     CUT TO:


THE SEA

                          THE END
`);
    // It is read back as the same script.
    expect(open('a.txt', text.slice(text.indexOf('FADE IN'), text.indexOf('THE SEA'))).lines.map(({ element, runs }) => [element, runsText(runs).toUpperCase()])).toEqual(lines.slice(0, -2).map(({ element, runs }) => [element, runsText(runs).toUpperCase()]));
  });
});

describe('any file', () => {
  const first = (file: ReturnType<typeof open>) => runsText(file.lines[0]!.runs);
  it('letters', () => {
    expect(first(open('a.fountain', [0xef, 0xbb, 0xbf, ...bytes('Café')]))).toBe('Café');
    expect(open('a.fountain', [...bytes('One Caf'), 0xe9, ...bytes(', one Caf'), 0xe9, ...bytes('.')])).toMatchObject({ unsure: ['Café'], lines: [{ runs: [{ text: 'One Café, one Café.' }] }] });
    expect(first(open('a.fountain', [0xff, 0xfe, 0x43, 0, 0xe9, 0]))).toBe('Cé');
    expect(first(open('a.fountain', [0x43, 0, 0xe9, 0, 0x43, 0, 0x43, 0]))).toBe('CéCC');
    // The apostrophe of old Macs. There is nothing to look at when it is right.
    expect(open('a.fountain', [...bytes('don'), 0xd5, ...bytes('t')])).toMatchObject({ unsure: [], lines: [{ runs: [{ text: 'don’t' }] }] });
  });
  it('kinds', () => {
    expect(open('script.txt', 'INT. A - DAY\n\n          ANNA\n     Hi.')).toMatchObject({ kind: 'txt', lines: [{ element: 'sceneHeading' }, { element: 'character' }, { element: 'dialogue' }] });
    expect(open('script.txt', 'Title: A\n\n.SHED\n\n@Mc\nHi.')).toMatchObject({ kind: 'fountain', lines: [{ element: 'sceneHeading' }, { element: 'character' }, { element: 'dialogue' }] });
    expect(open('script.txt', '<?xml version="1.0"?><FinalDraft><Content><Paragraph Type="Shot"><Text>x</Text></Paragraph></Content></FinalDraft>')).toMatchObject({ kind: 'fdx', lines: [{ element: 'shot' }] });
  });
  it('reads scenes from an answer to an email, where every line begins with a sign', () => {
    const { kind, lines } = open('mail.txt', 'Here it is:\n\n> INT. KITCHEN - DAY\n>\n> Rain.\n>\n> ANNA\n> Not again.\n>\n> EXT. STREET - NIGHT\n>\n> Nobody.\n');
    expect(kind).toBe('txt');
    expect(lines.map(({ element, runs }) => `${element}: ${runsText(runs)}`)).toEqual([
      'action: Here it is:', 'sceneHeading: INT. KITCHEN - DAY', 'action: Rain.', 'character: ANNA', 'dialogue: Not again.', 'sceneHeading: EXT. STREET - NIGHT', 'action: Nobody.',
    ]);
  });
  it('our own text is no Fountain, whatever somebody has written in it', () => {
    const long = 'The rain has stopped, and water runs down the windows of the last bus to the harbour, where nobody waits.';
    const lines: FileLine[] = [['action', '====='], ['action', long], ['character', 'ANNA'], ['dialogue', long], ['action', '# 7 [[sic]]']].map(([element, text]) => ({ element: element as FileLine['element'], runs: [{ text: text! }] }));
    for (const titlePage of [null, { ...EMPTY_TITLE_PAGE, title: 'A', contact: 'Contact: Ann Other' }]) {
      const text = toText({ title: 'x', lines, titlePage, setup: { formatProfile: 'feature', headingSpace: 2 } });
      for (const each of [text, text.replace(/\r?\n/g, '\r\n')]) {
        const back = open('a.txt', each);
        expect(back.kind).toBe('txt');
        expect(back.lines.map(({ runs }) => runsText(runs))).toEqual(expect.arrayContaining(lines.map(({ runs }) => runsText(runs))));
      }
    }
  });
  it.each([
    ['a.pdf', '%PDF-1.7', 'pdf'],
    ['a.docx', 'PK\x03\x04', 'document'],
    ['a.rtf', '{\\rtf1 x}', 'document'],
    ['a.txt', '<!DOCTYPE html><html>', 'document'],
    ['a.fdx', 'x', 'damaged'],
    ['a.fdx', '<?xml version="1.0"?><other/>', 'not Final Draft'],
    ['a.txt', ' \n', 'empty'],
    ['a.fdx', '<FinalDraft><Content/></FinalDraft>', 'empty'],
    ['a.txt', 'x\n\n'.repeat(SCRIPT_LIMITS.lines + 1), 'too long'],
    ['a.txt', 'x'.repeat(SCRIPT_LIMITS.lineChars + 1), 'long line'],
    ['a.txt', 'x\n'.repeat(1_600_000), 'too large'],
    ['a.fdx', ' '.repeat(10 * 1024 * 1024 + 1), 'too large'],
    // Whoever brings a film as a PDF hears that it is a PDF.
    ['a.pdf', `%PDF-1.7${' '.repeat(10 * 1024 * 1024)}`, 'pdf'],
    // Small enough as a file, but every sign in it takes two when it goes to the server.
    ['a.fdx', `<FinalDraft><Content>${`<Paragraph><Text>${'"'.repeat(15_000)}</Text></Paragraph>`.repeat(600)}</Content></FinalDraft>`, 'too large'],
  ])('%s %j', (name, content, wanted) => expect(why(name, content)).toBe(wanted));

  it.each([
    ['The_Long_Night.fountain', 'x', 'The Long Night'],
    ['Lighthouse - 2026-12-30.fdx', 'Note\n\nx', 'Lighthouse'],
    ['v2 (final).txt', 'x', 'v2 (final)'],
    ['a.fountain', 'Title:\n    THE SHED\n    Part Two\n\nx', 'THE SHED Part Two'],
  ])('%s is called after its title page or its name', (name, content, title) => expect(open(name.replace('.fdx', '.txt'), content).title).toBe(title));
});

it('says what is different now', () => {
  const { left, lines } = readFountain('INT. A - DAY\n\nANNA\nYes.\n\nBEN ^\nNo.\n\n/* old */\n\nx [[note]]\n\n[[n]]\n\n\n\n===');
  const all = leftOut(left, lines);
  expect(all.map((one) => one.text)).toEqual([
    '1 passage was switched off in the file, between /* and */. It was left out.',
    'Once, two people speak at the same moment, side by side. Here their speeches stand one below the other.',
    '2 notes were left out. Copy them from here if you still need them.',
    '1 page break was left out. Pages fill up from top to bottom here.',
  ]);
  expect(all[1]!.items).toEqual([{ words: 'ANNA and BEN', scene: 'INT. A - DAY', line: 3 }]);
  expect(leftOut([], lines)).toEqual([]);
});

it('a title page alone is a script too', () => expect(open('a.fountain', 'Title: A\n').titlePage).toEqual(titlePageOf({ title: 'A' })));
