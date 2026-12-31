// Keeps the editor and the shared script the same.
//
// Out: an edit made here is compared line by line (by id) with what the editor held before, and only
// the difference is written to the shared script.
// In: a change of the shared script reaches the editor as the smallest possible edit: letters go in
// or out one by one, lines are put in or taken out. Nothing is redrawn as a whole, so everybody's
// caret, selection and place on the page stay where they are.
import { AllSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Node as PmNode, ResolvedPos, Schema } from '@tiptap/pm/model';
import type { StepMap } from '@tiptap/pm/transform';
import * as Y from 'yjs';
import {
  IdSet,
  MARKS,
  Pen,
  countIds,
  differingMarks,
  eachPiece,
  findPlace,
  idAt,
  isOfVersion,
  joinIds,
  joinRuns,
  notIn,
  leftOf,
  linesOf,
  longestRising,
  partition,
  pushIds,
  runsText,
  sameIds,
  sameRuns,
  sliceIds,
  sliceRuns,
  type CharId,
  type Deed,
  type IdRun,
  type Layout,
  type Line,
  type ScriptDoc,
  type ScriptEdit,
  type TextPlace,
  type TextRun,
} from '@writers-room/shared/script';
import { FROM_SCRIPT, PLACED, lineIdsKey, type CutState } from './ids';
import { allLines, changedWindow, findLine, lineAt, nodeRuns, positionOf, textNodes, trackText, type EditorLine } from './lines';

/** What the binding needs of an editor; ProseMirror's EditorView has all of it. */
export interface Host {
  readonly state: EditorState;
  /** The browser is in the middle of a letter, see `PatientProvider`. */
  readonly composing?: boolean;
  dispatch(tr: Transaction): void;
  hasFocus(): boolean;
}

/** One end of the selection, tied to the characters beside it instead of to a number. */
export interface Point {
  /** null = in the empty line that only this page has. */
  left: CharId | null;
  right: CharId | null;
}

export interface SavedSelection {
  anchor: Point;
  head: Point;
}

/** The same with what was in it, for selecting it again (used by Undo). */
export interface SavedChoice extends SavedSelection {
  chosen: Chosen | null;
  /** See `atEnd` below. */
  atEnd: boolean;
}

interface SyncState {
  /** The document that `maps` start from. */
  from: PmNode;
  maps: readonly StepMap[];
  /** Lines that were cut here and have been pasted since. */
  pasted: readonly string[];
  isPlaced: boolean;
}

export const syncKey = new PluginKey<SyncState>('script-sync');

/** A line somebody typed in less than this long ago does not vanish under their hands. */
export const TYPING_MS = 3000;

/** A line that is changed in more than about this many places at once is put in anew. */
const MANY_CHANGES = 8;

/** Somebody who clicks where the end of a line was this short a time ago has aimed at the end. */
const AIM_MS = 1500;

/** Origin of the change that keeps such a line. */
const KEEP = 'keep-line';

export interface BindingOptions {
  now?: () => number;
  /** Lets the editor know where the caret is by now, before somebody else's changes go in. */
  hear?: (host: Host) => void;
  /**
   * Runs a change of the page and keeps what somebody is looking at where it is, above all the line they are typing in.
   * `moved` are the lines that have been moved to another place in the script.
   */
  steady?: (host: Host, work: () => void, next: Transaction, how: { isTyping: boolean; byUndo: boolean; moved: ReadonlySet<string> }) => void;
}

export class ScriptBinding {
  private host: Host | null = null;
  /** The editor document that is known to be the same as the shared script. */
  private synced: PmNode | null = null;
  /** The script as the editor shows it, line by line. */
  private readonly shown = new Map<string, Line>();
  private shownLayout: Layout | null = null;
  /** The script has been put into this editor. What was in there before that means nothing. */
  private filled = false;
  private held = 0;
  /** Somebody else changed the script since the last look. */
  private others = false;
  /** How far everybody had written before that. */
  private drawn: ReadonlyMap<number, number> | null = null;
  /** Everything that changed since the last look was done here, by something other than typing. */
  private byUndo = false;
  /** All moves of lines until then. */
  private moves: ReadonlySet<unknown> = new Set();
  private lastTyped = -Infinity;
  /** The character behind which this person has put the caret, once somebody has taken it out. The caret goes back when it returns. */
  private home: CharId | null = null;
  /** Where the caret was when its line was taken out, in case only the line returns. */
  private lost: (Point & Pick<SavedChoice, 'atEnd'>) | null = null;
  /** The caret, or what is selected, went up to the end of the line, and since then only colleagues have written behind it. */
  private atEnd = false;
  /** What is selected began in front of the first letter of a line, and since then only colleagues have written in front of it. */
  private atStart = false;
  /** This person used the mouse last, and not the keyboard. */
  private clicked = false;
  /** How far everybody had written until each of the last changes by others came into the editor. */
  private latest: { at: number; written: ReadonlyMap<number, number> }[] = [];
  /** The whole lines this person cut or copied last, as they were then. */
  private clipboard: ReadonlyMap<string, { node: PmNode; ids: readonly IdRun[] }> = new Map();
  /** How far everybody had written then. */
  private clippedAt: ReadonlyMap<number, number> = new Map();
  /** Those of them that this person has taken out since. Pasting one puts the same line in again. */
  private readonly takenOut = new Set<string>();
  /** What this person selected last. */
  private chosen: Chosen | null = null;
  /** Set by Undo: what to select once its change is in the editor. */
  private wanted: SavedChoice | null = null;
  /** Origins of changes this person makes outside the text itself. */
  readonly ownOrigins: Set<unknown> = new Set<unknown>([this, KEEP]);

