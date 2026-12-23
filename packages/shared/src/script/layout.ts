// How the script reads: the shared text cut into lines, in the order that the moves gave them.
//
// This only looks at what is stored and never at who is asking or when, so everybody who has the
// same data sees the same script. That is what settles two people doing something at once.
import * as Y from 'yjs';
import type { ElementType } from '../format/elements';
import { indexOfId, isRuns, joinIds, notIn, partition, pushIds, sameIds } from './ids';
import { MARKS, isElement, joinRuns, pushRun, sameMarks, sameRuns, sliceRuns, type CharId, type IdRun, type MarkName, type Move, type Off, type ScriptDoc, type TextRun } from './model';

/** A line start with the text behind it, up to the next line start. */
export interface Segment {
  /** The line start in the shared text. */
  readonly item: Y.Item;
  readonly map: Y.Map<unknown>;
  id: string;
  element: ElementType;
  off: Off | null;
  runs: readonly TextRun[];
  ids: readonly IdRun[];
  /** There is text here that is not shown because it was put back twice. */
  extra: boolean;
  /** The marks that are switched on where this segment begins. */
  marks: readonly MarkName[];
  /** Position among all line starts of the text. */
  index: number;
  /** Position in the script, and the line it is part of (null = it is not shown). */
  place: number;
  line: Line | null;
  /** The segments it makes up a line with. */
  group: Group | null;
  /** Its line has to be made again: something in it, or in what belongs to that line, is different. */
  changed: boolean;
  /** It was switched off, or its text was, but it can be seen all the same because of what somebody else did. */
  anyway: boolean;
  /** Where its text begins in that line. */
  offset: number;
  /** An empty line that two people made at the same moment by pressing Enter in the same place. The other one counts. */
  twin: boolean;
  /** The line it was split off from, when somebody took that out at the same moment with all this text. */
  goneWith: Segment | null;
}

/** A line of the script as it reads. Its text can come from several segments that were joined. */
export interface Line {
  readonly id: string;
  /** The permanent number of the line start it begins with. */
  readonly start: CharId;
  readonly element: ElementType;
  readonly runs: readonly TextRun[];
  readonly ids: readonly IdRun[];
  readonly parts: readonly Segment[];
}

/** How the script reads now. Only valid until the next change of the script. */
export interface Layout {
  readonly lines: readonly Line[];
  readonly byId: ReadonlyMap<string, Line>;
  /** All segments in the order of the text, and in the order of the script. */
  readonly segments: readonly Segment[];
  readonly order: readonly Segment[];
  readonly starts: ReadonlyMap<string, Segment>;
}

export function isStart(item: Y.Item | Y.GC): boolean {
  return item instanceof Y.Item && !item.deleted && item.content instanceof Y.ContentType && item.content.type instanceof Y.Map;
}

export const mapOf = (item: Y.Item): Y.Map<unknown> => (item.content as Y.ContentType).type as Y.Map<unknown>;

const newSegment = (item: Y.Item, map: Y.Map<unknown>): Segment => ({
  item,
  map,
  id: '',
  element: 'action',
  off: null,
  runs: [],
  ids: [],
  extra: false,
  marks: [],
  index: 0,
  place: 0,
  line: null,
  group: null,
  changed: true,
  anyway: false,
  offset: 0,
  twin: false,
  goneWith: null,
});

export function readOff(value: unknown): Off | null {
  const off = value as { to?: unknown; held?: unknown; gone?: unknown; on?: unknown; version?: unknown } | null | undefined;
  if (!off || typeof off !== 'object') return null;
  if (off.on === true) return off.version === true ? { on: true, version: true } : { on: true };
  if (isRuns(off.gone)) return { gone: off.gone };
  if (!Array.isArray(off.to) || off.to.length !== 2 || !off.to.every((n) => Number.isSafeInteger(n) && n >= 0)) return null;
  const to = off.to as unknown as CharId;
  return off.held === true ? { to, held: true } : { to };
}

