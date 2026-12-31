// The only place that changes a script. Use it inside `doc.transact`.
//
// What somebody did can be collected as "deeds". They hold permanent numbers instead of positions,
// so `takeBack` can undo them wherever things are by then, and whatever others did around them.
import * as Y from 'yjs';
import type { ElementType } from '../format/elements';
import { IdSet, countIds, inBoth, indexOfId, joinIds, lastId, notIn, partition, pushIds, sameIds, sliceIds } from './ids';
import { goneIn, goneTogether, isHead, isHeld, isOn, isStart, joinsTo, mapOf, readOff, tookOut, type Line, type Segment } from './layout';
import { MARKS, isKind, joinRuns, newLineId, pushRun, runsText, sameRuns, sliceRuns, type CharId, type Copy, type IdRun, type MarkName, type Move, type Off, type ScriptDoc, type ScriptLine, type TextRun, type Writing } from './model';
import { idOf, leftOf, livingBefore } from './place';
import { cutOut, eachPiece, endingAt, eraseText, insertBehind, isNext, marksBehind, pastHidden, setMark } from './raw';
import { diffText, differingMarks } from './text';
import { settleLines } from './tidy';

/** A stretch of a line's text: characters that were there before (`ids`), or new ones. */
export interface Piece {
  ids?: readonly IdRun[];
  runs: readonly TextRun[];
  /** Of new ones: the erased characters that they are again. */
  was?: readonly IdRun[];
}

export interface EditedLine {
  id: string;
  element: ElementType;
  /** Its text from left to right. null = all that is stored of it: a line that was taken out and comes back. */
  pieces: readonly Piece[] | null;
}

/** A stretch of the script as somebody changed it in one go. Kept characters keep their order. */
export interface ScriptEdit {
  /** The line above the changed ones; null when they are at the top. */
  above: string | null;
  before: readonly string[];
  after: readonly EditedLine[];
}

export type Deed =
  | { did: 'write'; ids: IdRun[] }
  | { did: 'erase'; ids: IdRun[]; runs: TextRun[] }
  | { did: 'mark'; ids: IdRun[]; mark: MarkName; on: boolean }
  | { did: 'element'; start: CharId; was: ElementType; now: ElementType }
  /** A new line start behind this character; the text it took along, when it split a line. */
  | { did: 'start'; start: CharId; behind: CharId | null; took: IdRun[] }
  /** `hidden`: the line was not in the script before. */
  | { did: 'off'; start: CharId; was: Off | null; now: Off | null; hidden: boolean }
  | { did: 'move'; at: number; lines: Move['lines']; was: string; now: string };

/** The members of a list that already stand in rising order, as many of them as possible. */
export function longestRising(values: readonly number[]): number[] {
  const tails: number[] = [];
  const previous: number[] = [];
  values.forEach((value, i) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (values[tails[mid]!]! < value) low = mid + 1;
      else high = mid;
    }
    previous[i] = low ? tails[low - 1]! : -1;
    tails[low] = i;
  });
  const out: number[] = [];
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = previous[i]!) out.push(i);
  return out.reverse();
}

const sameOff = (a: Off | null, b: Off | null): boolean => {
  if (!a || !b) return a === b;
  if ('gone' in a) return 'gone' in b && sameIds(a.gone, b.gone);
  if ('to' in a) return 'to' in b && a.to[0] === b.to[0] && a.to[1] === b.to[1] && a.held === b.held;
  return 'on' in b;
};

const lengthOf = (line: Line) => countIds(line.ids);

export class Pen {
  /** Which marks are on behind the last thing that was put in. */
  private ends: { item: Y.Item; marks: readonly MarkName[] } | null = null;
  /** Erased text that this pen has put back, before it has been written down. */
  private back: Copy[] = [];
  /** The line starts that are being brought back into the script. */
  private readonly absent = new Set<Y.Item>();

  constructor(
    private readonly script: ScriptDoc,
    private readonly deeds: Deed[] | null = null,
    private readonly kind: Writing = 'typed',
  ) {}

  // --- One stroke at a time -------------------------------------------------------------------

  private marksBehind(item: Y.Item): readonly MarkName[] {
    // What this pen has made bold or the like never reaches beyond a line, so at line starts the layout is still right.
    return this.ends?.item === item ? this.ends.marks : marksBehind(item, (start) => this.script.segmentOf(idOf(start))?.marks);
  }

  /** Write text right behind this piece of the shared text. `was`: the erased characters that it is again. */
  private insertText(left: Y.Item, runs: readonly TextRun[], was?: readonly IdRun[], kind = this.kind): Y.Item {
    const { script } = this;
    const ids: IdRun[] = [];
    const last = script.as(kind, () => {
      let at = left;
      let marks = this.marksBehind(left);
      for (const run of runs) {
        if (!run.text) continue;
        at = insertBehind(script, at, new Y.ContentString(run.text));
        pushIds(ids, at.id.client, at.id.clock, at.length);
        for (const mark of MARKS) {
          const on = run.marks?.includes(mark) ?? false;
          if (on !== marks.includes(mark)) setMark(script, at, at, mark, on, !on);
        }
        marks = run.marks ?? [];
      }
      this.ends = { item: at, marks };
      return at;
    });
    if (ids.length) this.deeds?.push({ did: 'write', ids });
    if (was) this.back.push({ was: was.map((run) => [...run]), now: ids.map((run) => [...run]) });
    return last;
  }

  /** Write down what has been put back, all of it at once. */
  private noteBack(): void {
    if (this.back.length) this.script.copied.push(this.back.splice(0));
  }

  /**
   * If text that comes right behind `left` replaces what this edit has erased there, it goes behind the
   * first of those characters, so that a comment on them stays on the new words.
   */
  private inside(left: Y.Item, erased: IdSet): Y.Item | null {
    for (let item = left.right; item && (item.deleted || item.content instanceof Y.ContentFormat); item = item.right) {
      if (item.deleted && erased.has([item.id.client, item.id.clock])) return endingAt(this.script, idOf(item));
    }
    return null;
  }

  /** Put a new line start behind `left`, or right in front of the text that the line takes along from the middle of another one. */
  private insertStart(left: Y.Item | null, { id, element, pieces }: EditedLine): Y.Item {
    const { script } = this;
    const map = new Y.Map<unknown>([['id', id], ['element', element]]);
    const first = pieces?.find((p) => p.ids?.length)?.ids![0];
    const inFront = first && livingBefore(script, [first[0], first[1]]);
    if (inFront && !isStart(script.item(inFront)!)) left = endingAt(script, inFront);
    const behind = pastHidden(script, left);
    const marks = behind ? this.marksBehind(behind) : [];
    const start = script.as('start', () => insertBehind(script, behind, new Y.ContentType(map)));
    this.ends = { item: start, marks };
    const took = joinIds(...(pieces ?? []).flatMap((p) => (p.ids ? [p.ids] : [])));
    this.deeds?.push({ did: 'start', start: idOf(start), behind: left && [left.id.client, left.id.clock + left.length - 1], took });
    return start;
  }

  /** Delete characters. */
  private erase(ids: readonly IdRun[]): void {
    const { script } = this;
    if (!ids.length) return;
    if (this.deeds) {
      const gone: IdRun[] = [];
      const runs: TextRun[] = [];
      eachPiece(script, ids, (item, from, to) => {
        const segment = item.deleted ? undefined : script.segmentOf([item.id.client, from]);
        const at = segment ? indexOfId(segment.ids, [item.id.client, from]) : -1;
        if (at < 0) return;
        pushIds(gone, item.id.client, from, to - from);
        for (const run of sliceRuns(segment!.runs, at, at + to - from)) pushRun(runs, run.text, run.marks);
      });
      if (gone.length) this.deeds.push({ did: 'erase', ids: gone, runs });
    }
    eraseText(script, ids);
  }

