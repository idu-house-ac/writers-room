// Keeps the editor and the shared script the same.
//
// Out: an edit made here is compared line by line (by id) with what the editor held before, and only
// the difference is written to the shared script.
// In: a change of the shared script reaches the editor as the smallest possible edit: letters go in
// or out one by one, lines are put in or taken out. Nothing is redrawn as a whole, so everybody's
// caret, selection and place on the page stay where they are.
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Node as PmNode, Schema } from '@tiptap/pm/model';
import type { StepMap } from '@tiptap/pm/transform';
import * as Y from 'yjs';
import {
  IdSet,
  MARKS,
  Pen,
  differingMarks,
  findPlace,
  idAt,
  leftOf,
  longestRising,
  partition,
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
} from '@writers-room/shared/script';
import { FROM_SCRIPT, lineIdsKey, type CutState } from './ids';
import { allLines, changedWindow, findLine, lineAt, nodeRuns, positionOf, textNodes, trackText, type EditorLine } from './lines';

/** What the binding needs of an editor; ProseMirror's EditorView has all of it. */
export interface Host {
  readonly state: EditorState;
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

interface SyncState {
  /** The document that `maps` start from. */
  from: PmNode;
  maps: readonly StepMap[];
  /** Lines that were cut here and have been pasted since. */
  pasted: readonly string[];
}

export const syncKey = new PluginKey<SyncState>('script-sync');

/** A line somebody typed in less than this long ago does not vanish under their hands. */
export const TYPING_MS = 3000;

/** Origin of the change that keeps such a line. */
const KEEP = 'keep-line';

export interface BindingOptions {
  now?: () => number;
  /** Lets the editor know where the caret is by now, before somebody else's changes go in. */
  hear?: (host: Host) => void;
  /** Runs a change of the page and keeps what somebody is looking at where it is. */
  steady?: (host: Host, work: () => void) => void;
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
  /** Everything that changed since the last look was done here, by something other than typing. */
  private byUndo = false;
  private lastTyped = -Infinity;
  /** Where the caret was when its line was taken away, in case the line comes back. */
  private lost: SavedSelection | null = null;
  /** The whole lines this person cut or copied last, as they were then. */
  private clipboard: ReadonlyMap<string, PmNode> = new Map();
  /** Those of them that this person has taken out since. Pasting one puts the same line in again. */
  private readonly takenOut = new Set<string>();
  /** What this person selected last. */
  private chosen: Chosen | null = null;
  /** Set by Undo: where to put the caret once its change is in the editor. */
  private wanted: SavedSelection | null = null;
  /** Origins of changes this person makes outside the text itself. */
  readonly ownOrigins: Set<unknown> = new Set<unknown>([this, KEEP]);

  /** Told about every edit made in the editor, and where the caret was before it (used by Undo). */
  onEdit: ((deeds: Deed[], before: SavedSelection) => void) | null = null;

  constructor(
    readonly script: ScriptDoc,
    private readonly options: BindingOptions = {},
  ) {}

  now(): number {
    return (this.options.now ?? Date.now)();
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
    if (!this.ownOrigins.has(tx.origin)) this.others = true;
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
      this.keepLine(host.state);
    }
    if (script.layout() === this.shownLayout && !this.wanted) return;
    const tr = this.incoming(host.state, script.layout());
    this.shownLayout = script.layout();
    this.filled = true;
    if (!tr || !(tr.steps.length || tr.selectionSet || !this.synced)) return;
    const bring = () => host.dispatch(tr.setMeta(FROM_SCRIPT, true).setMeta('preventClearDocument', true));
    if (this.options.steady && !tr.scrolledIntoView) this.options.steady(host, bring);
    else bring();
  };