  /** Told about every edit made in the editor, and what was selected before it (used by Undo). */
  onEdit: ((deeds: Deed[], before: SavedChoice, was: PmNode, now: PmNode) => void) | null = null;

  constructor(
    readonly script: ScriptDoc,
    private readonly options: BindingOptions = {},
  ) {}

  now(): number {
    return (this.options.now ?? Date.now)();
  }

  get composing(): boolean {
    return Boolean(this.host?.composing);
  }

  /** Fill an editor and keep it up to date. The one before it, if there was one, is let go. */
  attach(host: Host): void {
    this.host = host;
    this.synced = null;
    this.shownLayout = null;
    this.filled = false;
    this.shown.clear();
    this.others = true;
    this.script.doc.on('afterTransaction', this.onTransaction);
    this.script.doc.on('afterAllTransactions', this.flush);
    // An editor cannot be changed yet while it is being put together.
    queueMicrotask(() => {
      if (this.host === host && !this.filled) this.flush();
    });
  }

  detach(host: Host): void {
    if (this.host !== host) return;
    this.host = null;
    this.script.doc.off('afterTransaction', this.onTransaction);
    this.script.doc.off('afterAllTransactions', this.flush);
  }

  // --- From the shared script into the editor -------------------------------------------------

  private readonly onTransaction = (tx: Y.Transaction): void => {
    if (this.ownOrigins.has(tx.origin)) return;
    this.others = true;
    this.drawn ??= tx.beforeState;
  };

  /** Do several things to the shared script and bring them into the editor in one go. */
  batch(work: () => void): void {
    this.held++;
    try {
      work();
    } finally {
      this.held--;
    }
    this.flush();
  }

  /** Bring everything that changed in the shared script into the editor. */
  readonly flush = (): void => {
    const { host, script } = this;
    if (!host || this.held) return;
    this.byUndo = !this.others;
    if (this.others) {
      this.options.hear?.(host);
      this.others = false;
      if (this.drawn) this.latest = [...this.recent(), { at: this.now(), written: this.drawn }];
      this.drawn = null;
      this.keepLine(host.state);
    }
    if (script.layout() === this.shownLayout && !this.wanted) return;
    const tr = this.incoming(host.state, script.layout());
    const moved = this.movedSince();
    this.shownLayout = script.layout();
    this.filled = true;
    if (!tr || !(tr.steps.length || tr.selectionSet || !this.synced)) return;
    // Bold that was chosen for the next words stays chosen while a colleague writes.
    if (!this.byUndo && host.state.storedMarks) tr.setStoredMarks(host.state.storedMarks);
    const bring = () => host.dispatch(tr.setMeta(FROM_SCRIPT, true).setMeta('preventClearDocument', true));
    if (this.options.steady && !tr.scrolledIntoView) this.options.steady(host, bring, tr, { isTyping: this.isTyping(), byUndo: this.byUndo, moved });
    else bring();
  };

  /** The lines that somebody has moved since the last look, for example by dragging a scene in the list. */
  private movedSince(): ReadonlySet<string> {
    const { moves } = this;
    if (moves.size === this.script.moves.length) return new Set();
    this.moves = new Set(this.script.moves);
    return linesOf([...this.moves].filter((move) => !moves.has(move)), this.script.layout());
  }

  /** This person asks for another version of the script themselves. What they have typed last is not kept from that. */
  letGo(): void {
    this.lastTyped = -Infinity;
  }

  private isTyping(): boolean {
    return this.now() - this.lastTyped <= TYPING_MS;
  }

  /** Somebody took out the line that is being written in here: put it back. */
  private keepLine(state: EditorState): void {
    const { $head, empty } = state.selection;
    if (!empty || !$head.depth || !this.isTyping()) return;
    const { id } = $head.parent.attrs as { id: string | null };
    const { byId, starts } = this.script.layout();
    if (!id || byId.has(id) || starts.get(id)?.line || !starts.has(id)) return;
    // The words here can be part of another line by now.
    const place = this.locate(this.point(state.doc, $head.pos), 'caret');
    if (place && place.state !== 'removed') return;
    this.held++;
    try {
      this.script.doc.transact(() => new Pen(this.script).bringBack(id), KEEP);
    } finally {
      this.held--;
    }
  }

