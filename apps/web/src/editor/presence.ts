// Who else is in this script and where: colleagues' carets and selections on the page.
//
// A caret is sent as the characters beside it, not as a number, so it is right on every screen
// whatever is being written elsewhere. Names and colours come from other people's browsers through
// the server; nothing in them is trusted to be well-formed.
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { breakPlaces } from '@writers-room/shared';
import { isFirefox, isMac, isWebKit } from '../lib/browser';
import type { Point, SavedSelection, ScriptBinding } from './sync/binding';
import { positionOf } from './sync/lines';
import { LOOK_MS } from './patience';
import { hearCaret, keepSteady } from './steady';

export interface Collaborator {
  clientId: number;
  id: string;
  name: string;
  color: string;
  /** Position of the caret in the document, when known. */
  pos: number | null;
  /** The other end of the selection; the same as `pos` when there is only a caret. */
  anchor: number | null;
  /** Spaces between the last word and a caret at the end of its line (see `draw`). */
  behind: number;
}

/** The part of a Yjs Awareness that is used here. */
export interface Presence {
  readonly clientID: number;
  getStates(): Map<number, Record<string, unknown>>;
  setLocalStateField(field: string, value: unknown): void;
  on(event: 'change', listener: () => void): void;
  off(event: 'change', listener: () => void): void;
}

type Person = Omit<Collaborator, 'pos' | 'anchor' | 'behind'> & { cursor: SavedSelection | null };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function charId(value: unknown): Point['left'] {
  return Array.isArray(value) && value.length === 2 && value.every((n) => Number.isSafeInteger(n) && n >= 0) ? (value as [number, number]) : null;
}

const pointOf = (value: unknown): Point => (isRecord(value) ? { left: charId(value.left), right: charId(value.right) } : { left: null, right: null });

/** Read what somebody's browser tells about them, or null when it makes no sense. */
export function readPerson(clientId: number, state: unknown): Person | null {
  if (!isRecord(state) || !isRecord(state.user) || typeof state.user.id !== 'string') return null;
  const { id, name, color } = state.user;
  const { cursor } = state;
  return {
    clientId,
    id,
    name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : 'Someone',
    color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#888888',
    cursor: isRecord(cursor) ? { anchor: pointOf(cursor.anchor), head: pointOf(cursor.head) } : null,
  };
}

interface PresenceState {
  people: Collaborator[];
  /** Whom the page does not show until a letter is done (see `hideColleagues`). */
  hidden: ReadonlySet<number>;
  decorations: DecorationSet;
}

export const presenceKey = new PluginKey<PresenceState>('presence');

/** Everybody else who is in this script now. */
export const collaborators = (state: EditorState): Collaborator[] => presenceKey.getState(state)?.people ?? [];

/** Not to show those who are in these words, or right beside them, while a letter is being composed in their place. Says whether there is anybody. */
export function hideColleagues(tr: Transaction, state: EditorState, from: number, to: number): boolean {
  const hidden = collaborators(state).filter(({ pos, anchor, behind }) => pos !== null && Math.min(pos - behind, anchor ?? pos) <= to && Math.max(pos, anchor ?? pos) >= from);
  if (hidden.length) tr.setMeta(presenceKey, { hidden: new Set(hidden.map(({ clientId }) => clientId)) } satisfies Partial<PresenceState>);
  return hidden.length > 0;
}

function caretDom({ clientId, name, color, behind }: Collaborator): HTMLElement {
  const caret = document.createElement('span');
  caret.className = 'remote-caret';
  caret.dataset.who = String(clientId);
  caret.style.setProperty('--c', color);
  caret.style.setProperty('--behind', String(behind));
  const label = document.createElement('span');
  label.className = 'remote-caret-label';
  // Chrome (159) counts the letters in front of one that is being composed, and would count these too. In WebKit a double
  // click on the word in front of them would choose nothing. Firefox does neither.
  if (isFirefox) label.textContent = name;
  else label.dataset.name = name;
  caret.append(label);
  return caret;
}