  /** Somebody took out the line that is being written in here: put it back. */
  private keepLine(state: EditorState): void {
    const { $head, empty } = state.selection;
    if (!empty || !$head.depth || this.now() - this.lastTyped > TYPING_MS) return;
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
    if (!old.length && !target.length && !top.length && !bottom.length && !this.wanted && !this.lost && this.synced) return null;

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
      for (const { id } of old) if (id && this.byUndo) this.tookOut(id);
      tr.replaceWith(0, state.doc.content.size, state.schema.nodes.line!.create());
      this.shown.clear();
      return;
    }
    if (placeholder && this.filled && this.host!.hasFocus() && state.selection.$head.index(0) === placeholder.index) target.push(null);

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
    const sync = syncKey.getState(state)!;
    const incoming = sync !== syncKey.getState(previous) && sync.from === state.doc;
    const own = !incoming && (state.doc !== previous.doc || !state.selection.eq(previous.selection));
    const edited = state.doc !== this.synced && state.doc !== sync.from;
    this.synced = state.doc;
    if (own) this.lost = null;
    if (edited) {
      this.lastTyped = this.now();
      this.outgoing(sync, state, previous);
    }
    if (own) this.chosen = state.selection.empty ? null : { ...this.selected(state), at: this.written() };
    if (edited && !this.held) this.flush();
  }

  /** How far everybody has written until now. */
  private written(): Map<number, number> {
    const { store } = this.script.doc;
    return new Map([...store.clients.keys()].map((client) => [client, Y.getState(store, client)]));
  }

  /** Call this when somebody cuts or copies what is selected. */
  clip({ doc, selection: { from, to, empty } }: EditorState): void {
    if (empty) return;
    const whole = allLines(doc).filter(({ pos, node }) => from <= pos + 1 && to >= pos + 1 + node.content.size);
    this.clipboard = new Map(whole.flatMap(({ id, node }) => (id ? [[id, node]] : [])));
    this.takenOut.clear();
  }

  private tookOut(id: string): void {
    if (this.clipboard.has(id)) this.takenOut.add(id);
  }

  /** Whether a line that is being pasted was cut here, and what became of it (see `CutState`). */
  readonly cutState: CutState = (node) => {
    const id = node.attrs.id as string | null;
    if (!id || !this.clipboard.get(id)?.content.eq(node.content)) return null;
    const segment = this.script.layout().starts.get(id);
    if (!segment) return null;
    if (!segment.line) return 'gone';
    // It is there, so this makes a copy, unless a colleague brought it back after it was cut here.
    return segment.line.id === id && this.takenOut.has(id) ? 'returned' : null;
  };

  get syncedDoc(): PmNode | null {
    return this.synced;
  }

  private outgoing({ from, maps, pasted }: SyncState, state: EditorState, previous: EditorState): void {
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
    const before = this.saveSelection(previous);
    const deeds: Deed[] = [];
    this.held++;
    try {
      script.doc.transact(() => new Pen(script, this.onEdit ? deeds : null).apply(edit), this);
    } finally {
      this.held--;
    }
    for (const line of window.before) {
      if (!line.id || now.has(line.id)) continue;
      this.tookOut(line.id);
      this.shown.delete(line.id);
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
    if (deeds.length) this.onEdit?.(deeds, before);
  }

  // --- The caret and the selection ------------------------------------------------------------

  /** Tie a place in the editor to the characters beside it. */
  point(doc: PmNode, pos: number): Point {
    const $pos = doc.resolve(pos);
    const line = $pos.depth ? this.shown.get($pos.parent.attrs.id as string) : undefined;
    if (!line) return { left: null, right: null };
    return { left: leftOf(line, $pos.parentOffset), right: idAt(line.ids, $pos.parentOffset) };
  }

  saveSelection(state: EditorState): SavedSelection {
    return { anchor: this.point(state.doc, state.selection.anchor), head: this.point(state.doc, state.selection.head) };
  }

  /** Put the caret here after the next change of the shared script (used by Undo). */
  want(selection: SavedSelection | null): void {
    this.wanted = selection;
  }

  /** Whether the line that the caret was in has been taken out, so that the caret goes back if it returns. */
  get caretWaits(): boolean {
    return this.lost !== null;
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
    const position = (place: TextPlace | null) => place && positionOf(tr.doc, place);
    const set = (anchor: number, head: number) => {
      if (anchor === tr.selection.anchor && head === tr.selection.head && tr.selection instanceof TextSelection) return;
      tr.setSelection(TextSelection.create(tr.doc, anchor, head));
    };

    const wanted = this.wanted;
    this.wanted = null;
    for (const saved of [wanted, this.lost]) {
      const place = saved && this.locate(saved.head, 'caret');
      if (!place || (place.state === 'removed' && saved !== wanted)) continue;
      const head = position(place);
      if (head === null) continue;
      this.lost = null;
      set(head, head);
      // What Undo has changed can be far away.
      if (saved === wanted) tr.scrollIntoView();
      return;
    }

    const { empty } = state.selection;
    if (!before.head.left) {
      // The caret is in the empty line that only this page has.
      const own = findLine(tr.doc, null);
      if (own) set(own.pos + 1, own.pos + 1);
      return;
    }
    const backward = state.selection.head < state.selection.anchor;
    const place = this.locate(before.head, empty ? 'caret' : backward ? 'start' : 'end');
    const head = position(place);
    if (!place || head === null) return;
    if (place.state === 'removed') {
      // Its line has been taken out. Go back when it returns, unless the writer has gone elsewhere by then.
      if (empty) this.lost ??= before;
      return set(head, head);
    }
    if (empty) return set(head, head);
    const end = this.locate(before.anchor, backward ? 'end' : 'start');
    const anchor = end?.state === 'removed' ? null : position(end);
    if (anchor === null || !this.chosen || (backward ? anchor < head : anchor > head)) return set(head, head);
    const stays = this.largest(tr.doc, this.chosen, Math.min(anchor, head), Math.max(anchor, head));
    if (!stays) return set(head, head);
    if (backward) set(stays.to, stays.from);
    else set(stays.from, stays.to);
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
      // Lines in the middle that are as they were are selected as a whole.
      if (line && i > 0 && next && line === lines.get(id)) part.holds += node.content.size;
      else if (line) {
        mine ??= new IdSet(ids);
        let offset = i ? 0 : from - start;
        const pieces = partition(sliceIds(line.ids, offset, to - start), mine);
        const strange = i > 0 && !lines.has(id) && Boolean(old([...line.start, 1])) && !pieces.some((p) => p.shared);
        if (strange) close(edge);
        for (const { run, shared } of pieces) {
          const there = shared ? 0 : old(run);
          if (shared) part.holds += run[2];
          else if (there) {
            // The line break belongs to the line that it begins.
            if (!strange) close(offset ? start + offset : edge);
            part = { from: start + offset + there, to: from, holds: 0 };
          }
          offset += run[2];
        }
        if (next && (strange || part.from === end)) part = { from: next.pos + 1, to: from, holds: 0 };
      }
      edge = end;
    });
    close(to);
    return best.holds ? best : null;
  }
}

