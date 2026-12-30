// Autocomplete from the script itself: character names on character lines, places and times of day on scene
// headings, extensions after "NAME (". It opens because of what this person types and never puts in something
// that they have not begun or picked.
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { EXTENSIONS, extractCharacters, extractLocations, extractTimes, SCENE_PREFIX, type FormatProfile } from '@writers-room/shared';
import { docBlocks } from './blocks';
import { currentBlock, enterAfterSuggestion, tabCommand } from './commands';
import { collaborators } from './presence';
import { FROM_SCRIPT } from './sync/ids';
import type { ScriptUndo } from './sync/undo';

export interface Suggestion {
  label: string;
  /** Replace the block text from this offset to the cursor with `label`. */
  replaceFrom: number;
  /** What this is the beginning of: after a place comes a time of day, and after INT. a place. */
  part: 'prefix' | 'place' | 'time' | 'name' | 'extension';
  /** This is what stands there already: a name that is known, or the words as they were typed. */
  typed: boolean;
}

export interface AutocompleteState {
  items: readonly Suggestion[];
  /** Which one is picked; -1 for none. */
  index: number;
  /**
   * Something has been typed since the last Esc in a line where names or places can be offered. Esc means "leave it like
   * that" there, whether or not there was anything to offer, so nobody has to look before pressing it.
   */
  fresh: boolean;
  /** A suggestion was taken a moment ago and a new line begun below it: the last step, which Backspace takes back together with the one before. */
  taken?: object;
}

export const autocompleteKey = new PluginKey<AutocompleteState>('autocomplete');

const PREFIXES = ['INT. ', 'EXT. ', 'INT./EXT. ', 'I/E '];
const MAX = 20;
const CLOSED: AutocompleteState = { items: [], index: -1, fresh: false };
const NOTHING: AutocompleteState = { ...CLOSED, fresh: true };

/** What is known that begins with these words. What is known itself comes first, and what is not known comes last, as it was typed. */
function matching(known: readonly string[], text: string, replaceFrom: number, part: Suggestion['part']): AutocompleteState {
  const words = text.toUpperCase();
  const item = (label: string, typed: boolean): Suggestion => ({ label, replaceFrom, part, typed });
  const longer = known.filter((label) => label.startsWith(words) && label !== words).slice(0, MAX);
  if (!longer.length) return NOTHING;
  const items = longer.map((label) => item(label, false));
  if (!words) return { items, index: -1, fresh: true };
  if (known.includes(words)) items.unshift(item(words, true));
  else if (part !== 'prefix' && part !== 'extension') items.push(item(words, true));
  return { items, index: 0, fresh: true };
}

/** `unfinished`: the lines in which colleagues are. A name can be only half written there. */
function suggestionsFor(state: EditorState, unfinished: ReadonlySet<unknown>): AutocompleteState {
  const info = state.selection.empty ? currentBlock(state) : null;
  if (!info?.atEnd || info.empty) return CLOSED;
  const text = info.node.textContent;
  // The line that is being written is not known yet.
  const here = state.selection.$from.index(0);
  const blocks = docBlocks(state.doc).blocks.filter((_, i) => i !== here && !unfinished.has(state.doc.child(i).attrs.id));

  if (info.type === 'character') {
    const paren = text.lastIndexOf('(');
    if (paren >= 0) return matching(EXTENSIONS, text.slice(paren), paren, 'extension');
    return matching(extractCharacters(blocks).map(({ name }) => name), text, 0, 'name');
  }

  if (info.type === 'sceneHeading') {
    // Places are counted in the text as it was typed; capitals can be longer.
    const prefix = SCENE_PREFIX.exec(text)?.[0];
    if (!prefix || !/\s$/.test(prefix)) return matching(PREFIXES, text, 0, 'prefix');
    const rest = text.slice(prefix.length);
    const dash = rest.lastIndexOf(' - ');
    if (dash >= 0) return matching(extractTimes(blocks), rest.slice(dash + 3), prefix.length + dash + 3, 'time');
    return matching(extractLocations(blocks).map(({ location }) => location), rest, prefix.length, 'place');
  }
  return CLOSED;
}

/** The carets of colleagues are only known for the script as it was before this change. */
const linesOfColleagues = (state: EditorState) => new Set(collaborators(state).flatMap(({ pos }) => (pos === null ? [] : [state.doc.resolve(pos).parent.attrs.id as unknown])));

/** The line that the caret is at the end of, with its words. */
function writing(state: EditorState): { id: unknown; text: string } | null {
  const info = state.selection.empty ? currentBlock(state) : null;
  return info?.atEnd ? { id: info.node.attrs.id as unknown, text: info.node.textContent } : null;
}

