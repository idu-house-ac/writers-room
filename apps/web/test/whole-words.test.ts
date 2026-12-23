// Two people take turns in a short script. Every word stands in brackets, so it is easy to see when one
// has been torn, has gone missing or is there twice.
import { describe, expect, it } from 'vitest';
import { L, Room, type Copied, type Person } from './room';
import { random } from './simulate';

const KINDS = ['in front', 'behind', 'behind', 'over', 'over', 'erase', 'enter', 'enter', 'join', 'cut', 'paste', 'paste', 'drag', 'undo', 'undo', 'undo', 'undo', 'redo', 'redo'] as const;
interface Act {
  who: 0 | 1;
  kind: (typeof KINDS)[number];
  dice: [number, number, number];
}
const START = [L('1', '[Ha]', 'sceneHeading'), L('2', '[a1] [a2] [a3]'), L('3', '[b1] [b2]', 'dialogue'), L('4', '[Hb]', 'sceneHeading'), L('5', '[c1] [c2]'), L('6', '[d1]')];
const text = ({ lines }: Person) => lines.map((l) => l.text).join(' / ');
const words = (line: string) => [...line.matchAll(/\[\w+\]/g)].map((m) => [m.index, m.index + m[0].length] as const);

function plan(seed: number, steps: number): Act[] {
  const next = random(seed);
  return Array.from({ length: steps }, () => ({ who: next() < 0.5 ? 0 : 1, kind: KINDS[Math.floor(next() * KINDS.length)]!, dice: [next(), next(), next()] }));
}

/** Play a session; everything arrives before the next one does something. Returns what went wrong. */
function play(acts: readonly Act[], log: string[] = []): string | null {
  const room = new Room(START);
  const people = [room.join('Ann', 5), room.join('Ben', 9)] as const;
  const clipboards = new Map<Person, Copied>();
  let count = 0;
  for (const { who, kind, dice: [a, b, c] } of acts) {
    const me = people[who];
    for (const person of people) person.clock += 5000;
    me.undo.pause();
    const { lines } = me;
    const row = Math.floor(a * lines.length);
    const line = lines[row]!.text;
    const chosen = words(line)[Math.floor(b * words(line).length)];
    const word = `[${me.name[0]}${++count}]`;
    /** A place that is not inside a word. */
    const between = (r: number, dice: number) => {
      const places = [...new Set([0, ...words(lines[r]!.text).flat(), lines[r]!.text.length])];
      return places[Math.floor(dice * places.length)]!;
    };
    if (kind === 'undo') me.undo.undo(me.state);
    else if (kind === 'redo') me.undo.redo(me.state);
    else if (kind === 'enter') {
      me.goTo(row, between(row, b));
      me.enter();
    } else if (kind === 'join') {
      me.goTo(row, 0);
      me.backspace();
    } else if (kind === 'drag') {
      const heads = lines.flatMap((l, i) => (l.element === 'sceneHeading' && l.id ? [i] : []));
      const head = heads[Math.floor(b * heads.length)];
      const scene = head === undefined ? [] : me.scene(head);
      const others = [null, ...lines.flatMap((l) => (l.id && !scene.includes(l.id) ? [l.id] : []))];
      if (scene.length) me.dragScene(head!, others[Math.floor(c * others.length)]!);
    } else if (kind === 'paste') {
      const copied = clipboards.get(me);
      if (!copied) continue;
      me.goTo(row, between(row, b));
      me.insert(copied);
    } else if (kind === 'cut' || kind === 'erase' || kind === 'over') {
      const last = Math.min(lines.length - 1, row + (kind === 'cut' ? Math.floor(c * 3) : c > 0.6 ? 1 : 0));
      let [from, to] = [between(row, b), between(last, (c * 7) % 1)];
      if (row === last && from > to) [from, to] = [to, from];
      if (row === last && from === to) {
        if (!chosen) continue;
        [from, to] = chosen;
      }
      me.goTo(row, from, last, to);
      if (kind === 'cut') clipboards.set(me, me.cutSelected());
      else if (kind === 'over') me.type(word);
      else me.backspace();
    } else if (!chosen || kind === 'in front') {
      me.goTo(row, chosen?.[0] ?? 0);
      me.type(`${word} `);
    } else {
      me.goTo(row, chosen[1]);
      me.type(` ${word}`);
    }
    room.settle();
    log.push(`${me.name} ${kind}: ${text(me)}`);
    if (text(people[0]) !== text(people[1])) return `Ann reads ${text(people[0])}, Ben ${text(people[1])}`;
    if (me.lines.some((l) => !/^(?: |\[\w+\])*$/.test(l.text))) return 'a word is torn';
  }
  return null;
}

describe('two people taking turns', () => {
  it.each([1, 1001, 2001, 3001])('never tear a word, and always read the same (from seed %i on)', (first) => {
    for (let seed = first; seed < first + 150; seed++) {
      let acts = plan(seed, 15);
      if (!play(acts)) continue;
      // Leave out what is not needed for it to go wrong.
      for (let i = acts.length - 1; i >= 0; i--) {
        const less = acts.filter((_, at) => at !== i);
        if (play(less)) [acts, i] = [less, less.length];
      }
      const log: string[] = [];
      const fault = play(acts, log);
      expect.fail(`seed ${seed}\n${log.join('\n')}\n=> ${fault}`);
    }
  });
});
