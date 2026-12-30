// Find and replace: highlights every match, tracks the current one, replaces one or all.
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { shownInPlace, type FormatProfile } from '@writers-room/shared';
import { elementOf } from './elements';
import { FROM_SCRIPT } from './sync/ids';
import { changedWindow, findLine } from './sync/lines';
import { inCapitals, placesIn, plain, putInstead, straight } from './words';

export interface Match {
  from: number;
  to: number;
}

export interface SearchChoices {
  matchCase: boolean;
  wholeWords: boolean;
}

export interface SearchState {
  query: string;
  /** They stay as they are when Find is closed. */
  choices: SearchChoices;
  matches: Match[];
  current: number;
  /** The caret has been put somewhere else since the current match was shown, so going on begins there. */
  isAway: boolean;
  /** Where the matches of a line are in it. Lines that have not changed are not searched again. */
  known: WeakMap<PmNode, number[]>;
  /** Every match, and on top of that the current one. */
  all: DecorationSet;
  decorations: DecorationSet;
}

type SearchMeta =
  | { query: string; choices?: SearchChoices }
  /** This one is the current match now. */
  | { current: number }
  /** The first match from here on is the current one after a change. */
  | { next: number }
  /** The match that the caret is in is the current one, or else the first one behind it. */
  | { aim: true };

export const searchKey = new PluginKey<SearchState>('search');

const NOTHING: Omit<SearchState, 'choices' | 'known'> = { query: '', matches: [], current: 0, isAway: false, all: DecorationSet.empty, decorations: DecorationSet.empty };

function findMatches(doc: PmNode, { query, choices: { matchCase, wholeWords }, known }: Pick<SearchState, 'query' | 'choices' | 'known'>, profile: FormatProfile): Match[] {
  /** With capitals it goes by what the page shows: a name typed as "will" stands there as WILL. */
  const textOf = (line: PmNode) => (matchCase ? straight(shownInPlace(profile, elementOf(line), line.textContent)) : plain(line.textContent));
  const words = matchCase ? straight(query) : plain(query);
  const out: Match[] = [];
  doc.forEach((line, pos) => {
    let places = known.get(line);
    if (!places) known.set(line, (places = placesIn(textOf(line), words, wholeWords)));
    for (const at of places) out.push({ from: pos + 1 + at, to: pos + 1 + at + words.length });
  });
  return out;
}

/** The first match from a place on, or else the first one of all. */
const firstFrom = (matches: readonly Match[], pos: number) => Math.max(matches.findIndex((m) => m.from >= pos), 0);

/** Drawing more of them than this takes too long, for example every "e" in a long script. Then only the current match is highlighted. */
const MANY = 2000;

const highlight = (matches: readonly Match[]) => matches.map(({ from, to }) => Decoration.inline(from, to, { class: 'search-match' }));

const highlightAll = (doc: PmNode, matches: readonly Match[]) => (matches.length > MANY ? DecorationSet.empty : DecorationSet.create(doc, highlight(matches)));

function withCurrent(state: SearchState, doc: PmNode, current: number): SearchState {
  const match = state.matches[current];
  const decorations = match ? state.all.add(doc, [Decoration.inline(match.from, match.to, { class: 'search-current' })]) : state.all;
  return { ...state, current, isAway: false, decorations };
}

function search({ doc, selection }: EditorState, query: string, choices: SearchChoices, profile: FormatProfile): SearchState {
  const state: SearchState = { ...NOTHING, query, choices, known: new WeakMap() };
  if (!query) return state;
  state.matches = findMatches(doc, state, profile);
  state.all = highlightAll(doc, state.matches);
  return withCurrent(state, doc, firstFrom(state.matches, selection.from));
}

/** Where the beginning of the current match is after a change, also when a colleague changes its first letter or moves its scene. */
function follow({ mapping, doc }: Transaction, old: PmNode, from: number): number {
  const { deletedAfter, deletedAcross } = mapping.mapResult(from);
  const at = mapping.map(from, deletedAfter ? -1 : 1);
  if (!deletedAcross) return at;
  const { parent, parentOffset } = old.resolve(from);
  const line = findLine(doc, parent.attrs.id as string | null);
  return line && doc.resolve(at).parent !== line.node ? line.pos + 1 + Math.min(parentOffset, line.node.content.size) : at;
}

/** The highlights after a change. Only lines that have changed get new ones, because this happens with every letter that is written. */
function redraw({ all, matches: before }: SearchState, { mapping, doc }: Transaction, old: PmNode, matches: readonly Match[]): DecorationSet {
  if (Math.max(before.length, matches.length) > MANY) return highlightAll(doc, matches);
  const set = all.map(mapping, doc);
  const { after } = changedWindow(old, doc);
  const last = after.at(-1);
  if (!last) return set;
  const [start, end] = [after[0]!.pos, last.pos + last.node.nodeSize];
  return set.remove(set.find(start, end)).add(doc, highlight(matches.filter((m) => m.from > start && m.to < end)));
}