  /**
   * Written like a line start, so that a word somebody is typing right there stays in one piece:
   * otherwise the marker could come between its letters, and with it a line start that is put in behind.
   */
  private mark(ids: readonly IdRun[], mark: MarkName, on: boolean): void {
    const { script } = this;
    this.ends = null;
    const done: IdRun[] = [];
    // Neighbouring pieces go together.
    let first: Y.Item | null = null;
    let last: Y.Item | null = null;
    const finish = () => {
      if (first && last) setMark(script, first, last, mark, on, this.marksBehind(first.left!).includes(mark));
    };
    script.as('start', () => {
      eachPiece(script, ids, (item, from, to) => {
        if (item.deleted) return;
        const { client } = item.id;
        const piece = cutOut(script, client, from, to);
        if (!last || !isNext(last, piece)) {
          finish();
          first = piece;
        }
        last = piece;
        pushIds(done, client, from, to - from);
      });
      finish();
    });
    if (done.length) this.deeds?.push({ did: 'mark', ids: done, mark, on });
  }

  /** While deeds are taken back: the text that they wrote or erased, by the numbers that it had at first. */
  private taking = new IdSet([]);
  /** Of that, what they only erased. Who joins a line to one of these letters has seen it, so that has nothing to do with the deeds. */
  private erasing = new IdSet([]);

  /**
   * Whether a line is still switched off, or on, the way a deed left it. Undo can have added to the
   * list what was joined to it since, or have joined it again to the same letter under another number.
   * When a colleague presses Enter in words that somebody has written over several lines, the rest of
   * the last one is joined to other letters of theirs, or to the new line. That says nothing about it.
   */
  private isStill(off: Off | null, left: Off | null): boolean {
    if (sameOff(off, left)) return true;
    if (!off || !left) return isOn({ off: off ?? left });
    if ('gone' in off) return 'gone' in left && sameIds(off.gone.slice(0, left.gone.length), left.gone);
    const first = (to: CharId) => this.script.copies().first([[to[0], to[1], 1]]);
    return 'to' in off && 'to' in left && (sameIds(first(off.to), first(left.to)) || this.isTaken(off.to));
  }

  /** Whether a place is in the text of the deeds that are taken back, or a line start that was put in right behind some of it. */
  private isTaken(to: CharId): boolean {
    const { script } = this;
    for (let id = to; ; ) {
      const [first] = script.copies().first([[id[0], id[1], 1]]);
      if (first && this.taking.has([first[0], first[1]])) return id !== to || !this.erasing.has([first[0], first[1]]);
      const item = script.item(id);
      if (!item || !isStart(item) || !item.origin) return false;
      id = [item.origin.client, item.origin.clock];
    }
  }

  private switchOff(start: Y.Item, off: Off | null): void {
    const map = mapOf(start);
    const was = readOff(map.get('off'));
    if (sameOff(was, off)) return;
    if (off) map.set('off', off);
    else map.delete('off');
    this.deeds?.push({ did: 'off', start: idOf(start), was, now: off, hidden: this.absent.has(start) });
  }

  /**
   * Switch lines on, or give them the state that is told. One that was not shown and stands between
   * two parts of another line goes behind that line, because it would take those apart. What had been
   * joined to a line when it was taken out joins it again, also when a colleague has joined it to
   * another line since. `leaving`: segments that are about to go somewhere else anyway; `settled`:
   * those that are already joined to what they belong to.
   */
  private show(lines: readonly (readonly [Segment, Off | null])[], leaving: ReadonlySet<Segment> = new Set(), settled: ReadonlySet<Segment> = new Set()): void {
    const { script } = this;
    script.forget();
    const { order } = script.layout();
    const coming = new Set(lines.map(([segment]) => segment));
    // What was taken out together with one of them comes along.
    for (const segment of order) if (segment.goneWith && coming.has(segment.goneWith)) coming.add(segment);
    const behind = new Map<Segment, Segment[]>();
    for (const segment of [...coming].sort((a, b) => a.place - b.place)) {
      if (segment.line || leaving.has(segment)) continue;
      let next = segment.place + 1;
      while (next < order.length && !order[next]!.line) next++;
      const around = order[next];
      const stays = (part: Segment | undefined) => Boolean(part && !coming.has(part) && !leaving.has(part));
      if (!around || isHead(around) || !stays(around)) continue;
      // When what it is joined to goes somewhere else, it goes along.
      let above: Segment | undefined = around;
      while (above && stays(above) && !isHead(above)) above = script.segmentOf(joinsTo(above)!);
      if (!stays(above)) continue;
      const { parts } = around.line!;
      const from = parts.indexOf(around);
      let i = from;
      while (stays(parts[i + 1])) i++;
      // Only text can be taken apart, not what is left of a line that was joined and then emptied.
      if (parts.slice(from, i + 1).every((part) => !part.ids.length)) continue;
      const last = parts[i]!;
      behind.set(last, [...(behind.get(last) ?? []), ...segment.group!.parts]);
    }
    const joins: [Segment, CharId][] = [];
    const told = new Set(lines.map(([segment]) => segment));
    for (const [head, off] of lines) {
      if (off && !isOn({ off })) continue;
      const parts = this.partsGone(head);
      for (const segment of parts) {
        if (segment.goneWith !== head || told.has(segment) || settled.has(segment) || !tookOut(head, segment)) continue;
        const left = parts[parts.indexOf(segment) - 1];
        const to = joinsTo(segment);
        const target = to && script.segmentOf(to);
        if (left && !(target && parts.includes(target))) joins.push([segment, lastId(left.ids) ?? idOf(left.item)]);
      }
    }
    for (const [segment, off] of lines) this.switchOff(segment.item, off);
    for (const [segment, to] of joins) this.switchOff(segment.item, { to });
    for (const [last, parts] of behind) this.shift(parts, last);
  }

  /** The segments of a line that was taken out, also those that somebody has split off from it. */
  private partsGone(head: Segment): readonly Segment[] {
    const own = head.group?.head === head ? head.group.parts : [head];
    const apart = goneIn(head) ? this.script.layout().order.filter((segment) => segment.group?.head.goneWith === head) : [];
    return apart.length ? [...own, ...apart].sort((a, b) => a.place - b.place) : own;
  }

  /**
   * A line that was joined and then taken out, and does not stand below that line any more, stops
   * being joined, unless both have been taken out together: then they also come back together. This
   * has to come before lines are taken out or moved, because that could otherwise make an old "joined
   * to the line above" count again.
   */
  private looseLines(): void {
    const { script } = this;
    settleLines(script);
    const hidden = script.layout().segments.filter((segment) => !segment.line && segment.ids.length && segment.group?.head === segment && joinsTo(segment) && !this.wentTogether(segment));
    for (const { item } of hidden) this.switchOff(item, null);
    if (hidden.length) script.forget();
  }

  /** Whether a segment and the one that it is joined to were taken out with the same line, and neither has come back. */
  private wentTogether(segment: Segment): boolean {
    const { goneWith } = segment;
    const target = this.script.segmentOf(joinsTo(segment)!);
    return Boolean(goneWith && target && !target.line && tookOut(goneWith, segment) && (target === goneWith || tookOut(goneWith, target)));
  }

  setElement(line: string, element: ElementType): void {
    const segment = this.script.layout().starts.get(line);
    if (!segment || segment.map.get('element') === element) return;
    this.deeds?.push({ did: 'element', start: idOf(segment.item), was: segment.element, now: element });
    segment.map.set('element', element);
  }

  // --- A whole edit -----------------------------------------------------------------------------