  /** The change that brings the editor up to date with the script, or null when there is nothing to do. */
  private incoming(state: EditorState, layout: Layout): Transaction | null {
    const { doc } = state;
    const { lines } = layout;
    // Lines that are in both places at the top and at the bottom only need their text looked at.
    const max = Math.min(doc.childCount, lines.length);
    const same = (node: PmNode, line: Line) => node.attrs.id === line.id;
    const top: { was: EditorLine; line: Line }[] = [];
    let start = 0;
    let from = 0;
    for (; start < max; start++) {
      const node = doc.child(start);
      const line = lines[start]!;
      if (!same(node, line)) break;
      if (this.shown.get(line.id) !== line) top.push({ was: { id: line.id, node, pos: from, index: start }, line });
      from += node.nodeSize;
    }
    const bottom: { was: EditorLine; line: Line }[] = [];
    let end = 0;
    let to = doc.content.size;
    for (; end < max - start; end++) {
      const index = doc.childCount - 1 - end;
      const node = doc.child(index);
      const line = lines[lines.length - 1 - end]!;
      if (!same(node, line)) break;
      to -= node.nodeSize;
      if (this.shown.get(line.id) !== line) bottom.push({ was: { id: line.id, node, pos: to, index }, line });
    }
    const old: EditorLine[] = [];
    for (let i = start, pos = from; i < doc.childCount - end; i++) {
      old.push(lineAt(doc, i, pos));
      pos += doc.child(i).nodeSize;
    }
    const target = lines.slice(start, lines.length - end);
    if (!old.length && !target.length && !top.length && !bottom.length && !this.wanted && !this.home && this.synced) return null;

    const { tr } = state;
    const before = this.saveSelection(state);
    // From the bottom up, so that places above stay valid.
    for (const { was, line } of bottom) this.updateLine(tr, was, line);
    if (old.length || target.length) this.updateLines(tr, state, { old, target, from, whole: !lines.length });
    for (const { was, line } of top.reverse()) this.updateLine(tr, was, line);
    this.restoreSelection(tr, state, before);
    return tr;
  }

  /** Put in, take out and move lines between the ones that stay the same. */
  private updateLines(tr: Transaction, state: EditorState, stretch: { old: EditorLine[]; target: Line[]; from: number; whole: boolean }): void {
    const { old } = stretch;
    const target: (Line | null)[] = [...stretch.target];
    const placeholder = old.find((l) => l.id === null);
    if (stretch.whole) {
      // An empty script shows one empty line that nobody else can see until something is typed in it.
      if (old.length === 1 && placeholder) return;
      if (this.byUndo) for (const { id } of old) if (id) this.tookOut(id);
      tr.replaceWith(0, state.doc.content.size, state.schema.nodes.line!.create());
      this.shown.clear();
      return;
    }
    if (placeholder && this.filled && !this.wayBack() && this.host!.hasFocus() && state.selection.$head.index(0) === placeholder.index) target.push(null);

    const places = new Map(target.map((line, i) => [line?.id ?? null, i]));
    const both = old.filter((l) => places.has(l.id));
    const stay = new Set(longestRising(both.map((l) => places.get(l.id)!)).map((i) => both[i]!.id));
    const had = new Set(old.map((l) => l.id));
    for (const { id } of old) {
      if (!id || stay.has(id)) continue;
      this.shown.delete(id);
      if (this.byUndo && !places.has(id)) this.tookOut(id);
    }
    // After Undo has brought it back, pasting it makes a copy.
    if (this.byUndo) for (const line of stretch.target) if (!had.has(line.id)) this.takenOut.delete(line.id);
    let i = old.length - 1;
    let j = target.length - 1;
    for (;;) {
      const to = i >= 0 ? old[i]!.pos + old[i]!.node.nodeSize : stretch.from;
      while (i >= 0 && !stay.has(old[i]!.id)) i--;
      const last = j;
      while (j >= 0 && !stay.has(target[j]?.id ?? null)) j--;
      const from = i >= 0 ? old[i]!.pos + old[i]!.node.nodeSize : stretch.from;
      const nodes = target.slice(j + 1, last + 1).map((line) => this.createNode(state.schema, line));
      if (nodes.length) tr.replaceWith(from, to, nodes);
      else if (from < to) tr.delete(from, to);
      if (i < 0) break;
      const line = target[j--]!;
      if (line) this.updateLine(tr, old[i]!, line);
      i--;
    }
  }

  private createNode(schema: Schema, line: Line | null): PmNode {
    if (!line) return schema.nodes.line!.create();
    this.shown.set(line.id, line);
    return schema.nodes.line!.create({ id: line.id, element: line.element }, textNodes(schema, line.runs));
  }

