// Random writing sessions with several people, late messages and offline spells. Every word that
// is typed is unique ("<Ann12>"), so afterwards it can be checked that each one is in the script
// exactly once, in one piece, and in the scene it was written in.
import { Pen, idAt, indexOfId, joinIds, joinRuns, runsText, sameRuns, sliceIds, type CharId, type IdRun, type Line, type ScriptDoc, type ScriptLine } from '@writers-room/shared/script';
import type { ElementType } from '@writers-room/shared';
import type { Node as PmNode } from '@tiptap/pm/model';
import { allLines, nodeRuns } from '../src/editor/sync/lines';
import { withPasted } from './alone';
import { L, Person, Room } from './room';

export interface Weights {
  type: number;
  caret: number;
  enter: number;
  join: number;
  erase: number;
  element: number;
  drag: number;
  cut: number;
  undo: number;
  offline: number;
  network: number;
  /** Select something and leave it selected while others go on. */
  select: number;
  /** Delete what is still selected, or type over it. */
  press: number;
  bold: number;
  /** Copy part of the script and paste it somewhere in the text. */
  copy: number;
  /** The server goes back to how the script was earlier. */
  restore: number;
  /** The server dies and starts again with what it had stored. */
  crash: number;
  store: number;
}

export interface SimulationOptions {
  seed: number;
  people?: number;
  steps?: number;
  weights?: Partial<Weights>;
  /** Only whole-scene moves and typing: every word must stay under its heading. */
  scenes?: boolean;
  /** The last person puts the caret somewhere now and then, and otherwise only looks at what the others do. */
  quiet?: boolean;
}

/** One thing one person does. `dice` are the random numbers it uses. */
export interface Op {
  kind: keyof Weights;
  who: number;
  dice: number[];
}

export interface Result {
  problems: string[];
  log: string[];
  words: number;
}

/** Sessions with more of the things that are hard together. */
export const MIXES: Record<string, Omit<SimulationOptions, 'seed'>> = {
  plain: {},
  scenes: { scenes: true },
  long: { steps: 500 },
  offline: { weights: { offline: 3, join: 6, enter: 8, drag: 4, cut: 3 } },
  cut: { weights: { cut: 4, undo: 5, erase: 4 } },
  cutAndJoin: { weights: { cut: 6, join: 8 } },
  cutAndErase: { weights: { cut: 6, erase: 4 } },
  cutALot: { weights: { cut: 10, network: 30 } },
  undoWithTwo: { people: 2, weights: { undo: 6, enter: 10, join: 10, erase: 6, cut: 3, drag: 3 } },
  undoWithThree: { people: 3, weights: { undo: 6, enter: 10, join: 10, erase: 6, cut: 3, drag: 3 } },
  undoEnter: { weights: { undo: 8, enter: 8, join: 6, erase: 4 } },
  select: { weights: { select: 8, press: 6, copy: 3, bold: 3, enter: 6, join: 4, undo: 3 } },
  bold: { weights: { bold: 8, select: 8, undo: 5, erase: 3, copy: 2 } },
  goingBack: { weights: { restore: 2, undo: 3, cut: 3, join: 4, enter: 6, erase: 3, offline: 1.5 } },
  quiet: { quiet: true, people: 3, weights: { undo: 8, erase: 5, enter: 6, join: 5, cut: 3 } },
};

const DEFAULTS: Weights = { type: 30, caret: 8, enter: 5, join: 3, erase: 2, element: 2, drag: 1.5, cut: 1, undo: 1, offline: 0.6, network: 45, select: 1.5, press: 1.5, bold: 0.7, copy: 0.5, restore: 0.1, crash: 0.3, store: 4 };
const NAMES = ['Ann', 'Ben', 'Cat', 'Dan'];
const WORD = /<[A-Za-z]+\d+>/g;
/** Text copied from a heading arrives in capitals in an action line, and is still the same word. */
const asWritten = (text: string) => text.replace(WORD, (w) => w.slice(0, 2).toUpperCase() + w.slice(2).toLowerCase());
const wordsIn = (text: string): string[] => asWritten(text).match(WORD) ?? [];

export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Plan {
  /** The people's Yjs ids. */
  people: number[];
  ops: Op[];
  scenes: boolean;
}

