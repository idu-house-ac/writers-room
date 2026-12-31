// A script from another program: what is said about it, and the button to have it the other way, while colleagues write.
// The same random sessions every time. To look for rare faults, let it play more of them:
//   ELSEWHERE_SESSIONS=10000 pnpm --filter @writers-room/web test elsewhere
import { describe, expect, it } from 'vitest';
import type { ToastButton } from '../src/components/Toasts';
import { countOf, leftOutOf, tellPasted } from '../src/editor/pasted';
import { ELSEWHERE } from './alone';
import { L, Room, type Person } from './room';
import { random } from './simulate';

const SCRIPT = 'INT. SHED - DAY\n\nMartha sits.\n\nMARTHA\nNot tonight.\n\nTOMAS\nWhy?\n\nMARTHA (O.S.)\nBecause.';
const SESSIONS = Number(process.env.ELSEWHERE_SESSIONS ?? 300);
const HALF = 'Int. shed\nMartha sits there.';

/** Somebody at a screen that shows one message at a time. */
function screen(p: Person) {
  let shown: { id: number; text: string; button?: ToastButton; aside?: string } | null = null;
  let count = 0;
  const messages = {
    stay: (text: string, _seconds: number, button?: ToastButton, aside?: string) => ((shown = { id: ++count, text, button, aside }), count),
    withoutButton: (id: number) => void (shown?.id === id && (shown = { id, text: shown.text })),
    close: (id: number) => void (shown?.id === id && (shown = null)),
  };
  return {
    get message() {
      return shown && [shown.text, ...(shown.button ? [shown.button.label] : [])].join(' ');
    },
    get aside() {
      return shown?.aside;
    },
    paste(text: string, plain = false) {
      const pasted = p.insertText(text, plain);
      if (pasted) tellPasted(pasted, p, (work) => (p.undo.instead(p.state, work), true), messages, 'Ctrl+Z');
      return pasted;
    },
    async press() {
      await shown!.button!.run();
    },
  };
}
const open = (...lines: Parameters<typeof L>[]) => {
  const room = new Room(lines.map((l) => L(...l)));
  const [ann, ben] = [room.join('Ann', 5), room.join('Ben', 9)];
  return { room, ann, ben, at: screen(ann) };
};
const read = (p: Person) => p.lines.map(({ element, text }) => `${element}: ${text}`);

describe('what is said when a script was pasted', () => {
  it('counts its scenes, and who speaks in it', () => {
    const { ann, at } = open(['1', '']);
    at.paste(SCRIPT);
    expect(at.message).toBe('Pasted as a script: 1 scene, 2 characters. Paste as plain lines');
    expect(at.aside).toBe('Esc and then Tab lead to the button. Ctrl+Z takes back what was pasted.');
    expect(read(ann)).toEqual(['sceneHeading: INT. SHED - DAY', 'action: Martha sits.', 'character: MARTHA', 'dialogue: Not tonight.', 'character: TOMAS', 'dialogue: Why?', 'character: MARTHA (O.S.)', 'dialogue: Because.']);
    expect(ann.picture.endsWith('Because.|')).toBe(true);
  });
  it('leaves out what there is none of', () => {
    const line = (element: 'sceneHeading' | 'character' | 'action', text: string) => ({ element, runs: [{ text }] });
    expect(countOf([line('sceneHeading', 'INT. A'), line('sceneHeading', 'INT. B'), line('action', 'x')])).toBe('2 scenes');
    expect(countOf([line('character', 'Nina'), line('character', "NINA (CONT'D)")])).toBe('1 character');
  });
  it('names the headers and the numbers of pages that were left out, but not what pages here have by themselves', () => {
    const rain = Array.from({ length: 20 }, (_, i) => `It rains for the ${i + 1}th hour, and the harbour is empty.\n\n`).join('');
    const paper = (header: string) => `INT. SHED - DAY\n\n${rain}${header}2.\n\n${rain}MARTHA\nI knew\n(MORE)\n\n${header}3.\n\nMARTHA (CONT'D)\nit.\n\n${rain}${header}4.\n\n${rain}`;
    const { ann, at } = open(['1', '']);
    at.paste(paper(''));
    expect(at.message).toBe('Pasted as a script: 1 scene, 1 character. Left out: the page numbers 2 to 4. Paste as plain lines');
    expect(read(ann)).toHaveLength(1 + 4 * 20 + 2);
    at.paste(paper('BLUE REVISION 3/4/26     '));
    expect(at.message).toBe('Pasted as a script: 1 scene, 1 character. Left out: page headers (“BLUE REVISION 3/4/26 2.” and 2 more). Paste as plain lines');
    expect(leftOutOf({ headers: [`${'The Keeper of the Light '.repeat(3)}7.`], numbers: ['12A'] })).toBe(' Left out: a page header (“The Keeper of the Light The K…”) and the page number 12A.');
    const numbers = (...all: string[]) => leftOutOf({ headers: [], numbers: all });
    expect(numbers('4', '5')).toBe(' Left out: the page numbers 4 and 5.');
    expect(numbers('4', '5', '5A')).toBe(' Left out: the page numbers 4, 5 and 5A.');
    expect(numbers('4', '5', '7', '8', '9', '10')).toBe(' Left out: the page numbers 4, 5, 7 and 3 more.');
    expect(numbers()).toBe('');
  });
  it('has it all in the plain lines, which the button brings', async () => {
    const { ann, at } = open(['1', '']);
    at.paste('INT. SHED - DAY\n\nMARTHA\nI knew\n(MORE)\n\n12.\n\nMARTHA (CONT’D)\nit.');
    expect(read(ann)).toEqual(['sceneHeading: INT. SHED - DAY', 'character: MARTHA', 'dialogue: I knew it.']);
    await at.press();
    expect(ann.lines.map(({ text }) => text)).toEqual(['INT. SHED - DAY', 'MARTHA', 'I knew', '(MORE)', '12.', 'MARTHA (CONT’D)', 'it.']);
  });
  it('is not sure about half a heading', async () => {
    const { ann, at } = open(['1', 'Before.']);
    ann.goTo(0, 7);
    at.paste(HALF);
    expect(at.message).toBe('Pasted as plain lines. It looks like a script. Make it a script');
    expect(read(ann)).toEqual(['action: Before.Int. shed', 'action: Martha sits there.']);
    await at.press();
    expect(at.message).toBe('It is a script now: 1 scene.');
    expect(read(ann)).toEqual(['action: Before.', 'sceneHeading: Int. shed', 'action: Martha sits there.']);
  });
  it('is nothing for ordinary text, for one line, and when only the words were wanted', () => {
    const { at } = open(['1', '']);
    for (const [text, plain] of [['Milk\nBread', false], ['INT. SHED - DAY', false], [SCRIPT, true]] as const) expect(at.paste(text, plain)).toBe(null);
    expect(at.message).toBe(null);
  });
});

