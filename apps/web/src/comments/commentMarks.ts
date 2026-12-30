// Highlights the words of open comments, and those of the one that somebody is looking at. They are looked up from their
// anchors after every change.
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { CommentThread } from '@writers-room/shared';
import type { ScriptDoc } from '@writers-room/shared/script';
import { hearCaret } from '../editor/steady';
import { commentRanges, type CommentRange } from './anchors';

export interface CommentMarksState {
  threads: CommentThread[];
  activeId: string | null;
  decorations: DecorationSet;
  /** Where the words of each thread are; null = no longer in the script. */
  ranges: Map<string, CommentRange | null>;
  /** The document changed since the places were looked up. */
  dirty: boolean;
}

export const commentMarksKey = new PluginKey<CommentMarksState>('commentMarks');

const LOOK_AGAIN_MS = 50;

function lookAgain(view: EditorView): void {
  if (!commentMarksKey.getState(view.state)?.dirty) return;
  hearCaret(view);
  view.dispatch(view.state.tr.setMeta(commentMarksKey, { recompute: true }).setMeta('addToHistory', false));
}

/** Where the words of a thread are, also right after somebody has written. Null: they are not in the script. */
export function wordsOf(view: EditorView, threadId: string): CommentRange | null {
  lookAgain(view);
  return commentMarksKey.getState(view.state)?.ranges.get(threadId) ?? null;
}

export function commentMarksPlugin(script: ScriptDoc): Plugin<CommentMarksState> {
  const build = (doc: PmNode, threads: CommentThread[], activeId: string | null): CommentMarksState => {
    const ranges = commentRanges(script, doc, threads);
    const marks = threads.flatMap(({ id, status }) => {
      const range = ranges.get(id);
      if (!range || (status !== 'open' && id !== activeId)) return [];
      return [Decoration.inline(range.from, range.to, { class: `comment-mark${id === activeId ? ' comment-mark-active' : ''}`, 'data-thread': id })];
    });
    return { threads, activeId, decorations: DecorationSet.create(doc, marks), ranges, dirty: false };
  };
  return new Plugin<CommentMarksState>({
    key: commentMarksKey,
    state: {
      init: (_config, state) => build(state.doc, [], null),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(commentMarksKey) as { threads?: CommentThread[]; activeId?: string | null; recompute?: boolean } | undefined;
        if (meta) return build(state.doc, meta.threads ?? prev.threads, meta.activeId === undefined ? prev.activeId : meta.activeId);
        // Keep the highlights on their words through the edit; look them up right after.
        if (tr.docChanged) return { ...prev, decorations: prev.decorations.map(tr.mapping, tr.doc), dirty: true };
        return prev;
      },
    },
    view() {
      let timer: ReturnType<typeof setTimeout> | null = null;
      return {
        update(view) {
          const st = commentMarksKey.getState(view.state);
          if (st?.dirty && !timer) {
            timer = setTimeout(() => {
              timer = null;
              lookAgain(view);
            }, LOOK_AGAIN_MS);
          }
        },
        destroy() {
          if (timer) clearTimeout(timer);
        },
      };
    },
    props: {
      decorations: (state) => commentMarksKey.getState(state)?.decorations ?? DecorationSet.empty,
      handleClick(view, pos) {
        const st = commentMarksKey.getState(view.state);
        const hit = st?.threads.find((t) => {
          const range = st.ranges.get(t.id);
          return range && t.status === 'open' && pos >= range.from && pos <= range.to;
        });
        // A moment later: with a quick tap the editor hears of the caret's new place only after this,
        // and would put it back to the old one if anything were drawn now.
        if (hit) setTimeout(() => window.dispatchEvent(new CustomEvent('wr:open-thread', { detail: hit.id })));
        return false;
      },
    },
  });
}