/** Whether a segment was part of the line when that was taken out. */
export const tookOut = (head: Segment, { item: { id } }: Segment): boolean => indexOfId(goneIn(head) ?? [], [id.client, id.clock]) >= 0;

/** Whether a segment was taken out together with the line that it had been joined to. */
export const goneTogether = ({ head, shown }: Group, segment: Segment): boolean => !shown && tookOut(head.goneWith ?? head, segment);

export const goneIn = ({ off }: Segment): readonly IdRun[] | null => (off && 'gone' in off ? off.gone : null);
export const joinsTo = ({ off }: Pick<Segment, 'off'>): CharId | null => (off && 'to' in off ? off.to : null);
export const isHeld = ({ off }: Pick<Segment, 'off'>): boolean => Boolean(off && 'held' in off);
export const isOn = ({ off }: Pick<Segment, 'off'>): boolean => Boolean(off && 'on' in off);
/** Whether it came back because somebody went back to a version. */
export const isOfVersion = ({ off }: Pick<Segment, 'off'>): boolean => Boolean(off && 'on' in off && off.version);
/** Whether the line that a segment is part of begins with it. */
export const isHead = (segment: Segment): boolean => segment.line?.parts[0] === segment;

/** More changes than this at a time, and reading everything is quicker. */
const MANY = 400;

/**
 * Keeps the layout of a script up to date. After a change it only looks again at the text that was
 * touched, and it only puts all lines together anew when lines came, went or moved.
 */
export class LayoutKeeper {
  private segments: Segment[] = [];
  private readonly byItem = new Map<Y.Item, Segment>();
  private starts = new Map<string, Segment>();
  private order: readonly Segment[] = [];
  private lines: Line[] = [];
  private readonly byId = new Map<string, Line>();
  private taken: TakenOut;
  private on: ReadonlySet<Segment> = new Set();
  /** How often the segments had to be put together the last time, until nothing changed any more. */
  private rounds = 1;
  /** The lines that the moves speak of. */
  private named: ReadonlySet<string> = new Set();
  /** There are moves that make no sense with the lines that have arrived so far. */
  private early = false;
  private known: Layout | null = null;

  // What has to be looked at again.
  private everything = true;
  /** The text behind these line starts; null = at the very top. */
  private readonly touched = new Set<Segment | null>();
  /** How the segments make up lines. */
  private structure = true;
  /** The order that the moves put them in. */
  private moved = true;
  /** Which lines are taken out or joined. */
  private switched = true;
  /** Two lines have the same id. That should never happen; if it does, always read everything. */
  private doubled = false;
  /** A line is joined to a character that has not arrived yet. */
  private waiting = false;
  /** The line starts with text behind them that was put back twice. */
  private extras = new Set<Y.Item>();
  /** What has been looked at of the transaction that is going on. */
  private seen: Seen | null = null;

  constructor(private readonly script: ScriptDoc) {
    this.taken = new TakenOut([], script);
  }

  layout(): Layout {
    if (this.known && !this.everything && !this.structure && !this.touched.size) return this.known;
    // Such text can have arrived only now, or have a new line start in front of it.
    if (!this.everything && this.script.copies().extra.length) this.extras = this.findExtras();
    const read = this.everything || this.doubled ? null : this.readTouched();
    if (!read) this.readAll();
    if (!read || this.structure || !this.patch(read)) this.build();
    this.everything = false;
    this.structure = false;
    this.moved = false;
    this.switched = false;
    this.touched.clear();
    const { lines, byId, segments, order, starts } = this;
    return (this.known = { lines, byId, segments, order, starts });
  }

  /** Which segment a line start in the text belongs to. */
  segment(start: Y.Item | null): Segment | undefined {
    return start ? (this.layout(), this.byItem.get(start)) : undefined;
  }

  /** Whether the first of these characters was in a line that somebody took out. */
  holds(ids: readonly IdRun[]): boolean {
    this.layout();
    return this.taken.holds(ids);
  }

