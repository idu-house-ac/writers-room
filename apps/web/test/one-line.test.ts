// Everything that can happen to one line, one step after the other, in every order. Undo has to lead back
// through each state, and Redo forward again.
import { describe, expect, it } from 'vitest';
import { L, Room, type Copied, type Person } from './room';

interface Table {
  me: Person;
  copied: Copied | null;
}
const rowOf = (me: Person, word: string) => me.lines.findIndex((l) => l.text.includes(word));
const place = (me: Person): [row: number, offset: number] => {
  const row = rowOf(me, 'BETA');
  return [row, me.lines[row]!.text.indexOf('BETA')];
};
/** The whole line, up to the beginning of the next one. */
const select = (me: Person) => me.goTo(place(me)[0], 0, place(me)[0] + 1, 0);
const pasteAt = (word: string) => ({
  can: ({ me, copied }: Table) => Boolean(copied) && rowOf(me, 'BETA') < 0,
  do: ({ me, copied }: Table) => {
    me.goTo(rowOf(me, word), 0);
    me.insert(copied!);
  },
});
const there = ({ me }: Table) => rowOf(me, 'BETA') >= 0;
const STEPS: Record<string, { can: (table: Table) => boolean; do: (table: Table) => void }> = {
  cut: { can: there, do: (table) => (select(table.me), (table.copied = table.me.cutSelected())) },
  copy: { can: there, do: (table) => (select(table.me), (table.copied = table.me.copy())) },
  'paste at the top': pasteAt('ALPHA'),
  'paste where it was': pasteAt('GAMMA'),
  'paste further down': pasteAt('END'),
  Enter: { can: (table) => there(table) && place(table.me)[1] > 0, do: ({ me }) => (me.goTo(...place(me)), me.enter()) },
  Backspace: { can: (table) => there(table) && place(table.me)[1] === 0 && place(table.me)[0] > 0, do: ({ me }) => (me.goTo(...place(me)), me.backspace()) },
  erase: { can: there, do: ({ me }) => (select(me), me.backspace()) },
  type: { can: there, do: ({ me }) => (me.goTo(...place(me)), me.type('new ')) },
  'another element': { can: there, do: ({ me }) => (me.goTo(...place(me)), me.setElement(me.lines[place(me)[0]]!.element === 'action' ? 'dialogue' : 'action')) },
};

/** Play some steps, take all of them back, and do them again. Null when one of them is not possible. */
function play(names: readonly string[]): string | null {
  const room = new Room([L('1', 'ALPHA', 'sceneHeading'), L('2', 'one BETA two'), L('3', 'GAMMA', 'character'), L('4', 'END')]);
  const me = room.join('Ann');
  const table: Table = { me, copied: null };
  const look = () => {
    room.settle();
    me.clock += 5000;
    me.undo.pause();
    return me.lines.map((l) => `${l.element}: ${l.text}`).join(' / ');
  };
  const states = [look()];
  for (const name of names) {
    const step = STEPS[name]!;
    if (!step.can(table)) return null;
    step.do(table);
    const now = look();
    // Copying changes nothing, so there is nothing to take back.
    if (name !== 'copy') states.push(now);
  }
  for (let i = states.length - 2; i >= 0; i--) {
    me.undo.undo(me.state);
    const now = look();
    if (now !== states[i]) return `${names.join(', ')}\nUndo gave   ${now}\ninstead of  ${states[i]}`;
  }
  for (let i = 1; i < states.length; i++) {
    me.undo.redo(me.state);
    const now = look();
    if (now !== states[i]) return `${names.join(', ')}\nRedo gave   ${now}\ninstead of  ${states[i]}`;
  }
  return '';
}

describe('one line', () => {
  it.each(Object.keys(STEPS))('that is cut, pasted, split, joined, typed in and erased in every order comes back with Undo and goes with Redo (%s first)', (first) => {
    let all = 0;
    const walk = (names: readonly string[]) => {
      const fault = play(names);
      if (fault === null) return;
      if (fault) expect.fail(fault);
      all++;
      if (names.length < 4) for (const name of Object.keys(STEPS)) walk([...names, name]);
    };
    walk([first]);
    // Pasting and Backspace are not possible at the start.
    expect(all > 0).toBe(!/paste|Backspace/.test(first));
  });
});
