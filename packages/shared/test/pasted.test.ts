import { describe, expect, it } from 'vitest';
import { pastedText } from '../src/files/pasted';
import type { TextRun } from '../src/script/runs';

const bold = (text: string): TextRun => ({ text, marks: ['bold'] });
/** Its lines in short, with *bold*. */
const read = (lines: readonly (readonly TextRun[])[]) => lines.map((runs) => runs.map(({ text, marks }) => (marks ? `*${text}*` : text)).join(''));

describe('text that is pasted from another program', () => {
  it('has the lines of the plain text, and the bold words of what is shown', () => {
    // A web page: one paragraph with line breaks that the editor cannot tell from spaces.
    const { lines } = pastedText([[{ text: 'INT. SHED - DAY Martha ' }, bold('never'), { text: ' sits. No.' }]], 'INT. SHED - DAY\nMartha never sits.\n\nNo.', true);
    expect(read(lines)).toEqual(['INT. SHED - DAY', 'Martha *never* sits.', 'No.']);
  });
  it('is the same when only one of the two has capitals', () => {
    expect(read(pastedText([[bold('int. shed')], [{ text: 'She İs in.' }]], 'INT. SHED\nShe İs in.', true).lines)).toEqual(['*INT. SHED*', 'She İs in.']);
  });
  it('has the lines that are shown when the plain text says something else', () => {
    expect(read(pastedText([[{ text: 'She ' }, bold('never')], [{ text: 'sits.' }]], 'She **never**\nsits.', true).lines)).toEqual(['She *never*', 'sits.']);
  });
  it('has the breaks that stand in the middle of a paragraph', () => {
    expect(read(pastedText([[{ text: 'one\u2028' }, bold('two\u2028three')]], '', true).lines)).toEqual(['one', '*two*', '*three*']);
  });
  it('begins or ends with an empty line when somebody has copied a line break there', () => {
    const shown = [[], [{ text: 'one' }], [{ text: 'two' }], []];
    expect(read(pastedText(shown, '\none\n\n\ntwo\n', false).lines)).toEqual(['', 'one', 'two', '']);
    expect(read(pastedText(shown.slice(1, 3), 'one\n\ntwo', false).lines)).toEqual(['one', 'two']);
  });
  it('is clean, in one line as well', () => {
    expect(read(pastedText([[{ text: '\u00a0waits\t' }, bold('he\u00adre\u200b')]], '\u00a0waits\there', true).lines)).toEqual([' waits *here*']);
  });
  it('says who speaks, with bold and italics, but not with what somebody was typing in', () => {
    const shown = [[bold('MARTHA')], [bold('Not '), { text: 'tonight.' }]];
    const lines = (isLook: boolean) => read(pastedText(shown, 'MARTHA\nNot tonight.', isLook).read(['Martha']).lines.map(({ runs }) => runs));
    expect(lines(true)).toEqual(['*MARTHA*', '*Not* tonight.']);
    expect(lines(false)).toEqual(['MARTHA', 'Not tonight.']);
  });
  it('reads scenes from an answer to an email, where every line begins with a sign', () => {
    const scene = ['INT. NIGHT BUS - NIGHT', '', 'Rain on the windows.', '', 'MARTHA', '(without looking up)', 'Is this the last one?', '', 'EXT. DEPOT - DAWN', '', 'The bus stands alone.'];
    const inShort = (text: string, shown = text.split('\n').map((line): TextRun[] => (line ? [{ text: line }] : []))) => {
      const { lines, isScript } = pastedText(shown, text, true).read([]);
      return { isScript, lines: lines.map(({ element, runs }) => `${element}: ${read([runs])[0]}`) };
    };
    const plain = inShort(scene.join('\n'));
    expect(plain.lines.slice(0, 5)).toEqual(['sceneHeading: INT. NIGHT BUS - NIGHT', 'action: Rain on the windows.', 'character: MARTHA', 'parenthetical: (without looking up)', 'dialogue: Is this the last one?']);
    for (const sign of ['> ', '>', '> > ', '>> ']) expect(inShort(scene.map((line) => `${sign}${line}`.trimEnd()).join('\n')), sign).toEqual(plain);
    const quoted = scene.map((line) => `> ${line}`.trimEnd());
    expect(inShort(['On Tuesday Ben wrote:', '', ...quoted].join('\n')).lines.slice(-7)).toEqual(plain.lines.slice(-7));
    // Bold stays on its word.
    const shown = quoted.map((line): TextRun[] => (line.includes('last') ? [{ text: '> Is this the ' }, bold('last'), { text: ' one?' }] : [{ text: line }]));
    expect(inShort(quoted.join('\n'), shown).lines).toContain('dialogue: Is this the *last* one?');
    // Single lines with it are something else.
    const fountain = ['EXT. PIER - DAY', '', 'A boat.', '', '> BURN TO WHITE.', '', '> ONE YEAR LATER <', '', 'EXT. PIER - NIGHT', '', 'No boat.'].join('\n');
    expect(inShort(fountain).lines.filter((line) => line.includes('>'))).toHaveLength(2);
    expect(inShort('> ONE <\n\n> TWO <\n\n> THREE <').lines.filter((line) => line.includes('>'))).toHaveLength(3);
  });
  describe('paragraphs', () => {
    const rows = ['INT. DINER - NIGHT', 'Through the window, we see Sarah and James still at the table.', 'A black SUV idles at the curb', 'and nobody gets out.', 'SARAH', 'Do you see that?', 'JAMES', 'See what?'];
    const elements = ['sceneHeading', 'action', 'action', 'action', 'character', 'dialogue', 'character', 'dialogue'];
    const lines = (shown: readonly (readonly TextRun[])[], text: string, isLook = true) => pastedText(shown, text, isLook).read([]).lines.map(({ element, runs }) => `${element}: ${read([runs])[0]}`);
    const wanted = rows.map((row, i) => `${elements[i]}: ${row}`);
    it('stay apart when the other program has one for each line', () => {
      expect(lines(rows.map((text) => [{ text }]), rows.join('\n'))).toEqual(wanted);
      // With another text beside it, and with a sign in front of each line of an answer.
      expect(lines(rows.map((text) => [{ text }]), `**${rows.join('\n')}**`)).toEqual(wanted);
      expect(lines(rows.map((text) => [{ text: `> ${text}` }]), rows.map((text) => `> ${text}`).join('\n'))).toEqual(wanted);
      // An open bracket takes nothing from the next one.
      expect(lines(['INT. A - DAY', 'SARAH', '(to James', 'Look.'].map((text) => [{ text }]), 'INT. A - DAY\nSARAH\n(to James\nLook.').slice(2)).toEqual(['parenthetical: (to James', 'dialogue: Look.']);
    });
    const page = ['INT. DINER - NIGHT', 'Through the window, we see Sarah and James still at the', 'table. A black SUV idles at the curb. The driver watches', 'them and does nothing, for a long time, until the rain', 'stops.', 'SARAH', 'Do you see that? They are here', 'again, and I do not know who', 'sent them.', 'JAMES', 'See what?'];
    const whole = ['sceneHeading: INT. DINER - NIGHT', 'action: Through the window, we see Sarah and James still at the table. A black SUV idles at the curb. The driver watches them and does nothing, for a long time, until the rain stops.', 'character: SARAH', 'dialogue: Do you see that? They are here again, and I do not know who sent them.', 'character: JAMES', 'dialogue: See what?'];
    it('are put together from the lines of a printed page or an email', () => {
      // Only text: the editor makes a paragraph of each line itself.
      expect(lines(page.map((text) => [{ text }]), page.join('\n'), false)).toEqual(whole);
      expect(lines([[{ text: page.join('\u2028') }]], page.join('\n'))).toEqual(whole);
      // Some programs make a paragraph of each of its lines.
      expect(lines(page.map((text) => [{ text }]), page.join('\n'))).toEqual(whole);
      // Also when there are only a few.
      const few = ['MARTHA', 'I never said that it would be easy', 'to find her.', 'TOMAS', 'You did.'];
      expect(lines(few.map((text) => [{ text }]), few.join('\n'))).toEqual(['character: MARTHA', 'dialogue: I never said that it would be easy to find her.', 'character: TOMAS', 'dialogue: You did.']);
    });
    it('can begin with a small letter below a name', () => {
      const rows = ['INT. SHED - DAY', 'Rain.', 'MARTHA', 'hey, did you lock the door?', 'TOMAS', 'no.', 'MARTHA', 'then go back.', 'TOMAS', 'why me?'];
      const { lines } = pastedText(rows.map((text) => [{ text }]), rows.join('\n'), true).read([]);
      expect(lines.map(({ element }) => element)).toEqual(['sceneHeading', 'action', ...Array<string[]>(4).fill(['character', 'dialogue']).flat()]);
    });
    it('go on where a page ended', () => {
      const cut = ['INT. DINER - NIGHT', 'SARAH', 'They are here again, and I do', '(MORE)', '2.', "SARAH (CONT'D)", 'not know who sent them.'];
      expect(lines(cut.map((text) => [{ text }]), cut.join('\n'))).toEqual(['sceneHeading: INT. DINER - NIGHT', 'character: SARAH', 'dialogue: They are here again, and I do not know who sent them.']);
    });
  });
  it('does not take an email with remarks between the quoted lines for a script', () => {
    const rows = ['> INT. SHED - DAY', '>', '> MARTHA', '> You are late.', 'Why is she so angry here?', '> TOMAS', '> I know.', '> MARTHA', '> Sit down.', 'I would cut this.', '> TOMAS', '> No.'];
    expect(pastedText(rows.map((text) => [{ text }]), rows.join('\n'), false).read([]).lines.filter(({ element }) => element !== 'action')).toEqual([]);
  });
  it('has the capitals that were shown, whichever of the two forms has them', () => {
    const shown = [[{ text: 'INT. SHED - DAY' }], [bold('MARTHA')], [{ text: 'Not tonight.' }]];
    const { lines, read: script } = pastedText(shown, 'Int. shed - day\r\nMartha\r\nNot tonight.\r\n', true);
    expect(read(lines)).toEqual(['INT. SHED - DAY', '*MARTHA*', 'Not tonight.']);
    expect(script(['Martha']).lines.map(({ element }) => element)).toEqual(['sceneHeading', 'character', 'dialogue']);
  });
  it('says which words were left out as the headers and numbers of pages', () => {
    const rain = Array.from({ length: 20 }, (_, i) => `\nIt rains for the ${i + 1}th hour, and the harbour is empty.\n`).join('');
    const text = `INT. SHED - DAY\n${rain}\nTHE KEEPER 3/4/26   2.\n${rain}\nTHE KEEPER 3/4/26   3.\n${rain}\n4.\n${rain}\n5.\n`;
    expect(pastedText(text.split('\n').map((row) => [{ text: row }]), text, false).read([])).toMatchObject({ headers: ['THE KEEPER 3/4/26 2.', 'THE KEEPER 3/4/26 3.'], numbers: ['4', '5'] });
  });
  it('never loses a letter', () => {
    const texts = ['a\tb', '\u00a0', 'İi\nx', '👨\u200d👩\n\u200b', 'x\u2028\n\ny\r\nz', '\n', ' '];
    for (const a of texts) for (const b of texts) for (const told of [a + b, b, '']) {
      const { lines } = pastedText([[{ text: a }], [bold(b)]], told, true);
      const letters = (text: string) => text.replace(/[\s\u00a0\u200b]/g, '');
      expect(letters(lines.flat().map(({ text }) => text).join('')), JSON.stringify([a, b, told])).toBe(letters(a + b));
    }
  });
});
