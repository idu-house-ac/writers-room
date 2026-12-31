// Page view: runs the shared pagination engine on the document and draws page breaks, (MORE) and
// NAME (CONT'D) as decorations. Draft view skips all of it.
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { paginate, type FormatProfile, type PaginationResult, type WrappedLine } from '@writers-room/shared';
import { docBlocks } from './blocks';
import { PATIENCE_MS } from './patience';
import { hearCaret, keepSteady } from './steady';

export type ViewMode = 'page' | 'draft';

export interface PaginationState {
  mode: ViewMode;
  /** How the pages are laid out now. The project can get another page setup while it is open. */
  profile: FormatProfile;
  result: PaginationResult | null;
  decorations: DecorationSet;
  dirty: boolean;
  /** Without a page break that stood between words that a letter replaces (see `withoutPageBreaks`). */
  isShort: boolean;
}

export const paginationKey = new PluginKey<PaginationState>('pagination');

const RECOMPUTE_DELAY_MS = 120;

function pageBreakDom(page: number, more: string | null, contd: string | null, unusedLines: number): HTMLElement {
  const el = document.createElement('div');
  el.className = 'page-break';
  el.contentEditable = 'false';
  // Not to be read aloud in the middle of a speech.
  el.setAttribute('aria-hidden', 'true');
  el.dataset.page = String(page);
  if (more) {
    const m = document.createElement('div');
    m.className = 'pb-more';
    m.textContent = more;
    el.appendChild(m);
  }
  const gap = document.createElement('div');
  gap.className = 'pb-gap';
  const bottom = document.createElement('div');
  bottom.className = 'pb-bottom';
  // Fill the lines the previous page left unused, so every page draws at its full height. (MORE) and the
  // name on the next page stand in the margins.
  bottom.style.height = `calc(var(--page-bottom) + ${unusedLines - (more ? 1 : 0)} * var(--line))`;
  const dark = document.createElement('div');
  dark.className = 'pb-dark';
  const top = document.createElement('div');
  top.className = 'pb-top';
  if (contd) top.style.height = 'calc(var(--page-top) - var(--line))';
  const num = document.createElement('span');
  num.className = 'pb-number';
  num.textContent = `${page}.`;
  top.appendChild(num);
  gap.append(bottom, dark, top);
  el.appendChild(gap);
  if (contd) {
    const c = document.createElement('div');
    c.className = 'pb-contd';
    c.textContent = contd;
    el.appendChild(c);
  }
  return el;
}

function compute(state: EditorState, profile: FormatProfile, mode: ViewMode, cache: Map<string, WrappedLine[]>): { result: PaginationResult; decorations: DecorationSet } {
  const { blocks, positions, nodes } = docBlocks(state.doc);
  if (cache.size > 50_000) cache.clear();
  const result = paginate(blocks, profile, cache);
  if (mode === 'draft') return { result, decorations: DecorationSet.empty };

  const decos: Decoration[] = [];
  for (let i = 1; i < result.pages.length; i++) {
    const page = result.pages[i]!;
    const first = page.entries[0];
    if (!first) continue;
    const prev = result.pages[i - 1]!;
    const prevLast = prev.entries.at(-1);
    const unused = result.linesPerPage - prev.usedLines;
    const blockPos = positions[first.block]!;
    // In front of a line, or in the middle of one. A speech can go on in both ways.
    const pos = first.charFrom === 0 ? blockPos : blockPos + 1 + first.charFrom;
    const more = prevLast?.more ? profile.continuation.more : null;
    const contd = first.contdCue ?? null;
    decos.push(Decoration.widget(pos, () => pageBreakDom(page.number, more, contd, unused), { side: -1, marks: [], key: `pb-${page.number}-${first.charFrom}-${unused}-${more}-${contd}`, ignoreSelection: true }));
    if (first.charFrom === 0) decos.push(Decoration.node(blockPos, blockPos + nodes[first.block]!.nodeSize, { class: 'page-start' }));
  }
  return { result, decorations: DecorationSet.create(state.doc, decos) };
}