  apply({ above, before, after }: ScriptEdit): void {
    const { script } = this;
    const first = this.deeds?.length ?? 0;
    const sameLines = before.length === after.length && after.every(({ id }, i) => id === before[i]);
    // This comes before every edit: a line can be there only because of what stands in the lines around
    // it. It is not a deed, because Undo must not hide what could be seen before.
    if (sameLines) settleLines(script);
    else this.looseLines();
    const layout = script.layout();
    const stays = new Set(after.map((l) => l.id));
    const kept = new IdSet(after.flatMap((l) => (l.pieces ? l.pieces.flatMap((p) => p.ids ?? []) : (layout.byId.get(l.id)?.ids ?? []))));
    const old = before.flatMap((id) => layout.byId.get(id) ?? []);
    const emptied = emptiedParts(old, stays, kept);
    // What goes can make other parts belong to the line above: those that stand further down.
    const aboveParts = above === null ? undefined : layout.byId.get(above)?.parts;
    const last = aboveParts?.[aboveParts.length - 1] ?? null;

    for (const { id, pieces } of after) {
      const known = layout.starts.get(id);
      if (!pieces && known && !known.line) this.absent.add(known.item);
      for (const piece of pieces ?? []) if (piece.ids) this.markLike(piece.ids, piece.runs);
    }

    // What goes.
    const erased: IdRun[] = [];
    const heads: [Segment, Off][] = [];
    let rejoin = false;
    for (const line of old) {
      const head = line.parts[0]!;
      const goes = notIn(line.ids, kept);
      if (!stays.has(line.id)) {
        rejoin = true;
        if (countIds(goes) === lengthOf(line)) {
          heads.push([head, takenOut(line)]);
          continue;
        }
      }
      erased.push(...goes);
    }
    // In this order, because Undo goes the other way: text is only put back in a line that is there.
    for (const [head, off] of heads) this.switchOff(head.item, off);
    this.erase(erased);
    const gone = new IdSet(erased);
    // Others are only put in order around a line when it is there.
    if (erased.length && !sameLines) this.keepShown(new Map(old.flatMap((line) => (stays.has(line.id) ? [[line.parts[0]!, line.parts] as const] : []))), first);

    // What comes: every new thing right behind the one on its left.
    const end = ({ ids, item }: Segment) => lastId(ids) ?? idOf(item);
    // Lines that were taken out in front of the changed ones stay in front of what is new. Only a line start
    // that does not count, because two people pressed Enter there, has to stay next to the one that does.
    let place = old[0]?.parts[0]!.place ?? 0;
    while (layout.order[place - 1]?.twin) place--;
    const inFront = old.length ? (layout.order[place - 1] ?? null) : last;
    let behind: CharId | Y.Item | null = inFront && end(inFront);
    const left = () => (behind instanceof Y.Item ? behind : behind && endingAt(script, behind));
    const back: [Segment, Off][] = [];
    for (const line of after) {
      const known = layout.starts.get(line.id);
      if (!line.pieces) {
        if (known) back.push([known, { on: true }]);
        continue;
      }
      if (known) behind = known.item;
      else {
        behind = this.insertStart(left(), line);
        if (line.pieces.some((p) => p.ids)) rejoin = true;
      }
      let here = idOf(behind);
      for (const piece of line.pieces) {
        if (piece.ids) behind = here = lastId(piece.ids) ?? here;
        else if (piece.runs.length) {
          const inside = this.inside(left()!, gone);
          behind = this.insertText(inside ?? left()!, piece.runs, piece.was, inside && this.kind === 'typed' ? 'instead' : this.kind);
        }
      }
      const rest = emptied.behind.get(String(here));
      if (rest) behind = rest[rest.length - 1]!.item;
    }

    this.noteBack();

    // Which segments every line consists of now. All of them have to stand below each other.
    if (!sameLines || back.length) script.forget();
    const { starts, order } = script.layout();
    const shown = new Set(order.filter((segment) => segment.line));
    const parts = new Map(
      after.flatMap((line) => {
        const head = starts.get(line.id);
        return head ? [[head, line.pieces ? this.partsOf(line, emptied) : new Map(this.partsGone(head).map((part) => [part, null]))] as const] : [];
      }),
    );
    const all = [...parts.values()].flatMap((list) => [...list.keys()]);
    if (back.length) this.show(back, new Set(all));
    if (rejoin || back.length) for (const list of parts.values()) this.joinUp(list);
    if (!sameLines || back.length) this.arrange(last, all, shown);
    for (const line of after) if (layout.starts.has(line.id)) this.setElement(line.id, line.element);
    if (rejoin || back.length || erased.length) this.keepShown(new Map([...parts].map(([head, list]) => [head, list.keys()])), first);
    if (back.length) this.countAlong(shown);
  }

  /**
   * A line can be there again only because one came back that it had been taken out with. From now on it
   * counts by itself. `settleLines` would do that before the next edit anyway, but this way it belongs to
   * what has been done, so that Undo takes both out again. `shown`: what was in the script before.
   */
  private countAlong(shown: ReadonlySet<Segment>): void {
    const { script } = this;
    script.forget();
    const along = script.layout().segments.filter((segment) => segment.anyway && !shown.has(segment));
    for (const segment of along) {
      this.absent.add(segment.item);
      this.switchOff(segment.item, isHead(segment) ? { on: true } : { to: joinsTo(segment)!, held: true });
    }
    if (along.length) script.forget();
  }

  /**
   * Text that was not taken out must not vanish. It can be on show only for a word that somebody wrote
   * in it while a colleague took out the rest; it stays when that word goes or is split off.
   * `lines`: the first segment of each line, and the ones that belong to it. This is written down as if
   * it had been done before those deeds (from number `first` on): Undo has to put the word back while
   * the line is still there. Only what those deeds have switched themselves comes behind them.
   */
  private keepShown(lines: ReadonlyMap<Segment, Iterable<Segment>>, first: number): void {
    const { script, deeds } = this;
    const after = deeds?.length ?? 0;
    script.forget();
    script.layout();
    // It was there until now, so this is not a line that comes back: it stays where it is.
    const hidden = [...lines.keys()].filter((head) => !head.line);
    for (const { item } of hidden) this.switchOff(item, { on: true });
    if (hidden.length) {
      script.forget();
      script.layout();
    }
    // The first of a line's parts that is missing can be the reason why others are, so take one after the other.
    for (let again = true; again; ) {
      again = false;
      for (const [head, parts] of lines) {
        for (const part of parts) {
          if (part.line === head.line || !part.ids.length || this.isJoined(part) || !this.hold(part)) continue;
          again = true;
          break;
        }
      }
      if (!again) break;
      script.forget();
      script.layout();
    }
    if (!deeds) return;
    const switched = new Set(deeds.slice(first, after).flatMap((deed) => (deed.did === 'off' ? [String(deed.start)] : [])));
    const added = deeds.splice(after);
    const again = (deed: Deed) => deed.did === 'off' && switched.has(String(deed.start));
    deeds.splice(first, 0, ...added.filter((deed) => !again(deed)));
    deeds.push(...added.filter(again));
  }

  /** Whether a segment is in the line that it was joined to, also when somebody has made two lines of that. */
  private isJoined(segment: Segment): boolean {
    const to = joinsTo(segment);
    return Boolean(to && segment.line && this.script.segmentOf(to)?.line === segment.line);
  }

  /**
   * Let a joined segment count in its line, although its text was taken out as part of another one.
   * This cannot be done when it was taken out together with the line that it is joined to.
   */
  private hold(segment: Segment): boolean {
    const to = joinsTo(segment);
    const group = to && this.script.segmentOf(to)?.group;
    if (!to || isHeld(segment) || (group && goneTogether(group, segment))) return false;
    this.switchOff(segment.item, { to, held: true });
    return true;
  }