  /** Take note of everything that a transaction has changed since the last look. `done`: nothing more is coming. */
  touch(tx: Y.Transaction | null, done = false): void {
    if (this.everything) return;
    if (!tx) {
      this.everything = true;
      return;
    }
    const { script } = this;
    if (this.seen?.tx !== tx) this.seen = newSeen(tx);
    const { seen } = this;
    if (this.waiting) this.structure = true;
    if (tx.changed.has(script.moves as never)) {
      if (done || seen.moves !== script.moves.length) this.structure = this.moved = true;
      seen.moves = script.moves.length;
    }
    if (tx.changed.has(script.copied as never)) {
      for (const start of this.extras) this.touchFrom(start);
      this.extras = this.findExtras();
      for (const start of this.extras) this.touchFrom(start);
      if (!this.taken.isEmpty) this.structure = this.switched = true;
    }
    // `tx.changed` leaves out line starts that were made in the same transaction, so look at the pieces themselves.
    const { store } = script.doc;
    let count = 0;
    const visit = (client: number, from: number, to: number) => {
      const structs = store.clients.get(client)!;
      for (let i = Y.findIndexSS(structs, from); !this.everything && i < structs.length && structs[i]!.id.clock < to; i++) {
        const item = structs[i]!;
        if (!(item instanceof Y.Item)) continue;
        const parent = item.parent as unknown;
        if (parent === script.text) this.touchFrom(item);
        else if (parent instanceof Y.Map) this.touchValue(parent, item.parentSub);
        else continue;
        if (++count > MANY) this.everything = true;
      }
    };
    for (const client of store.clients.keys()) {
      const from = seen.state.get(client) ?? tx.beforeState.get(client) ?? 0;
      const now = Y.getState(store, client);
      if (now > from) visit(client, from, now);
      seen.state.set(client, now);
    }
    for (const [client, items] of tx.deleteSet.clients) {
      // At the end Yjs has put the list in another order.
      for (let i = done ? 0 : (seen.deleted.get(client) ?? 0); i < items.length; i++) visit(client, items[i]!.clock, items[i]!.clock + items[i]!.len);
      seen.deleted.set(client, items.length);
    }
  }

  private touchValue(map: Y.Map<unknown>, key: string | null): void {
    const segment = this.byItem.get(map._item!);
    // A new line start is read as a whole.
    if (!segment) return;
    this.touched.add(segment);
    if (key === 'off') this.structure = this.switched = true;
    if (key === 'id') this.everything = true;
  }

  private touchFrom(item: Y.Item): void {
    if (isStart(item) && !this.byItem.has(item)) this.structure = true;
    let start: Y.Item | null = item;
    while (start && !(isStart(start) && this.byItem.has(start))) start = start.left;
    this.touched.add(start ? this.byItem.get(start)! : null);
  }

  private findExtras(): Set<Y.Item> {
    const { script } = this;
    const found = new Set<Y.Item>();
    for (const [client, clock, length] of script.copies().extra) {
      const end = Math.min(clock + length, Y.getState(script.doc.store, client));
      for (let at = clock; at < end; ) {
        const item = script.item([client, at]);
        const start = item && !item.deleted ? script.startOf([client, at]) : null;
        if (start) found.add(start);
        at = item ? item.id.clock + item.length : at + 1;
      }
    }
    return found;
  }

  // --- Cutting the text into segments. What has not changed keeps its lists, so that it can be compared quickly.

  private readAll(): void {
    const { script } = this;
    this.seen = seenNow(script);
    const old = new Map(this.byItem);
    this.extras = this.findExtras();
    this.byItem.clear();
    this.starts = new Map();
    this.segments = [];
    const { doubled } = this;
    this.doubled = false;
    this.structure = this.moved = this.switched = true;
    let marks: readonly MarkName[] = [];
    for (let start = this.firstStart(); start; ) {
      const segment: Segment = old.get(start) ?? newSegment(start, mapOf(start));
      segment.marks = marks;
      this.byItem.set(start, segment);
      const { id } = this.readStart(segment);
      segment.id = id;
      if (!id || this.starts.has(id)) {
        // Even then every line must stay reachable.
        this.doubled = true;
        segment.id = `${id}~${start.id.client}~${start.id.clock}`;
      }
      this.starts.set(segment.id, segment);
      segment.index = this.segments.length;
      this.segments.push(segment);
      ({ next: start, marks } = this.readText(segment, script.copies().extra));
    }
    if (doubled || this.doubled) {
      this.byId.clear();
      for (const segment of this.segments) {
        segment.line = null;
        segment.group = null;
      }
    }
  }

