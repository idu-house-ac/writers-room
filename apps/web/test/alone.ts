// One person alone at a script: random work, compared after every step with what a plain text editor
// with a perfect Undo would have. Nobody else is there, so there is exactly one right answer.
import type { Node as PmNode } from '@tiptap/pm/model';
import type { ElementType } from '@writers-room/shared';
import { MARKS, runsText, type MarkName } from '@writers-room/shared/script';
import { nodeRuns } from '../src/editor/sync/lines';
import type { Pasted } from '../src/editor/clipboard';
import { L, Room, type Copied, type Person } from './room';
import { random } from './simulate';

/** What the sessions are made of. */
export const KINDS = {
  everything: ['type', 'type', 'over', 'enter', 'enter', 'enterOver', 'join', 'join', 'erase', 'erase', 'cut', 'copy', 'paste', 'paste', 'pasteOver', 'drop', 'drag', 'element', 'mark', 'replace', 'undo', 'undo', 'undo', 'redo', 'redo'],
  'cutting and pasting': ['type', 'enter', 'join', 'cut', 'cut', 'paste', 'paste', 'pasteOver', 'drop', 'copy', 'undo', 'undo', 'redo'],
  'the same few words': ['type', 'over', 'erase', 'erase', 'replace', 'mark', 'undo', 'undo', 'redo'],
  'text from elsewhere': ['type', 'over', 'enter', 'join', 'erase', 'cut', 'paste', 'script', 'script', 'script', 'mark', 'element', 'undo', 'undo', 'redo'],
  'lines and scenes': ['type', 'enter', 'enter', 'join', 'join', 'drag', 'drag', 'element', 'cut', 'paste', 'undo', 'undo', 'redo'],
} as const;
/** `other`: the button that comes with a paste from elsewhere, to have it the other way. */
type Kind = (typeof KINDS)[keyof typeof KINDS][number] | 'other';

/** Something to do by chance. `dice` are the random numbers for it. */
export interface Act {
  kind: Kind;
  dice: number[];
}
/**
 * One thing to do: what, then rows and offsets the way they are at that moment, then words. With a "+" in
 * front it follows at once, so that Undo takes it back together with what was done before it.
 */
export type Step = readonly [what: string, ...args: (number | string)[]];
/** A row and an offset in it. */
type Spot = [row: number, offset: number];

const ELEMENTS: ElementType[] = ['action', 'dialogue', 'character', 'sceneHeading'];
const START = [L('1', 'Hall', 'sceneHeading'), L('2', 'one two one'), L('3', 'Bar', 'sceneHeading'), L('4', 'a 😀 b'), L('5', 'go on', 'dialogue'), L('6', 'Car', 'sceneHeading'), L('7', 'end')];

/** What comes from other programs. The first ones are scripts, with their elements; the next could be one; the last ones are not. */
export const ELSEWHERE: { text: string; elements: ElementType[]; is: 'script' | 'maybe' | 'text' }[] = [
  { text: 'INT. A - DAY\none two', elements: ['sceneHeading', 'action'], is: 'script' },
  { text: 'one\nEXT. B - DAY\nNINA\nOne end.\n', elements: ['action', 'sceneHeading', 'character', 'dialogue'], is: 'script' },
  { text: '\n\nNINA (V.O.)\ngo on.\n\nBO\nend.\nCUT TO:', elements: ['character', 'dialogue', 'character', 'dialogue', 'transition'], is: 'script' },
  { text: 'Int. a\none two\n', elements: ['sceneHeading', 'action'], is: 'maybe' },
  { text: '\nInt. a\n\nend', elements: ['sceneHeading', 'action'], is: 'maybe' },
  { text: 'one\ntwo\n\nend', elements: [], is: 'text' },
  { text: 'one two', elements: [], is: 'text' },
];