export function plan(options: SimulationOptions): Plan {
  const next = random(options.seed);
  const w: Weights = { ...DEFAULTS, ...(options.scenes ? { cut: 0, erase: 0, undo: 0, press: 0, copy: 0, restore: 0 } : {}), ...options.weights };
  const crowd = options.people ?? 2 + Math.floor(next() * 3);
  const people = Array.from({ length: crowd }, (_, i) => 10 + i + 10 * Math.floor(next() * 90));
  const kinds = Object.keys(w) as (keyof Weights)[];
  const total = kinds.reduce((sum, k) => sum + w[k], 0);
  const ops = Array.from({ length: options.steps ?? 300 }, (): Op => {
    let at = next() * total;
    const op: Op = { kind: kinds.find((k) => (at -= w[k]) < 0) ?? 'network', who: Math.floor(next() * crowd), dice: Array.from({ length: 6 }, next) };
    if (options.quiet && op.who === crowd - 1 && (op.kind !== 'caret' || op.dice[5]! > 0.3)) op.kind = 'network';
    return op;
  });
  return { people, ops, scenes: options.scenes ?? false };
}

export function simulate(options: SimulationOptions): Result {
  return run(plan(options));
}

/** What went wrong, without names and numbers. */
const kindOf = (problem: string) => problem.replace(WORD, '').replace(/^(Ann|Ben|Cat|Dan)/, '').slice(0, 14);

