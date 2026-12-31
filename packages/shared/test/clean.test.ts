import { describe, expect, it } from 'vitest';
import { lettersOf, plainLine, plainSigns, withoutUnseen } from '../src/files/clean';

describe('what nobody sees in text from another program', () => {
  it.each([
    ['no-break spaces', 'She\u00a0waits\u202fhere.', 'She waits here.'],
    ['thin, wide and other spaces', 'a\u2009b\u2003c\u200ad\u205fe', 'a b c d e'],
    ['a no-break space in front of French signs', 'Qui est là\u00a0? «\u202fMoi\u202f»', 'Qui est là ? « Moi »'],
    ['places where a word may be divided', 'light\u00adhouse', 'lighthouse'],
    ['signs without width at the edges', '\u200bShe waits.\u200d\u2060', 'She waits.'],
    ['signs without width in a word of Europe', 'light\u200bhouse, wait\u200cing', 'lighthouse, waiting'],
    ['the place of a picture', 'She \ufffcwaits.', 'She waits.'],
    ['directions where all is read from the left', '\u202aShe\u200e waits.\u202c', 'She waits.'],
  ])('%s', (_, line, plain) => expect(plainSigns(line)).toBe(plain));

  it('keeps the spaces of a file, because somebody has put them there on purpose', () => expect(withoutUnseen('INT.\u00a0LIGHT\u00adHOUSE\u200b, 10\u202fpm')).toBe('INT.\u00a0LIGHTHOUSE, 10\u202fpm'));

  it.each([
    ['a family of four', '👨\u200d👩\u200d👧\u200d👦 at the door'],
    ['Persian', 'می\u200cخواهم'],
    ['Hindi', 'क्\u200dष'],
    ['Thai with ends of words', 'ภาษา\u200bไทย'],
    ['Hebrew with an English name', 'שלום \u200eTomas\u200e!'],
    ['a wide space of Japan', '彼女は\u3000待つ'],
    ['tabs, which say where something stands', '\tMARTHA'],
    ['plain spaces', '  two  spaces '],
  ])('leaves alone: %s', (_, line) => expect(plainSigns(line)).toBe(line));
});

describe('a line as it goes into a script', () => {
  it('has no tabs, and nothing at its end', () => expect(plainLine('a\t\tb \u00a0')).toBe('a b'));
  it('does not stand further to the right than others', () => {
    expect(plainLine('\u00a0\u00a0 \tShe waits.')).toBe('She waits.');
    expect(plainLine('\u200b\u00a0She waits.')).toBe('She waits.');
  });
  it('keeps plain spaces, because somebody typed them', () => expect(plainLine('   She waits.')).toBe('   She waits.'));
  it('keeps the space at an edge that is only where somebody began or ended to select', () => {
    expect(plainLine('\u00a0waits for ', false, false)).toBe(' waits for ');
    expect(plainLine('waits\u00a0', false, false)).toBe('waits ');
  });
});

it('has the same letters however the lines are divided', () => {
  const text = 'INT.\u00a0SHED \u2013 DAY\r\n\u200bMartha\tsits.\u2028No\u00adbody.';
  expect(lettersOf(text)).toBe('INT.SHED–DAYMarthasits.Nobody.');
  expect(text.split(/[\r\n\u2028]/).map((line) => lettersOf(plainSigns(line))).join('')).toBe(lettersOf(text));
});
