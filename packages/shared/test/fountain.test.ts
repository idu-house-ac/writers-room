import { describe, expect, it } from 'vitest';
import { getProfile, type HeadingSpace } from '../src/format/profiles';
import { titlePageOf, type TitlePage } from '../src/format/titlePage';
import { fountainLines } from '../src/files/fountainWrite';
import { readFountain } from '../src/files/fountainRead';
import { toFountain, type ScriptFile } from '../src/files/index';
import type { FileLine } from '../src/files/script';
import { MARKS, type TextRun } from '../src/script/runs';
import { awkwardScript, cameBack, numbers } from './awkward';

const script = (lines: readonly FileLine[], titlePage: TitlePage | null = null, headingSpace: HeadingSpace = 2): ScriptFile => ({ title: 'Lighthouse', lines, titlePage, setup: { formatProfile: 'feature', headingSpace } });

it('gives back every awkward script', () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const random = numbers(seed);
    const { lines, titlePage } = awkwardScript(random);
    const mine = script(lines, titlePage, random() < 0.5 ? 2 : 1);
    const file = toFountain(mine);
    const read = readFountain(file);
    const wanted = fountainLines(lines, getProfile(mine.setup));
    expect(read.lines, `seed ${seed}\n${file}`).toEqual(wanted);
    expect(read.titlePage, `seed ${seed}\n${file}`).toEqual(cameBack(mine));
    expect(read.left, `seed ${seed}\n${file}`).toEqual([]);
    const headings = wanted.filter((line, i) => i && line.element === 'sceneHeading').length;
    expect(read.headingSpace, `seed ${seed}`).toBe(headings && mine.setup.headingSpace === 2 ? 2 : null);
    // What has come in goes out as the same file, and comes in again as the same script.
    expect(toFountain({ ...mine, lines: read.lines, titlePage: read.titlePage }), `seed ${seed}`).toBe(file);
  }
});

const SHORT = { sceneHeading: 'H', action: 'A', character: 'C', parenthetical: 'P', dialogue: 'D', transition: 'T', shot: 'S', centered: 'M' } as const;
/** "bold" as <b>bold</b>, so that a line can be read in the table. */
const show = (runs: readonly TextRun[]) => runs.map(({ text, marks }) => MARKS.filter((mark) => marks?.includes(mark)).reduce((words, mark) => `<${mark[0]}>${words}</${mark[0]}>`, text)).join('');
const read = (text: string) => {
  const { lines, left } = readFountain(text);
  return [...lines.map((line) => `${SHORT[line.element]} ${show(line.runs)}`), ...left.map((one) => `- ${one.what} ${one.line} ${one.text}`)];
};