/** What this person selected, as it was then. */
interface Chosen {
  /** The lines that the selection touched. Those between the first and the last one are in it as a whole. */
  lines: ReadonlyMap<string | null, Line | null>;
  /** The characters in it. */
  ids: readonly IdRun[];
  /** How far everybody had written. */
  at: ReadonlyMap<number, number>;
}

/** Ties a binding to an editor. */
export function scriptSyncPlugin(binding: ScriptBinding): Plugin<SyncState> {
  return new Plugin<SyncState>({
    key: syncKey,
    state: {
      init: (_config, state) => ({ from: state.doc, maps: [], pasted: [] }),
      apply(tr, value) {
        if (tr.getMeta(FROM_SCRIPT)) return { from: tr.doc, maps: [], pasted: [] };
        const pasted = (tr.getMeta(lineIdsKey) as string[] | undefined) ?? [];
        if (!tr.docChanged) return pasted.length ? { ...value, pasted: [...value.pasted, ...pasted] } : value;
        // Start again from the last document that has been written to the shared script.
        if (binding.syncedDoc === tr.before) return { from: tr.before, maps: tr.mapping.maps, pasted };
        return { from: value.from, maps: [...value.maps, ...tr.mapping.maps], pasted: [...value.pasted, ...pasted] };
      },
    },
    props: {
      handleDOMEvents: {
        copy: (view) => (binding.clip(view.state), false),
        cut: (view) => (binding.clip(view.state), false),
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