  /** Bring one line up to date, letter by letter. */
  private updateLine(tr: Transaction, { id, node: had, pos }: EditorLine, line: Line): void {
    const known = this.shown.get(id!);
    if (known === line) return;
    this.shown.set(id!, line);
    const { schema } = tr.doc.type;
    const { runs, element } = line;
    if (had.attrs.element !== element) tr.setNodeAttribute(pos, 'element', element);
    const was = known?.ids ?? [];
    if (sameIds(was, line.ids) && sameRuns(known?.runs ?? [], runs) && known) return;

    // Characters never change places within a line, so both lists can be walked side by side.
    const stays = partition(was, line.ids).map((p) => ({ length: p.run[2], shared: p.shared }));
    const arrives = partition(line.ids, was).map((p) => ({ length: p.run[2], shared: p.shared }));
    // The editor makes a copy of the script for every step, so a line with changes all over goes in as a whole.
    if (stays.length > MANY_CHANGES) return void tr.replaceWith(pos + 1, pos + 1 + had.content.size, textNodes(schema, runs));
    let at = pos + 1;
    let offset = 0;
    for (;;) {
      let out = 0;
      while (stays[0] && !stays[0].shared) out += stays.shift()!.length;
      const start = offset;
      while (arrives[0] && !arrives[0].shared) offset += arrives.shift()!.length;
      const nodes = textNodes(schema, sliceRuns(runs, start, offset));
      if (nodes.length) tr.replaceWith(at, at + out, nodes);
      else if (out) tr.delete(at, at + out);
      at += offset - start;
      if (!stays[0] || !arrives[0]) break;
      const same = Math.min(stays[0].length, arrives[0].length);
      at += same;
      offset += same;
      if (!(stays[0].length -= same)) stays.shift();
      if (!(arrives[0].length -= same)) arrives.shift();
    }

    const node = () => tr.doc.nodeAt(pos)!;
    let have = nodeRuns(node());
    if (runsText(have) !== runsText(runs)) {
      tr.replaceWith(pos + 1, pos + 1 + node().content.size, textNodes(schema, runs));
      have = [...runs];
    }
    if (sameRuns(have, runs)) return;
    for (const mark of MARKS) {
      for (const [from, to, on] of differingMarks(have, runs, mark)) {
        const type = schema.marks[mark]!;
        if (on) tr.addMark(pos + 1 + from, pos + 1 + to, type.create());
        else tr.removeMark(pos + 1 + from, pos + 1 + to, type);
      }
    }
  }

  // --- From the editor into the shared script -------------------------------------------------

  /** Called after every change of the editor's state. */
  update(state: EditorState, previous: EditorState): void {
    // Tiptap attaches the editor anew when it takes it off the page. That is not an edit.
    if (!this.filled) return;
    const sync = syncKey.getState(state)!;
    const incoming = sync !== syncKey.getState(previous) && sync.from === state.doc;
    const own = !incoming && (state.doc !== previous.doc || !state.selection.eq(previous.selection));
    const edited = state.doc !== this.synced && state.doc !== sync.from;
    const { atEnd } = this;
    this.synced = state.doc;
    if (own) {
      this.stay(state, this.clicked && !edited);
      // Typing goes on in front of what a colleague has added there, and more can be selected from there upwards.
      this.atEnd ||= atEnd && (state.selection.empty || state.selection.$to.parentOffset > 0) && restOf(state) === restOf(previous);
    }
    if (edited) {
      this.lastTyped = this.now();
      this.outgoing(sync, state, previous, atEnd);
    }
    if (own) this.atStart = !state.selection.empty && (state.selection.$from.parentOffset === 0 || (this.atStart && !edited && state.selection.from === previous.selection.from));
    // What has not been put into the editor yet was not there when this was selected.
    if (own) this.chosen = state.selection.empty ? null : { ...this.selected(state), at: this.drawn ?? this.written(), backward: state.selection.head < state.selection.anchor };
    else if (incoming && this.chosen && !state.selection.empty) this.chosen = this.stillChosen(this.chosen, state);
    if (edited && !this.held) this.flush();
  }

  /** How far everybody has written until now. */
  private written(): Map<number, number> {
    const { store } = this.script.doc;
    return new Map([...store.clients.keys()].map((client) => [client, Y.getState(store, client)]));
  }