  private markLike(ids: readonly IdRun[], want: readonly TextRun[]): void {
    const { script } = this;
    const different = MARKS.flatMap((mark) => [true, false].map((on) => ({ mark, on, ids: [] as IdRun[] })));
    let at = 0;
    for (const [client, clock, length] of ids) {
      for (let from = 0; from < length; ) {
        const segment = script.segmentOf([client, clock + from]);
        const start = segment ? indexOfId(segment.ids, [client, clock + from]) : -1;
        if (!segment || start < 0) {
          from++;
          continue;
        }
        const here = countIds(inBoth([[client, clock + from, length - from]], segment.ids));
        const have = sliceRuns(segment.runs, start, start + here);
        const wanted = sliceRuns(want, at + from, at + from + here);
        for (const { mark, on, ids } of different) {
          for (const [a, b, wants] of differingMarks(have, wanted, mark)) if (wants === on) pushIds(ids, client, clock + from + a, b - a);
        }
        from += here;
      }
      at += length;
    }
    for (const { mark, on, ids } of different) if (ids.length) this.mark(ids, mark, on);
  }

  /**
   * The segments that an edited line consists of: those with the text that it kept, whichever line
   * starts it stands behind, and the emptied ones that go along with that. Each with the character that
   * it comes right behind in the line.
   */
  private partsOf({ id, pieces }: EditedLine, emptied: Emptied): Map<Segment, CharId | null> {
    const { script } = this;
    const head = script.layout().starts.get(id)!;
    const parts = new Map<Segment, CharId | null>([[head, null]]);
    let left = idOf(head.item);
    const add = (segments: readonly Segment[] | undefined) => {
      for (const segment of segments ?? []) if (!parts.has(segment)) parts.set(segment, left);
    };
    add(emptied.behind.get(String(left)));
    for (const { ids } of pieces ?? []) {
      for (const [client, clock, length] of ids ?? []) {
        for (let from = clock; from < clock + length; ) {
          const next = script.segmentOf([client, from])!;
          add(emptied.inFront.get(String([client, from])));
          add([next]);
          from += countIds(inBoth([[client, from, clock + length - from]], next.ids)) || 1;
          left = [client, from - 1];
          add(emptied.behind.get(String(left)));
        }
      }
    }
    return parts;
  }

  /** Make these segments one line. */
  private joinUp(parts: ReadonlyMap<Segment, CharId | null>): void {
    const { script } = this;
    const here = new Set<Segment>();
    for (const [segment, left] of parts) {
      const off = readOff(segment.map.get('off'));
      const to = joinsTo({ off });
      const target = to && script.segmentOf(to);
      if (left && !(target && here.has(target))) this.switchOff(segment.item, isHeld({ off }) ? { to: left, held: true } : { to: left });
      here.add(segment);
    }
  }

  // --- The order of the lines -------------------------------------------------------------------

  /**
   * Bring segments into this order, right behind the segment `above`; null = at the top. `shown`: those
   * that were in the script before lines came back in between them and what they are joined to.
   */
  private arrange(above: Segment | null, wanted: readonly Segment[], shown: ReadonlySet<Segment>): void {
    const { script } = this;
    script.forget();
    const turn = new Map(wanted.map((segment, i) => [segment, i]));
    const counts = (segment: Segment) => Boolean(segment.line) || shown.has(segment);
    // Only what stands there already, with no other line in between, can stay where it is.
    const { order } = script.layout();
    const here: Segment[] = [];
    for (let place = above ? above.place + 1 : 0; place < order.length; place++) {
      const segment = order[place]!;
      if (turn.has(segment)) here.push(segment);
      else if (counts(segment)) break;
    }
    const stay = new Set(longestRising(here.map((segment) => turn.get(segment)!)).map((i) => here[i]!));
    /** A segment with what stands behind it and is not shown: that goes along. */
    const until = (segment: Segment) => {
      const { order } = script.layout();
      let place = segment.place + 1;
      while (order[place] && !counts(order[place]!) && !turn.has(order[place]!)) place++;
      return place;
    };
    let behind = above;
    for (let i = 0; i < wanted.length; ) {
      if (stay.has(wanted[i]!)) {
        behind = wanted[i++]!;
        continue;
      }
      // Undo brings everything that went in one move back to one place, so only neighbours go together.
      const from = wanted[i]!.place;
      let end = until(wanted[i++]!);
      while (i < wanted.length && !stay.has(wanted[i]!) && wanted[i]!.place === end) end = until(wanted[i++]!);
      const { order } = script.layout();
      this.shift(order.slice(from, end), behind ? order[until(behind) - 1]! : null);
      behind = wanted[i - 1]!;
      script.layout();
    }
  }

  /** Move lines to stand behind another line, in the order given; null = at the top. */
  move(ids: readonly string[], behind: string | null): void {
    this.looseLines();
    this.moveLines(ids, behind);
  }

  private moveLines(ids: readonly string[], behind: string | null): void {
    const { byId, order } = this.script.layout();
    const lines = ids.flatMap((id) => byId.get(id) ?? []);
    const target = behind === null ? null : byId.get(behind);
    if (!lines.length || target === undefined || (target && lines.includes(target))) return;
    /** Up to the next line that is shown: lines that were taken out go with the one above them. */
    const next = (line: Line) => {
      let place = line.parts[0]!.place + 1;
      while (place < order.length && !isHead(order[place]!)) place++;
      return place;
    };
    // Undo brings everything that went in one move back to one place, so lines from different places go one after the other.
    if (this.deeds && lines.some((line, i) => i > 0 && line.parts[0]!.place !== next(lines[i - 1]!))) {
      const groups: string[][] = [];
      lines.forEach((line, i) => {
        if (i > 0 && line.parts[0]!.place === next(lines[i - 1]!)) groups[groups.length - 1]!.push(line.id);
        else groups.push([line.id]);
      });
      for (const group of groups) {
        this.moveLines(group, behind);
        behind = group[group.length - 1]!;
      }
      return;
    }
    const parts = lines.flatMap((line) => order.slice(line.parts[0]!.place, next(line)));
    const last = (target ? next(target) : order.findIndex(isHead)) - 1;
    if (parts.every((part, i) => part.place === last + 1 + i)) return;
    this.shift(parts, order[last] ?? null);
  }

  /** Put segments behind another one; null = at the top. */
  private shift(parts: readonly Segment[], behind: Segment | null): void {
    const { order, segments } = this.script.layout();
    /** The line start that follows a segment in the text; the first one when there is no segment. */
    const follower = (segment: Segment | null | undefined) => segments[segment ? segment.index + 1 : 0]?.id ?? '';
    const pairs: Move['lines'] = [];
    parts.forEach((part, i) => {
      if (i && parts[i - 1]!.index + 1 === part.index) pairs[pairs.length - 1]![1] = follower(part);
      else pairs.push([part.id, follower(part)]);
    });
    this.addMove(pairs, follower(order[parts[0]!.place - 1]), follower(behind));
  }

  private addMove(lines: Move['lines'], was: string, now: string): void {
    const { script } = this;
    const at = script.stamp();
    script.moves.push([{ at, lines, after: now }]);
    this.deeds?.push({ did: 'move', at, lines, was, now });
    script.forget();
  }

  // --- Taking things back -------------------------------------------------------------------------

  /** Show a line again that somebody took out. */
  bringBack(id: string): void {
    const segment = this.script.layout().starts.get(id);
    if (segment && !segment.line && !segment.twin) this.show([[segment.goneWith ?? segment, { on: true }]]);
  }

