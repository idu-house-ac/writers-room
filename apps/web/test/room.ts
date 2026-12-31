// A writers' room for tests: several people with real editor states, a server, and a network that
// delivers messages late or not at all. No DOM is needed.
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Plugin, type PluginView, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model';
import * as Y from 'yjs';
import { Pen, ScriptDoc, isUntidy, runsText, tidy, type MarkName, type ScriptLine } from '@writers-room/shared/script';
import { FEATURE_PROFILE, pastedText, type ElementType } from '@writers-room/shared';
import { clipboardPlugin, isWhole, moveSelected, putIn, putInText, type Pasted } from '../src/editor/clipboard';
import { enterCommand } from '../src/editor/commands';
import { baseExtensions } from '../src/editor/elements';
import { ScriptBinding, scriptSyncPlugin } from '../src/editor/sync/binding';
import { FROM_SCRIPT, lineIdsPlugin } from '../src/editor/sync/ids';
import { allLines } from '../src/editor/sync/lines';
import { ScriptUndo } from '../src/editor/sync/undo';

export const schema = getSchema(baseExtensions);

/** The parts of ProseMirror's EditorView that plugins use, without a page behind them. */
export class TestView {
  readonly dom = { ownerDocument: new EventTarget(), closest: () => null, querySelectorAll: () => [] };
  state: EditorState;
  focused = false;
  /** Nobody else is there: what somebody does here must stay exactly as they did it. */
  exact = false;
  private readonly views: PluginView[] = [];

  constructor(plugins: Plugin[]) {
    this.state = EditorState.create({ schema, plugins });
    for (const plugin of plugins) if (plugin.spec.view) this.views.push(plugin.spec.view(this as unknown as EditorView));
  }

  dispatch(tr: Transaction): void {
    const previous = this.state;
    this.state = previous.apply(tr);
    const { doc } = this.state;
    for (const view of this.views) view.update?.(this as unknown as EditorView, previous);
    if (this.exact && !tr.getMeta(FROM_SCRIPT) && !this.state.doc.eq(doc)) throw new Error(`the script does not read like the page: ${this.state.doc}, not ${doc}`);
  }

  hasFocus(): boolean {
    return this.focused;
  }
}

/** What is on the clipboard after copying: `whole` = lines from their beginning to their end. */
export interface Copied {
  slice: Slice;
  whole: boolean;
}

export class Person {
  readonly doc = new Y.Doc();
  readonly script: ScriptDoc;
  readonly binding: ScriptBinding;
  readonly undo: ScriptUndo;
  readonly view: TestView;
  online = false;
  toServer: Uint8Array[] = [];
  fromServer: Uint8Array[] = [];
  /** Pretend time, so that tests decide who is "typing right now". */
  clock = 0;
  /** A caret or a selection that the browser has not told the editor of yet. */
  selecting: (() => void) | null = null;
  /** The lines that somebody had moved when the page changed the last time. */
  moved: ReadonlySet<string> = new Set();