describe('the rules of fountain.io', () => {
  it.each<[string, string, string[]]>([
    ['heading', 'int. shed - day\n\nx', ['H int. shed - day', 'A x']],
    ['heading, all beginnings', 'EXT SEA\n\nEST. CITY\n\nINT./EXT. CAR\n\nINT/EXT BUS\n\nI/E VAN', ['H EXT SEA', 'H EST. CITY', 'H INT./EXT. CAR', 'H INT/EXT BUS', 'H I/E VAN']],
    ['no heading', 'INTERIOR. SHED\n\nx\nINT. SHED', ['A INTERIOR. SHED', 'A x', 'A INT. SHED', '- tight 2 INT. SHED']],
    ['forced heading', '.SHED\n\n...and then', ['H SHED', 'A ...and then']],
    ['scene numbers', 'INT. A #1#\n\nINT. B #1A#\n\nINT. C #3#', ['H INT. A', 'H INT. B', 'H INT. C', '- sceneNumber 1 1A']],
    ['action keeps spaces', '    far in\n\tx', ['A     far in', 'A     x', '- tight 1     x']],
    ['forced action', '!INT. IS A PREFIX\n\n!BANG\nshe goes', ['A INT. IS A PREFIX', 'A BANG', 'A she goes', '- tight 2 she goes']],
    ['speech', 'ANNA (cont’d)\n(low)\nYes.\nNo.\n\nShe goes.', ['C ANNA (cont’d)', 'P (low)', 'D Yes.', 'D No.', 'A She goes.']],
    ['no speech', 'BANG!\n\nANNA\n\nHello.\n\nAnna\nHello.', ['A BANG!', 'A ANNA', 'A Hello.', 'A Anna', 'A Hello.', '- tight 4 Hello.']],
    ['names with digits', 'R2D2\nBeep.\n\n23\nHm.', ['C R2D2', 'D Beep.', 'A 23', 'A Hm.', '- tight 3 Hm.']],
    ['forced name', '@McANNA\nYes.', ['C McANNA', 'D Yes.']],
    ['empty line in a speech', 'ANNA\nOne.\n  \nTwo.\n  \n\nx', ['C ANNA', 'D One.', 'D ', 'D Two.', 'A x']],
    ['signs in a speech', 'ANNA\n.45 is loud.\n#1 again.\n!No\n~la la', ['C ANNA', 'D .45 is loud.', 'D #1 again.', 'D !No', 'D <i>la la</i>', '- song 4 la la']],
    ['dual dialogue', 'ANNA\nYes.\n\nBEN (O.S.) ^\nNo.', ['C ANNA', 'D Yes.', 'C BEN (O.S.)', 'D No.', '- dual 2 ANNA and BEN']],
    ['song', '~la la\n~lo', ['A <i>la la</i>', 'A <i>lo</i>', '- song 0 la la', '- song 1 lo']],
    ['transitions', 'x\n\nCUT TO:\n\n> Fade to white\n\nFADE OUT.\n\nFADE IN:\n\nCUT TO: \n\nx', ['A x', 'T CUT TO:', 'T Fade to white', 'T FADE OUT.', 'A FADE IN:', 'A CUT TO:', 'A x']],
    ['centred', '>THE END<\n> ONE <', ['M THE END', 'M ONE']],
    ['emphasis', '*a* **b** ***c*** _d_ _**e**_ **f *g***', ['A <i>a</i> <b>b</b> <i><b>c</b></i> <u>d</u> <u><b>e</b></u> <b>f </b><i><b>g</b></i>']],
    ['no emphasis', 'He dialed *69 and then *23, 5 * 3\n\n\\*x\\* *a\nb*', ['A He dialed *69 and then *23, 5 * 3', 'A *x* *a', 'A b*', '- tight 2 b*']],
    ['notes', 'She waits.[[Why?]] Long [[two\nlines]] time.\n\n[[alone]]\n\nx [[open\n\ny', ['A She waits. Long time.', 'A x [[open', 'A y', '- note 0 Why?', '- note 0 two\nlines', '- note 0 alone']],
    ['switched off', 'CUT TO:\n/*\nINT. A\n\nx\n*/\nEXT. B\n\na /*b*/ c', ['T CUT TO:', 'H EXT. B', 'A a c', '- omittedText 0 INT. A\n\nx', '- omittedText 2 b']],
    ['sections', '# ACT\n\n## One\n= what happens\nINT. A\n\n===\n\nx', ['H INT. A', 'A x', '- section -1 ACT', '- section -1 One', '- synopsis -1 what happens', '- pageBreak 0 ']],
    ['more empty lines', 'x\n\n\n\ny', ['A x', 'A y', '- emptyLines 0 ']],
    ['Windows', '\ufeffINT. A\r\n\r\nANNA\r\nHi.\r\n', ['H INT. A', 'C ANNA', 'D Hi.']],
  ])('%s', (_: string, text: string, wanted: string[]) => {
    expect(read(text)).toEqual(wanted);
  });

  it('title page', () => {
    const { titlePage, left, lines } = readFountain('Title:\n\t_**THE SHED**_\n    PART TWO\nCredit: written by\nAuthors: A. N. Body\nSource: a true story\nDraft date: 1/2/2026\nRevision: Blue\nCopyright: (c) me\nContact:\n   Some Street\n\nFADE IN:');
    expect(titlePage).toEqual({ title: 'THE SHED\nPART TWO', credit: 'written by', authors: 'A. N. Body', basedOn: 'a true story', draft: 'Blue', date: '1/2/2026', contact: 'Some Street' });
    // The title page here has no bold words.
    expect(left.map((one) => [one.what, one.text])).toEqual([['titlePage', 'Copyright: (c) me'], ['look', 'THE SHED\nPART TWO']]);
    expect(lines).toHaveLength(1);
    expect(readFountain('FADE IN:\n\nx').titlePage).toBeNull();
    expect(readFountain('Note: x\n\nx').lines).toHaveLength(2);
  });

  it('two empty lines above headings are a setting, not a loss', () => {
    expect(readFountain('INT. A\n\nx\n\n\nINT. B\n\nx\n\n\nINT. C\n\nx')).toMatchObject({ headingSpace: 2, left: [] });
    // One is what the format asks for, so it says nothing about the pages.
    expect(readFountain('INT. A\n\nx\n\nINT. B\n\nx')).toMatchObject({ headingSpace: null, left: [] });
  });
});

