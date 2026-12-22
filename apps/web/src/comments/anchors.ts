// A comment is tied to the first and the last letter of the words it is about, by their permanent
// numbers. Those words can move to another scene, become another element or be split over two lines:
// the comment stays on them, on every screen and on the server.
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';
import { shownText, type CommentThread, type FormatProfile } from '@writers-room/shared';
import { findStretch, idFromText, idToText, type ScriptDoc } from '@writers-room/shared/script';
import { elementOf } from '../editor/elements';
import type { ScriptBinding } from '../editor/sync/binding';
import { allLines, positionOf, type EditorLine } from '../editor/sync/lines';

export interface Anchors {
  anchorStart: string;
  anchorEnd: string;
  quotedText: string;
}

/** The server keeps no more than this of a quote. */
const MAX_QUOTE = 2000;

/** The selected words as the page shows them. */
function quote({ doc, selection: { from, to } }: EditorState, profile: FormatProfile): string {
  const lines: string[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const text = node.textBetween(Math.max(0, from - pos - 1), Math.min(node.content.size, to - pos - 1));
    if (text) lines.push(shownText(profile, elementOf(node), text));
    return false;
  });
  return lines.join('\n').slice(0, MAX_QUOTE);
}

/** What a comment on the selected words is tied to, or null when no words are selected. */
export function anchorsOf(binding: ScriptBinding, state: EditorState, profile: FormatProfile): Anchors | null {
  const stretch = binding.stretch(state);
  return stretch && { anchorStart: idToText(stretch.first), anchorEnd: idToText(stretch.last), quotedText: quote(state, profile) };
}

export interface CommentRange {
  from: number;
  to: number;
}

/** Where the words of these comments are on the page now; null = they are no longer in the script. */
export function commentRanges(script: ScriptDoc, doc: PmNode, threads: readonly CommentThread[]): Map<string, CommentRange | null> {
  let lines: Map<string | null, EditorLine> | null = null;
  const out = new Map<string, CommentRange | null>();
  for (const { id, anchorStart, anchorEnd } of threads) {
    const [first, last] = [idFromText(anchorStart), idFromText(anchorEnd)];
    const stretch = first && last && findStretch(script, first, last);
    if (!stretch) {
      out.set(id, null);
      continue;
    }
    lines ??= new Map(allLines(doc).map((line) => [line.id, line]));
    const from = positionOf(doc, stretch.from, lines.get(stretch.from.line) ?? null);
    const to = positionOf(doc, stretch.to, lines.get(stretch.to.line) ?? null);
    out.set(id, from !== null && to !== null && from < to ? { from, to } : null);
  }
  return out;
}