  private firstStart(): Y.Item | null {
    let item = (this.script.text as unknown as { _start: Y.Item | null })._start;
    while (item && !isStart(item)) item = item.right;
    return item;
  }

  /** Read the touched parts again. Returns the segments that were read, or null when that is not enough. */
  private readTouched(): Segment[] | null {
    const { extra } = this.script.copies();
    const queue = [...this.touched].map((segment) => (segment ? segment.index : -1)).sort((a, b) => a - b);
    const read: Segment[] = [];
    const added: { behind: number; segments: Segment[] }[] = [];
    for (let i = 0; i < queue.length; i++) {
      const index = queue[i]!;
      let next: Y.Item | null;
      let marks: readonly MarkName[];
      if (index < 0) {
        next = this.firstStart();
        marks = [];
      } else {
        const segment = this.segments[index]!;
        this.readStart(segment);
        ({ next, marks } = this.readText(segment, extra));
        read.push(segment);
      }
      const fresh: Segment[] = [];
      while (next && !this.byItem.has(next)) {
        const segment = newSegment(next, mapOf(next));
        segment.marks = marks;
        segment.id = this.readStart(segment).id;
        if (!segment.id || this.starts.has(segment.id)) return null;
        this.byItem.set(next, segment);
        this.starts.set(segment.id, segment);
        ({ next, marks } = this.readText(segment, extra));
        fresh.push(segment);
      }
      if (fresh.length) added.push({ behind: index, segments: fresh });
      // Bold and the like go on until they are switched off, so a change can reach the next line.
      const following = this.segments[index + 1];
      if (following && !sameMarks(following.marks, marks)) {
        following.marks = marks;
        if (queue[i + 1] !== index + 1) queue.splice(i + 1, 0, index + 1);
      }
    }
    if (added.length) {
      this.structure = true;
      if (this.early || added.some(({ segments }) => segments.some(({ id }) => this.named.has(id)))) this.moved = true;
      // A new line start always follows the one in front of it in the text, wherever the moves so far have put that.
      const news = new Map(added.map(({ behind, segments }) => [this.segments[behind] ?? null, segments]));
      const putIn = (list: readonly Segment[]): Segment[] => {
        const out = [...(news.get(null) ?? [])];
        for (const segment of list) {
          out.push(segment);
          const more = news.get(segment);
          if (more) out.push(...more);
        }
        return out;
      };
      if (!this.moved) this.order = putIn(this.order);
      this.segments = putIn(this.segments);
      this.segments.forEach((segment, i) => (segment.index = i));
    }
    return read;
  }

  private readStart(segment: Segment): { id: string } {
    const id = segment.map.get('id');
    const element = segment.map.get('element');
    segment.element = isElement(element) ? element : 'action';
    segment.off = readOff(segment.map.get('off'));
    if (segment.off && !segment.group) this.switched = true;
    segment.changed = true;
    return { id: typeof id === 'string' ? id : '' };
  }