  /** Undo deeds, the last one first. Only what is still the way they left it. */
  takeBack(deeds: readonly Deed[]): void {
    const { script } = this;
    this.looseLines();
    const text = (did: 'write' | 'erase') => script.copies().first(deeds.flatMap((deed) => (deed.did === did ? deed.ids : [])));
    const [written, erased] = [text('write'), text('erase')];
    this.taking = new IdSet([...written, ...erased]);
    this.erasing = new IdSet(notIn(erased, new IdSet(written)));
    const shown = new Set(script.layout().segments.filter((segment) => segment.line));
    /** Erased text whose line is not in the script. It can be there again after one of the next deeds. */
    let waiting: Extract<Deed, { did: 'erase' }>[] = [];
    for (let i = deeds.length - 1; i >= 0; ) {
      const { did } = deeds[i]!;
      // Deeds of the same kind go together, so that the script only has to be looked at once for all of them.
      const kinds: readonly Deed['did'][] = did === 'write' || did === 'start' ? ['write', 'start'] : [did];
      const together: Deed[] = [];
      while (i >= 0 && kinds.includes(deeds[i]!.did)) together.push(deeds[i--]!);
      script.forget();
      if (did === 'write' || did === 'start') {
        this.takeWritingBack(together);
        // What was written and erased in these deeds does not come back, also when its line is not in the script now.
        const written = new IdSet(script.copies().first(together.flatMap((deed) => (deed.did === 'write' ? deed.ids : []))));
        waiting = waiting.map((deed) => this.without(deed, written));
      } else if (did === 'off') this.switchBack(together, deeds.slice(0, i + 1));
      for (const deed of together) {
        if (deed.did === 'erase') waiting.push(deed);
        else this.takeOneBack(deed);
      }
      if (!waiting.length || (did !== 'off' && did !== 'erase')) continue;
      script.forget();
      waiting = waiting.filter((deed) => !this.putBack(deed.ids, deed.runs));
    }
    // Nobody has taken out this text if its line was empty when it was removed, so that comes back. If a
    // colleague has cut what was left in the line, and that left an empty one, the text goes in there.
    for (const { ids, runs } of waiting) {
      this.bringEmptied(ids);
      script.forget();
      this.putBack(ids, runs, true);
    }
    this.followJoins(deeds);
    this.countAlong(shown);
    this.taking = this.erasing = new IdSet([]);
  }

  /**
   * A line that is joined again goes by the letter that it was joined to. When that was erased as well,
   * and has not come back where it is stored, but in the line above, the line has to follow it there.
   */
  private followJoins(deeds: readonly Deed[]): void {
    const { script } = this;
    script.forget();
    for (const deed of deeds) {
      if (deed.did !== 'off' || !deed.was || !('to' in deed.was)) continue;
      const segment = script.segmentOf(deed.start);
      const to = script.living(deed.was.to);
      if (!segment || !to || !isHead(segment) || !sameOff(readOff(segment.map.get('off')), deed.was)) continue;
      const { lines } = script.layout();
      const above = script.segmentOf(to)?.line;
      if (!above || above !== lines[lines.indexOf(segment.line!) - 1]) continue;
      this.switchOff(segment.item, { ...deed.was, to });
      script.forget();
    }
  }

  /** Erased text without these characters, which are given by the numbers that they had at first. */
  private without({ did, ids, runs }: Extract<Deed, { did: 'erase' }>, others: IdSet): Extract<Deed, { did: 'erase' }> {
    let at = 0;
    const rest = partition(this.script.copies().first(ids), others).flatMap(({ run, shared }) => {
      const from = at;
      at += run[2];
      return shared ? [] : [{ ids: sliceIds(ids, from, at), runs: sliceRuns(runs, from, at) }];
    });
    return { did, ids: joinIds(...rest.map((piece) => piece.ids)), runs: joinRuns(rest) };
  }

  /**
   * Bring back the lines that this erased text was in, where nothing was in them any more when somebody took them out,
   * or only what going back to a version had put there.
   */
  private bringEmptied(ids: readonly IdRun[]): void {
    const { script } = this;
    script.forget();
    const copies = script.copies();
    const isEmpty = (gone: readonly IdRun[]) => {
      const text = gone.filter(([client, clock]) => !isStart(script.item([client, clock])!));
      // What was imported has been put there in the same way, but nothing of it is text that was put back.
      return !text.length || (text.every(([client]) => isKind('placed', client)) && notIn(copies.first(text), new IdSet(text)).length > 0);
    };
    const lines = new Set<Segment>();
    eachPiece(script, copies.now(ids), (item, from) => {
      const segment = script.segmentOf([item.id.client, from]);
      const head = segment?.line ? undefined : segment?.group?.head;
      const gone = head && !head.line && goneIn(head);
      if (!gone || !isEmpty(gone)) return;
      // It can also stand behind a line start that was put in and taken out in front of it since.
      if (!this.besideOf(item, from, new Map())) lines.add(head);
    });
    if (!lines.size) return;
    for (const { item } of lines) this.absent.add(item);
    this.show([...lines].map((head) => [head, { on: true }]));
  }

  private takeOneBack(deed: Deed): void {
    const { script } = this;
    if (deed.did === 'mark') this.mark(this.script.stillThere(deed.ids), deed.mark, !deed.on);
    else if (deed.did === 'move') {
      if (this.isLastMove(deed)) this.addMove(deed.lines, deed.now, deed.was);
    }
    else if (deed.did === 'element') {
      const segment = script.segmentOf(deed.start);
      if (segment && segment.item === script.item(deed.start) && segment.map.get('element') === deed.now) this.setElement(segment.id, deed.was);
    }
  }

  /**
   * Undo taking out, joining and bringing back lines, all at once: whether one can stay in its place
   * depends on the others, also on those that `earlier` deeds are about.
   */
  private switchBack(deeds: readonly Deed[], earlier: readonly Deed[]): void {
    const { script } = this;
    // The first state of a line and the last one, when it was changed more than once.
    const states = new Map<Segment, { was: Off | null; now: Off | null; hidden: boolean }>();
    const segmentOf = (deed: Extract<Deed, { did: 'off' }>) => {
      const segment = script.segmentOf(deed.start);
      return segment && segment.item === script.item(deed.start) ? segment : null;
    };
    for (const deed of deeds) {
      const segment = deed.did === 'off' && segmentOf(deed);
      if (deed.did !== 'off' || !segment) continue;
      const known = states.get(segment);
      if (!known) states.set(segment, { was: deed.was, now: deed.now, hidden: deed.hidden });
      else if (this.isStill(known.was, deed.now)) [known.was, known.hidden] = [deed.was, deed.hidden];
    }
    // Going to a version and back again takes out a joined line as the several lines that it is in that version.
    for (const [segment, state] of [...states]) {
      const { now } = state;
      if (!now || !('gone' in now) || segment.line || this.isStill(readOff(segment.map.get('off')), now)) continue;
      const copies = script.copies();
      const text = new IdSet(copies.first(now.gone));
      const joined = now.gone.flatMap(([client, clock]) => (isStart(script.item([client, clock])!) ? (script.segmentOf([client, clock]) ?? []) : []));
      for (const part of [segment, ...joined]) {
        const gone = (!part.line && goneIn(part)) || [];
        if (!gone.length || notIn(copies.first(gone), text).length || (part !== segment && states.has(part))) continue;
        states.set(part, { ...(part === segment ? state : { was: { on: true }, hidden: false }), now: readOff(part.map.get('off')) });
      }
    }
    const mine = [...states].filter(([segment, { now }]) => {
      const off = readOff(segment.map.get('off'));
      if (this.isStill(off, now)) return true;
      // One that was joined to a line, and then taken out with it, is not switched off itself any more (see `looseLines`).
      const loosened = !off && now && 'to' in now && segment.goneWith;
      if (loosened) segment.map.set('off', now);
      return loosened;
    });
    for (const [segment] of mine) if (!segment.line) this.absent.add(segment.item);
    const seen = mine.flatMap(([segment, { was, hidden }]) => (segment.line && !hidden && !(was && 'gone' in was) ? [segment] : []));
    const taken = new Set(mine.flatMap(([segment, { was }]) => (was && 'gone' in was ? [segment] : [])));
    for (const [segment, { was }] of mine) if (was && !isOn({ off: was })) this.switchOff(segment.item, 'gone' in was ? this.goneAgain(segment, was.gone) : was);
    const leaving = new Set<Segment>();
    const { segments } = script.layout();
    for (const deed of earlier) {
      const segment = deed.did === 'off' && segmentOf(deed);
      if (deed.did === 'off' && segment && this.isStill(readOff(segment.map.get('off')), deed.now)) leaving.add(segment);
      if (deed.did === 'move' && this.isLastMove(deed)) for (const [from, until] of deed.lines) for (const moved of segments.slice(this.indexOf(from), this.indexOf(until))) leaving.add(moved);
    }
    this.show(
      mine.flatMap(([segment, { was }]) => (was && !isOn({ off: was }) ? [] : [[segment, was] as const])),
      leaving,
      new Set(mine.map(([segment]) => segment)),
    );
    // Text that could be seen until now must not vanish together with a line that a colleague took out.
    script.forget();
    script.layout();
    for (const segment of seen.sort((a, b) => a.place - b.place)) {
      const { line, group } = segment;
      if (line || !group?.ids.length) continue;
      const { head } = group;
      if (taken.has(head) || (head.goneWith && taken.has(head.goneWith))) continue;
      if (head !== segment || !this.hold(segment)) this.switchOff((goneIn(head) ? segment : head).item, { on: true });
      script.forget();
      script.layout();
    }
  }

