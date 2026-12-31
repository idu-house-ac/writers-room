// Where a line may end is decided in the shared package (format/wrap.ts), for the PDF and the number of pages as well. Browsers
// have rules of their own, which differ. At the few places where a line would end somewhere else, the page tells the browser.
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { columnChars, shownText, typedOffsets, wrapText, type BreakHint, type FormatProfile } from '@writers-room/shared';
import { elementOf, LINE } from './elements';
import { pageBreaksIn, paginationKey } from './pagination';

export const lineBreaksKey = new PluginKey<DecorationSet>('lineBreaks');

/** `begins`: where in this line a new page begins. The words behind it are wrapped anew. */
function hintsIn(node: PmNode, pos: number, profile: FormatProfile, begins: readonly number[]): Decoration[] {
  const typed = node.textContent;
  const type = elementOf(node);
  const shown = shownText(profile, type, typed);
  const same = shown.length === typed.length;
  const parts = [0, ...begins.map((at) => (same ? at : shownText(profile, type, typed.slice(0, at)).length))];
  const hints: BreakHint[] = [];
  const inline = (from: number, to: number, attributes: { class: string; style?: string }) => Decoration.inline(pos + 1 + from, pos + 1 + to, attributes);
  parts.forEach((from, i) => wrapText(shown.slice(0, parts[i + 1]), columnChars(profile, type), from, Infinity, hints));
  const place = same ? (at: number) => at : typedOffsets(typed);
  const out = hints.map(({ at, to, kind }) => inline(place(at), place(to), { class: kind === 'hold' ? 'no-break' : 'may-break' }));
  // WebKit counts one letter too few for each ß that it shows as SS, and then divides a word. Not when the letter stands alone.
  if (!same) for (const { index, 0: letter } of typed.matchAll(/[ßŉǰΐΰևẖ-ẚﬀ-ﬗ]/g)) out.push(inline(index, index + letter.length, { class: 'grows' }));
  // On paper nobody sees a space at the end of a line. Here it would push away what is not aligned on the left.
  const spaces = / *$/.exec(typed)![0].length;
  if (spaces && spaces < typed.length && profile.elements[type].align !== 'left') out.push(inline(typed.length - spaces, typed.length, { class: 'hangs', style: `--hangs: ${spaces}` }));
  return out;
}

function hintsBetween(state: EditorState, first: number, end: number): Decoration[] {
  const { profile } = paginationKey.getState(state)!;
  const out: Decoration[] = [];
  state.doc.forEach((node, pos, index) => {
    if (index < first || index >= end || node.type.name !== LINE || !node.childCount) return;
    out.push(...hintsIn(node, pos, profile, pageBreaksIn(state, pos, node)));
  });
  return out;
}

/** The lines that are not the same as before: from the first of them to behind the last. */
function changedLines(old: PmNode, now: PmNode): [first: number, end: number] {
  let first = 0;
  while (first < old.childCount && first < now.childCount && old.child(first) === now.child(first)) first++;
  let after = 0;
  while (after < Math.min(old.childCount, now.childCount) - first && old.child(old.childCount - 1 - after) === now.child(now.childCount - 1 - after)) after++;
  return [first, now.childCount - after];
}

/** Has to come behind the plugin for the pages. */
export function lineBreaksPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: lineBreaksKey,
    state: {
      init: (_config, state) => DecorationSet.create(state.doc, hintsBetween(state, 0, state.doc.childCount)),
      apply(tr, hints, old, state) {
        // The pages have been laid out again, so other lines can go on over a page break now.
        if (paginationKey.getState(state)!.result !== paginationKey.getState(old)!.result) return DecorationSet.create(state.doc, hintsBetween(state, 0, state.doc.childCount));
        if (!tr.docChanged) return hints;
        const [first, end] = changedLines(old.doc, state.doc);
        const kept = hints.map(tr.mapping, state.doc);
        if (first >= end) return kept;
        let from = 0;
        for (let i = 0; i < first; i++) from += state.doc.child(i).nodeSize;
        let to = from;
        for (let i = first; i < end; i++) to += state.doc.child(i).nodeSize;
        return kept.remove(kept.find(from, to - 1)).add(state.doc, hintsBetween(state, first, end));
      },
    },
    props: {
      decorations: (state) => lineBreaksKey.getState(state),
    },
  });
}