  /** Read the text behind a line start. Returns the next line start and the marks that are on there. */
  private readText(segment: Segment, extra: readonly IdRun[]): { next: Y.Item | null; marks: readonly MarkName[] } {
    let { marks } = segment;
    let runs: TextRun[] = [];
    let ids: IdRun[] = [];
    let item = segment.item.right;
    for (; item && !isStart(item); item = item.right) {
      if (item.deleted) continue;
      const { content } = item;
      if (content instanceof Y.ContentFormat) {
        const mark = content.key as MarkName;
        const on: readonly MarkName[] = marks;
        if (MARKS.includes(mark)) marks = MARKS.filter((m) => (m === mark ? content.value : on.includes(m)));
      } else if (content instanceof Y.ContentString) {
        pushRun(runs, content.str, marks);
        pushIds(ids, item.id.client, item.id.clock, item.length);
      }
    }
    segment.extra = false;
    if (this.extras.has(segment.item)) {
      const shown = notIn(ids, extra);
      segment.extra = !sameIds(shown, ids);
      if (segment.extra) runs = pick(runs, ids, extra);
      ids = shown;
    }
    if (!sameIds(segment.ids, ids)) segment.ids = ids;
    if (!sameRuns(segment.runs, runs)) segment.runs = runs;
    return { next: item, marks };
  }

  // --- Putting segments together to lines

  private build(): void {
    const { segments, script } = this;
    if (this.moved) {
      const moves = script.moves.toArray().filter((move) => isMove(move, segments.length));
      this.named = new Set(moves.flatMap(({ lines, after }) => [after, ...lines.flat()]));
      this.early = moves.length < script.moves.length;
      this.order = replay(segments, moves, this.starts);
    }
    this.order.forEach((segment, place) => (segment.place = place));
    segments.forEach((segment, i) => (segment.twin = isTwin(segment, segments[i + 1], script.doc)));
    if (this.switched) this.taken = new TakenOut(segments, script);

    // A line that was taken out can turn out to be shown, because of what others did in it. Then it
    // counts as a line from the beginning, so look again with that known.
    const on = new Set(segments.filter(isOn));
    this.on = on;
    this.rounds = 0;
    let groups: Group[] = [];
    for (let again = true; again; this.rounds++) {
      again = false;
      groups = this.group();
      for (const { head, shown, alone, plain } of groups) {
        if (plain || !shown || on.has(head) || joinsTo(head) || (!head.off && alone)) continue;
        on.add(head);
        again = true;
      }
    }
    // What was joined to a line that is not above it any more counts as a line of its own.
    for (const { head, shown } of groups) if (shown && joinsTo(head)) on.add(head);

    this.lines = [];
    for (const group of groups) {
      const { head, plain } = group;
      group.row = this.lines.length;
      if (plain && !head.changed) this.lines.push(head.line!);
      else {
        this.finish(group);
      }
    }
  }

  /** Which segments make up a line together, and which lines are shown. */
  private group(): Group[] {
    const { script, taken, on } = this;
    const groups: Group[] = [];
    this.waiting = false;
    for (const segment of this.order) {
      const { group: was, ids, off } = segment;
      // Nearly all lines are one segment that nobody has taken out, and stay that way.
      if (was?.plain && !segment.changed && (!this.switched || !taken.touches(ids))) {
        groups.push(was);
        continue;
      }
      segment.goneWith = null;
      let held = isHeld(segment);
      const to = on.has(segment) ? null : joinsTo(segment);
      if (to) {
        const start = script.startOf(to);
        if (!start) this.waiting = true;
        const above = start && this.byItem.get(start);
        const group = above && above.place < segment.place ? above.group : null;
        // Lines in between that are not shown do not matter.
        let last = groups.length - 1;
        while (group && last >= 0 && groups[last] !== group && !groups[last]!.shown) last--;
        // Joined to a line that somebody took out at the same moment, without having seen that: it stays a line.
        if (group && groups[last] === group && (group.shown || tookOut(group.head, segment)) && !this.isAlong(segment, group)) {
          group.parts = [...group.parts, segment];
          group.ids = joinIds(group.ids, ids);
          group.held ||= held;
          group.shown = taken.isShown(group.head, group.ids, on, group.held);
          group.plain = false;
          group.head.changed = true;
          segment.changed = true;
          segment.group = group;
          continue;
        }
        // Then what was before that does not matter any more.
        if (group && goneTogether(group, segment)) held = false;
      }
      const shown = taken.isShown(segment, ids, on, held);
      const plain = !off && ids.length > 0 && !taken.touches(ids);
      segment.changed = true;
      groups.push((segment.group = { head: segment, parts: [segment], ids, shown, held, alone: shown, plain, row: 0 }));
    }
    return groups;
  }