  /** A line that is taken out again takes along what has been joined to it since, when all of that is its own text. */
  private goneAgain({ line }: Segment, gone: IdRun[]): Off {
    const copies = this.script.copies();
    const text = new IdSet(copies.first(gone));
    const joined = line?.parts.slice(1).filter(({ item, ids }) => indexOfId(gone, idOf(item)) < 0 && !notIn(copies.first(ids), text).length) ?? [];
    return { gone: [...gone, ...joined.map(({ item: { id } }): IdRun => [id.client, id.clock, 1])] };
  }

  /** Undo typing, Enter and pasting: first the text goes, then the lines. */
  private takeWritingBack(deeds: readonly Deed[]): void {
    const { script } = this;
    const written: IdRun[] = [];
    for (let i = deeds.length - 1; i >= 0; i--) {
      const deed = deeds[i]!;
      if (deed.did === 'write') written.push(...deed.ids);
    }
    const living = script.stillThere(written);
    const lines = new Map<Segment, readonly Segment[]>();
    /** Lines that are not in the script only because somebody has taken out their words with another line. */
    const away = new Set<Segment>();
    eachPiece(script, living, (item, from) => {
      const segment = script.segmentOf([item.id.client, from]);
      if (segment?.line) lines.set(segment.line.parts[0]!, segment.line.parts);
      else if (segment?.group && !segment.group.head.off) away.add(segment.group.head);
    });
    // Without any words such a line would be an empty one that nobody has taken out.
    for (const { item, group } of away) {
      if (notIn(group!.ids, living).length) continue;
      this.absent.add(item);
      this.switchOff(item, takenOut(group!));
    }
    const first = this.deeds?.length ?? 0;
    this.erase(living);
    this.keepShown(lines, first);
    script.forget();
    const { order } = script.layout();
    /** The new line starts that nobody has joined or taken out since. */
    const starts = deeds.flatMap((deed) => {
      const segment = deed.did === 'start' ? script.segmentOf(deed.start) : undefined;
      // A line that is not there stays away: what somebody has taken out must not come back by being joined.
      if (deed.did !== 'start' || !segment || segment.item !== script.item(deed.start) || !isHead(segment)) return [];
      return [{ deed, segment, ids: segment.line!.ids }];
    });
    /** Those that go. */
    const goes = new Set(starts.flatMap(({ segment, ids }) => (ids.length ? [] : [segment])));
    /** What the new line starts that go, and those that somebody has taken out, were put in behind. */
    const behind = new Map<Segment, CharId | null>();
    for (const deed of deeds) {
      const segment = deed.did === 'start' && script.segmentOf(deed.start);
      if (deed.did === 'start' && segment && (!segment.line || goes.has(segment))) behind.set(segment, deed.behind);
    }
    /** The line that a new line start was put in behind, past these. */
    const lineBehind = (id: CharId | null | undefined): Line | null => {
      // Somebody can have moved and joined these lines, so that this leads back to where it has been already.
      for (const passed = new Set<Segment>(); id; ) {
        const line = this.lineOf(id);
        const from = line ? line.parts[0]! : script.segmentOf(script.copies().end(id));
        if (!from || !behind.has(from) || passed.has(from)) return line;
        passed.add(from);
        id = behind.get(from);
      }
      return null;
    };
    const wasSplit = ({ deed, ids }: (typeof starts)[number]) => inBoth(ids, script.stillThere(deed.took)).length > 0;
    /** New lines that stay, because somebody else has written in them. */
    const stays = new Set(starts.flatMap((start) => (goes.has(start.segment) || wasSplit(start) ? [] : [start.segment])));
    for (const start of starts) {
      const { deed, segment } = start;
      // A line that was split goes together again. In one that is empty now there can still be what is left of a
      // line that had been joined before the split.
      if (goes.has(segment) ? segment.line!.parts.length > 1 : wasSplit(start)) {
        let place = segment.place - 1;
        while (place >= 0 && (!order[place]!.line || goes.has(order[place]!.line!.parts[0]!))) place--;
        const above = order[place]?.line;
        // Behind a line that stays, what was there before would get the element of that one.
        if (above && !stays.has(above.parts[0]!) && above === lineBehind(deed.behind)) {
          this.switchOff(segment.item, { to: leftOf(above, lengthOf(above)) });
          continue;
        }
      }
      if (goes.has(segment)) this.switchOff(segment.item, { gone: [] });
    }
  }

  /** Where the line start with this id is in the text; '' is the end. */
  private indexOf(id: string): number {
    return id === '' ? Infinity : (this.script.layout().starts.get(id)?.index ?? NaN);
  }

  /** Nobody else has moved these lines on since. */
  private isLastMove({ at, lines }: Pick<Move, 'at' | 'lines'>): boolean {
    const { script } = this;
    const meets = ([a, b]: Move['lines'][number], [c, d]: Move['lines'][number]) => this.indexOf(a) < this.indexOf(d) && this.indexOf(c) < this.indexOf(b);
    for (const move of script.moves) if (move.at > at && !script.isOwnMove(move) && move.lines.some((a) => lines.some((b) => meets(a, b)))) return false;
    return true;
  }

  /** The empty line that was left where a line has been taken out. It is put in right in front of that. */
  private leftFor({ place }: Segment): Segment | null {
    const { order } = this.script.layout();
    let at = place - 1;
    while (at >= 0 && !order[at]!.line) at--;
    const line = order[at]?.line;
    return line && line.parts[0] === order[at] && !line.ids.length ? order[at]! : null;
  }

  /**
   * Where erased text goes when its line is not there: right behind the nearest thing in front of it that
   * can be seen, or along with text in front of it that goes back at this moment. So a line break that
   * has come and gone in the meantime makes no difference. Null when that takes it past what it was
   * written behind, because that has been taken out with the line.
   */
  private besideOf(item: Y.Item, at: number, going: ReadonlyMap<Y.Item, Stretch>): CharId | Stretch | null {
    const { script } = this;
    /** What it was written behind. When that has been erased, what that was written behind counts, and so on. */
    let origin: Y.ID | null = null;
    for (let left: Y.Item | null = item; left; left = left.left) {
      const { id: { client, clock }, length } = left;
      const own = left === item || (origin?.client === client && origin.clock >= clock && origin.clock < clock + length);
      const stretch = going.get(left);
      const from = stretch?.end ?? clock;
      const to = left === item ? at : clock + length;
      const there = left.content instanceof Y.ContentFormat || from >= to ? null : lastId(script.stillThere([[client, from, to - from]]));
      // Text that was put back beside something can have stood behind this one. It counts where it was at first.
      if (there && (own || !isKind('returned', client)) && script.segmentOf(there)?.line) return there;
      if (there && own) return null;
      if (stretch) return stretch;
      if (own) origin = left.origin;
    }
    return null;
  }