  constructor(
    readonly name: string,
    readonly room: Room,
    client?: number,
  ) {
    if (client) this.doc.clientID = client;
    this.script = new ScriptDoc(this.doc);
    const hear = () => {
      const { selecting } = this;
      this.selecting = null;
      selecting?.();
    };
    this.binding = new ScriptBinding(this.script, { now: () => this.clock, hear, steady: (_host, work, _next, { moved }) => ((this.moved = moved), work()) });
    this.undo = new ScriptUndo(this.binding);
    this.view = new TestView([lineIdsPlugin(this.binding.cutState), scriptSyncPlugin(this.binding), clipboardPlugin(FEATURE_PROFILE, () => undefined)]);
    this.binding.flush();
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'network' && this.online) this.toServer.push(update);
    });
  }

  get state(): EditorState {
    return this.view.state;
  }

  connect(): void {
    this.online = true;
    this.toServer = [Y.encodeStateAsUpdate(this.doc, Y.encodeStateVector(this.room.doc))];
    this.fromServer = [Y.encodeStateAsUpdate(this.room.doc, Y.encodeStateVector(this.doc))];
  }

  disconnect(): void {
    this.online = false;
    this.toServer = [];
    this.fromServer = [];
  }

  /** Let one message through, in each direction it was asked for. */
  send(): boolean {
    const update = this.toServer.shift();
    if (update) Y.applyUpdate(this.room.doc, update, this);
    return Boolean(update);
  }

  receive(): boolean {
    const update = this.fromServer.shift();
    if (update) Y.applyUpdate(this.doc, update, 'network');
    return Boolean(update);
  }

  // --- What a person does at the keyboard ---

  get lines(): { id: string | null; element: ElementType; text: string; pos: number }[] {
    return allLines(this.state.doc).map((l) => ({ id: l.id, element: l.node.attrs.element as ElementType, text: l.node.textContent, pos: l.pos }));
  }

  get caret(): { id: string | null; offset: number; row: number; text: string } {
    const { $head } = this.state.selection;
    return { id: $head.parent.attrs.id as string | null, offset: $head.parentOffset, row: $head.index(0), text: $head.parent.textContent };
  }

  /** The script with a | at the caret, as in "one / tw|o". */
  get picture(): string {
    const { row, offset } = this.caret;
    return this.lines.map((l, i) => (i === row ? `${l.text.slice(0, offset)}|${l.text.slice(offset)}` : l.text)).join(' / ');
  }

  /** Put the caret somewhere, or select something. Whoever goes on selecting from the same place holds Shift. */
  goTo(row: number, offset: number, toRow = row, toOffset = offset, click = false, shift?: boolean): void {
    const at = (r: number, o: number) => this.lines[r]!.pos + 1 + o;
    this.view.focused = true;
    const plugin = this.state.plugins.find(({ props }) => props.handleDOMEvents?.mousedown)!;
    const { mousedown, keydown } = plugin.props.handleDOMEvents!;
    const view = this.view as unknown as EditorView;
    const shiftKey = shift ?? (at(row, offset) === this.state.selection.anchor && at(row, offset) !== at(toRow, toOffset));
    if (click) mousedown!.call(plugin, view, { shiftKey } as MouseEvent);
    else keydown!.call(plugin, view, { key: 'ArrowLeft', shiftKey } as KeyboardEvent);
    this.view.dispatch(this.state.tr.setSelection(TextSelection.create(this.state.doc, at(row, offset), at(toRow, toOffset))));
  }

  /** Put the caret somewhere with the mouse. */
  click(row: number, offset: number): void {
    this.goTo(row, offset, row, offset, true);
  }

  type(text: string): void {
    this.view.focused = true;
    for (const char of text) this.view.dispatch(this.state.tr.insertText(char));
  }

  enter(): void {
    this.undo.pause();
    enterCommand(FEATURE_PROFILE)(this.state, (tr) => this.view.dispatch(tr));
  }

  backspace(): void {
    const { tr } = this.state;
    const { $from, empty } = tr.selection;
    if (!empty) tr.deleteSelection();
    else if ($from.parentOffset > 0) tr.delete($from.pos - 1, $from.pos);
    else if ($from.index(0) > 0) {
      const above = this.state.doc.child($from.index(0) - 1);
      if (above.content.size) tr.join($from.before(1));
      else tr.delete($from.before(1) - above.nodeSize, $from.before(1));
    } else return;
    this.view.dispatch(tr);
  }

  setElement(element: ElementType): void {
    const { $from } = this.state.selection;
    this.view.dispatch(this.state.tr.setNodeAttribute($from.before(1), 'element', element));
  }

  /** Switch bold, italic or underline on or off for what is selected. */
  mark(name: MarkName): void {
    const { from, to } = this.state.selection;
    const type = schema.marks[name]!;
    const { tr } = this.state;
    if (this.state.doc.rangeHasMark(from, to, type)) tr.removeMark(from, to, type);
    else tr.addMark(from, to, type.create());
    this.view.dispatch(tr);
  }

  /** Copy what is selected; the result can be given to `insert`. */
  copy(): Copied {
    this.binding.clip(this.state);
    const { selection } = this.state;
    const slice = selection.content();
    return { slice, whole: isWhole(slice, selection) || this.binding.isAllOf(this.state) };
  }

  /** Put copied text in place of what is selected. */
  insert({ slice, whole }: Copied): void {
    putIn(this.view, slice, FEATURE_PROFILE, whole, false);
  }

  /** Put text from another program in place of what is selected, as one step. Says what has come of it. */
  insertText(text: string, plain = false): Pasted | null {
    this.undo.pause();
    const shown = text.split(/\n+/).map((line) => (line ? [{ text: line }] : []));
    const pasted = putInText(this.view, pastedText(shown, text, false), FEATURE_PROFILE, plain, false);
    this.undo.pause();
    return pasted;
  }

  /** Cut what is selected, as a browser does it. */
  cutSelected(): Copied {
    this.binding.toEnd(this.view);
    const copied = this.copy();
    this.view.dispatch(this.state.tr.deleteSelection().setMeta('uiEvent', 'cut'));
    return copied;
  }

  /** Replace a word everywhere, all in one step. */
  replaceAll(word: string, by: string): void {
    const { tr } = this.state;
    for (const { pos, text } of this.lines.reverse()) {
      for (let at = text.lastIndexOf(word); at >= 0; at = at ? text.lastIndexOf(word, at - 1) : -1) tr.insertText(by, pos + 1 + at, pos + 1 + at + word.length);
    }
    this.view.dispatch(tr);
  }

  /** Drag what is selected with the mouse and drop it somewhere else. */
  drop(row: number, offset: number): void {
    this.binding.toEnd(this.view);
    this.binding.clip(this.state);
    moveSelected(this.view, this.lines[row]!.pos + 1 + offset, FEATURE_PROFILE);
  }

  /**
   * Take whole lines out; the result can be given to `paste`. They are selected up to the beginning of
   * the next line, or only to the end of the last one: then an empty line stays (`leaves`).
   */
  cut(row: number, count = 1, leaves = false): PmNode[] {
    const lines = allLines(this.state.doc).slice(row, row + count);
    const last = lines[lines.length - 1]!;
    if (lines.length === this.state.doc.childCount) return [];
    if (leaves || row + count >= this.state.doc.childCount) this.goTo(row, 0, row + lines.length - 1, last.node.content.size);
    else this.goTo(row, 0, row + count, 0);
    if (leaves) this.cutSelected();
    else {
      this.binding.clip(this.state);
      this.view.dispatch(this.state.tr.delete(lines[0]!.pos, last.pos + last.node.nodeSize));
    }
    return lines.map((l) => l.node);
  }

  /** Paste whole lines in front of a line, or in place of it when it is empty. */
  paste(row: number, nodes: PmNode[]): void {
    if (!nodes.length) return;
    const there = this.lines[row];
    if (!there) {
      const pos = this.state.doc.content.size;
      const tr = this.state.tr.insert(pos, nodes);
      // Afterwards nothing is selected any more.
      if (!this.state.selection.empty) tr.setSelection(TextSelection.create(tr.doc, pos + 1));
      return this.view.dispatch(tr);
    }
    this.goTo(row, 0);
    const lines = there.text ? [...nodes, schema.nodes.line!.create()] : nodes;
    this.insert({ slice: new Slice(Fragment.from(lines), 1, 1), whole: true });
  }

  /** Ids of a scene's lines, given the row of its heading. */
  scene(row: number): string[] {
    const { lines } = this;
    let end = row + 1;
    while (end < lines.length && lines[end]!.element !== 'sceneHeading') end++;
    return lines.slice(row, end).flatMap((l) => (l.id ? [l.id] : []));
  }

  /** Drag the scene whose heading is in `row` to stand after another line (null = the top). */
  dragScene(row: number, after: string | null): void {
    const ids = this.scene(row);
    this.undo.run((pen) => pen.move(ids, after));
  }
}