const line = (element: FileLine['element'], text: string): FileLine => ({ element, runs: text ? [{ text }] : [] });
it.each<[string, FileLine[], string]>([
  ['small letters', [line('sceneHeading', 'int. shed - day'), line('character', 'McAnna (o.s.)'), line('dialogue', 'Hi.')], 'INT. SHED - DAY\n\nMCANNA (O.S.)\nHi.\n'],
  ['headings', [line('sceneHeading', 'shed'), line('sceneHeading', 'int. room #12#'), line('sceneHeading', 'interior')], '.SHED\n\nINT. ROOM #12\\#\n\n.INTERIOR\n'],
  ['action like another', [line('action', 'INT. is short'), line('action', 'He listens to:'), line('action', 'FADE OUT.'), line('action', '.45'), line('action', '...'), line('action', '# 1'), line('action', 'BANG')], '!INT. is short\n\n!He listens to:\n\n!FADE OUT.\n\n!.45\n\n...\n\n!# 1\n\nBANG\n'],
  ['names', [line('character', '23'), line('dialogue', 'Hi.'), line('character', 'anna'), line('action', 'x')], '@23\nHi.\n\n@ANNA\n\nx\n'],
  ['in a speech', [line('character', 'Anna'), line('parenthetical', 'low'), line('dialogue', '(ha)'), line('dialogue', ''), line('dialogue', '.45'), line('dialogue', '#1'), line('dialogue', '~')], 'ANNA\n(low)\n\\(ha)\n  \n .45\n\\#1\n\\~\n'],
  ['nobody speaks', [line('dialogue', 'Hi.'), line('parenthetical', '(low)')], 'Hi.\n\n(low)\n'],
  ['transitions and centred', [line('transition', 'cut to:'), line('transition', 'fade out.'), line('centered', 'The end')], 'CUT TO:\n\n> FADE OUT.\n\n> The end <\n'],
  ['a shot', [line('shot', 'close on: a cup')], 'CLOSE ON: A CUP\n'],
  ['a line break inside', [line('action', 'one\ntwo'), line('sceneHeading', 'int. a\nb')], 'one\n\ntwo\n\nINT. A B\n'],
  ['like a title page', [line('action', 'Title: x')], '!Title: x\n'],
  ['signs', [line('action', 'a*b*c 5 * 3 _x_ [[n]] /*y*/ \\*')], 'a\\*b\\*c 5 * 3 \\_x\\_ [\\[n]] /\\*y\\*/ \\\\\\*\n'],
])('writes %s', (_: string, lines: FileLine[], wanted: string) => {
  expect(toFountain(script(lines, null, 1))).toBe(wanted);
});

describe('the title page', () => {
  const full: TitlePage = { title: 'THE LONG WAY\nHOME', credit: 'Screenplay by', authors: 'Ann Other\n&\nA. N. Body', basedOn: 'Based on the novel by\nNo One', draft: 'Second draft', date: 'the day after', contact: 'Ann Other\n1 Some Street\nann@example.org' };
  it('has a name for each of our fields', () => {
    const file = toFountain(script([], full));
    expect(file).toBe('Title:\n    THE LONG WAY\n    HOME\nCredit: Screenplay by\nAuthor:\n    Ann Other\n    &\n    A. N. Body\nSource:\n    Based on the novel by\n    No One\nDraft: Second draft\nDraft date: the day after\nContact:\n    Ann Other\n    1 Some Street\n    ann@example.org\n');
    expect(readFountain(file).titlePage).toEqual(full);
  });
  it('says what the sheet says, also when that was not written', () => {
    const page = titlePageOf({ authors: 'Ann Other' });
    const file = toFountain(script([], page));
    expect(file).toBe('Title: Lighthouse\nCredit: Written by\nAuthor: Ann Other\n');
    expect(readFountain(file).titlePage).toEqual({ ...page, title: 'Lighthouse' });
    expect(toFountain(script([], titlePageOf({})))).toBe('\n');
  });
  it('keeps a credit without names', () => expect(readFountain(toFountain(script([], titlePageOf({ credit: 'A film by' })))).titlePage).toMatchObject({ credit: 'A film by' }));
  it.each([
    ['Draft date:\n    Blue\n    3 May 2026', { draft: 'Blue', date: '3 May 2026' }],
    ['Date: soon\nDraft: 2026-01-02', { draft: '2026-01-02', date: 'soon' }],
    ['Revisions: Pink\nDraft: Third', { draft: 'Pink\nThird' }],
  ])('%j', (text, wanted) => expect(readFountain(`Title: A\n${text}\n\nx`).titlePage).toEqual(titlePageOf({ title: 'A', ...wanted })));
  it('says which words have no room on ours', () => {
    const { titlePage, left } = readFountain(`Title:\n${'    One line\n'.repeat(5)}Credit: ${'written '.repeat(20)}by\nCopyright: (c) me\nDraft: ${'x'.repeat(80)}\n\nx`);
    // Lines are joined as long as all words have room.
    expect(titlePage).toEqual(titlePageOf({ title: 'One line\nOne line\nOne line One line One line', credit: 'written written written written written written written', draft: 'x'.repeat(75) }));
    expect(left.map((one) => one.text)).toEqual([`Line above the names: ${'written '.repeat(13)}by`, `Draft: ${'x'.repeat(5)}`, 'Copyright: (c) me']);
  });
});