  /**
   * Whether a line between the beginning of this line and a segment that is joined to it was taken out
   * with all of that segment's text. Then somebody joined it at the same moment, which does not bring
   * it back, whatever becomes of the line that it was joined to.
   */
  private isAlong(segment: Segment, group: Group): boolean {
    if (!segment.ids.length || isHeld(segment)) return false;
    for (let i = segment.place - 1; i > group.head.place; i--) {
      const between = this.order[i]!;
      if (between.group !== group && tookOut(between, segment) && this.taken.with(between, segment.ids)) return true;
    }
    return false;
  }

  /** Make the line that a group stands for, or leave the one that is there when it reads the same. */
  private finish(group: Group): void {
    const { byId } = this;
    const { head, parts, ids, shown } = group;
    const was = isHead(head) ? head.line : null;
    let line: Line | null = null;
    if (shown) {
      const runs = parts.length > 1 ? joinRuns(parts) : head.runs;
      const same = was && was.element === head.element && sameIds(was.ids, ids) && sameRuns(was.runs, runs) && was.parts.length === parts.length && was.parts.every((p, i) => p === parts[i]);
      line = same ? was : { id: head.id, start: [head.item.id.client, head.item.id.clock], element: head.element, runs, ids, parts };
      this.lines[group.row] = line;
    }
    let offset = 0;
    for (const part of parts) {
      part.changed = false;
      // Such a line could go again, for what else there is in it or around it.
      part.anyway = shown && (part === head ? !isOn(head) && (this.on.has(head) || this.taken.touches(ids, this.on)) : !isHeld(part) && this.taken.touches(part.ids, this.on));
      if (part.line !== line) {
        if (isHead(part)) byId.delete(part.id);
        part.line = line;
      }
      part.offset = offset;
      for (const run of part.ids) offset += run[2];
    }
    if (line && line !== was) byId.set(line.id, line);
  }

  /** Bring only these segments' lines up to date. False when the change means more than another text. */
  private patch(read: readonly Segment[]): boolean {
    // Another text could then have led to another result on the way there.
    if (this.rounds > 1) return false;
    const groups = new Set<Group>();
    for (const segment of read) {
      const { group } = segment;
      if (!group?.shown || (group.head.off && !isOn(group.head))) return false;
      if (segment !== group.head && this.isAlong(segment, group)) return false;
      if (segment.twin !== isTwin(segment, this.segments[segment.index + 1], this.script.doc)) return false;
      groups.add(group);
    }
    for (const group of groups) {
      const { head, parts, alone, held } = group;
      const ids = parts.length > 1 ? joinIds(...parts.map((part) => part.ids)) : head.ids;
      if (this.taken.isShown(head, head.ids, this.on) !== alone || !this.taken.isShown(head, ids, this.on, held)) return false;
      group.ids = ids;
      group.plain = parts.length === 1 && !head.off && ids.length > 0 && !this.taken.touches(ids);
      this.finish(group);
    }
    return true;
  }
}

/** How much of a transaction has been looked at. */
interface Seen {
  tx: Y.Transaction;
  /** Up to which number the new pieces of every client, and how many of its deleted stretches. */
  state: Map<number, number>;
  deleted: Map<number, number>;
  moves: number;
}

const newSeen = (tx: Y.Transaction): Seen => ({ tx, state: new Map(), deleted: new Map(), moves: -1 });

/** When everything has been read in the middle of a transaction. */
function seenNow({ doc, moves }: ScriptDoc): Seen | null {
  const tx = doc._transaction;
  if (!tx) return null;
  const seen = newSeen(tx);
  for (const client of doc.store.clients.keys()) seen.state.set(client, Y.getState(doc.store, client));
  for (const [client, items] of tx.deleteSet.clients) seen.deleted.set(client, items.length);
  seen.moves = moves.length;
  return seen;
}