export function searchPlugin(profile: FormatProfile): Plugin<SearchState> {
  return new Plugin<SearchState>({
    key: searchKey,
    state: {
      init: () => ({ ...NOTHING, choices: { matchCase: false, wholeWords: false }, known: new WeakMap() }),
      apply(tr, prev, old, state) {
        const meta = tr.getMeta(searchKey) as SearchMeta | undefined;
        if (meta && 'query' in meta) return search(state, meta.query, meta.choices ?? prev.choices, profile);
        if (!prev.query) return prev;
        if (meta && 'current' in meta) return withCurrent(prev, tr.doc, meta.current);
        if (meta && 'aim' in meta) return withCurrent(prev, tr.doc, Math.max(prev.matches.findIndex((m) => m.to > state.selection.from), 0));
        const isAway = prev.isAway || (tr.selectionSet && !tr.getMeta(FROM_SCRIPT));
        if (!tr.docChanged) return isAway === prev.isAway ? prev : { ...prev, isAway };
        const matches = findMatches(tr.doc, prev, profile);
        // Stay with the match, also when a colleague's words bring in or take out others above it.
        const at = meta?.next ?? follow(tr, old.doc, prev.matches[prev.current]?.from ?? 0);
        const next = { ...prev, matches, all: redraw(prev, tr, old.doc, matches) };
        return { ...withCurrent(next, tr.doc, firstFrom(matches, at)), isAway: isAway && !meta };
      },
    },
    props: {
      decorations: (state) => searchKey.getState(state)?.decorations ?? DecorationSet.empty,
    },
  });
}

const tell = (tr: Transaction, meta: SearchMeta) => tr.setMeta(searchKey, meta).setMeta('addToHistory', false);

/** Looks for something from the caret on. */
export const setSearch = (tr: Transaction, query: string, choices?: SearchChoices): Transaction => tell(tr, { query, choices });

export function currentMatch(state: EditorState): Match | null {
  const found = searchKey.getState(state);
  return found?.matches[found.current] ?? null;
}

const choose = (tr: Transaction, { from, to }: Match) => tr.setSelection(TextSelection.create(tr.doc, from, to));

/** Selects the current match. */
export function chooseCurrent(state: EditorState): Transaction {
  const match = currentMatch(state);
  return match ? tell(choose(state.tr, match), { current: searchKey.getState(state)!.current }) : state.tr;
}

export function stepSearch(state: EditorState, step: 1 | -1): Transaction {
  const { matches, current, isAway } = searchKey.getState(state)!;
  if (!matches.length) return state.tr;
  const { from, to } = state.selection;
  const behind = matches.findIndex((m) => m.from >= (step > 0 ? to : from));
  const next = !isAway ? current + step : step > 0 ? Math.max(behind, 0) : (behind < 0 ? matches.length : behind) - 1;
  const index = (next + matches.length) % matches.length;
  return tell(choose(state.tr, matches[index]!), { current: index });
}

/** After Undo, the match that was there before is the current one again. Replace goes on from where the caret has been put. */
export const aimSearch = (state: EditorState): Transaction => tell(state.tr, { aim: true });

/**
 * What comes in the place of a match, or null when it reads like that already. A name in capitals stays in capitals,
 * unless taking them off is all that somebody wants: TOMAS becomes Tomas. When they look for "nadia" to make it "Nadia",
 * they do not think of NADIA.
 */
function instead(state: EditorState, { from, to }: Match, replacement: string): string | null {
  const { query, choices } = searchKey.getState(state)!;
  const old = state.doc.textBetween(from, to);
  const stays = !choices.matchCase && inCapitals(old) && !(inCapitals(query) && plain(query) === plain(replacement));
  const words = stays ? replacement.toUpperCase() : replacement;
  return words === old ? null : words;
}

/** Goes on to the next match, also when there was nothing to change. */
export function replaceCurrent(state: EditorState, replacement: string): Transaction | null {
  const match = currentMatch(state);
  if (!match) return null;
  const words = instead(state, match, replacement);
  const { current, matches } = searchKey.getState(state)!;
  if (words === null) return tell(state.tr, { current: (current + 1) % matches.length });
  // Go on behind it, also when what was put in holds what is looked for.
  return putInstead(state.tr, match.from, match.to, words).setMeta(searchKey, { next: match.from + words.length });
}

/** One step for each place that changes. */
export function replaceAll(state: EditorState, replacement: string): Transaction | null {
  const matches = searchKey.getState(state)?.matches ?? [];
  if (!matches.length) return null;
  const { tr } = state;
  for (const match of [...matches].reverse()) {
    const words = instead(state, match, replacement);
    if (words !== null) putInstead(tr, match.from, match.to, words);
  }
  return tr;
}
