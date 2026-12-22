// The only place that changes a script. Use it inside `doc.transact`.
//
// What somebody did can be collected as "deeds". They hold permanent numbers instead of positions,
// so `takeBack` can undo them wherever things are by then, and whatever others did around them.
import * as Y from 'yjs';
import type { ElementType } from '../format/elements';
import { IdSet, countIds, inBoth, indexOfId, joinIds, lastId, notIn, pushIds, sameIds, sliceIds } from './ids';
import { goneIn, isHead, isHeld, isOn, joinsTo, mapOf, readOff, type Line, type Segment } from './layout';
import { MARKS, pushRun, runsText, sameRuns, sliceRuns, type CharId, type IdRun, type MarkName, type Move, type Off, type ScriptDoc, type ScriptLine, type TextRun, type Writing } from './model';
import { idOf, leftOf } from './place';
import { eachPiece, endingAt, eraseText, indexOf, insertBehind, marksBehind, pastErased } from './raw';
import { diffText, differingMarks } from './text';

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
  /** The line starts that are being brought back into the script. */
  private readonly absent = new Set<Y.Item>();

  constructor(
    private readonly script: ScriptDoc,
    private readonly deeds: Deed[] | null = null,
    private readonly kind: Writing = 'typed',
  ) {}

  // --- One stroke at a time -------------------------------------------------------------------

  private marksBehind(item: Y.Item): readonly MarkName[] {
    return this.ends?.item === item ? this.ends.marks : marksBehind(item);
  }

  /** Write text right behind this piece of the shared text. `was`: the erased characters that it is again. */
  private insertText(left: Y.Item, runs: readonly TextRun[], was?: readonly IdRun[]): Y.Item {
    const { script } = this;
    const ids: IdRun[] = [];
    const last = script.as(this.kind, () => {
      let at = left;
      let marks = this.marksBehind(left);
      for (const run of runs) {
        if (!run.text) continue;
        at = insertBehind(script, at, new Y.ContentString(run.text));
        pushIds(ids, at.id.client, at.id.clock, at.length);
        for (const mark of MARKS) {
          const on = run.marks?.includes(mark) ?? false;
          if (on !== marks.includes(mark)) script.text.format(indexOf(at), at.length, { [mark]: on || null });
        }
        marks = run.marks ?? [];
      }
      this.ends = { item: at, marks };
      return at;
    });
    if (ids.length) this.deeds?.push({ did: 'write', ids });
    if (was) script.copied.push([{ was: was.map((run) => [...run]), now: ids.map((run) => [...run]) }]);
    return last;
  }

  /**
   * Where to write text that comes right behind `left`. If it replaces text that this edit has erased
   * there, it goes behind the first of those characters, so that a comment on them stays on the new words.
   */
  private inside(left: Y.Item, erased: IdSet): Y.Item {
    for (let item = left.right; item && (item.deleted || item.content instanceof Y.ContentFormat); item = item.right) {
      if (item.deleted && erased.has([item.id.client, item.id.clock])) return endingAt(this.script, idOf(item));
    }
    return left;
  }

  private insertStart(left: Y.Item | null, { id, element, pieces }: EditedLine): Y.Item {
    const { script } = this;
    const map = new Y.Map<unknown>([['id', id], ['element', element]]);
    const behind = pastErased(script, left);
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
    eachPiece(script, ids, (item, from, to) => {
      if (item.deleted) return;
      script.as('start', () => script.text.format(indexOf(item) + from - item.id.clock, to - from, { [mark]: on || null }));
      pushIds(done, item.id.client, from, to - from);
    });
    if (done.length) this.deeds?.push({ did: 'mark', ids: done, mark, on });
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
   * another line since. `leaving`: segments that are about to leave their line anyway.
   */
  private show(lines: readonly (readonly [Segment, Off | null])[], leaving: ReadonlySet<Segment> = new Set()): void {
    const { script } = this;
    script.forget();
    const { order } = script.layout();
    const coming = new Set(lines.map(([segment]) => segment));
    // What was taken out together with one of them comes along.
    for (const segment of order) if (segment.goneWith && coming.has(segment.goneWith)) coming.add(segment);
    const behind = new Map<Segment, Segment[]>();
    for (const segment of [...coming].sort((a, b) => a.place - b.place)) {
      if (segment.line) continue;
      let next = segment.place + 1;
      while (next < order.length && !order[next]!.line) next++;
      const around = order[next];
      const stays = (part: Segment | undefined) => part && !coming.has(part) && !leaving.has(part);
      if (!around || isHead(around) || !stays(around)) continue;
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
      const took = goneIn(head);
      if (!took || (off && !isOn({ off }))) continue;
      const apart = order.filter((segment) => segment.goneWith === head && indexOfId(took, idOf(segment.item)) >= 0);
      if (!apart.length) continue;
      const parts = [...head.group!.parts, ...apart].sort((a, b) => a.place - b.place);
      for (const segment of apart) {
        if (told.has(segment)) continue;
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

  /**
   * Lines that were taken out or joined, but are shown all the same because of what somebody else
   * did, become plain lines (see tidy.ts). One that was joined and then taken out, and does not stand
   * below that line any more, stops being joined. This has to come before lines are taken out or
   * moved, because that could otherwise make an old "joined to the line above" count again. It is
   * only a deed of its own when it is the edit itself that brought them there.
   */
  private plainLines(asDeed: boolean): void {
    const { script } = this;
    const { segments } = script.layout();
    const shown = segments.filter((segment) => segment.anyway);
    const hidden = segments.filter((segment) => !segment.line && segment.ids.length && segment.group?.head === segment && joinsTo(segment));
    const settle = ({ item, map }: Segment, off: Off | null) => {
      if (asDeed) this.switchOff(item, off);
      else if (off) map.set('off', off);
      else map.delete('off');
    };
    for (const segment of shown) settle(segment, { on: true });
    for (const segment of hidden) settle(segment, null);
    if (shown.length || hidden.length) script.forget();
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
    if (!sameLines) this.plainLines(false);
    const layout = script.layout();
    const stays = new Set(after.map((l) => l.id));
    const kept = new IdSet(after.flatMap((l) => (l.pieces ? l.pieces.flatMap((p) => p.ids ?? []) : (layout.byId.get(l.id)?.ids ?? []))));
    const old = before.flatMap((id) => layout.byId.get(id) ?? []);
    const joined = new Map(old.flatMap((line) => (stays.has(line.id) ? [] : line.parts.map((part) => [part, line.parts[0]!] as const))));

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
          heads.push([head, { gone: [...line.ids, ...line.parts.slice(1).map(({ item: { id } }): IdRun => [id.client, id.clock, 1])] }]);
          continue;
        }
      } else if (head.off && !isOn(head)) heads.push([head, { on: true }]);
      erased.push(...goes);
    }
    // In this order, because Undo goes the other way: text is only put back in a line that is there.
    for (const [head, off] of heads) this.switchOff(head.item, off);
    this.erase(erased);
    const gone = new IdSet(erased);
    // Others are only put in order around a line when it is there.
    if (erased.length && !sameLines) this.keepShown(new Map(old.flatMap((line) => (stays.has(line.id) ? [[line.parts[0]!, line.parts] as const] : []))), first);

    // What comes: every new thing right behind the one on its left.
    const aboveLine = above === null ? undefined : layout.byId.get(above);
    let behind: CharId | Y.Item | null = aboveLine ? leftOf(aboveLine, lengthOf(aboveLine)) : null;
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
      for (const piece of line.pieces) {
        if (piece.ids) behind = lastId(piece.ids) ?? behind;
        else if (piece.runs.length) behind = this.insertText(this.inside(left()!, gone), piece.runs, piece.was);
      }
    }

    this.show(back);
    if (rejoin || back.length) script.forget();
    const were = new Map(old.map((line) => [line.id, line.parts]));
    const parts = new Map(
      after.flatMap((line) => {
        const head = script.layout().starts.get(line.id);
        return head ? [[head, rejoin || back.length ? this.joinUp(line, joined) : (were.get(line.id) ?? [])] as const] : [];
      }),
    );
    if (back.length || !this.inOrder(above, after)) this.arrange(above, after.map((l) => l.id));
    for (const line of after) if (layout.starts.has(line.id)) this.setElement(line.id, line.element);
    if (rejoin || back.length || erased.length) this.keepShown(parts, first);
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
          if (part.line === head.line || !part.ids.length || !this.hold(part)) continue;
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

  /** Let a joined segment count in its line, although its text was taken out as part of another one. */
  private hold(segment: Segment): boolean {
    const to = joinsTo(segment);
    if (!to || isHeld(segment)) return false;
    this.switchOff(segment.item, { to, held: true });
    return true;
  }

  private markLike(ids: readonly IdRun[], want: readonly TextRun[]): void {
    const { script } = this;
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
        for (const mark of MARKS) {
          for (const [a, b, on] of differingMarks(have, wanted, mark)) this.mark([[client, clock + from + a, b - a]], mark, on);
        }
        from += here;
      }
      at += length;
    }
  }

  /**
   * Make all text that an edited line kept part of that line, whichever line starts it stands behind.
   * `joined`: the first segment of the line that a segment was in, when that line is no more. It goes
   * along even without text, because somebody could be typing there or have joined something to it.
   * Returns the segments that the line is made of.
   */
  private joinUp({ id, pieces }: EditedLine, joined: ReadonlyMap<Segment, Segment>): ReadonlySet<Segment> {
    const { script } = this;
    const head = script.layout().starts.get(id)!;
    const here = new Set([head]);
    if (!pieces) return here;
    let left = idOf(head.item);
    const attach = (segment: Segment) => {
      if (here.has(segment)) return;
      const off = readOff(segment.map.get('off'));
      const to = joinsTo({ off });
      const target = to && script.segmentOf(to);
      if (!target || !here.has(target)) this.switchOff(segment.item, isHeld({ off }) ? { to: left, held: true } : { to: left });
      here.add(segment);
    };
    for (const { ids } of pieces) {
      for (const [client, clock, length] of ids ?? []) {
        for (let from = clock; from < clock + length; ) {
          const next = script.segmentOf([client, from])!;
          const first = joined.get(next);
          if (first) attach(first);
          attach(next);
          from += countIds(inBoth([[client, from, clock + length - from]], next.ids)) || 1;
          left = [client, from - 1];
        }
      }
    }
    return here;
  }

  // --- The order of the lines -------------------------------------------------------------------

  private inOrder(above: string | null, after: readonly EditedLine[]): boolean {
    const { byId } = this.script.layout();
    let place = above === null ? -1 : (byId.get(above)?.parts[0]!.place ?? -1);
    for (const { id } of after) {
      const next = byId.get(id)?.parts[0]!.place;
      if (next === undefined) continue;
      if (next < place) return false;
      place = next;
    }
    return true;
  }

  /** Bring lines into this order, right behind the line `above`. */
  private arrange(above: string | null, ids: readonly string[]): void {
    const { script } = this;
    script.forget();
    this.plainLines(true);
    const { byId } = script.layout();
    const known = ids.filter((id) => byId.has(id));
    const top = above === null ? -1 : byId.get(above)!.parts[0]!.place;
    const movable = known.filter((id) => byId.get(id)!.parts[0]!.place > top);
    const stay = new Set(longestRising(movable.map((id) => byId.get(id)!.parts[0]!.place)).map((i) => movable[i]!));
    let behind = above;
    let going: string[] = [];
    const go = () => {
      if (going.length) this.moveLines(going, behind);
      going = [];
    };
    for (const id of known) {
      if (!stay.has(id)) going.push(id);
      else {
        go();
        behind = id;
      }
    }
    go();
  }

  /** Move lines to stand behind another line, in the order given; null = at the top. */
  move(ids: readonly string[], behind: string | null): void {
    this.plainLines(false);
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
    this.plainLines(false);
    for (let i = deeds.length - 1; i >= 0; ) {
      const { did } = deeds[i]!;
      // Deeds of the same kind go together, so that the script only has to be looked at once for all of them.
      const kinds: readonly Deed['did'][] = did === 'write' || did === 'start' ? ['write', 'start'] : [did];
      const together: Deed[] = [];
      while (i >= 0 && kinds.includes(deeds[i]!.did)) together.push(deeds[i--]!);
      script.forget();
      if (did === 'write' || did === 'start') this.takeWritingBack(together);
      else if (did === 'off') this.switchBack(together, deeds.slice(0, i + 1));
      else for (const deed of together) this.takeOneBack(deed);
    }
  }

  private takeOneBack(deed: Deed): void {
    const { script } = this;
    if (deed.did === 'erase') this.putBack(deed.ids, deed.runs);
    else if (deed.did === 'mark') this.mark(this.living(deed.ids), deed.mark, !deed.on);
    else if (deed.did === 'move') this.moveBack(deed);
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
      else if (sameOff(known.was, deed.now)) [known.was, known.hidden] = [deed.was, deed.hidden];
    }
    const mine = [...states].filter(([segment, { now }]) => sameOff(readOff(segment.map.get('off')), now));
    for (const [segment] of mine) if (!segment.line) this.absent.add(segment.item);
    const seen = mine.flatMap(([segment, { was, hidden }]) => (segment.line && !hidden && !(was && 'gone' in was) ? [segment] : []));
    const taken = new Set(mine.flatMap(([segment, { was }]) => (was && 'gone' in was ? [segment] : [])));
    for (const [segment, { was }] of mine) if (was && !isOn({ off: was })) this.switchOff(segment.item, was);
    const leaving = new Set<Segment>();
    for (const deed of earlier) {
      const segment = deed.did === 'off' && segmentOf(deed);
      if (deed.did === 'off' && segment && sameOff(readOff(segment.map.get('off')), deed.now)) leaving.add(segment);
    }
    this.show(
      mine.flatMap(([segment, { was }]) => (was && !isOn({ off: was }) ? [] : [[segment, was] as const])),
      leaving,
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

  /** Undo typing, Enter and pasting: first the text goes, then the lines. */
  private takeWritingBack(deeds: readonly Deed[]): void {
    const { script } = this;
    const written: IdRun[] = [];
    for (let i = deeds.length - 1; i >= 0; i--) {
      const deed = deeds[i]!;
      if (deed.did === 'write') written.push(...deed.ids);
    }
    const living = this.living(written);
    const lines = new Map<Segment, readonly Segment[]>();
    eachPiece(script, living, (item, from) => {
      const parts = script.segmentOf([item.id.client, from])?.line?.parts;
      if (parts) lines.set(parts[0]!, parts);
    });
    const first = this.deeds?.length ?? 0;
    this.erase(living);
    this.keepShown(lines, first);
    script.forget();
    const { order } = script.layout();
    /** The new line starts that nobody has joined or taken out since. */
    const starts = deeds.flatMap((deed) => {
      const segment = deed.did === 'start' ? script.segmentOf(deed.start) : undefined;
      if (deed.did !== 'start' || !segment || segment.item !== script.item(deed.start)) return [];
      return isHead(segment) || (!segment.line && !segment.off) ? [{ deed, segment, ids: segment.line?.ids ?? segment.ids }] : [];
    });
    /** Those that go, and what each of them was put in behind. */
    const goes = new Map(starts.flatMap(({ deed, segment, ids }) => (ids.length ? [] : [[segment, deed.behind] as const])));
    for (const { deed, segment, ids } of starts) {
      if (goes.has(segment)) {
        this.switchOff(segment.item, { gone: [] });
        continue;
      }
      // A line that was split goes together again. A new line that somebody else has written in stays.
      if (!inBoth(ids, this.living(deed.took)).length) continue;
      let place = segment.place - 1;
      while (place >= 0 && (!order[place]!.line || goes.has(order[place]!.line!.parts[0]!))) place--;
      const above = order[place]?.line;
      let behind: CharId | null | undefined = deed.behind;
      let next: Line | null | undefined;
      while (behind && (next = script.segmentOf(behind)?.line) && goes.has(next.parts[0]!)) behind = goes.get(next.parts[0]!);
      if (above && behind && next === above) this.switchOff(segment.item, { to: leftOf(above, lengthOf(above)) });
    }
  }

  private moveBack({ at, lines, was, now }: Extract<Deed, { did: 'move' }>): void {
    const { script } = this;
    const { starts } = script.layout();
    const place = (id: string) => (id === '' ? Infinity : (starts.get(id)?.index ?? NaN));
    const meets = ([a, b]: [string, string], [c, d]: [string, string]) => place(a) < place(d) && place(c) < place(b);
    // Somebody has moved them on since: leave them there.
    for (const move of script.moves) if (move.at > at && move.lines.some((a) => lines.some((b) => meets(a, b)))) return;
    this.addMove(lines, now, was);
  }

  /** The numbers under which these characters are in the script now. */
  private living(ids: readonly IdRun[]): IdRun[] {
    const { script } = this;
    const copies = script.copies();
    const out: IdRun[] = [];
    eachPiece(script, ids, (item, from, to) => {
      const { client } = item.id;
      if (!copies.has(client, from, to)) {
        if (!item.deleted) pushIds(out, client, from, to - from);
        return;
      }
      for (let at = from; at < to; at++) {
        const now = script.living([client, at]);
        if (now) pushIds(out, now[0], now[1], 1);
      }
    });
    return out;
  }

  /** Put erased text back where it was, unless somebody has done so already or has taken out its line. */
  private putBack(ids: readonly IdRun[], runs: readonly TextRun[]): void {
    const { script } = this;
    const copies = script.copies();
    interface Stretch {
      last: Y.Item;
      end: number;
      was: IdRun[];
      runs: TextRun[];
    }
    const stretches: Stretch[] = [];
    let offset = 0;
    for (const [client, clock, length] of ids) {
      const missing = notIn([[client, clock, length]], this.returned(client, clock, clock + length));
      eachPiece(script, missing, (item, from, to) => {
        if (!script.segmentOf([client, from])?.line) return;
        const at = offset + from - clock;
        let stretch = stretches[stretches.length - 1];
        if (!stretch || !nothingBetween(stretch.last, stretch.end, item, from)) stretches.push((stretch = { last: item, end: to, was: [], runs: [] }));
        // Somebody else can have put it back and erased it again: then it is that again.
        if (copies.has(client, from, to)) for (let i = from; i < to; i++) pushIds(stretch.was, ...copies.end([client, i]), 1);
        else pushIds(stretch.was, client, from, to - from);
        for (const { text, marks } of sliceRuns(runs, at, at + to - from)) pushRun(stretch.runs, text, marks);
        stretch.last = item;
        stretch.end = to;
      });
      offset += length;
    }
    for (const { last, end, was, runs: text } of stretches) new Pen(script, this.deeds, 'placed').insertText(endingAt(script, [last.id.client, end - 1]), text, was);
  }

  /** Those of a client's characters that are in the script now, under their own number or a new one. */
  private returned(client: number, clock: number, end: number): IdRun[] {
    const { script } = this;
    const copies = script.copies();
    const out: IdRun[] = [];
    eachPiece(script, [[client, clock, end - clock]], (item, from, to) => {
      if (copies.has(client, from, to)) {
        for (let at = from; at < to; at++) if (script.living([client, at])) pushIds(out, client, at, 1);
      } else if (!item.deleted) pushIds(out, client, from, to - from);
    });
    return out;
  }

  // --- The whole script ---------------------------------------------------------------------------

  /** Make the script read like this, changing as little as possible. */
  rewrite(lines: readonly ScriptLine[]): void {
    const { script } = this;
    const used = new Set<string>();
    const mine = lines.filter((l) => l.id && !used.has(l.id) && used.add(l.id));
    this.rewriteLines(mine);
    script.forget();
    // What people did at the same moment can make a difference that only shows afterwards.
    const now = script.lines;
    const same = now.length === mine.length && now.every(({ id, element, runs }, i) => id === mine[i]!.id && element === mine[i]!.element && sameRuns(runs, mine[i]!.runs));
    if (!same) this.rewriteLines(mine.map(({ id, element, runs }) => ({ id, element, runs })));
  }

  private rewriteLines(mine: readonly ScriptLine[]): void {
    const { script } = this;
    this.plainLines(false);
    let layout = script.layout();
    // Lines that were taken out come back with what is stored of them, and joined lines come apart again.
    const back = mine.flatMap(({ id }) => layout.starts.get(id) ?? []).filter((segment) => !isHead(segment));
    if (back.length) {
      this.show(back.map((segment) => [segment, { on: true }]));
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
        } else if (!now) {
          kind = 'erased';
          last = copies.end(id);
        }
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

/** Whether there is nothing left between two erased characters, so that they can go back in one piece. */
function nothingBetween(a: Y.Item, end: number, b: Y.Item, from: number): boolean {
  if (a === b) return end === from;
  if (end !== a.id.clock + a.length || from !== b.id.clock) return false;
  let next = a.right;
  while (next && next !== b && (next.deleted || !next.countable)) next = next.right;
  return next === b;
}