interface Group {
  head: Segment;
  parts: Segment[];
  ids: readonly IdRun[];
  shown: boolean;
  /** One of the segments counts here although its text was taken out as part of another line. */
  held: boolean;
  /** Whether it is shown for the text of its first segment alone. */
  alone: boolean;
  /** It is one segment with text that nobody has taken out or joined to anything. */
  plain: boolean;
  /** Position of its line. */
  row: number;
}

/** How many of these runs, which are in rising order, begin at or before a clock. */
function behindLast(list: readonly { from: number }[], clock: number): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid]!.from <= clock) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Looks up with which line a character was taken out. Characters go by the number they had at first:
 * text that was erased and put back is still the same text.
 */
class TakenOut {
  /** For every client the runs by their beginning; `reach` is the furthest end so far. */
  private readonly byClient = new Map<number, { from: number; to: number; reach: number; by: Segment }[]>();
  private readonly texts = new Map<Segment, readonly IdRun[]>();

  constructor(
    segments: readonly Segment[],
    private readonly script: ScriptDoc,
  ) {
    for (const by of segments) {
      const gone = goneIn(by);
      if (!gone) continue;
      const text = script.copies().first(gone);
      this.texts.set(by, text);
      for (const [client, from, length] of text) {
        const list = this.byClient.get(client);
        const run = { from, to: from + length, reach: 0, by };
        if (list) list.push(run);
        else this.byClient.set(client, [run]);
      }
    }
    for (const list of this.byClient.values()) {
      list.sort((a, b) => a.from - b.from || a.by.index - b.by.index);
      let reach = 0;
      for (const run of list) run.reach = reach = Math.max(reach, run.to);
    }
  }

  get isEmpty(): boolean {
    return !this.byClient.size;
  }

  /** Whether all of these characters were in the line that was taken out there. */
  with(head: Segment, ids: readonly IdRun[]): boolean {
    return !notIn(this.script.copies().first(ids), this.texts.get(head)!).length;
  }

  /** Whether the first of these characters was in a line that somebody took out. */
  holds([first]: readonly IdRun[]): boolean {
    return this.touches([[first![0], first![1], 1]]);
  }

  /** Whether any of these characters was in a line that somebody took out. `on`: lines that do not count. */
  touches(ids: readonly IdRun[], on?: ReadonlySet<Segment>): boolean {
    if (this.isEmpty) return false;
    return this.script.copies().first(ids).some(([client, clock, length]) => {
      const list = this.byClient.get(client);
      if (!list) return false;
      for (let i = behindLast(list, clock + length - 1) - 1; i >= 0 && list[i]!.reach > clock; i--) if (list[i]!.to > clock && !on?.has(list[i]!.by)) return true;
      return false;
    });
  }

  /** Whether a line that begins with this segment and holds these characters is in the script. */
  isShown(head: Segment, ids: readonly IdRun[], on: ReadonlySet<Segment>, held = false): boolean {
    head.goneWith = null;
    if (on.has(head)) return true;
    if (!ids.length) return !head.off && !head.twin;
    if (this.isEmpty) return true;
    const own = this.texts.get(head);
    const text = this.script.copies().first(ids);
    const rest = !own ? text : sameIds(text, own) ? [] : notIn(text, own);
    if (!rest.length) return false;
    if (held) return true;
    // All of it can also have been taken out with the line that this one was split off from.
    const [client, clock] = rest[0]!;
    const list = this.byClient.get(client);
    if (!list) return true;
    for (let i = behindLast(list, clock) - 1; i >= 0 && list[i]!.reach > clock; i--) {
      const { to, by } = list[i]!;
      if (to <= clock || by === head || on.has(by) || notIn(rest, this.texts.get(by)!).length) continue;
      head.goneWith = by;
      return false;
    }
    return true;
  }
}

/**
 * Whether two people pressed Enter in front of the same letter without knowing of each other. That
 * counts as one new line, as long as nothing has been written in the first of the two.
 */