export function paginationPlugin(profile: FormatProfile, initialMode: ViewMode): Plugin<PaginationState> {
  const cache = new Map<string, WrappedLine[]>();
  return new Plugin<PaginationState>({
    key: paginationKey,
    state: {
      init(_config, state) {
        return { mode: initialMode, profile, dirty: false, isShort: false, ...compute(state, profile, initialMode, cache) };
      },
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(paginationKey) as { mode?: ViewMode; profile?: FormatProfile; recompute?: boolean; without?: Decoration[] } | undefined;
        const { mode, profile } = { ...prev, ...meta };
        if (meta?.recompute || mode !== prev.mode || profile !== prev.profile) {
          return { mode, profile, dirty: false, isShort: false, ...compute(state, profile, mode, cache) };
        }
        if (tr.docChanged || meta?.without) {
          const decorations = meta?.without ? prev.decorations.remove(meta.without) : prev.decorations;
          return { ...prev, dirty: true, isShort: prev.isShort || Boolean(meta?.without), decorations: decorations.map(tr.mapping, tr.doc) };
        }
        return prev;
      },
    },
    props: {
      decorations(state) {
        return paginationKey.getState(state)?.decorations ?? DecorationSet.empty;
      },
    },
    view(view) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const fill = (v: EditorView) => {
        const st = paginationKey.getState(v.state);
        const last = st?.result?.pages.at(-1);
        const lines = st?.mode === 'page' && last ? Math.max(0, (st.result?.linesPerPage ?? 0) - last.usedLines) : 0;
        v.dom.style.setProperty('--fill-lines', String(lines));
        if (import.meta.env.DEV) (window as unknown as { __wrPagination?: PaginationResult | null }).__wrPagination = st?.result ?? null;
      };
      fill(view);
      return {
        update(v) {
          const st = paginationKey.getState(v.state);
          if (st?.dirty && !timer) {
            const since = Date.now();
            const lookAgain = () => {
              // A page break that moves in a line takes the letter apart that is being composed there.
              if (v.composing && isSplit(v.state) && Date.now() - since < PATIENCE_MS) return void (timer = setTimeout(lookAgain, RECOMPUTE_DELAY_MS));
              timer = null;
              hearCaret(v);
              keepSteady(v, () => v.dispatch(v.state.tr.setMeta(paginationKey, { recompute: true }).setMeta('addToHistory', false)));
            };
            timer = setTimeout(lookAgain, RECOMPUTE_DELAY_MS);
          }
          if (!st?.dirty) fill(v);
        },
        destroy() {
          if (timer) clearTimeout(timer);
        },
      };
    },
  });
}

/** Whether a page ends in the line of the caret, or did so just now. */
function isSplit(state: EditorState): boolean {
  const { $head } = state.selection;
  return paginationKey.getState(state)!.isShort || pageBreaksOf(state).some((pos) => pos > $head.start() && pos <= $head.end());
}

/** Where new pages begin, in lines and between them. */
export const pageBreaksOf = (state: EditorState): number[] =>
  breaksIn(state)
    .map(({ from }) => from)
    .sort((a, b) => a - b);

const breaksIn = (state: EditorState, from?: number, to?: number): Decoration[] =>
  paginationKey.getState(state)!.decorations.find(from, to, ({ key }) => typeof key === 'string' && key.startsWith('pb-'));

/** To do without the page breaks there until the pages are laid out anew. That waits until a letter that is being composed is done. */
export const withoutPageBreaks = (tr: Transaction, state: EditorState, from: number, to: number): Transaction => tr.setMeta(paginationKey, { without: breaksIn(state, from, to) });

/** The profile that the pages are laid out with now. */
export const profileOf = (state: EditorState): FormatProfile => paginationKey.getState(state)!.profile;

export const setProfile = (tr: Transaction, profile: FormatProfile): Transaction => tr.setMeta(paginationKey, { profile }).setMeta('addToHistory', false);

export function setViewMode(tr: Transaction, mode: ViewMode): Transaction {
  return tr.setMeta(paginationKey, { mode }).setMeta('addToHistory', false);
}