export class Room {
  doc = new Y.Doc();
  script = new ScriptDoc(this.doc);
  readonly people: Person[] = [];
  /** What the server would still have if it died now. */
  private stored: Uint8Array;

  /** `tidies`: whether the server tidies up right after a change. It always does when everything has arrived. */
  constructor(lines: readonly ScriptLine[] = [], private readonly tidies = () => false) {
    if (lines.length) this.goBack(lines);
    this.stored = Y.encodeStateAsUpdate(this.doc);
    this.serve();
  }

  private serve(): void {
    this.doc.on('afterAllTransactions', () => {
      if (isUntidy(this.script) && this.tidies()) this.tidy();
    });
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      for (const person of this.people) if (person.online && person !== origin) person.fromServer.push(update);
    });
  }

  store(): void {
    this.stored = Y.encodeStateAsUpdate(this.doc);
  }

  /** The server dies and starts again. It has only what it had stored, and nobody is connected. */
  restart(): void {
    this.doc = new Y.Doc();
    this.script = new ScriptDoc(this.doc);
    Y.applyUpdate(this.doc, this.stored);
    this.serve();
    for (const person of this.people) person.disconnect();
  }

  /** `client` is the person's Yjs id; it decides the order of things written at the same moment. */
  join(name: string, client?: number): Person {
    const person = new Person(name, this, client);
    this.people.push(person);
    person.connect();
    this.settle();
    return person;
  }

  /** Make the script read like one of its versions, as the server does it. */
  goBack(version: readonly ScriptLine[]): void {
    this.doc.transact(() => new Pen(this.script, null, 'placed').rewrite(version));
  }

  /** How often the server had something to tidy up. */
  tidied = 0;

  /** What the server does by itself now and then. Nobody may see anything of it. */
  tidy(): void {
    this.tidied++;
    const before = JSON.stringify(this.script.read());
    this.doc.transact(() => tidy(this.script), 'tidy');
    if (JSON.stringify(this.script.read()) !== before) throw new Error(`tidying changed the script: ${before}  →  ${JSON.stringify(this.script.read())}`);
    if (isUntidy(this.script)) throw new Error('tidying left something untidy');
  }

  /** Deliver everything that is on its way. Repairs must come to rest: two programs may never keep correcting each other. */
  settle(): void {
    let answers = 0;
    for (let busy = true; busy; ) {
      busy = false;
      for (const person of this.people) {
        while (person.send()) busy = true;
        const before = person.toServer.length;
        while (person.receive()) busy = true;
        if (person.toServer.length > before && ++answers > 25) throw new Error('repairs never come to rest');
      }
      if (!busy && isUntidy(this.script)) {
        this.tidy();
        busy = true;
      }
    }
  }

  /** What everybody keeps up to date must be the same as what they would find by reading everything afresh. */
  check(): void {
    for (const script of [this.script, ...this.people.map((p) => p.script)]) {
      const told = (s: ScriptDoc) => {
        const { lines, segments, order } = s.layout();
        return JSON.stringify([
          lines.map(({ id, element, runs, ids, parts }) => [id, element, runs, ids, parts.map((p) => [p.id, p.offset])]),
          segments.map((p) => [p.id, p.off, p.twin, p.goneWith?.id, p.extra, p.marks, p.index, p.line?.id]),
          order.map((p) => [p.id, p.place]),
        ]);
      };
      const reader = new ScriptDoc(script.doc);
      const [kept, fresh] = [told(script), told(reader)];
      reader.destroy();
      if (kept !== fresh) throw new Error(`the layout is out of date: ${kept}\n≠ ${fresh}`);
    }
  }

  get text(): string {
    return this.script.read().map((l) => runsText(l.runs)).join(' / ');
  }
}

export const L = (id: string, text: string, element: ElementType = 'action'): ScriptLine => ({ id, element, runs: text ? [{ text }] : [] });