function isTwin(segment: Segment, next: Segment | undefined, doc: Y.Doc): boolean {
  if (!next || segment.ids.length || segment.off) return false;
  const { origin, rightOrigin } = segment.item;
  if (!rightOrigin || !Y.compareIDs(origin, next.item.origin) || !Y.compareIDs(rightOrigin, next.item.rightOrigin)) return false;
  return !isStart(Y.getItem(doc.store, rightOrigin));
}

/** The text of the characters that are not in `without`. */
function pick(runs: readonly TextRun[], ids: readonly IdRun[], without: readonly IdRun[]): TextRun[] {
  const out: TextRun[] = [];
  let at = 0;
  for (const { run, shared } of partition(ids, without)) {
    if (!shared) for (const { text, marks } of sliceRuns(runs, at, at + run[2])) pushRun(out, text, marks);
    at += run[2];
  }
  return out;
}

/** `count`: how many line starts there are. No move can speak of more stretches than that. */
function isMove(value: unknown, count: number): value is Move {
  const move = value as Partial<Move> | null;
  return Boolean(
    move &&
      typeof move.at === 'number' &&
      Number.isFinite(move.at) &&
      typeof move.after === 'string' &&
      Array.isArray(move.lines) &&
      move.lines.length <= count &&
      move.lines.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((id) => typeof id === 'string')),
  );
}

/** The ids of all line starts that some moves speak of. What makes no sense is left out, as in `replay`. */
export function linesOf(moves: readonly unknown[], { segments, starts }: Layout): Set<string> {
  const ids = new Set<string>();
  const place = (id: string) => (id === '' ? segments.length : (starts.get(id)?.index ?? NaN));
  for (const move of moves) {
    if (!isMove(move, segments.length)) continue;
    let room = segments.length;
    for (const [from, until] of move.lines) {
      const end = place(until);
      for (let i = place(from); i < end && room; i++, room--) ids.add(segments[i]!.id);
    }
  }
  return ids;
}

/** Put the segments in the order of the script: that of the text, changed by one move after the other. */
function replay(segments: readonly Segment[], moves: readonly Move[], starts: ReadonlyMap<string, Segment>): readonly Segment[] {
  if (!moves.length) return segments;
  const count = segments.length;
  // A chain: place 0 is the top of the script, 1 to `count` are the segments, and then comes the end.
  const next = Array.from({ length: count + 2 }, (_, i) => i + 1);
  const previous = Array.from({ length: count + 2 }, (_, i) => i - 1);
  const taken = new Array<number>(count + 2).fill(-1);
  const place = (id: string) => (id === '' ? count + 1 : (starts.get(id)?.index ?? -1) + 1);
  const turns = moves.map((move, i) => ({ move, i })).sort((a, b) => a.move.at - b.move.at || a.i - b.i);
  turns.forEach(({ move }, turn) => {
    const target = place(move.after);
    if (!target) return;
    const lines: number[] = [];
    // The stretches of a move never overlap. Broken data that says so must not keep everybody waiting.
    let room = count;
    for (const [from, until] of move.lines) {
      const first = place(from);
      const end = place(until);
      if (!first || !end) continue;
      room -= Math.max(0, end - first);
      if (room < 0) break;
      for (let i = first; i < end; i++) {
        if (taken[i] === turn) continue;
        taken[i] = turn;
        lines.push(i);
      }
    }
    if (!lines.length) return;
    let behind = target - 1;
    while (behind > 0 && taken[behind] === turn) behind--;
    for (const i of lines) {
      next[previous[i]!] = next[i]!;
      previous[next[i]!] = previous[i]!;
    }
    const rest = next[behind]!;
    let last = behind;
    for (const i of lines) {
      next[last] = i;
      previous[i] = last;
      last = i;
    }
    next[last] = rest;
    previous[rest] = last;
  });
  const order: Segment[] = [];
  for (let i = next[0]!; i <= count; i = next[i]!) order.push(segments[i - 1]!);
  return order;
}