describe('where a script goes', () => {
  const lines = ['1', 'He runs away.'] as const;
  const pasted = ['sceneHeading: INT. A - DAY', 'action: Rain.'];
  it.each([
    ['at the beginning of a line', [0, 0, 0, 0], [...pasted, 'action: He runs away.', 'dialogue: End.']],
    ['in the middle of a line', [0, 8, 0, 8], ['action: He runs ', ...pasted, 'action: away.', 'dialogue: End.']],
    ['at the end of a line', [0, 13, 0, 13], ['action: He runs away.', ...pasted, 'dialogue: End.']],
    ['at the end of the script', [1, 4, 1, 4], ['action: He runs away.', 'dialogue: End.', ...pasted]],
    ['in the middle of a speech', [1, 2, 1, 2], ['action: He runs away.', 'dialogue: En', ...pasted, 'dialogue: d.']],
    ['over some words', [0, 3, 0, 7], ['action: He ', ...pasted, 'action:  away.', 'dialogue: End.']],
    ['over a line and a half', [0, 0, 1, 2], [...pasted, 'dialogue: d.']],
    ['over the end of one line and the beginning of the next', [0, 3, 1, 2], ['action: He ', ...pasted, 'dialogue: d.']],
    ['over everything', [0, 0, 1, 4], pasted],
  ] as const)('%s', (_, [row, offset, toRow, toOffset], wanted) => {
    const { room, ann, ben } = open([...lines], ['2', 'End.', 'dialogue']);
    const [before, caret] = [read(ann), () => [ann.state.selection.anchor, ann.state.selection.head]];
    ann.goTo(row, offset, toRow, toOffset);
    const was = caret();
    ann.insertText('INT. A - DAY\nRain.');
    expect(read(ann)).toEqual(wanted);
    expect(ann.picture).toContain('Rain.|');
    room.settle();
    expect(read(ben)).toEqual(wanted);
    ann.undo.undo(ann.state);
    expect(read(ann)).toEqual(before);
    expect(caret()).toEqual(was);
    ann.undo.redo(ann.state);
    expect(read(ann)).toEqual(wanted);
  });
});