  /**
   * The line that this character is in, or was in when it was erased. When that is not there, because the line
   * start in front of it has come and gone since, it is the line of what the character was written behind.
   */
  private lineOf(id: CharId): Line | null {
    const { script } = this;
    const now = script.copies().end(id);
    const segment = script.segmentOf(now);
    if (!segment || segment.line) return segment?.line ?? null;
    const beside = this.besideOf(script.item(now)!, now[1] + 1, new Map()) as CharId | null;
    return (beside && script.segmentOf(beside)?.line) ?? null;
  }

  /**
   * Put erased text back where it was, unless somebody has done so already. False when the line of some
   * of it is not there. `instead`: then it goes behind the text in front of it, when only a line break
   * has come between them, or into the empty line that was left in its place.
   */
  private putBack(ids: readonly IdRun[], runs: readonly TextRun[], instead = false): boolean {
    const { script } = this;
    const copies = script.copies();
    let all = true;
    const stretches: Stretch[] = [];
    const going = new Map<Y.Item, Stretch>();
    let at = 0;
    // Somebody else can have put it back and erased it again: then it is that again, and goes where that was.
    for (const [client, clock, length] of copies.now(ids)) {
      for (let from = clock; from < clock + length; ) {
        const item = script.item([client, from]);
        const size = item ? Math.min(clock + length, item.id.clock + item.length) - from : 1;
        const away = item?.deleted;
        const segment = away ? script.segmentOf([client, from]) : undefined;
        const there = segment && (segment.line || this.wentWith(segment, [client, from, size]));
        const lost = instead && segment && !there ? segment : null;
        // First what it was written behind: the line start that it stands behind can have been put in and joined since.
        const beside = lost && this.besideOf(item!, from, going);
        const emptied = lost && !beside && isEmptied(lost);
        const into = lost && !beside && !emptied ? this.leftFor(lost) : null;
        // It is in the script again, but in a line that has been taken out since.
        if (item && !away && !instead && !script.segmentOf([client, from])?.line) all = false;
        if (away && !there && !beside && !emptied && !into) all = false;
        else if (away) {
          let stretch = beside && 'was' in beside ? beside : stretches[stretches.length - 1];
          const goes = beside ? stretch === beside && 'next' : stretch?.into === into && (into ? 'next' : goesOn(script, stretch.last, stretch.end, item, from));
          if (!stretch || !goes) stretches.push((stretch = { last: item, end: from, behind: (beside as CharId | null) ?? (into && idOf(into.item)), into, was: [], runs: [] }));
          else if (goes !== 'next') stretch.behind ??= goes;
          pushIds(stretch.was, client, from, size);
          for (const { text, marks } of sliceRuns(runs, at, at + size)) pushRun(stretch.runs, text, marks);
          [stretch.last, stretch.end] = [item, from + size];
          going.set(item, stretch);
        }
        from += size;
        at += size;
      }
    }
    // An empty line that can be seen must not count as taken out because of the words that it gets.
    const lines = stretches.flatMap(({ last, end, behind, was }) => {
      const line = script.segmentOf(behind ?? [last.id.client, end - 1])?.line;
      return line && !line.ids.length && script.wasTakenOut(was) ? [line.start] : [];
    });
    for (const { last, end, behind, was, runs: text } of stretches) this.insertText(endingAt(script, behind ?? [last.id.client, end - 1]), text, was, 'returned');
    for (const start of lines) this.switchOff(script.item(start)!, { on: true });
    this.noteBack();
    return all;
  }

  /** Whether this erased text was still in the line when somebody took that out: then it belongs to it, seen or not. */
  private wentWith({ group }: Segment, piece: IdRun): boolean {
    const gone = group && goneIn(group.head.goneWith ?? group.head);
    const copies = this.script.copies();
    return Boolean(gone && !notIn(copies.first([piece]), copies.first(gone)).length);
  }

  // --- The whole script ---------------------------------------------------------------------------

  /** Make the script read like this, changing as little as possible. */
  rewrite(lines: readonly ScriptLine[]): void {
    const { script } = this;
    const used = new Set<string>();
    this.looseLines();
    const mine = this.besideHidden(lines.filter((l) => l.id && !used.has(l.id) && used.add(l.id)));
    this.rewriteLines(mine);
    script.forget();
    // What people did at the same moment can make a difference that only shows afterwards.
    const now = script.lines;
    const same = now.length === mine.length && now.every(({ id, element, runs }, i) => id === mine[i]!.id && element === mine[i]!.element && sameRuns(runs, mine[i]!.runs));
    if (!same) this.rewriteLines(mine.map(({ id, element, runs }) => ({ id, element, runs })));
  }

  /**
   * A line that was taken out can have words that none of these lines have. Nobody sees them now, so nobody
   * would know that they went, and whoever took the line out can be about to paste it. So it stays as it
   * is, and what is wanted in its place becomes another line: one that reads like that and would have to
   * go, or a new one.
   */
  private besideHidden(wanted: readonly ScriptLine[]): readonly ScriptLine[] {
    const { script } = this;
    const { segments, starts, lines } = script.layout();
    const copies = script.copies();
    const isNumbered = ({ runs, ids }: ScriptLine) => Boolean(ids && countIds(ids) === runsText(runs).length);
    // Of a line without numbers, all that can be told is whether it reads the same.
    const same = ({ id, runs }: ScriptLine) => [starts.get(id)?.group, starts.get(id)].find((there) => there && runsText('parts' in there ? joinRuns(there.parts) : there.runs) === runsText(runs));
    const kept = new IdSet(copies.first(joinIds(...wanted.map((line) => (isNumbered(line) ? line.ids! : (same(line)?.ids ?? []))))));
    const leave = new Set<Segment>();
    for (const segment of segments) {
      const { group } = segment;
      if (group?.head !== segment || group.shown || !notIn(copies.first(group.ids), kept).length) continue;
      // The line that it went with would bring it back.
      for (let head: Segment | undefined = segment; head && !leave.has(head); head = head.goneWith?.group?.head) leave.add(head);
    }
    if (!leave.size) return wanted;
    const reads = ({ element, runs }: Pick<ScriptLine, 'element' | 'runs'>) => JSON.stringify([element, runs]);
    const stays = new Set(wanted.map(({ id }) => id));
    const free = new Map<string, string[]>();
    for (const line of lines) {
      if (stays.has(line.id)) continue;
      const like = free.get(reads(line));
      if (like) like.push(line.id);
      else free.set(reads(line), [line.id]);
    }
    return wanted.map((line) => {
      const head = starts.get(line.id)?.group?.head;
      if (!head || !leave.has(head)) return line;
      const { element, runs } = line;
      const id = free.get(reads(line))?.shift();
      return id ? { id, element, runs } : { ...line, id: newLineId() };
    });
  }