/** Whether something was put in, and not only taken out. */
const putsIn = (tr: Transaction) =>
  tr.mapping.maps.some((map) => {
    let more = false;
    map.forEach((_from, _to, from, to) => void (more ||= to > from));
    return more;
  });

/** The rest of what is picked, in grey behind the caret: it shows what Enter would make of the line. */
function ghost(state: EditorState): DecorationSet | null {
  const { items, index } = autocompleteKey.getState(state)!;
  const info = currentBlock(state);
  const item = items[index];
  if (!item || item.typed || !info) return null;
  const typed = info.node.textContent.slice(item.replaceFrom).toUpperCase();
  return DecorationSet.create(state.doc, [Decoration.node(info.before, info.after, { 'data-rest': item.label.slice(typed.length).trimEnd() })]);
}

export function autocompletePlugin(profile: FormatProfile, undo: Pick<ScriptUndo, 'pause' | 'last' | 'undo'>): Plugin<AutocompleteState> {
  /** Puts in what is picked. In a heading one goes on in the same line until the time of day is there. True when that was all. */
  const accept = (view: EditorView): boolean => {
    const { items, index } = autocompleteKey.getState(view.state)!;
    const info = currentBlock(view.state);
    const item = items[index];
    if (!item || !info) return false;
    const { tr } = view.state;
    if (item.typed) {
      view.dispatch(tr.setMeta(autocompleteKey, CLOSED));
      return false;
    }
    undo.pause();
    view.dispatch(tr.insertText(item.part === 'place' ? `${item.label} - ` : item.label, info.before + 1 + item.replaceFrom, view.state.selection.from).scrollIntoView());
    undo.pause();
    return item.part === 'prefix' || item.part === 'place';
  };
  return new Plugin<AutocompleteState>({
    key: autocompleteKey,
    state: {
      init: () => CLOSED,
      apply(tr, prev, old, state) {
        const next = tr.getMeta(autocompleteKey) as AutocompleteState | undefined;
        if (next) return next;
        if (!tr.docChanged && !tr.selectionSet) return prev;
        const [before, now] = [writing(old), writing(state)];
        const sameLine = now !== null && before?.id === now.id;
        // Not what a colleague or Undo has changed, and not after letters were only taken out: that is how something is corrected.
        const mine = tr.docChanged && !tr.getMeta(FROM_SCRIPT) && !tr.getMeta('uiEvent');
        if (mine && putsIn(tr) && now && (tr.getMeta('inputRule') || (currentBlock(old)?.node.attrs.id === now.id && currentBlock(old)!.node.textContent !== now.text))) return suggestionsFor(state, linesOfColleagues(old));
        if (sameLine && before!.text === now.text) return prev;
        return tr.getMeta(FROM_SCRIPT) && prev.taken ? { ...CLOSED, taken: prev.taken } : CLOSED;
      },
    },
    props: {
      decorations: ghost,
      attributes: (state) => {
        const st = autocompleteKey.getState(state)!;
        const list: Record<string, string> = st.items.length ? { 'aria-controls': LIST_ID } : {};
        return st.index >= 0 ? { ...list, 'aria-activedescendant': rowId(st.index) } : list;
      },
      handleKeyDown(view, event) {
        const st = autocompleteKey.getState(view.state);
        if (!st || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
        if (event.key === 'Escape' && st.fresh) {
          // The rest of the page would take it for "close Find", or "leave focus mode".
          event.stopPropagation();
          view.dispatch(view.state.tr.setMeta(autocompleteKey, CLOSED));
          return true;
        }
        if (event.key === 'Backspace' && st.taken && st.taken === undo.last) {
          // Enter took something that was not meant. What was typed is back, with the caret behind it.
          undo.undo(view.state);
          undo.undo(view.state);
          return true;
        }
        if (!st.items.length) return false;
        const pick = (index: number) => view.dispatch(view.state.tr.setMeta(autocompleteKey, { ...st, index }));
        const { length } = st.items;
        switch (event.key) {
          case 'ArrowDown':
            pick((st.index + 1) % length);
            return true;
          case 'ArrowUp':
            pick(st.index > 0 ? st.index - 1 : length - 1);
            return true;
          case 'Tab':
          case 'Enter':
            // With nothing picked, or with what is there already, the key does what it always does.
            if (st.index < 0 || st.items[st.index]!.typed) {
              accept(view);
              return false;
            }
            if (accept(view)) return true;
            const { last } = undo;
            const isDone = (event.key === 'Tab' ? tabCommand(profile) : enterAfterSuggestion(profile))(view.state, view.dispatch);
            if (undo.last !== last) view.dispatch(view.state.tr.setMeta(autocompleteKey, { ...CLOSED, taken: undo.last }));
            return isDone;
        }
        return false;
      },
    },
    view: (view) => new AutocompleteView(view, accept),
  });
}

const LIST_ID = 'script-suggestions';
const rowId = (index: number) => `${LIST_ID}-${index}`;

/** So far from the line, and from the edge of the window. */
const GAP = 4;

class AutocompleteView {
  private readonly el: HTMLDivElement;
  /** Says what is picked to somebody who cannot see the list. */
  private readonly voice: HTMLDivElement;
  private shown: AutocompleteState = CLOSED;

  constructor(
    private readonly view: EditorView,
    accept: (view: EditorView) => boolean,
  ) {
    this.el = document.createElement('div');
    this.el.id = LIST_ID;
    this.el.className = 'autocomplete';
    this.el.setAttribute('role', 'listbox');
    this.el.setAttribute('aria-label', 'Suggestions');
    this.el.hidden = true;
    this.voice = document.createElement('div');
    this.voice.className = 'sr-only';
    this.voice.setAttribute('role', 'status');
    document.body.append(this.el, this.voice);
    this.el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const row = (e.target as HTMLElement).closest<HTMLElement>('[role=option]');
      if (!row) return;
      view.dispatch(view.state.tr.setMeta(autocompleteKey, { ...autocompleteKey.getState(view.state)!, index: Number(row.dataset.index) }));
      accept(view);
      view.focus();
    });
    // The list stays at its line when the page is scrolled.
    window.addEventListener('scroll', this.follow, true);
    window.addEventListener('resize', this.place);
    view.dom.addEventListener('focus', this.update);
    view.dom.addEventListener('blur', this.update);
    this.update();
  }

  readonly update = () => {
    const { view, el } = this;
    const st = view.hasFocus() ? autocompleteKey.getState(view.state)! : CLOSED;
    if (st !== this.shown) {
      if (st.items !== this.shown.items) el.replaceChildren(...st.items.map(row));
      [...el.children].forEach((child, i) => child.setAttribute('aria-selected', String(i === st.index)));
      this.shown = st;
      const picked = st.items[st.index];
      this.voice.textContent = picked ? `${picked.label.trim()}, ${st.index + 1} of ${st.items.length}${picked.typed ? '' : '. Enter takes it.'}` : st.items.length ? `${st.items.length} suggestions` : '';
      this.place();
      el.children[st.index]?.scrollIntoView({ block: 'nearest' });
    } else this.place();
  };

  private readonly follow = (e: Event) => {
    if (e.target !== this.el) this.place();
  };

  /** Below the line that is being written, or above it where there is no room below. */
  private readonly place = () => {
    const { view, el, shown } = this;
    el.hidden = !shown.items.length;
    if (el.hidden) return;
    const line = view.coordsAtPos(view.state.selection.from);
    const paper = view.dom.closest('.paper-scroll')?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    el.hidden = line.bottom < paper.top || line.top > paper.bottom;
    if (el.hidden) return;
    el.style.maxHeight = '';
    const { height, width } = el.getBoundingClientRect();
    const [below, above] = [window.innerHeight - line.bottom - 2 * GAP, line.top - 2 * GAP];
    const isAbove = height > below && above > below;
    const room = Math.min(height, isAbove ? above : below);
    el.style.maxHeight = `${room}px`;
    el.style.left = `${Math.max(GAP, Math.min(line.left, window.innerWidth - width - GAP))}px`;
    el.style.top = `${isAbove ? line.top - GAP - room : line.bottom + GAP}px`;
  };

  destroy() {
    window.removeEventListener('scroll', this.follow, true);
    window.removeEventListener('resize', this.place);
    this.view.dom.removeEventListener('focus', this.update);
    this.view.dom.removeEventListener('blur', this.update);
    this.el.remove();
    this.voice.remove();
  }
}

function row({ label, typed, part }: Suggestion, index: number, all: readonly Suggestion[]): HTMLElement {
  const el = document.createElement('div');
  el.id = rowId(index);
  el.className = 'ac-item';
  el.setAttribute('role', 'option');
  el.dataset.index = String(index);
  el.textContent = label.trim();
  if (typed && index === all.length - 1) {
    const note = document.createElement('span');
    note.className = 'note';
    note.textContent = part === 'name' ? 'new name' : 'as typed';
    el.append(note);
  }
  return el;
}