export function plan(seed: number, kinds: readonly Kind[], steps = 25): Act[] {
  const next = random(seed);
  const acts: Act[] = [];
  while (acts.length < steps) {
    const kind = kinds[Math.floor(next() * kinds.length)]!;
    const add = (kind: Kind, times = 1) => {
      for (let i = 0; i < times; i++) acts.push({ kind, dice: Array.from({ length: 6 }, next) });
    };
    // Undo and Redo several times in a row, and often there and back again.
    if (kind === 'undo' || kind === 'redo') {
      const times = 1 + Math.floor(next() * 5);
      add(kind, times);
      if (kind === 'undo' && next() < 0.5) add('redo', times);
    } else {
      add(kind);
      if (kind === 'script' && next() < 0.6) add('other');
    }
  }
  return acts;
}

const text = (p: Person) => p.lines.map((l) => l.text).join('\n');
/** Everything that is to be seen: elements, words, and what is bold, italic or underlined. */
const look = (doc: PmNode) => doc.content.content.map((line) => `${line.attrs.element}: ${nodeRuns(line).map((run) => (run.marks ? `${run.marks}(${run.text})` : run.text)).join('')}`).join('\n');
/** A text without what was cut. Several whole lines leave no empty one behind. */
export function without(all: string, start: number, end: number): { text: string; start: number; end: number } {
  const lines = start === 0 || all[start - 1] === '\n' ? all.slice(start, end) : '';
  const leaves = lines.includes('\n') && !lines.endsWith('\n') && (end === all.length || all[end] === '\n');
  if (leaves && end < all.length) end++;
  else if (leaves && start) start--;
  return { text: all.slice(0, start) + all.slice(end), start, end };
}

/** A text with what was pasted. Several whole lines stay lines of their own, except in the middle of another one. */
export function withPasted(all: string, at: number, copied: Copied, text: string): string {
  const lines = wholeLines(copied, text);
  const [begins, ends] = [at === 0 || all[at - 1] === '\n', at === all.length || all[at] === '\n'];
  if (lines === null || (!begins && !ends)) return all.slice(0, at) + text + all.slice(at);
  return all.slice(0, at) + (begins ? (ends ? lines : `${lines}\n`) : `\n${lines}`) + all.slice(at);
}

/** A text with the lines of a script from elsewhere, which stay lines of their own. */
export function withScript(all: string, from: number, to: number, script: string): string {
  const [above, below] = [all.slice(0, from), all.slice(to)];
  return `${above}${/(^|\n)$/.test(above) ? '' : '\n'}${script}${/^(\n|$)/.test(below) ? '' : '\n'}${below}`;
}

/** What the copy of several whole lines consists of, or null when it is something else. The line break behind them is not one of them. */
const wholeLines = ({ slice, whole }: Copied, text: string) => (whole && slice.content.childCount > 1 ? text.replace(/\n$/, '') : null);
const isLow = (of: string, at: number) => /^[\udc00-\udfff]/.test(of.slice(at));