  private rewriteLines(mine: readonly ScriptLine[]): void {
    const { script } = this;
    this.looseLines();
    let layout = script.layout();
    // Lines that were taken out come back with what is stored of them, and joined lines come apart again.
    const back = mine.flatMap(({ id }) => layout.starts.get(id) ?? []).filter((segment) => !isHead(segment));
    if (back.length) {
      this.show(back.map((segment) => [segment, { on: true, version: true }]));
      script.forget();
      layout = script.layout();
    }
    const rows = new Map(layout.lines.map((line, row) => [line.id, row]));
    const stays = new Set(mine.map((l) => l.id));
    const after = mine.map((want): EditedLine => {
      const { id, element, runs } = want;
      const row = rows.get(id);
      const line = row === undefined ? undefined : layout.lines[row];
      // Lines right below it that have to go can have been part of it, before somebody pressed Enter.
      let end = row ?? -1;
      if (row !== undefined) while (end + 1 < layout.lines.length && !stays.has(layout.lines[end + 1]!.id)) end++;
      return { id, element, pieces: this.piecesByNumber(want, layout.lines.slice(row ?? 0, end + 1)) ?? (line ? piecesOf(line, runs) : [{ runs }]) };
    });
    this.apply({ above: null, before: layout.lines.map((l) => l.id), after });
  }

  /**
   * What of the text of these lines can stay when they have to become the line `want`, told by the
   * numbers that its characters had. Null when it has no numbers, or none that can be used.
   */
  private piecesByNumber({ runs, ids }: ScriptLine, lines: readonly Line[]): Piece[] | null {
    if (!ids || countIds(ids) !== runsText(runs).length) return null;
    if (!ids.length) return [];
    if (lines[0] && sameIds(lines[0].ids, ids) && runsText(lines[0].runs) === runsText(runs)) return [{ ids, runs }];
    const { script } = this;
    const copies = script.copies();
    const pieces: { kind: string; ids: IdRun[]; from: number; to: number }[] = [];
    let at = 0;
    let row = 0;
    let offset = -1;
    for (const [client, clock, length] of ids) {
      for (let i = 0; i < length; i++, at++) {
        const id: CharId = [client, clock + i];
        const now = script.living(id);
        const segment = now && script.segmentOf(now);
        const next = segment?.line ? lines.indexOf(segment.line) : -1;
        let kind = 'new';
        let last = id;
        if (next >= 0) {
          const here = segment!.offset + indexOfId(segment!.ids, now!);
          // They have changed places since, because lines were moved and joined.
          if (next < row || (next === row && here <= offset)) return null;
          [kind, last, row, offset] = ['here', now!, next, here];
        } else if (!now) [kind, last] = ['erased', copies.end(id)];
        const piece = pieces[pieces.length - 1];
        if (piece?.kind === kind) piece.to = at + 1;
        else pieces.push({ kind, ids: [], from: at, to: at + 1 });
        pushIds(pieces[pieces.length - 1]!.ids, last[0], last[1], 1);
      }
    }
    return pieces.map(({ kind, ids: numbers, from, to }) => {
      const part = sliceRuns(runs, from, to);
      return kind === 'here' ? { ids: numbers, runs: part } : kind === 'erased' ? { runs: part, was: numbers } : { runs: part };
    });
  }
}

/** What is noted at a line that is taken out: its text, and the line starts that were joined to it. */
const takenOut = ({ ids, parts }: { readonly ids: readonly IdRun[]; readonly parts: readonly Segment[] }): Off => ({
  gone: [...ids, ...parts.slice(1).map(({ item: { id } }): IdRun => [id.client, id.clock, 1])],
});

/** Joined to a line that is not above it any more, and not shown only because there is no text in it. */
const isEmptied = (segment: Segment): boolean => Boolean(joinsTo(segment)) && !segment.ids.length && segment.group?.head === segment;

/**
 * Text that Undo puts back in one piece: right behind the last character of its original, or behind the
 * character or line start `behind`. `last` and `end`: how far it goes in the original.
 */
interface Stretch {
  last: Y.Item;
  end: number;
  behind: CharId | null;
  /** The empty line that it goes into. */
  into: Segment | null;
  was: IdRun[];
  runs: TextRun[];
}

/** Segments that have lost all their text, by the character or line start that they come right behind or in front of. */
interface Emptied {
  behind: ReadonlyMap<string, readonly Segment[]>;
  inFront: ReadonlyMap<string, readonly Segment[]>;
}

/**
 * Which segments of these lines an edit leaves without text. They go along with what stands in front
 * of them, or at the beginning of a line that is no more with what stands behind them, because
 * somebody could be typing there at this moment.
 */
function emptiedParts(lines: readonly Line[], stays: ReadonlySet<string>, kept: IdSet): Emptied {
  const behind = new Map<string, Segment[]>();
  const inFront = new Map<string, Segment[]>();
  for (const { id, start, parts } of lines) {
    let last = stays.has(id) ? start : null;
    let first: Segment[] = [];
    parts.forEach((part, i) => {
      const [here] = inBoth(part.ids, kept);
      if (here) {
        if (first.length) inFront.set(String([here[0], here[1]]), first);
        first = [];
        last = lastId(inBoth(part.ids, kept))!;
      } else if (!last) first.push(part);
      else if (i) behind.set(String(last), [...(behind.get(String(last)) ?? []), part]);
    });
  }
  return { behind, inFront };
}

/** What of a line's text can stay when it has to read like `runs`. */
export function piecesOf(line: Line, runs: readonly TextRun[]): Piece[] {
  const had = runsText(line.runs);
  const change = diffText(had, runsText(runs));
  if (!change) return line.ids.length ? [{ ids: line.ids, runs }] : [];
  const { start, removed, inserted } = change;
  const end = start + inserted.length;
  const pieces: Piece[] = [
    { ids: sliceIds(line.ids, 0, start), runs: sliceRuns(runs, 0, start) },
    { runs: sliceRuns(runs, start, end) },
    { ids: sliceIds(line.ids, start + removed), runs: sliceRuns(runs, end) },
  ];
  return pieces.filter((p) => (p.ids ? p.ids.length : p.runs.length));
}

/**
 * Whether a piece of erased text goes on in another one, so that both can go back together. Otherwise
 * each goes back right behind its own original: what stands in between can come back later as well, and
 * somebody can be writing there at this moment.
 * Somebody can have typed something else in place of this text. That stands behind the first letter of
 * it, and must not get between the letters that come back: then this tells what they go in behind.
 */
function goesOn(script: ScriptDoc, a: Y.Item, end: number, b: Y.Item, from: number): 'next' | CharId | null {
  const { client } = a.id;
  const next = client === b.id.client && end === from;
  if (next && (a === b || a.right === b)) return 'next';
  // Written right behind it, but under another number: only the first letter of a word that somebody types over another one is `instead`.
  const wrote = b.origin?.client === client && b.origin.clock === end - 1 && from === b.id.clock;
  if (a === b || (!next && !wrote)) return null;
  const isShown = (item: Y.Item) => !item.deleted && (!isStart(item) || Boolean(script.segmentOf(idOf(item))?.line));
  const endOf = ({ id, length }: Y.Item): CharId => [id.client, id.clock + length - 1];
  /** What was typed in place of the text, and what was written on behind that. */
  const instead = new Set<Y.Item>();
  let behind: CharId = [client, end - 1];
  let shown = false;
  /** Something else that was erased, before or since. */
  let other = false;
  /** Somebody has pressed Enter in front of what was typed instead. */
  let below = false;
  for (let at = a.right; at !== b; at = at.right) {
    if (!at) return null;
    if (at.content instanceof Y.ContentFormat) continue;
    const { origin } = at;
    const first = origin?.client === client && origin.clock === end - 1;
    if (first ? isKind('instead', at.id.client) : origin && instead.has(script.item([origin.client, origin.clock])!)) {
      if (below && !instead.size) behind = endOf(at.deleted ? at : at.left!);
      instead.add(at);
      if (isShown(at)) shown = true;
    } else if (!isShown(at)) other = true;
    else if (instead.size || (!isStart(at) && !below)) return null;
    else below = true;
  }
  return shown || (instead.size && !other) ? behind : null;
}