/** Leave steps out of a failing session for as long as it keeps failing in the same way. */
export function shrink(session: Plan, budgetMs = 8000): Plan {
  const kinds = (r: Result) => new Set(r.problems.map(kindOf));
  const wanted = kinds(run(session));
  const until = Date.now() + budgetMs;
  let best = session.ops;
  for (let round = 0; round < 3; round++) {
    const before = best.length;
    for (let size = Math.ceil(best.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
      for (let at = 0; at < best.length && Date.now() < until; ) {
        const less = [...best.slice(0, at), ...best.slice(at + size)];
        if ([...kinds(run({ ...session, ops: less }))].some((k) => wanted.has(k))) best = less;
        else at += size;
      }
    }
    if (best.length === before) break;
  }
  return { ...session, ops: best };
}

interface Word {
  text: string;
  by: Person | null;
  /** The heading above it when it was typed. */
  heading: string;
  done: boolean;
  /** Somebody who could see (part of) it took it out. */
  erased: boolean;
  undone: boolean;
  /** Pasted while the original was in the script again. */
  copied: boolean;
}

/** For finding out what went wrong: called after every step. */
export type Look = (room: Room, what: string) => void;

/** Play a session. The same plan always gives the same result, also for the numbers and ids that are drawn on the way. */
export function run(session: Plan, look?: Look): Result {
  const { random: real } = Math;
  Math.random = random(session.people.reduce((a, b) => a * 1009 + b, 7));
  try {
    return play(session, look);
  } finally {
    Math.random = real;
  }
}

function play({ people: clients, ops, scenes }: Plan, look?: Look): Result {
  let dice: number[] = [];
  const next = () => dice.shift() ?? 0.5;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  const log: string[] = [];
  const problems: string[] = [];
  const say = (text: string) => void log.push(text);

  const lines = ['A', 'B', 'C'].flatMap((s, i) => [
    L(`h${s}`, `INT. <Scene${i + 1}>`, 'sceneHeading' as ElementType),
    L(`${s}1`, `<First${i + 1}> YES`),
    L(`${s}2`, 'YES'),
  ]);
  // The server tidies up at once, now and then, or only when everything has arrived.
  const luck = random(clients.reduce((a, b) => a * 1013 + b, 11));
  const eager = [0, 0.3, 1][Math.floor(luck() * 3)]!;
  const room = new Room(lines, () => luck() < eager);
  room.doc.clientID = 1;
  const people = clients.map((client, i) => room.join(NAMES[i]!, client));
  const words = new Map<string, Word>();
  const word = (text: string, by: Person | null, heading: string, done: boolean): Word => {
    const w = { text, by, heading, done, erased: false, undone: false, copied: false };
    words.set(text, w);
    return w;
  };
  /** Which word a letter belongs to, by the permanent number of the letter. */
  const letters = new Map<string, Word>();
  const claim = (line: Line, from: number, to: number, w: Word) => {
    for (let i = from; i < to; i++) letters.set(idAt(line.ids, i)!.join(), w);
  };
  /** The same for a letter that has been erased and put back. */
  const wordOf = (script: ScriptDoc, id: CharId): Word | undefined => {
    for (let at: CharId | null = id; at; ) {
      const found = letters.get(at.join());
      if (found) return found;
      const here: CharId = at;
      const copy = script.copied.toArray().find(({ now }) => indexOfId(now, here) >= 0);
      at = copy ? idAt(copy.was, indexOfId(copy.now, here)) : null;
    }
  };
  const typing = new Map<Person, { word: Word; left: string }>();
  const write = (p: Person, w: Word, text: string) => {
    const { doc, selection } = p.state;
    const expected = doc.textBetween(0, selection.from, '\n') + text + doc.textBetween(selection.to, doc.content.size, '\n');
    p.type(text);
    const { id, offset } = p.caret;
    if (p.lines.map((l) => l.text).join('\n') !== expected) problems.push(`${p.name} typed ${text} and got ${show(p.lines, p.caret)}`);
    else claim(p.script.line(id!)!, offset - text.length, offset, w);
  };
  /** The letter behind which somebody has put the caret, by whatever they did last. */
  const behind = new Map<Person, CharId | null>();
  const letterBefore = (p: Person): CharId | null => {
    const { id, offset } = p.caret;
    const line = p.state.selection.empty && offset ? p.script.line(id ?? '') : undefined;
    return line ? idAt(line.ids, offset - 1) : null;
  };
  const clipboard = new Map<Person, PmNode[]>();
  const pasted: { by: Person; node: PmNode }[] = [];
  let count = 0;

  room.script.lines.forEach((l, i) => {
    for (const m of runsText(l.runs).matchAll(WORD)) claim(l, m.index, m.index + m[0].length, word(m[0], null, `<Scene${Math.floor(i / 3) + 1}>`, true));
  });

  // Short names for lines, and only the text that is not what it was at the start.
  const start = new Map(lines.map((l) => [l.id, runsText(l.runs)]));
  const alias = new Map<string, string>(lines.map((l) => [l.id, l.id]));
  const name = (id: string | null) => {
    if (id === null) return '·';
    if (!alias.has(id)) alias.set(id, `n${alias.size - lines.length + 1}`);
    return alias.get(id)!;
  };
  const show = (list: readonly { id: string | null; text: string }[], caret?: { row: number; offset: number }) =>
    list
      .map((l, i) => {
        const text = caret?.row === i ? `${l.text.slice(0, caret.offset)}|${l.text.slice(caret.offset)}` : l.text;
        return l.id && start.get(l.id) === text ? name(l.id) : `${name(l.id)}"${text}"`;
      })
      .join(' ');
  const picture = (p: Person) => show(p.lines, p.caret);
  const shared = () => show(room.script.read().map((l) => ({ id: l.id, text: runsText(l.runs) })));

  const headingAbove = (p: Person): string => {
    for (let r = p.caret.row; r >= 0; r--) if (p.lines[r]!.element === 'sceneHeading') return wordsIn(p.lines[r]!.text)[0] ?? '';
    return '';
  };
  /** Offsets in a line that are not inside a word, also not at the end of an unfinished one. */
  const stops = (text: string): number[] => {
    const out: number[] = [];
    let inside = false;
    for (let i = 0; i <= text.length; i++) {
      if (!inside) out.push(i);
      if (text[i] === '<') inside = true;
      if (text[i] === '>') inside = false;
    }
    return inside ? out.filter((o) => o <= text.lastIndexOf('<')) : out;
  };
  const place = (p: Person): [number, number] | null => {
    const rows = p.lines.length;
    const from = Math.floor(next() * rows);
    for (let i = 0; i < rows; i++) {
      const row = (from + i) % rows;
      if (scenes && p.lines[row]!.element === 'sceneHeading') continue;
      return [row, pick(stops(p.lines[row]!.text))];
    }
    return null;
  };
  /** How many letters of every word are in these lines. */
  const lettersIn = (script: ScriptDoc, list: readonly { ids: readonly IdRun[] }[] = script.lines): Map<Word, number> => {
    const found = new Map<Word, number>();
    for (const { ids } of list) {
      for (const [client, clock, length] of ids) {
        for (let i = 0; i < length; i++) {
          const w = wordOf(script, [client, clock + i]);
          if (w) found.set(w, (found.get(w) ?? 0) + 1);
        }
      }
    }
    return found;
  };
  /** The permanent numbers of the letters between two places in somebody's editor. */
  const numbers = (p: Person, from: number, to: number): string[] =>
    p.lines.flatMap(({ id, pos, text }) => {
      const ids = p.script.line(id ?? '')?.ids;
      return ids ? joinIds(sliceIds(ids, from - pos - 1, Math.min(text.length, to - pos - 1))).flatMap(([client, clock, length]) => Array.from({ length }, (_, i) => `${client},${clock + i}`)) : [];
    });
  /** What people selected, and everything they have seen since. */
  const selected = new Map<Person, { inside: Set<string>; known: Set<string> }>();
  const select = (p: Person) => {
    const { from, to } = p.state.selection;
    selected.set(p, { inside: new Set(numbers(p, from, to)), known: new Set(numbers(p, 0, p.state.doc.content.size)) });
  };
  /** After something has arrived: only what is new may have come into the selection. */
  const stillSelected = (p: Person) => {
    const was = selected.get(p);
    const { empty, from, to } = p.state.selection;
    if (!was || empty) return;
    const now = numbers(p, from, to);
    if (now.some((n) => was.known.has(n) && !was.inside.has(n))) problems.push(`more is selected than ${p.name} had selected: ${picture(p)}`);
    // What was taken out of it can come back. What stands somewhere else now cannot.
    const seen = new Set(numbers(p, 0, p.state.doc.content.size));
    selected.set(p, { inside: new Set([...now, ...[...was.inside].filter((n) => !seen.has(n))]), known: new Set([...was.known, ...seen]) });
  };
  const versions: ScriptLine[][] = [];
  /** Whether an end of the selection is in the middle of a word by now. */
  const stopsAround = (p: Person): boolean => {
    const { $from, $to } = p.state.selection;
    return !stops($from.parent.textContent).includes($from.parentOffset) || !stops($to.parent.textContent).includes($to.parentOffset);
  };
  /** Somebody deleted what they had selected: the words in it may be gone, also those that were not finished yet. */
  const erased = (p: Person) => {
    const { $from, $to } = p.state.selection;
    for (let row = $from.index(0); row <= $to.index(0); row++) {
      const { id, text } = p.lines[row]!;
      const ids = p.script.line(id ?? '')?.ids ?? [];
      const end = row === $to.index(0) ? $to.parentOffset : text.length;
      for (let i = row === $from.index(0) ? $from.parentOffset : 0; i < end; i++) {
        const w = wordOf(p.script, idAt(ids, i)!);
        if (w) w.erased = true;
      }
    }
    // After going back to a version a word can consist of new letters.
    for (const m of wordsIn(p.state.doc.textBetween($from.pos, $to.pos, '\n'))) if (words.has(m)) words.get(m)!.erased = true;
  };
  const visible = (p: Person): Set<string> => new Set(p.lines.flatMap((l) => wordsIn(l.text)));
  const paste = (p: Person, row: number) => {
    const held = clipboard.get(p)!;
    clipboard.delete(p);
    for (const node of held) {
      pasted.push({ by: p, node });
      // A line that was cut moves when it is pasted, also when it came back in the meantime. The words
      // are only copied when they are to be seen in another line at this moment, or when the line has
      // become another one before it was taken out for good.
      const id = node.attrs.id as string;
      const { line, group } = p.script.layout().starts.get(id) ?? {};
      const state = p.binding.cutState(node);
      const elsewhere = (line && line.id !== id) || (!state && group && runsText(joinRuns(group.parts)) !== node.textContent);
      for (const m of wordsIn(node.textContent)) {
        if (words.has(m) && (elsewhere || (visible(p).has(m) && state !== 'returned'))) words.get(m)!.copied = true;
      }
    }
    p.undo.pause();
    p.paste(row, held);
    say(`${p.name} pastes ${held.map((n) => name(n.attrs.id as string)).join(' ')}: ${picture(p)}`);
  };

  const act: Record<keyof Weights, (p: Person) => void> = {
    select: (p) => {
      if (typing.has(p)) return;
      const from = place(p);
      if (!from) return;
      const row = Math.min(p.lines.length - 1, from[0] + Math.floor(next() * 3));
      const to = pick(stops(p.lines[row]!.text));
      if (row === from[0] && to <= from[1]) return;
      if (next() < 0.5) p.goTo(from[0], from[1], row, to);
      else p.goTo(row, to, from[0], from[1]);
      const { from: a, to: b } = p.state.selection;
      select(p);
      say(`${p.name} selects ${JSON.stringify(p.state.doc.textBetween(a, b, '\n'))}`);
    },
    press: (p) => {
      const { empty, from: a, to: b } = p.state.selection;
      if (typing.has(p) || empty) return;
      const now = selected.get(p);
      if (now) for (const n of numbers(p, a, b)) if (now.known.has(n) && !now.inside.has(n)) return void problems.push(`${p.name} would delete more than was selected: ${picture(p)}`);
      if (stopsAround(p)) return;
      erased(p);
      p.undo.pause();
      const gone = JSON.stringify(p.state.doc.textBetween(a, b, '\n'));
      const rest = p.state.doc.textBetween(0, a, '\n') + p.state.doc.textBetween(b, p.state.doc.content.size, '\n');
      if (next() < 0.5) {
        const w = word(`<${p.name}${++count}>`, p, '', true);
        write(p, w, w.text);
        say(`${p.name} types over ${gone}: ${picture(p)}`);
      } else {
        p.backspace();
        say(`${p.name} deletes the selected ${gone}: ${picture(p)}`);
        if (p.lines.map((l) => l.text).join('\n') !== rest) problems.push(`${p.name} deleted ${gone} and got ${show(p.lines, p.caret)}`);
      }
    },
    bold: (p) => {
      if (typing.has(p) || p.state.selection.empty) return;
      p.undo.pause();
      p.mark(pick(['bold', 'italic', 'underline'] as const));
      say(`${p.name} marks the selection`);
    },
    copy: (p) => {
      // Whoever has cut something has that on the clipboard.
      if (typing.has(p) || p.state.selection.empty || stopsAround(p) || clipboard.has(p)) return;
      const { from: a, to: b } = p.state.selection;
      const copied = p.copy();
      const text = p.state.doc.textBetween(a, b, '\n');
      const at = place(p);
      if (!at) return;
      for (const m of wordsIn(text)) if (words.has(m)) words.get(m)!.copied = true;
      p.goTo(...at);
      const { from } = p.state.selection;
      const { doc } = p.state;
      const before = doc.textBetween(0, from, '\n');
      const expected = withPasted(before + doc.textBetween(from, doc.content.size, '\n'), before.length, copied, text);
      p.undo.pause();
      p.insert(copied);
      say(`${p.name} copies ${JSON.stringify(text)}: ${picture(p)}`);
      if (p.lines.map((l) => l.text).join('\n').toLowerCase() !== expected.toLowerCase()) problems.push(`${p.name} pasted ${JSON.stringify(text)} and got ${show(p.lines, p.caret)}`);
    },
    restore: () => {
      const { script } = room;
      if (next() < 0.5 || !versions.length) {
        // A version only has what is stored in the script itself.
        room.store();
        return void versions.push(JSON.parse(JSON.stringify(script.version())));
      }
      // Versions from before the way of storing changed have no numbers.
      const numbered = next() < 0.7;
      const chosen = pick(versions);
      const old: ScriptLine[] = numbered ? chosen : chosen.map(({ id, element, runs }) => ({ id, element, runs }));
      const plain = (list: readonly ScriptLine[]) => JSON.stringify(list.map(({ element, runs }) => ({ element, runs })));
      // Words that are whole in that version. What is left of two others can look like one by accident.
      const kept = new Set([...lettersIn(script, chosen.map(({ ids = [] }) => ({ ids })))].flatMap(([w, n]) => (n >= w.text.length ? [w.text] : [])));
      // Only what can be seen now goes. Nobody would miss what somebody has cut and is about to paste.
      for (const [w] of lettersIn(script, script.lines)) if (!kept.has(w.text)) w.erased = true;
      // Some have come back before, as other letters.
      for (const { runs } of script.lines) for (const w of wordsIn(runsText(runs))) if (!kept.has(w) && words.has(w)) words.get(w)!.erased = true;
      for (const w of kept) if (words.has(w)) words.get(w)!.copied = true;
      // Without numbers it is a guess which of two equal letters is the old one, and somebody can be writing there.
      if (!numbered) {
        const guessed = script.lines.filter((line) => runsText(line.runs) !== runsText(old.find((l) => l.id === line.id)?.runs ?? []));
        for (const [w] of lettersIn(script, guessed)) w.erased = true;
      }
      room.goBack(old);
      // The words of that version can consist of other letters from now on.
      for (const line of script.lines) {
        for (const m of runsText(line.runs).matchAll(WORD)) {
          const w = words.get(asWritten(m[0]));
          if (w && kept.has(w.text)) claim(line, m.index, m.index + m[0].length, w);
        }
      }
      say(`the server goes back${numbered ? '' : ' by the text'}: ${shared()}`);
      if (plain(script.read()) !== plain(old)) problems.push(`the server went back to ${show(old.map((l) => ({ id: l.id, text: runsText(l.runs) })))} and got ${shared()}`);
    },
    store: () => room.store(),
    crash: () => {
      room.restart();
      for (const p of people) if (next() < 0.6) p.connect();
      say(`the server dies and starts again: ${shared()}`);
    },
    network: (p) => {
      if (next() < 0.5) {
        if (p.send()) say(`${p.name} → server: ${shared()}`);
        return;
      }
      const before = picture(p);
      if (!p.receive()) return;
      say(`server → ${p.name}: ${picture(p)}`);
      stillSelected(p);
      // The caret stays behind that letter, and goes back there when somebody has taken it out and it returns. After a server went back
      // to a version it can have a new number.
      const letter = behind.get(p);
      const now = letter && p.state.selection.empty && p.script.living(letter);
      if (now && p.script.segmentOf(now)?.line && letterBefore(p)?.join() !== now.join()) problems.push(`${p.name}'s caret left its letter: ${before}  →  ${picture(p)}`);
    },
    type: (p) => {
      let now = typing.get(p);
      if (!now) {
        if (!p.state.selection.empty) return;
        if (scenes && p.lines[p.caret.row]!.element === 'sceneHeading') return;
        // Nobody starts a word in the middle of somebody else's.
        if (!stops(p.caret.text).includes(p.caret.offset)) return;
        const w = word(`<${p.name}${++count}>`, p, headingAbove(p), false);
        now = { word: w, left: w.text };
        typing.set(p, now);
        p.undo.pause();
      }
      const n = Math.min(now.left.length, 1 + Math.floor(next() * 3));
      write(p, now.word, now.left.slice(0, n));
      now.left = now.left.slice(n);
      say(`${p.name} types: ${picture(p)}`);
      if (!now.left) {
        now.word.done = true;
        typing.delete(p);
      }
    },
    caret: (p) => {
      if (typing.has(p)) return;
      const to = place(p);
      if (!to) return;
      p.goTo(...to);
      // Also when it was there already.
      behind.set(p, letterBefore(p));
    },
    enter: (p) => {
      if (typing.has(p) || !p.state.selection.empty) return;
      const { text, offset } = p.caret;
      if (!stops(text).includes(offset)) return;
      if (scenes && p.lines[p.caret.row]!.element === 'sceneHeading' && offset < text.length) return;
      p.enter();
      say(`${p.name} Enter: ${picture(p)}`);
    },
    join: (p) => {
      if (typing.has(p)) return;
      const rows = p.lines.flatMap((l, i) => (i > 0 && (!scenes || (l.element !== 'sceneHeading' && p.lines[i - 1]!.element !== 'sceneHeading')) ? [i] : []));
      if (!rows.length) return;
      p.goTo(pick(rows), 0);
      p.undo.pause();
      p.backspace();
      say(`${p.name} Backspace: ${picture(p)}`);
    },
    erase: (p) => {
      if (typing.has(p)) return;
      const from = place(p);
      if (!from) return;
      const row = Math.min(p.lines.length - 1, from[0] + Math.floor(next() * 3));
      const to = pick(stops(p.lines[row]!.text));
      if (row === from[0] && to <= from[1]) return;
      p.goTo(from[0], from[1], row, to);
      const { from: a, to: b } = p.state.selection;
      const gone = p.state.doc.textBetween(a, b, '\n');
      erased(p);
      p.undo.pause();
      const rest = p.state.doc.textBetween(0, a, '\n') + p.state.doc.textBetween(b, p.state.doc.content.size, '\n');
      p.backspace();
      if (p.lines.map((l) => l.text).join('\n') !== rest) problems.push(`${p.name} erased ${JSON.stringify(gone)} and got ${show(p.lines, p.caret)}`);
      say(`${p.name} erases ${JSON.stringify(gone)}: ${picture(p)}`);
    },
    element: (p) => {
      if (typing.has(p)) return;
      // Enter behind a transition begins another scene, and then nobody can say any more which one a word was written in.
      const element = pick((scenes ? ['action', 'dialogue', 'character'] : ['action', 'dialogue', 'character', 'transition']) as ElementType[]);
      if (scenes && p.lines[p.state.selection.$from.index(0)]!.element === 'sceneHeading') return;
      p.undo.pause();
      p.setElement(element);
    },
    drag: (p) => {
      if (typing.has(p) && next() < 0.7) return;
      const heads = p.lines.flatMap((l, i) => (l.element === 'sceneHeading' && l.id ? [i] : []));
      if (heads.length < 2) return;
      const row = pick(heads);
      const ids = p.scene(row);
      const ends = [null, ...p.lines.filter((l, i) => l.id && (i + 1 === p.lines.length || p.lines[i + 1]!.element === 'sceneHeading') && !ids.includes(l.id)).map((l) => l.id)];
      if (p.lines[0]!.element !== 'sceneHeading') ends.shift();
      if (!ends.length) return;
      const after = pick(ends);
      p.dragScene(row, after);
      say(`${p.name} drags ${ids.map(name).join(' ')} after ${after ? name(after) : 'the top'}: ${picture(p)}`);
    },
    cut: (p) => {
      if (typing.has(p)) return;
      if (clipboard.has(p)) return paste(p, Math.floor(next() * (p.lines.length + 1)));
      const row = Math.floor(next() * p.lines.length);
      const n = Math.min(1 + Math.floor(next() * 2), p.lines.length - row);
      if (n === p.lines.length || p.lines.slice(row, row + n).some((l) => !l.id)) return;
      p.undo.pause();
      const nodes = p.cut(row, n, next() < 0.5);
      clipboard.set(p, nodes);
      say(`${p.name} cuts ${nodes.map((x) => name(x.attrs.id as string)).join(' ')}: ${picture(p)}`);
    },
    undo: (p) => {
      if (typing.has(p)) return;
      const what = next() < 0.7 ? 'undo' : 'redo';
      const had = lettersIn(p.script);
      const lines = () => new Set(p.lines.map((l) => l.id));
      const was = lines();
      p.undo[what](p.state);
      const has = lettersIn(p.script);
      const now = lines();
      // Pasting something after undoing the cut makes a copy, and that is what somebody who does this wants.
      const back = clipboard.get(p)?.map((node) => node.attrs.id as string);
      if (back?.every((id) => now.has(id)) && back.some((id) => !was.has(id))) clipboard.delete(p);
      // Undo can stop halfway a word.
      for (const [w, n] of had) if ((has.get(w) ?? 0) < n) w.undone = true;
      // A line that is cut again can still be there for a moment, because of what a colleague is writing in it.
      const cut = p.script.layout().segments.flatMap(({ line, off }) => (line && off && 'gone' in off ? [{ ids: off.gone }] : []));
      for (const [w] of lettersIn(p.script, cut)) w.undone = true;
      // Without the paste, a line is as it was after it had been cut.
      for (const { by, node } of pasted) {
        const id = node.attrs.id as string;
        if (by === p && was.has(id) && !now.has(id)) for (const m of wordsIn(node.textContent)) if (words.has(m)) words.get(m)!.undone = true;
      }
      // Undo selects again what was selected before.
      if (!p.state.selection.empty) select(p);
      say(`${p.name} ${what}: ${picture(p)}`);
    },
    offline: (p) => {
      if (p.online) p.disconnect();
      else p.connect();
      say(`${p.name} is ${p.online ? 'online' : 'offline'}`);
    },
  };

  const same = (p: Person, when: string) => {
    const shown = p.lines.filter((l) => l.id);
    const script = p.script.read();
    const marks = allLines(p.state.doc).filter((l) => l.id).map((l) => nodeRuns(l.node));
    if (shown.length !== script.length || shown.some((l, i) => l.id !== script[i]!.id || l.element !== script[i]!.element || l.text !== runsText(script[i]!.runs) || !sameRuns(marks[i]!, script[i]!.runs))) {
      problems.push(`${p.name}'s editor differs from the script ${when}: ${show(shown)}  ≠  ${show(script.map((l) => ({ id: l.id, text: runsText(l.runs) })))}`);
    }
  };
  /** What somebody has on the screen, in the ways in which an action may not change it. */
  const screen = (p: Person) => ({ text: p.lines.map((l) => l.text).join(''), lines: p.lines.map((l) => `${l.id}:${l.text}`).sort().join('\n') });
  const read = (p: Person) => JSON.stringify(p.script.read());
  const withoutIds = (script: string) => script.replace(/"id":"[^"]*"/g, '');
  /** Undo right after something was done must bring back exactly what was there, and Redo what was done. */
  const thereAndBack = (p: Person, what: string, before: string) => {
    const after = read(p);
    // Nobody can see that an empty line has gone in place of another one, and Undo skips such a step.
    if (withoutIds(after) === withoutIds(before)) return;
    p.undo.undo(p.state);
    if (read(p) !== before) return void problems.push(`Undo gave ${show(p.lines)} after ${what}`);
    p.undo.redo(p.state);
    if (read(p) !== after) problems.push(`Redo gave ${show(p.lines)} after ${what}`);
  };
  const ONE_STEP: (keyof Weights)[] = ['enter', 'join', 'erase', 'press', 'element', 'drag', 'cut', 'bold', 'copy'];
  let checked = 0;
  for (const op of ops) {
    if (problems.length) break;
    dice = [...op.dice];
    const p = people[op.who % people.length]!;
    p.clock += 200;
    const { doc, selection } = p.state;
    const was = screen(p);
    const before = read(p);
    const steps = log.length;
    try {
      act[op.kind](p);
      const is = screen(p);
      const did = log[steps] ?? '';
      if ((op.kind === 'enter' || op.kind === 'join' || op.kind === 'element') && was.text !== is.text) problems.push(`${did} changed the text`);
      if (op.kind === 'drag' && was.lines !== is.lines) problems.push(`${did} changed the lines`);
      if (ONE_STEP.includes(op.kind) && op.dice[5]! < 0.3 && !problems.length) thereAndBack(p, did, before);
      if (checked++ % 3 === 0) room.check();
    } catch (error) {
      problems.push(`${p.name} ${op.kind} threw ${(error as Error).stack}`);
      say(`${p.name} was left with ${picture(p)}`);
    }
    // Who drags a scene in the list does not put the caret anywhere.
    if (!['network', 'offline', 'crash', 'drag'].includes(op.kind) && !(p.state.doc === doc && p.state.selection.eq(selection))) behind.set(p, letterBefore(p));
    same(p, `after ${op.kind}`);
    look?.(room, log[log.length - 1] ?? '');
  }

  // Everybody finishes their word, puts back what they cut, comes online again and gets everything.
  for (const [p, { word: w, left }] of typing) {
    write(p, w, left);
    w.done = true;
  }
  typing.clear();
  try {
    for (const p of clipboard.keys()) paste(p, p.lines.length);
    for (const p of people) if (!p.online) p.connect();
    room.settle();
    for (const p of people) p.disconnect();
    for (const p of people) p.connect();
    room.settle();
    room.check();
  } catch (error) {
    problems.push(`the end: ${(error as Error).stack}`);
    say(`end: ${shared()}`);
    return { problems, log, words: words.size };
  }

  const final = room.script.read();
  const told = JSON.stringify(final);
  for (const p of people) {
    same(p, 'at the end');
    if (JSON.stringify(p.script.read()) !== told) problems.push(`${p.name}'s script differs from the server's`);
  }
  const under = new Map<string, string>();
  let heading = '';
  for (const line of final) {
    const text = runsText(line.runs);
    if (line.element === 'sceneHeading') heading = wordsIn(text)[0] ?? '';
    for (const m of wordsIn(text)) under.set(m, heading);
  }
  /** How often a word is there. What is left of two others can look like it by accident. */
  const times = new Map<Word, number>();
  for (const { runs, ids } of room.script.lines) {
    for (const m of runsText(runs).matchAll(WORD)) {
      const w = words.get(asWritten(m[0]));
      if (w && [...m[0]].every((_, i) => [w, undefined].includes(wordOf(room.script, idAt(ids, m.index + i)!)))) times.set(w, (times.get(w) ?? 0) + 1);
    }
  }
  for (const w of words.values()) {
    const n = times.get(w) ?? 0;
    if (n > 1 && !w.copied) problems.push(`${w.text} is there ${n} times${w.undone ? ' (after an undo)' : ''}`);
    if (n === 0 && !w.erased && !w.undone) problems.push(`${w.text} is lost or torn`);
    if (scenes && n === 1 && w.heading !== under.get(w.text)) problems.push(`${w.text} was written under ${w.heading} and is now under ${under.get(w.text)}`);
  }
  if (problems.length) say(`end: ${shared()}`);
  return { problems, log, words: words.size };
}