/** Play a session. Returns what went wrong, and in which step. `log` gets every step, and the text after it. */
export function play(acts: readonly (Act | Step)[], log: string[] = []): { fault: string; at: number } | null {
  const room = new Room(START);
  const p = room.join('Ann');
  p.view.exact = true;
  /** What there was before every step that can be undone, or done again, and what was selected (null = not looked at). */
  type Before = { look: string; selected: string | null };
  const past: Before[] = [];
  const future: Before[] = [];
  const selected = () => `${p.state.selection.anchor} to ${p.state.selection.head}`;
  /** The same right before the first edit of what is being done now. */
  let first: string | null = null;
  const dispatch = p.view.dispatch.bind(p.view);
  p.view.dispatch = (tr) => {
    if (tr.docChanged) first ??= selected();
    dispatch(tr);
  };
  /** Whether the last step still goes on when something follows at once. */
  let open = false;
  let held: { copied: Copied; text: string } | null = null;
  /** What is held was cut, so it goes back exactly to where it was. */
  let wasCut = false;
  let words = 0;
  /** What was just pasted from elsewhere, and what there is if it goes in the other way. */
  let offered: { pasted: Pasted; want: string; elements: string | null } | null = null;

  const index = ([row, offset]: Spot) => p.lines.slice(0, row).reduce((n, l) => n + l.text.length + 1, 0) + offset;
  /** The lines of the scene with this heading, and all others. */
  const apart = (row: number) => {
    const ids = new Set<string | null>(p.scene(row));
    return { scene: p.lines.filter((l) => ids.has(l.id)), rest: p.lines.filter((l) => !ids.has(l.id)) };
  };

  const choose = ({ kind, dice }: Act): Step => {
    let used = 0;
    const next = () => dice[used++ % dice.length]!;
    const { lines } = p;
    const spot = (row = Math.floor(next() * lines.length)): Spot => {
      const { length } = lines[row]!.text;
      const at = next();
      const offset = at < 0.3 ? 0 : at < 0.6 ? length : Math.floor(next() * (length + 1));
      return [row, isLow(lines[row]!.text, offset) ? offset + 1 : offset];
    };
    if (kind === 'undo' || kind === 'redo') return [kind];
    // Now and then it follows so quickly that it is part of the last step.
    const quick = open && next() < 0.15 && kind !== 'enter' && kind !== 'enterOver' && kind !== 'drag' && kind !== 'script' && kind !== 'other';
    const step = (what: string, ...args: (number | string)[]): Step => [quick ? `+${what}` : what, ...args];
    if (kind === 'other') return step(offered ? kind : 'wait');
    if (kind === 'script') {
      const [a, b] = [spot(), spot()];
      const one = next() < 0.6 || index(a) === index(b);
      return step(kind, ...(one ? [...a, ...a] : index(a) < index(b) ? [...a, ...b] : [...b, ...a]), Math.floor(next() * ELSEWHERE.length));
    }
    if (kind === 'type' || kind === 'enter' || kind === 'paste') {
      // Somewhere, or right where the caret is.
      const at = next() < 0.25 ? [p.caret.row, p.caret.offset] : spot();
      if (kind === 'paste' && !held) return step('select', ...at);
      return kind === 'type' ? step(kind, ...at, next() < 0.1 ? `😀${++words}` : `<${++words}>`) : step(kind, ...at);
    }
    if (kind === 'join') {
      const row = Math.floor(next() * lines.length);
      return row ? step(kind, row) : step('wait');
    }
    if (kind === 'drag') {
      const headings = lines.flatMap((l, i) => (l.element === 'sceneHeading' && l.id ? [i] : []));
      const row = headings[Math.floor(next() * headings.length)];
      if (row === undefined) return step('wait');
      const { rest } = apart(row);
      // Behind the last line of another scene, or at the top.
      const ends = [0, ...rest.map((_, i) => i + 1)].filter((i) => i === rest.length || rest[i]!.element === 'sceneHeading');
      const to = ends[Math.floor(next() * ends.length)]!;
      return rest[to - 1]?.id === null ? step('wait') : step(kind, row, to);
    }
    if (kind === 'element') return step(kind, spot()[0], ELEMENTS[Math.floor(next() * 4)]!);
    if (kind === 'replace') {
      const [search, by] = [['one', 'x'], [' ', ''], ['o', 'oo'], ['<', '1 <'], ['e', 'E']][Math.floor(next() * 5)] as [string, string];
      return text(p).includes(search) ? step(kind, search, by) : step('wait');
    }
    const a = spot();
    const b = spot(Math.min(lines.length - 1, a[0] + Math.floor(next() * 3.5)));
    if (index(a) === index(b)) return step('wait');
    const spots = index(a) < index(b) ? [...a, ...b] : [...b, ...a];
    if (kind === 'mark') return step(kind, ...spots, MARKS[Math.floor(next() * 3)]!);
    if (kind === 'over') return step(kind, ...spots, `<${++words}>`);
    if (kind === 'pasteOver' && !held) return step('select', ...spots);
    if (kind !== 'drop') return step(kind, ...spots);
    const target = spot();
    const inside = index(target) >= Math.min(index(a), index(b)) && index(target) <= Math.max(index(a), index(b));
    return inside ? step('select', ...spots) : step(kind, ...spots, ...target);
  };

  const act = (step: Step): string | null => {
    const quick = step[0].startsWith('+');
    const kind = step[0].replace('+', '');
    const places = step.slice(1).filter((arg) => typeof arg === 'number');
    const string = String(step[step.length - 1]);
    const { lines } = p;
    const was = text(p);
    const before = look(p.state.doc);
    const offer = offered;
    if (!['wait', 'select', 'copy', 'other'].includes(kind)) offered = null;
    const done = () => void log.push(`${JSON.stringify(step)}  ${JSON.stringify(text(p))}`);

    if (kind === 'undo' || kind === 'redo') {
      const [stack, other] = kind === 'undo' ? [past, future] : [future, past];
      // A step that changes nothing is not worth a key press.
      let expected = stack.pop();
      while (expected?.look === before) expected = stack.pop();
      const here = selected();
      p.undo[kind](p.state);
      room.settle();
      open = false;
      done();
      if (look(p.state.doc) !== (expected?.look ?? before)) return `${kind} gave ${JSON.stringify(look(p.state.doc))} instead of ${JSON.stringify(expected?.look ?? before)}`;
      if (expected?.selected && selected() !== expected.selected) return `${kind} selected ${selected()} instead of ${expected.selected}`;
      if (expected) other.push({ look: before, selected: here });
      return null;
    }

    p.clock += quick ? 50 : 5000;
    if (!quick) {
      p.undo.pause();
      open = false;
    }
    if (kind === 'wait') return null;
    let want = was;
    first = null;
    const [row = 0, offset = 0, toRow = row, toOffset = offset, targetRow = 0, targetOffset = 0] = places;
    const [from, to] = [index([row, offset]), index([toRow, toOffset])];
    const put = (words: string, start = from) => (want = was.slice(0, start) + words + was.slice(to));
    /** What else is right: beside an empty line, where it was cut. */
    const alsoRight: string[] = [];

    /** The elements of all lines, when the text decides about them. */
    let elements: string | null = null;

    if (kind === 'other') {
      if (!offer) return null;
      ({ want, elements } = offer);
      p.undo.instead(p.state, offer.pasted.other);
      offered = null;
    } else if (kind === 'script') {
      const { text: found, elements: own, is } = ELSEWHERE[places[4]!]!;
      p.goTo(row, offset, toRow, toOffset);
      const pasted = p.insertText(found);
      if ((is === 'script') !== Boolean(pasted?.isScript) || (is === 'text') !== !pasted) return `${JSON.stringify(found)} was taken for something else`;
      const as = {
        lines: { want: was.slice(0, from) + found.replace(/\n+/g, '\n') + was.slice(to), elements: null },
        script: {
          want: withScript(was, from, to, found.replace(/\n+/g, '\n').replace(/^\n|\n$/g, '')),
          elements: [
            ...lines.slice(0, row).map((l) => l.element),
            ...(offset ? [lines[row]!.element] : []),
            ...own,
            ...(toOffset < lines[toRow]!.text.length ? [lines[toRow]!.element] : []),
            ...lines.slice(toRow + 1).map((l) => l.element),
          ].join(' '),
        },
      };
      ({ want, elements } = is === 'script' ? as.script : as.lines);
      if (pasted) offered = { pasted, ...(is === 'script' ? as.lines : as.script) };
    } else if (kind === 'drag') {
      const { scene, rest } = apart(row);
      p.dragScene(row, rest[offset - 1]?.id ?? null);
      want = [...rest.slice(0, offset), ...scene, ...rest.slice(offset)].map((l) => l.text).join('\n');
    } else if (kind === 'replace') {
      const search = String(step[1]);
      const { tr } = p.state;
      for (const { pos, text } of [...lines].reverse()) for (let at = text.lastIndexOf(search); at >= 0; at = at ? text.lastIndexOf(search, at - 1) : -1) tr.insertText(string, pos + 1 + at, pos + 1 + at + search.length);
      p.view.dispatch(tr);
      want = was.replaceAll(search, string);
    } else {
      const piece = was.slice(from, to);
      p.goTo(row, offset, toRow, toOffset);
      if (kind === 'type' || kind === 'over') p.type(string), put(string);
      else if (kind === 'enter' || kind === 'enterOver') {
        // An empty line becomes an action first. Only an empty action gets another one below it.
        const line = p.state.apply(p.state.tr.deleteSelection()).selection.$from.parent;
        const converts = !line.content.size && line.attrs.element !== 'action';
        p.enter(), put(converts ? '' : '\n');
      }
      else if (kind === 'join') p.backspace(), put('', from - 1);
      else if (kind === 'erase') p.backspace(), put('');
      else if (kind === 'element') p.setElement(string as ElementType);
      else if (kind === 'mark') p.mark(string as MarkName);
      else if (kind === 'copy') (held = { copied: p.copy(), text: piece }), (wasCut = false);
      else if (kind === 'cut') (held = { copied: p.cutSelected(), text: piece }), (wasCut = true), (want = without(was, from, to).text);
      else if (kind === 'paste' || kind === 'pasteOver') {
        const rest = was.slice(0, from) + was.slice(to);
        p.insert(held!.copied);
        want = withPasted(rest, from, held!.copied, held!.text);
        const lines = wholeLines(held!.copied, held!.text);
        if (wasCut && lines !== null && from === to) alsoRight.push(`${rest.slice(0, from)}${lines}\n${rest.slice(from)}`, `${rest.slice(0, from)}\n${lines}${rest.slice(from)}`);
        wasCut = false;
      }
      else if (kind === 'drop') {
        const at = index([targetRow, targetOffset]);
        const copied = p.copy();
        p.drop(targetRow, targetOffset);
        const rest = without(was, from, to);
        want = withPasted(rest.text, at < from ? Math.min(at, rest.start) : at - (rest.end - rest.start), copied, piece);
      } else if (kind !== 'select') throw new Error(`Nobody knows how to do "${kind}"`);
    }
    room.settle();
    done();
    const now = look(p.state.doc);
    if (now !== before) {
      if (!quick) past.push({ look: before, selected: kind === 'drag' ? null : first });
      open = !['drag', 'script', 'other'].includes(kind);
    }
    // Also after an edit that nobody sees, such as Enter over a line break.
    if (now !== before || !p.undo.canRedo) future.length = 0;
    const have = p.lines.map((l) => l.element).join(' ');
    if (elements !== null && have !== elements) return `${kind} made ${have} instead of ${elements}`;
    // Text from a heading arrives in capitals in other lines.
    return [want, ...alsoRight].some((each) => text(p).toLowerCase() === each.toLowerCase()) ? null : `${kind} gave ${JSON.stringify(text(p))} instead of ${JSON.stringify(want)}`;
  };

  for (let at = 0; at < acts.length; at++) {
    const next = acts[at]!;
    const step = 'dice' in next ? choose(next) : next;
    try {
      const fault =
        act(step) ??
        (room.script.read().map((l) => runsText(l.runs)).join('\n') === text(p) ? null : `${step[0]}: the server has ${JSON.stringify(room.text)}`) ??
        (room.tidied ? `${step[0]}: left something for the server to tidy up` : null);
      if (fault) return { fault, at };
      room.check();
    } catch (err) {
      return { fault: `${JSON.stringify(step)}: ${(err as Error).message}`, at };
    }
  }
  return null;
}

/** Leave out what is not needed for the fault. */
export function shrink(acts: readonly Act[]): Act[] {
  const kindOf = (acts: readonly Act[]) => play(acts)?.fault.slice(0, 5);
  const wanted = kindOf(acts);
  let best = acts.slice(0, play(acts)!.at + 1);
  for (let again = true; again; ) {
    again = false;
    for (let i = best.length - 1; i >= 0; i--) {
      const less = best.filter((_, k) => k !== i);
      if (kindOf(less) !== wanted) continue;
      best = less;
      again = true;
    }
  }
  return best;
}
