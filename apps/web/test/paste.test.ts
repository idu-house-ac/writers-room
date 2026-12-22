// Pastes every piece of a small script at every place of it, and undoes and redoes each of them.
import { describe, expect, it } from 'vitest';
import { L, Room } from './room';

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
          expect(ann.lines.map((l) => l.text).join('\n'), told).toBe(text.slice(0, at) + text.slice(from, to) + text.slice(at));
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