  /**
   * Call this before several lines are cut that were selected from beginning to end. What colleagues have written on
   * behind the last one and in front of the first one since goes along, or a line would be torn apart in the middle of a
   * sentence. A single line is taken for words (see clipboard.ts), so of that only what is selected goes.
   */
  toEnd(view: Pick<Host, 'state' | 'dispatch'>): void {
    const { state } = view;
    const { $from, $to, anchor, head } = state.selection;
    if ($from.index(0) === $to.index(0)) return;
    // From the end of the line above it is the same lines, with the break in front of them.
    const isBelow = $from.parentOffset > 0 && isAtEnd($from) && this.wasAtEnd(state);
    if (!isBelow && !this.isAllOf(state)) return;
    const [from, to] = [isBelow ? $from.pos : $from.start(), $to.parentOffset ? $to.end() : $to.pos];
    if (from === $from.pos && to === $to.pos) return;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, anchor < head ? from : to, anchor < head ? to : from)));
  }

  /** Whether whole lines were selected, although colleagues can have written in front of the first and behind the last one since. */
  isAllOf(state: EditorState): boolean {
    const { $from, $to } = state.selection;
    if (!$from.depth || !$to.depth) return false;
    return ($from.parentOffset === 0 || this.wasAtStart($from)) && ($to.parentOffset === 0 || isAtEnd($to) || this.wasAtEnd(state));
  }

  private wasAtStart($from: ResolvedPos): boolean {
    const { id } = $from.parent.attrs;
    const line = this.atStart && this.shown.get(id as string);
    const first = line && idAt(line.ids, $from.parentOffset);
    // What stands in front of it because it has been joined to the line above is not a part of it.
    return Boolean(first) && this.script.segmentOf(first as CharId)?.id === id;
  }

  /** Call this when somebody cuts or copies what is selected, or drops it somewhere else. */
  clip({ doc, selection: { from, to, empty } }: EditorState): void {
    if (empty) return;
    const whole = allLines(doc).filter(({ pos, node }) => from <= pos + 1 && to >= pos + 1 + node.content.size);
    this.clipboard = new Map(whole.flatMap(({ id, node }) => (id ? [[id, { node, ids: this.shown.get(id)?.ids ?? [] }]] : [])));
    this.clippedAt = this.written();
    this.takenOut.clear();
  }

  /**
   * This person has taken out a line. It only counts as cut when what is stored of it is just what is on
   * the clipboard, apart from what others have written in it since.
   */
  private tookOut(id: string): void {
    const { script } = this;
    const copied = this.clipboard.get(id);
    const group = script.layout().starts.get(id)?.group;
    if (!copied || group?.head.id !== id) return;
    const copies = script.copies();
    const had = copies.first(copied.ids);
    const runs = joinRuns(group.parts);
    const same: { run: IdRun; runs: TextRun[] }[] = [];
    let offset = 0;
    for (const { run, shared } of partition(copies.first(group.ids), had)) {
      if (shared) same.push({ run, runs: sliceRuns(runs, offset, offset + run[2]) });
      else if (script.isOwn(run[0]) || run[1] < (this.clippedAt.get(run[0]) ?? 0)) return;
      offset += run[2];
    }
    if (sameIds(joinIds(same.map((s) => s.run)), had) && sameRuns(joinRuns(same), nodeRuns(copied.node))) this.takenOut.add(id);
  }

  /** Undo has written or erased something in lines that this person had cut before. They are not what is on the clipboard any more. */
  notCut(deeds: readonly Deed[]): void {
    if (!this.takenOut.size) return;
    const { script } = this;
    for (const deed of deeds) {
      if (deed.did !== 'write' && deed.did !== 'erase') continue;
      eachPiece(script, deed.ids, (item, from) => {
        const segment = script.segmentOf([item.id.client, from]);
        if (segment) this.takenOut.delete((segment.group?.head ?? segment).id);
      });
    }
  }

  /** Whether a line that is being pasted was cut here, and what became of it (see `CutState`). Otherwise this makes a copy. */
  readonly cutState: CutState = (node) => {
    const id = node.attrs.id as string | null;
    if (!id || !this.takenOut.has(id) || !this.clipboard.get(id)!.node.content.eq(node.content)) return null;
    const segment = this.script.layout().starts.get(id);
    // A version that has this line has it where it is. Pasting must not take it away from there.
    if (segment?.line) return segment.line.id === id && !isOfVersion(segment) ? 'returned' : null;
    // A colleague whose words these were can have taken them back since.
    const empty = node.content.size > 0 && !segment?.group?.ids.length;
    return segment && !empty ? 'gone' : null;
  };

  get syncedDoc(): PmNode | null {
    return this.synced;
  }

  private outgoing({ from, maps, pasted, isPlaced }: SyncState, state: EditorState, previous: EditorState, atEnd: boolean): void {
    const { script } = this;
    const window = changedWindow(from, state.doc);
    const now = new Set(window.after.map((l) => l.id));
    const text = trackText(window, maps, (line) => this.shown.get(line.id!)?.ids ?? []);
    const first = window.after[0]?.index ?? window.before[0]?.index ?? 0;
    const edit: ScriptEdit = {
      above: first > 0 ? ((state.doc.child(first - 1).attrs.id as string | null) ?? null) : null,
      before: window.before.flatMap((l) => l.id ?? []),
      after: window.after.flatMap((line) => {
        if (!line.id) return [];
        const pieces = text.get(line)!;
        // A cut line comes back as it is now, with whatever a colleague has written in it since.
        const whole = pasted.includes(line.id) && !pieces.some((p) => p.ids);
        return { id: line.id, element: line.node.attrs.element, pieces: whole ? null : pieces };
      }),
    };
    const before = this.saveChoice(previous, atEnd);
    const deeds: Deed[] = [];
    this.held++;
    try {
      script.doc.transact(() => new Pen(script, this.onEdit ? deeds : null, isPlaced ? 'placed' : 'typed').apply(edit), this);
    } finally {
      this.held--;
    }
    for (const { id } of window.before) {
      if (!id || now.has(id)) continue;
      this.tookOut(id);
      this.shown.delete(id);
    }
    // The editor shows these lines already. If one reads differently after all, the script is right.
    const layout = script.layout();
    for (const { id, node } of window.after) {
      if (!id) continue;
      const line = layout.byId.get(id);
      if (line && line.element === node.attrs.element && sameRuns(line.runs, nodeRuns(node))) this.shown.set(id, line);
      else {
        this.shown.delete(id);
        this.shownLayout = null;
      }
    }
    for (const id of pasted) this.takenOut.delete(id);
    if (deeds.length) this.onEdit?.(deeds, before, from, state.doc);
  }

  // --- The caret and the selection ------------------------------------------------------------

  /** Tie a place in the editor to the characters beside it. */
  point(doc: PmNode, pos: number): Point {
    const $pos = doc.resolve(pos);
    const line = $pos.depth ? this.shown.get($pos.parent.attrs.id as string) : undefined;
    if (!line) return { left: null, right: null };
    return { left: leftOf(line, $pos.parentOffset), right: idAt(line.ids, $pos.parentOffset) };
  }

  /** The number that the letter here had at first. It is the same one after Undo has brought the letter back. */
  letterAt(doc: PmNode, pos: number): string | null {
    const { right } = this.point(doc, pos);
    return right && idAt(this.script.copies().first([[...right, 1]]), 0)!.join(':');
  }

  saveSelection({ doc, selection: { anchor, head } }: EditorState): SavedSelection {
    // Everything, selected with Ctrl+A, begins and ends outside the lines.
    const inside = (pos: number) => Math.min(Math.max(pos, 1), doc.content.size - 1);
    return { anchor: this.point(doc, inside(anchor)), head: this.point(doc, inside(head)) };
  }

  saveChoice(state: EditorState, atEnd = this.atEnd): SavedChoice {
    return { ...this.saveSelection(state), chosen: state.selection.empty ? null : this.chosen, atEnd };
  }

  /** Select this after the next change of the shared script (used by Undo). */
  want(selection: SavedChoice | null): void {
    this.wanted = selection;
  }

  /** This person has put the caret where it is now, perhaps where it was waiting already. So it does not go back any more. */
  stay(state: Pick<EditorState, 'selection'>, click = false, shift = false): void {
    const { $to, empty } = state.selection;
    this.home = this.lost = null;
    this.clicked = click;
    // Shift selects from here on. A selection up to the beginning of a line has nothing of that line in it.
    this.atEnd = (shift && this.wasAtEnd(state)) || ((empty || $to.parentOffset > 0) && (isAtEnd($to) || (click && this.wasEndJustNow($to))));
  }

  private recent(): typeof this.latest {
    return this.latest.filter(({ at }) => this.now() - at < AIM_MS);
  }

  /** Whether this was the end of its line until a moment ago, and only colleagues have written behind it since. */
  private wasEndJustNow($pos: ResolvedPos): boolean {
    const line = this.shown.get($pos.parent.attrs.id as string);
    if (!line) return false;
    const behind = sliceIds(line.ids, $pos.parentOffset);
    return this.recent().some(({ written }) => {
      const wasThere = ([client, clock]: CharId | IdRun) => clock < (written.get(client) ?? 0);
      return wasThere(leftOf(line, $pos.parentOffset)) && behind.every((run) => !wasThere(run) && !this.script.isOwn(run[0]));
    });
  }

  /**
   * Whether the caret is only in the middle of its line because a colleague has written on behind it. Enter does the
   * same then as at the end. It must not tear apart the sentence that the colleague may still be writing.
   */
  wasAtEnd({ selection: { $to } }: Pick<EditorState, 'selection'>): boolean {
    const line = this.atEnd && this.shown.get($to.parent.attrs.id as string);
    const segment = line && this.script.segmentOf(leftOf(line, $to.parentOffset));
    if (!segment) return false;
    // What stands there because the next line has been joined to this one can be split off again.
    return segment.offset + countIds(segment.ids) === $to.parent.content.size;
  }

  /** Where the caret goes back to, because the character on its left is there again, or at least the line that it was in. */
  private wayBack(): TextPlace | null {
    const home = this.home && findPlace(this.script, this.home, 'after');
    if (home?.state === 'here') return home;
    const line = this.lost && this.locate(this.lost, 'caret');
    return line?.state === 'removed' ? null : line;
  }

  /**
   * After somebody else's change, and after Undo: a selection is what can be seen in it now (see
   * `largest`), and what was taken out of it and can come back. What has gone from it to another place
   * does not return to it by itself.
   */
  private stillChosen(chosen: Chosen, state: EditorState): Chosen {
    const { script } = this;
    const { lines, ids } = this.selected(state);
    const { byId } = script.layout();
    const copies = script.copies();
    const unseen: IdRun[] = [];
    eachPiece(script, copies.now(notIn(copies.first(chosen.ids), copies.first(ids))), (item, from, to) => {
      if (item.deleted || !script.segmentOf([item.id.client, from])?.line) pushIds(unseen, item.id.client, from, to - from);
    });
    const taken = [...chosen.lines].filter(([id]) => id && !byId.has(id));
    return { ...chosen, lines: new Map([...taken, ...lines]), ids: [...ids, ...unseen], at: this.written() };
  }

  /** The characters in the selection and the lines that it touches. */
  private selected({ doc, selection: { $from, $to } }: EditorState): Pick<Chosen, 'lines' | 'ids'> {
    const [first, last] = [$from.index(0), Math.min($to.index(0), doc.childCount - 1)];
    const lines = new Map<string | null, Line | null>();
    const ids: IdRun[] = [];
    for (let i = first; i <= last; i++) {
      const id = doc.child(i).attrs.id as string | null;
      const line = this.shown.get(id!);
      const inside = i > first && i < last;
      lines.set(id, (inside && line) || null);
      if (line) ids.push(...(inside ? line.ids : sliceIds(line.ids, i === first ? $from.parentOffset : 0, i === last ? $to.parentOffset : Infinity)));
    }
    return { lines, ids };
  }

  /** The first and the last character of what is selected, or null when there is no text in it. */
  stretch(state: EditorState): { first: CharId; last: CharId } | null {
    const { ids } = this.selected(state);
    const [head, tail] = [ids[0], ids[ids.length - 1]];
    return head && tail ? { first: [head[0], head[1]], last: [tail[0], tail[1] + tail[2] - 1] } : null;
  }

  /** Where a point is now, or null when the script is empty. */
  locate({ left, right }: Point, side: 'caret' | 'start' | 'end'): TextPlace | null {
    const { script } = this;
    const behind = left && findPlace(script, left, 'after');
    const before = right && findPlace(script, right, 'before');
    // A caret goes with the character on its left. The ends of a selection go with the characters inside it.
    if (side === 'start') return before && before.state !== 'removed' ? before : (behind ?? before);
    return behind?.state === 'removed' && before?.state === 'here' ? before : (behind ?? before);
  }

  private restoreSelection(tr: Transaction, state: EditorState, before: SavedSelection): void {
    const set = ({ anchor, head }: Ends) => {
      if (anchor === tr.selection.anchor && head === tr.selection.head && tr.selection instanceof TextSelection) return;
      tr.setSelection(TextSelection.create(tr.doc, anchor, head));
    };

    const { wanted } = this;
    this.wanted = null;
    // Whatever stands there by now and was not selected then is not selected now, also when it is new.
    const chosen = wanted?.chosen ? { ...wanted.chosen, at: this.written() } : null;
    const again = wanted && this.placeOf(tr.doc, wanted, chosen);
    if (again) {
      this.chosen = again.anchor === again.head ? null : chosen;
      set(again);
      this.stay(tr);
      this.atEnd ||= wanted!.atEnd && !again.endGone;
      this.atStart = !tr.selection.empty && tr.selection.$from.parentOffset === 0;
      return;
    }
    const back = this.wayBack();
    const pos = back && positionOf(tr.doc, back);
    if (pos !== null) {
      if (this.lost) this.atEnd = this.lost.atEnd;
      this.lost = null;
      if (this.isThere(this.home)) this.home = null;
      return set({ anchor: pos, head: pos });
    }

    // Everything stays everything.
    if (state.selection instanceof AllSelection) return;
    if (!before.head.left) {
      // The caret is in the empty line that only this page has.
      const own = findLine(tr.doc, null);
      if (own) set({ anchor: own.pos + 1, head: own.pos + 1 });
      return;
    }
    const { empty, anchor, head, $from } = state.selection;
    const now = this.placeOf(tr.doc, before, empty ? null : this.chosen);
    // Go back when what has been taken out returns, unless the writer has gone elsewhere by then.
    if (!now || now.anchor === now.head) {
      if (!this.isThere(before.head.left)) this.home ??= before.head.left;
      // Of what was selected from its end to its beginning, the caret at the beginning is left.
      if (!now || now.removed) this.lost ??= { ...before.head, atEnd: head < anchor ? isAtEnd($from) : this.atEnd };
    }
    if (now) set(now);
    // It waits in another line, or what was selected does not go as far as before.
    if (now?.removed || now?.endGone) this.atEnd = isAtEnd(tr.selection.$to);
  }

  private isThere(id: CharId | null): boolean {
    return id !== null && findPlace(this.script, id, 'after')?.state === 'here';
  }

  /**
   * Where a caret or a selection is by now, or null when that place is not in the script. Of a
   * selection, this is what there still is of it (see `largest`), or just the place where it ended.
   * `endGone`: what was selected had an end that is not in it any more.
   */
  private placeOf(doc: PmNode, { anchor, head }: SavedSelection, chosen: Chosen | null): (Ends & { removed: boolean; endGone: boolean }) | null {
    const position = (place: TextPlace | null) => place && positionOf(doc, place);
    const place = this.locate(head, !chosen ? 'caret' : chosen.backward ? 'start' : 'end');
    const to = position(place);
    if (!place || to === null) return null;
    const removed = place.state === 'removed';
    const caret = { anchor: to, head: to, removed, endGone: Boolean(chosen?.backward) };
    if (!chosen || removed) return caret;
    const end = this.locate(anchor, chosen.backward ? 'end' : 'start');
    const from = end?.state === 'removed' ? null : position(end);
    if (from === null || (chosen.backward ? from < to : from > to)) return caret;
    const until = Math.max(from, to);
    const stays = this.largest(doc, chosen, Math.min(from, to), until);
    if (!stays) return caret;
    const [first, last] = chosen.backward ? [stays.to, stays.from] : [stays.from, stays.to];
    return { anchor: first, head: last, removed, endGone: stays.to < until };
  }

  /**
   * What stays selected of this stretch. Nothing may be in it that was in the script when this person
   * made the selection, and was not selected: the next key could wipe that out. Colleagues can have
   * moved, split or joined lines, so this looks at the characters. When something strange stands in
   * between, it is the part with the most of what was selected; null when there is none.
   */
  private largest(doc: PmNode, { lines, ids, at }: Chosen, from: number, to: number): { from: number; to: number } | null {
    /** How many of these characters were there. */
    const old = ([client, clock, length]: IdRun) => Math.min(length, Math.max(0, (at.get(client) ?? 0) - clock));
    let mine: IdSet | null = null;
    let best = { from, to: from, holds: 0 };
    let part = { ...best };
    const close = (until: number) => {
      if (part.holds > best.holds) best = { ...part, to: until };
    };
    const rows = allLines(doc).slice(doc.resolve(from).index(0), doc.resolve(to).index(0) + 1);
    let edge = from;
    rows.forEach(({ id, node, pos }, i) => {
      const [start, end] = [pos + 1, pos + 1 + node.content.size];
      const line = this.shown.get(id!);
      const next = rows[i + 1];
      // Lines in the middle that are as they were are selected as a whole. A line break belongs to the line that it begins.
      if (line && i > 0 && next && line === lines.get(id)) part.holds += node.content.size + 1;
      else if (line) {
        // Text that somebody took out and put back is still the same text.
        const copies = this.script.copies();
        mine ??= new IdSet(copies.first(ids));
        let offset = i ? 0 : from - start;
        const pieces = partition(copies.first(sliceIds(line.ids, offset, to - start)), mine);
        const strange = i > 0 && !lines.has(id) && Boolean(old([...line.start, 1])) && !pieces.some((p) => p.shared);
        if (strange) close(edge);
        else if (i > 0 && lines.has(id) && !(pieces[0] && !pieces[0].shared && old(pieces[0].run))) part.holds++;
        let begins = false;
        for (const { run, shared } of pieces) {
          const there = shared ? 0 : old(run);
          if (shared) part.holds += run[2];
          else if (there) {
            if (!strange) close(offset ? start + offset : edge);
            part = { from: start + offset + there, to: from, holds: 0 };
            begins = true;
          }
          offset += run[2];
        }
        if (next && (strange || (begins && part.from === end))) part = { from: next.pos + 1, to: from, holds: 0 };
      }
      edge = end;
    });
    close(to);
    return best.holds ? best : null;
  }
}