describe('the button', () => {
  it('has the same text the other way, and Undo first brings back the script and then what was there before', async () => {
    const { ann, at } = open(['1', 'He runs away.']);
    ann.goTo(0, 3, 0, 7);
    at.paste('INT. A - DAY\nRain.');
    const script = read(ann);
    await at.press();
    expect(at.message).toBe('Pasted as plain lines.');
    expect(read(ann)).toEqual(['action: He INT. A - DAY', 'action: Rain. away.']);
    ann.undo.undo(ann.state);
    expect(read(ann)).toEqual(script);
    ann.undo.undo(ann.state);
    expect(read(ann)).toEqual(['action: He runs away.']);
    ann.undo.redo(ann.state);
    ann.undo.redo(ann.state);
    expect(read(ann)).toEqual(['action: He INT. A - DAY', 'action: Rain. away.']);
  });
  it('is gone with its message as soon as somebody goes on writing, or takes the paste back', () => {
    for (const next of [(p: Person) => p.type('!'), (p: Person) => p.undo.undo(p.state), (p: Person) => p.enter()]) {
      const { ann, at } = open(['1', '']);
      at.paste(SCRIPT);
      next(ann);
      expect(at.message).toBe(null);
    }
  });
  it('stays while the caret goes somewhere else, and while a colleague writes in other lines', async () => {
    const { room, ann, ben, at } = open(['1', 'One.'], ['2', 'Two.']);
    ann.goTo(0, 4);
    at.paste('INT. A - DAY\nRain.');
    room.settle();
    ann.goTo(0, 1);
    ben.goTo(3, 4);
    ben.type(' More.');
    ben.goTo(0, 0);
    ben.enter();
    ben.goTo(0, 0);
    ben.type('New.');
    room.settle();
    expect(at.message).toContain('Paste as plain lines');
    await at.press();
    expect(read(ann)).toEqual(['action: New.', 'action: One.INT. A - DAY', 'action: Rain.', 'action: Two. More.']);
    ann.undo.undo(ann.state);
    ann.undo.undo(ann.state);
    room.settle();
    expect(read(ben)).toEqual(['action: New.', 'action: One.', 'action: Two. More.']);
  });
  it.each([
    ['writes in what was pasted', (p: Person) => (p.goTo(2, 5), p.type(' More.'))],
    ['divides a line of it', (p: Person) => (p.goTo(2, 2), p.enter())],
    ['puts a line into it', (p: Person) => (p.goTo(1, 12), p.enter())],
    ['makes something else of a line', (p: Person) => (p.goTo(2, 0), p.setElement('dialogue'))],
    ['makes a word bold', (p: Person) => (p.goTo(2, 0, 2, 4), p.mark('bold'))],
    ['takes a line out', (p: Person) => void p.cut(2)],
  ])('is gone, but not its message, when a colleague %s', (_, change) => {
    const { room, ann, ben, at } = open(['1', 'One.'], ['2', 'Two.']);
    ann.goTo(0, 4);
    at.paste('INT. A - DAY\nRain.');
    room.settle();
    change(ben);
    room.settle();
    expect(at.message).toBe('Pasted as a script: 1 scene.');
    expect(at.aside).toBeUndefined();
  });
  it('loses no word of a colleague, whatever both have pasted and written', async () => {
    let pressed = 0;
    for (let seed = 1; seed <= SESSIONS; seed++) {
      const next = random(seed);
      const pick = (count: number) => Math.floor(next() * count);
      const { room, ann, ben, at } = open(['1', 'one two'], ['2', 'NINA', 'character'], ['3', 'three four', 'dialogue'], ['4', ''], ['5', 'end']);
      const spot = (p: Person): [number, number] => {
        const row = pick(p.lines.length);
        return [row, pick(p.lines[row]!.text.length + 1)];
      };
      ann.goTo(...spot(ann));
      const { text } = ELSEWHERE[pick(5)]!;
      at.paste(text);
      const forms = [read(ann)];
      const words: string[] = [];
      const write = (word: string) => {
        ben.goTo(...spot(ben));
        ben.type(word);
        words.push(word);
      };
      // When Ben does not know yet that the lines are other ones now, what he writes in one that is gone stays, in a line of its own.
      const [early, late] = [next() < 0.5, next() < 0.5];
      if (!early) room.settle();
      write('①');
      if (next() < 0.5) write('②');
      room.settle();
      if (!at.message?.match(/lines$|script$/)) continue;
      pressed++;
      await at.press();
      if (late) write('③');
      room.settle();
      const told = `seed ${seed}: ${JSON.stringify([forms, read(ann)])}`;
      const all = () => room.text;
      expect(read(ben), told).toEqual(read(ann));
      for (const word of words) expect(all().split(word).length, told).toBe(2);
      const filled = (lines: string[]) => (early || late ? lines.map((line) => line.replace(/^\w+: /, '')).join('') : lines);
      const without = (p: Person) => filled(words.reduce((lines, word) => lines.map((line) => line.replace(word, '')), read(p)));
      ann.undo.undo(ann.state);
      expect(without(ann), told).toEqual(filled(forms[0]!));
      ann.undo.undo(ann.state);
      expect(without(ann), told).toEqual(filled(['action: one two', 'character: NINA', 'dialogue: three four', 'action: ', 'action: end']));
      room.settle();
      for (const word of words) expect(all().split(word).length, told).toBe(2);
      room.check();
    }
    expect(pressed).toBeGreaterThan(SESSIONS / 3);
  }, 60_000 + SESSIONS * 20);
});