/** How many spaces stand right in front of a caret, unless a word begins there. */
function spacesBefore(doc: PmNode, pos: number): number {
  const { parent, parentOffset } = doc.resolve(pos);
  const text = parent.textContent;
  return /^[^ ]/.test(text.slice(parentOffset)) ? 0 : / *$/.exec(text.slice(0, parentOffset))![0].length;
}

/** Whether a line may end where a caret is, with no space there. In Firefox a caret with a name takes that away, unless it says so itself. */
function isAtBreak(doc: PmNode, pos: number): boolean {
  const { parent, parentOffset } = doc.resolve(pos);
  const text = parent.textContent;
  return parentOffset > 0 && parentOffset < text.length && text[parentOffset - 1] !== ' ' && breakPlaces(text).includes(parentOffset);
}

/** On the carets that stand there already. One that is made anew changes what others in the same line have chosen, in Chrome (159). */
function markBreaks({ dom, state }: EditorView): void {
  for (const caret of dom.querySelectorAll<HTMLElement>('.remote-caret')) {
    const person = collaborators(state).find(({ clientId }) => String(clientId) === caret.dataset.who);
    caret.classList.toggle('at-break', typeof person?.pos === 'number' && isAtBreak(state.doc, person.pos));
  }
}

/**
 * A click at the beginning of a row or behind the end of a line, and Home, take the caret of Firefox (162) into that of a
 * colleague who stands there. What somebody writes then goes nowhere, and the editor does not hear of it.
 */
export function leaveColleague({ dom, composing }: Pick<EditorView, 'dom' | 'composing'>): void {
  const caret = dom.ownerDocument.getSelection();
  const at = caret?.isCollapsed && !composing ? caret.focusNode : null;
  const colleague = (at instanceof Element ? at : at?.parentElement)?.closest('.remote-caret');
  const line = colleague?.closest('[data-element]');
  if (!line || !dom.contains(line)) return;
  const texts = textsOf(line);
  const after = texts.filter((text) => colleague!.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING);
  const before = texts[texts.length - after.length - 1];
  // Who stands behind spaces is drawn in front of them.
  let left = Math.max(...sideBySide(colleague!).map((each) => Number(each.style.getPropertyValue('--behind'))));
  if (left && after.length) {
    const text = after.find(({ length }) => left <= length || void (left -= length)) ?? after.at(-1)!;
    caret!.collapse(text, Math.min(left, text.length));
  }
  // From behind a colleague at the end of a line, Home would lead into their caret again.
  else if (before && !after.length) caret!.collapse(before, before.length);
  else caret!.collapse(colleague!.parentNode, [...colleague!.parentNode!.childNodes].indexOf(colleague!) + 1);
}

/** The texts of a line of the script, without what the page shows between them. */
function textsOf(line: Element): Text[] {
  const walker = line.ownerDocument.createTreeWalker(line, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
    if (node instanceof Text) return NodeFilter.FILTER_ACCEPT;
    return (node as Element).matches('.ProseMirror-widget') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  });
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  return texts;
}

const isColleague = (node: Node | null | undefined): node is HTMLElement => node instanceof HTMLElement && node.matches('.remote-caret');

/** The carets of all who stand at the same place. */
function sideBySide(colleague: Element): HTMLElement[] {
  let first: Node = colleague;
  while (isColleague(first.previousSibling)) first = first.previousSibling;
  const all: HTMLElement[] = [];
  for (let each: Node | null = first; isColleague(each); each = each.nextSibling) all.push(each);
  return all;
}

/**
 * Right behind a colleague at the end of words in bold, the browser has the caret in no text. From there WebKit takes the
 * whole script for the row: Home and End go to its ends, with Shift they choose all of it, and Down leads out of it. In
 * Firefox, Home and End do nothing. The end of the text in front of the colleague is the same place, and from there all is well.
 * Where a new row begins, that would be the end of the row above, and it is the beginning of the text behind the colleague.
 */