interface Ends {
  anchor: number;
  head: number;
}

/** What this person selected, as it was then. */
export interface Chosen {
  /** The lines that the selection touched. Those between the first and the last one are in it as a whole. */
  lines: ReadonlyMap<string | null, Line | null>;
  /** The characters in it. */
  ids: readonly IdRun[];
  /** How far everybody had written. */
  at: ReadonlyMap<number, number>;
  /** It was made from the end to the beginning. */
  backward: boolean;
}

const isAtEnd = ($pos: ResolvedPos) => $pos.parentOffset === $pos.parent.content.size;

/** Which line the caret is in, or what is selected ends in, and how much of it is behind that. */
const restOf = ({ selection: { $to } }: EditorState) => `${$to.parent.attrs.id} ${$to.parent.content.size - $to.parentOffset}`;

export const bindingOf = (state: EditorState) => syncKey.get(state)?.spec.binding as ScriptBinding | undefined;

/** Whether only colleagues have written behind the caret since it was at the end of its line. */
export const wasAtEnd = (state: EditorState): boolean => Boolean(bindingOf(state)?.wasAtEnd(state));

/** Ties a binding to an editor. */
export function scriptSyncPlugin(binding: ScriptBinding): Plugin<SyncState> {
  return new Plugin<SyncState>({
    key: syncKey,
    binding,
    state: {
      init: (_config, state) => ({ from: state.doc, maps: [], pasted: [], isPlaced: false }),
      apply(tr, value) {
        if (tr.getMeta(FROM_SCRIPT)) return { from: tr.doc, maps: [], pasted: [], isPlaced: false };
        const pasted = (tr.getMeta(lineIdsKey) as string[] | undefined) ?? [];
        const isPlaced = Boolean(tr.getMeta(PLACED));
        if (!tr.docChanged) return pasted.length ? { ...value, pasted: [...value.pasted, ...pasted] } : value;
        // Start again from the last document that has been written to the shared script.
        if (binding.syncedDoc === tr.before) return { from: tr.before, maps: tr.mapping.maps, pasted, isPlaced };
        return { from: value.from, maps: [...value.maps, ...tr.mapping.maps], pasted: [...value.pasted, ...pasted], isPlaced: value.isPlaced || isPlaced };
      },
    },
    props: {
      handleDOMEvents: {
        copy: (view) => (binding.clip(view.state), false),
        cut: (view) => (binding.toEnd(view), binding.clip(view.state), false),
        // What is dragged from one place to another is cut and pasted right now (see clipboard.ts).
        drop: (view) => {
          if (view.dragging?.move) binding.toEnd(view);
          if (view.dragging) binding.clip(view.state);
          return false;
        },
        // The editor says nothing about a click, or a key, that leaves the caret where it is.
        mousedown: ({ state }, { shiftKey }) => (binding.stay(state, true, shiftKey), false),
        keydown: ({ state }, { key, shiftKey }) => (/^(Arrow|Home$|End$|Page)/.test(key) && binding.stay(state, false, shiftKey), false),
      },
    },
    view(view) {
      binding.attach(view);
      return {
        update: (_view, previous) => binding.update(view.state, previous),
        destroy: () => binding.detach(view),
      };
    },
  });
}
