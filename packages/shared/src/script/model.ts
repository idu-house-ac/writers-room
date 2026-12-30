// How a script is stored in the shared Yjs document.
//
// The whole script is one long shared text. A mark in that text says "a line starts here" and
// carries the line's permanent id and its element (scene heading, action, ...). Enter puts such a
// line start in, Backspace switches one off. No character ever moves or is copied, so whatever
// somebody else types at the same moment stays right behind the letter it was typed behind.
//
// Dragging a scene leaves the text alone as well. It is written down as a move ("these lines now
// stand behind that line"), and everybody replays the moves in the same order.
//
// The title page is a map beside the text, with one entry for each field: whoever writes in a field last, wins.
//
// What the script reads like is worked out from those stored facts by layout.ts, in the same way
// everywhere. Nobody has to repair anything after two people did something at the same moment, so
// two programs can never keep correcting each other.
import * as Y from 'yjs';
import { ELEMENT_TYPES, type ElementType } from '../format/elements';
import { TITLE_PAGE_FIELDS, titlePageOf, titlePageText, type TitlePage } from '../format/titlePage';
import { Copies } from './copies';
import { pushIds } from './ids';
import { LayoutKeeper, isStart, type Layout, type Line, type Segment } from './layout';
import { eachPiece } from './raw';

/** The way scripts are stored. 1 was one Yjs element per line. */
export const SCRIPT_FORMAT = 2;

export const MARKS = ['bold', 'italic', 'underline'] as const;
export type MarkName = (typeof MARKS)[number];

export interface TextRun {
  text: string;
  marks?: MarkName[];
}

/** One line of a script. */
export interface ScriptLine {
  id: string;
  element: ElementType;
  runs: readonly TextRun[];
  /** The permanent numbers of its characters. Versions in the history have them, so that going back can be exact. */
  ids?: readonly IdRun[];
}

/** The permanent number Yjs gives every character and every line start. */
export type CharId = readonly [client: number, clock: number];

/** Neighbouring characters: `length` of them, numbered upwards from `clock`. */
export type IdRun = [client: number, clock: number, length: number];

/**
 * Why a line start is switched off.
 * `to`: its text was joined to the line above, right behind this character (or line start). It only
 * counts as long as that is still in the line above. When its text had been taken out before as part
 * of a line in between, `held` says that this joining came later and counts all the same.
 * `gone`: the line was taken out while it held these characters, and the starts of the lines that had
 * been joined to it. The text stays stored, so the line can come back; it does so by itself when there
 * is text in it that whoever took it out had not seen.
 * `on`: it is not switched off, whatever happened around it. `version` says that it came back because
 * somebody went back to a version that has it.
 */
export type Off = { to: CharId; held?: true } | { gone: IdRun[] } | { on: true; version?: true };

/**
 * Lines that were moved together. Places are given by line starts, in the order of the text:
 * [from, until) is everything from one line start up to another, '' being the end of the text.
 * Lines that somebody adds there are part of it.
 */
export interface Move {
  /** When. Moves are replayed in this order. */
  at: number;
  lines: [from: string, until: string][];
  /** They now stand behind the line that is in front of this line start in the text. */
  after: string;
}

/** Erased text that was put back got new numbers: the characters `was` became `now`. */
export interface Copy {
  was: IdRun[];
  now: IdRun[];
}

/**
 * When two people write something behind the same letter at the same moment, Yjs puts the one with
 * the lower client number first. So the kind of writing decides which number it is written under.
 * Text that Undo puts back right behind its own original comes first: whatever somebody else wrote
 * behind that letter goes behind it again. Then typed text, then what was typed instead of other
 * text (it stands behind the first letter of that), then text a program puts in (going back to a
 * version), then line starts. That way a word stays in one piece while somebody is typing it, and on
 * the line it was typed on.
 */
const RANGES = {
  returned: [1, 2 ** 30],
  typed: [2 ** 30, 2 ** 29],
  instead: [2 ** 30 + 2 ** 29, 2 ** 29],
  placed: [2 ** 31, 2 ** 30],
  start: [2 ** 31 + 2 ** 30, 2 ** 30],
} as const;
export type Writing = keyof typeof RANGES;