export function goBeforeColleague({ dom, composing }: Pick<EditorView, 'dom' | 'composing'>): void {
  const caret = dom.ownerDocument.getSelection();
  if (composing || !caret?.anchorNode || !caret.focusNode) return;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = caret;
  const [anchor, focus] = [textBeside(anchorNode, anchorOffset), textBeside(focusNode, focusOffset)];
  if (anchor || focus) caret.setBaseAndExtent(...(anchor ?? [anchorNode, anchorOffset]), ...(focus ?? [focusNode, focusOffset]));
}

/** The same place in the text around the colleagues that stand in front of it. */
function textBeside(node: Node, offset: number): [Text, number] | null {
  let at: Node | null | undefined = node instanceof Element ? node.childNodes[offset - 1] : null;
  if (!isColleague(at)) return null;
  const colleague = at;
  while (isColleague(at)) at = at.previousSibling;
  while (at instanceof Element && !at.matches('.ProseMirror-widget')) at = at.lastChild;
  if (!(at instanceof Text)) return null;
  const texts = textsOf(colleague.closest('[data-element]')!);
  const next = texts[texts.indexOf(at) + 1];
  return next && isRowBetween(at, next) ? [next, 0] : [at, at.length];
}

/** Whether a new row begins between two texts, and not a new page. */
function isRowBetween(text: Text, next: Text): boolean {
  const range = text.ownerDocument.createRange();
  range.setStartAfter(text);
  range.setEndBefore(next);
  if (range.cloneContents().querySelector('.page-break')) return false;
  const letter = (node: Text, from: number) => {
    range.setStart(node, from);
    range.setEnd(node, from + 1);
    return range.getBoundingClientRect();
  };
  const { top, bottom } = letter(next, 0);
  return (top + bottom) / 2 > letter(text, text.length - 1).bottom;
}

/**
 * Spaces at the end of a full row take no room, but anything that stands behind them begins a new row.
 * So a caret behind or between them goes into the page in front of them, and the style sheet moves it to
 * its place.
 */
function draw(doc: PmNode, people: readonly Collaborator[], hidden: PresenceState['hidden']): DecorationSet {
  const decorations: Decoration[] = [];
  for (const person of people) {
    const { pos, anchor, behind, clientId, name, color } = person;
    if (pos === null || hidden.has(clientId)) continue;
    decorations.push(Decoration.widget(pos - behind, () => caretDom(person), { side: -1, relaxedSide: true, key: `caret-${clientId}-${color}-${name}-${behind}`, ignoreSelection: true }));
    if (anchor !== null && anchor !== pos) decorations.push(Decoration.inline(Math.min(anchor, pos), Math.max(anchor, pos), { class: 'remote-selection', style: `--c: ${color}` }));
  }
  return DecorationSet.create(doc, decorations);
}

const sameAs = (a: readonly Collaborator[], b: readonly Collaborator[]) =>
  a.length === b.length && a.every((p, i) => (Object.keys(p) as (keyof Collaborator)[]).every((key) => p[key] === b[i]![key]));

