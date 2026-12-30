// Pastes every piece of a small script at every place of it, and undoes and redoes each of them.
import { describe, expect, it } from 'vitest';
import { L, Room, type Person } from './room';
import { without, withPasted } from './alone';

/** One line has the text of two, and one stands somewhere else than in the stored text. */
const start = () => {
  const room = new Room([L('1', 'a Y'), L('2', 'Y'), L('3', 'INT', 'sceneHeading'), L('4', 'Y b')]);
  const ann = room.join('Ann');
  ann.goTo(1, 0);
  ann.backspace();
  ann.undo.run((pen) => pen.move(['4'], '1'));
  ann.undo.pause();
  return { room, ann };
};

describe('copying and pasting', () => {
  it('gives exactly the text that was copied, everywhere, and can be undone', () => {
    const { ann: first } = start();
    const text = first.lines.map((l) => l.text).join('\n');
    expect(text).toBe('a YY\nY b\nINT');
    // From one place to another, counted over all lines.
    const place = (at: number): [number, number] => {
      const above = text.slice(0, at).split('\n');
      return [above.length - 1, above[above.length - 1]!.length];
    };
    let all = 0;
    for (let from = 0; from < text.length; from++) {
      for (let to = from + 1; to <= text.length; to++) {
        for (let at = 0; at <= text.length; at++) {
          const { room, ann } = start();
          const before = ann.script.read();
          ann.goTo(...place(from), ...place(to));
          const slice = ann.copy();
          ann.goTo(...place(at));
          ann.insert(slice);
          const told = `${JSON.stringify(text.slice(from, to))} at ${at}`;
          expect(ann.lines.map((l) => l.text).join('\n'), told).toBe(withPasted(text, at, slice, text.slice(from, to)));
          const after = ann.script.read();
          room.settle();
          expect(room.script.read(), told).toEqual(after);
          ann.undo.undo(ann.state);
          expect(ann.script.read(), told).toEqual(before);
          ann.undo.redo(ann.state);
          expect(ann.script.read(), told).toEqual(after);
          all++;
        }
      }
    }
    expect(all).toBeGreaterThan(900);
  }, 60_000);
});

describe('cutting and pasting', () => {
  it.each([
    ['lines with words in them', ['ab', 'cd', 'ef']],
    ['empty lines in between', ['ab', '', 'cd', '']],
    ['empty lines first', ['', '', 'cd', '']],
  ])('puts the text that was cut anywhere else, and both can be undone: %s', (_, words) => {
    const text = words.join('\n');
    const place = (of: string, at: number): [number, number] => {
      const above = of.slice(0, at).split('\n');
      return [above.length - 1, above[above.length - 1]!.length];
    };
    const read = ({ lines }: Person) => lines.map((l) => l.text).join('\n');
    let all = 0;
    for (let from = 0; from < text.length; from++) {
      for (let to = from + 1; to <= text.length; to++) {
        const { text: left } = without(text, from, to);
        for (let at = 0; at <= left.length; at++) {
          const room = new Room(words.map((word, i) => L(`${i + 1}`, word)));
          const ann = room.join('Ann');
          const told = `${JSON.stringify(text.slice(from, to))} to ${at}`;
          const states = [ann.script.read()];
          ann.goTo(...place(text, from), ...place(text, to));
          const cut = ann.cutSelected();
          expect(read(ann), told).toBe(left);
          const { row: cutRow, offset: cutOffset } = ann.caret;
          states.push(ann.script.read());
          ann.clock += 10_000;
          ann.goTo(...place(left, at));
          ann.insert(cut);
          // Back where it was, everything is as before.
          const isBack = String([cutRow, cutOffset]) === String(place(left, at));
          expect(read(ann), told).toBe(isBack ? text : withPasted(left, at, cut, text.slice(from, to)));
          states.push(ann.script.read());
          // An empty line in place of an empty one is nothing that anybody would take back by itself.
          const seen = read(ann) !== left;
          for (const row of seen ? [1, 0] : [0]) {
            ann.undo.undo(ann.state);
            expect(ann.script.read(), `Undo: ${told}`).toEqual(states[row]);
          }
          for (const row of seen ? [1, 2] : [2]) {
            ann.undo.redo(ann.state);
            expect(ann.script.read(), `Redo: ${told}`).toEqual(states[row]);
          }
          room.settle();
          room.check();
          expect(room.script.read(), told).toEqual(states[2]);
          all++;
        }
      }
    }
    expect(all).toBeGreaterThan(50);
  }, 60_000);
});