/** Whether something was written as this kind of writing. */
export function isKind(kind: Writing, client: number): boolean {
  const [from, size] = RANGES[kind];
  return client >= from && client < from + size;
}

function newClientId(kind: Writing): number {
  const [from, size] = RANGES[kind];
  return from + Math.floor(Math.random() * (size - 1));
}

export function isElement(value: unknown): value is ElementType {
  return (ELEMENT_TYPES as readonly unknown[]).includes(value);
}

/** A new id for a line. */
export function newLineId(): string {
  let id = '';
  for (let i = 0; i < 12; i++) id += 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]!;
  return id;
}

export function runsText(runs: readonly TextRun[]): string {
  let text = '';
  for (const run of runs) text += run.text;
  return text;
}

export function sameMarks(a: readonly MarkName[] = [], b: readonly MarkName[] = []): boolean {
  return a.length === b.length && a.every((mark) => b.includes(mark));
}

/** Add text to a list of runs, joining it to the last one when it looks the same. */
export function pushRun(runs: TextRun[], text: string, marks: readonly MarkName[] = []): void {
  if (!text) return;
  const last = runs[runs.length - 1];
  if (last && sameMarks(last.marks, marks)) last.text += text;
  else runs.push(marks.length ? { text, marks: MARKS.filter((mark) => marks.includes(mark)) } : { text });
}

/** The text of several pieces behind each other. */
export function joinRuns(pieces: readonly { runs: readonly TextRun[] }[]): TextRun[] {
  const out: TextRun[] = [];
  for (const { runs } of pieces) for (const { text, marks } of runs) pushRun(out, text, marks);
  return out;
}

export function sameRuns(a: readonly TextRun[], b: readonly TextRun[]): boolean {
  return a === b || (a.length === b.length && a.every((run, i) => run.text === b[i]!.text && sameMarks(run.marks, b[i]!.marks)));
}

/** The part of some marked text between two offsets. */
export function sliceRuns(runs: readonly TextRun[], from: number, to = Infinity): TextRun[] {
  const out: TextRun[] = [];
  let pos = 0;
  for (const run of runs) {
    pushRun(out, run.text.slice(Math.max(0, from - pos), Math.max(0, to - pos)), run.marks);
    pos += run.text.length;
  }
  return out;
}

let lastStamp = 0;

/** Typed access to a Yjs document that holds a script. To change it, use a `Pen` (pen.ts). */
export class ScriptDoc {
  readonly text: Y.Text;
  readonly moves: Y.Array<Move>;
  readonly copied: Y.Array<Copy>;
  private readonly titleFields: Y.Map<unknown>;
  private readonly clients: Partial<Record<Writing, number>> = {};
  private readonly keeper: LayoutKeeper;
  private knownCopies: Copies | null = null;
  /** The times of the moves that this program has made. */
  private readonly stamps = new Set<number>();

  constructor(readonly doc: Y.Doc) {
    this.text = doc.getText('text');
    this.moves = doc.getArray('moves');
    this.copied = doc.getArray('copies');
    this.titleFields = doc.getMap('titlePage');
    this.keeper = new LayoutKeeper(this);
    // Yjs remembers positions in the text to find them faster. Edits by number would leave those behind.
    (this.text as unknown as { _searchMarker: null })._searchMarker = null;
    // It also removes bold and the like that nothing stands in any more. That text can come back.
    Object.defineProperty(this.text, '_hasFormatting', { get: () => false, set: () => undefined });
    // The first event of every transaction, before anybody else hears of the change.
    doc.on('beforeObserverCalls', this.onChange);
  }

  private readonly onChange = (tx: Y.Transaction): void => {
    if (tx.changed.has(this.copied as never)) this.knownCopies = null;
    this.keeper.touch(tx, true);
  };

  /** Stop following the document. */
  destroy(): void {
    this.doc.off('beforeObserverCalls', this.onChange);
  }

  /** The script as it reads now. Kept up to date with every change, so it must not be written to. */
  layout(): Layout {
    return this.keeper.layout();
  }

  /** What became of text that was erased and put back. */
  copies(): Copies {
    return (this.knownCopies ??= new Copies(this.copied.toArray()));
  }

