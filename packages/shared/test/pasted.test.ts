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
  it('never loses a letter', () => {
    const texts = ['a\tb', '\u00a0', 'İi\nx', '👨\u200d👩\n\u200b', 'x\u2028\n\ny\r\nz', '\n', ' '];
    for (const a of texts) for (const b of texts) for (const told of [a + b, b, '']) {
      const { lines } = pastedText([[{ text: a }], [bold(b)]], told, true);
      const letters = (text: string) => text.replace(/[\s\u00a0\u200b]/g, '');
      expect(letters(lines.flat().map(({ text }) => text).join('')), JSON.stringify([a, b, told])).toBe(letters(a + b));
    }
  });
});