/** Shows where colleagues are, and tells them where this person is. */
export function remoteCaretsPlugin(binding: ScriptBinding, presence: Presence): Plugin<PresenceState> {
  const located = ({ doc }: EditorState): Collaborator[] => {
    const position = (point: Point) => {
      const place = binding.locate(point, 'caret');
      return place && positionOf(doc, place);
    };
    const people: Collaborator[] = [];
    for (const [clientId, state] of presence.getStates()) {
      const person = clientId === presence.clientID ? null : readPerson(clientId, state);
      if (!person) continue;
      const { cursor, ...rest } = person;
      const pos = cursor && position(cursor.head);
      people.push({ ...rest, pos, anchor: cursor && position(cursor.anchor), behind: pos ? spacesBefore(doc, pos) : 0 });
    }
    return people.sort((a, b) => a.clientId - b.clientId);
  };

  return new Plugin<PresenceState>({
    key: presenceKey,
    state: {
      init(_config, state) {
        const people = located(state);
        return { people, hidden: new Set(), decorations: draw(state.doc, people, new Set()) };
      },
      apply(tr, previous) {
        const meta = tr.getMeta(presenceKey) as Partial<PresenceState> | undefined;
        if (!meta && (!tr.docChanged || !previous.people.length)) return previous;
        // Good enough for this moment; `update` below looks the places up in the script again.
        const map = (pos: number | null) => pos && tr.mapping.map(pos, -1);
        // Words that are taken out right in front of a caret take it along.
        let isGone = false;
        const decorations = previous.decorations.map(tr.mapping, tr.doc, { onRemove: () => void (isGone = true) });
        const people = previous.people.map((p) => {
          const pos = map(p.pos);
          return { ...p, pos, anchor: map(p.anchor), behind: pos && isGone ? spacesBefore(tr.doc, pos) : p.behind };
        });
        const next = { ...previous, people, ...meta };
        return { ...next, decorations: meta || isGone ? draw(tr.doc, next.people, next.hidden) : decorations };
      },
    },
    props: {
      decorations: (state) => presenceKey.getState(state)?.decorations,
      handleDOMEvents: {
        keydown(view, { key, ctrlKey }) {
          // On a Mac there are more such keys: Ctrl+A, Ctrl+E, Ctrl+N.
          if (isWebKit ? /^(Arrow|Home|End|Page)/.test(key) || (isMac && ctrlKey) : isFirefox && /^(Home|End|ArrowRight)$/.test(key)) goBeforeColleague(view);
          return false;
        },
      },
    },
    view(view) {
      let sent = '';
      /** Colleagues see where somebody is once that person has been in the text, also while they look something up elsewhere. */
      let seen = false;
      const tell = ({ state }: EditorView) => {
        seen ||= view.hasFocus();
        if (!seen) return;
        const cursor = binding.saveSelection(state);
        const text = JSON.stringify(cursor);
        if (text === sent) return;
        sent = text;
        presence.setLocalStateField('cursor', cursor);
      };
      const draws = (change: Partial<PresenceState>) => view.dispatch(view.state.tr.setMeta(presenceKey, change).setMeta('addToHistory', false));
      let watch: ReturnType<typeof setInterval> | undefined;
      /** Those who are not shown now come back when the letter is done. The editor still takes a moment then to put it in. */
      const waitForLetter = () => {
        let quiet = 0;
        watch ??= setInterval(() => {
          quiet = view.composing ? 0 : quiet + 1;
          if (quiet < 2) return;
          clearInterval(watch);
          watch = undefined;
          hearCaret(view);
          keepSteady(view, () => draws({ people: located(view.state), hidden: new Set() }));
        }, LOOK_MS);
      };
      const show = () => {
        if (view.isDestroyed || presenceKey.getState(view.state)!.hidden.size) return;
        const people = located(view.state);
        // A caret takes no room, but a script can also change its height because of one.
        if (!sameAs(people, collaborators(view.state))) keepSteady(view, () => draws({ people }));
      };
      const changed = () => {
        if (!view.isDestroyed) hearCaret(view);
        show();
      };
      presence.on('change', changed);
      markBreaks(view);
      // Before the editor hears of the caret.
      const { ownerDocument } = view.dom;
      const leave = () => leaveColleague(view);
      if (isFirefox) ownerDocument.addEventListener('selectionchange', leave, true);
      return {
        update(_view, previous) {
          if (presenceKey.getState(view.state)!.hidden.size) waitForLetter();
          if (view.state.doc !== previous.doc) show();
          if (collaborators(view.state) !== collaborators(previous)) markBreaks(view);
          tell(view);
        },
        destroy: () => {
          clearInterval(watch);
          presence.off('change', changed);
          ownerDocument.removeEventListener('selectionchange', leave, true);
        },
      };
    },
  });
}