  /** The pen calls this when it needs a fresh look in the middle of a transaction. */
  forget(): void {
    if (this.knownCopies?.count !== this.copied.length) this.knownCopies = null;
    this.keeper.touch(this.doc._transaction);
  }

  get lines(): readonly Line[] {
    return this.layout().lines;
  }

  line(id: string): Line | undefined {
    return this.layout().byId.get(id);
  }

  /** The whole script as plain data. */
  read(): ScriptLine[] {
    return this.lines.map(({ id, element, runs }) => ({ id, element, runs }));
  }

  /** The same with the numbers of all characters, to go back to later (see `Pen.rewrite`). */
  version(): ScriptLine[] {
    return this.lines.map(({ id, element, runs, ids }) => ({ id, element, runs, ids }));
  }

  titlePage(): TitlePage {
    return titlePageOf(this.titleFields.toJSON());
  }

  /** Write in some of its fields. Those that stay the same are not touched, so what a colleague writes in them meanwhile stays. */
  setTitlePage(fields: Partial<TitlePage>): void {
    const now = this.titlePage();
    this.doc.transact(() => {
      for (const field of TITLE_PAGE_FIELDS) {
        const text = fields[field] === undefined ? now[field] : titlePageText(field, fields[field]);
        if (text !== now[field]) this.titleFields.set(field, text);
      }
    });
  }

  /** Hear of every change of the title page. Returns how to stop that. */
  onTitlePage(tell: () => void): () => void {
    this.titleFields.observe(tell);
    return () => this.titleFields.unobserve(tell);
  }

  /** The piece of the shared text that holds a character, also when it has been erased since. */
  item([client, clock]: CharId): Y.Item | null {
    const { store } = this.doc;
    if (Y.getState(store, client) <= clock) return null;
    const item: Y.Item | Y.GC = Y.getItem(store, Y.createID(client, clock));
    return item instanceof Y.Item && (item.parent as unknown) === this.text ? item : null;
  }

  /** The line start that a character stands behind. A line start stands behind itself. */
  startOf(id: CharId): Y.Item | null {
    let item = this.item(id);
    while (item && !isStart(item)) item = item.left;
    return item;
  }

  /** The segment that a character stands in, or stood in before it was erased. */
  segmentOf(id: CharId): Segment | undefined {
    return this.keeper.segment(this.startOf(id));
  }

  /** Whether the first of these characters was in a line that somebody took out, wherever it is now. */
  wasTakenOut(ids: readonly IdRun[]): boolean {
    return this.keeper.holds(ids);
  }

  /** The number that a character has now, after it may have been erased and put back; null when it is not there. */
  living(id: CharId): CharId | null {
    const last = this.copies().end(id);
    const item = this.item(last);
    return item && !item.deleted ? last : null;
  }

  /** The same for many characters at a time, leaving out those that are not there. */
  stillThere(ids: readonly IdRun[]): IdRun[] {
    const out: IdRun[] = [];
    eachPiece(this, this.copies().now(ids), (item, from, to) => {
      if (!item.deleted) pushIds(out, item.id.client, from, to - from);
    });
    return out;
  }

  /** A time for a move, later than that of every move known here, also when somebody's clock is ahead. */
  stamp(): number {
    let latest = lastStamp;
    for (const move of this.moves) if (typeof move?.at === 'number' && Number.isFinite(move.at)) latest = Math.max(latest, move.at);
    lastStamp = Math.max(Date.now(), latest + 1);
    this.stamps.add(lastStamp);
    return lastStamp;
  }

  isOwnMove({ at }: Move): boolean {
    return this.stamps.has(at);
  }

  /** Write something under the client number that goes with its kind. */
  as<T>(kind: Writing, work: () => T): T {
    const { doc } = this;
    const own = doc.clientID;
    doc.clientID = this.clients[kind] ??= newClientId(kind);
    try {
      return work();
    } finally {
      doc.clientID = own;
    }
  }

  /** The numbers this program writes under. */
  get own(): number[] {
    return [this.doc.clientID, ...Object.values(this.clients)];
  }

  isOwn(client: number): boolean {
    return this.own.includes(client);
  }
}
