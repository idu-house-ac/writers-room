// Smart typing (BRIEF.md): INT./EXT. starts a scene heading, "(" starts a parenthetical in dialogue,
// an all-caps line ending in TO: becomes a transition.
import { Extension, InputRule } from '@tiptap/core';
import { Plugin, TextSelection, type EditorState } from '@tiptap/pm/state';
import type { ElementType } from '@writers-room/shared';
import { LINE, elementOf } from './elements';

export const SCENE_START = /^(?:INT\.\/EXT\.|EXT\.\/INT\.|INT\.|EXT\.|I\/E\.?|EST\.)\s$/i;
export const TRANSITION_LINE = /^[A-Z][A-Z0-9 .,'-]*TO:$/;

/** Given the text of a line, which element should it become? (null = leave it) */
export function smartTypeTarget(type: ElementType, text: string): ElementType | null {
  if (type === 'action' && SCENE_START.test(text)) return 'sceneHeading';
  if (type === 'action' && TRANSITION_LINE.test(text)) return 'transition';
  if (type === 'dialogue' && text === '(') return 'parenthetical';
  return null;
}

export function smartTypeRules(): InputRule[] {
  const rule = (find: RegExp, from: ElementType, to: ElementType, more?: (state: EditorState, end: number) => void) =>
    new InputRule({
      find,
      handler: ({ state, range }) => {
        const $pos = state.doc.resolve(range.from);
        const line = $pos.parent;
        if ($pos.depth !== 1 || line.type.name !== LINE || elementOf(line) !== from || $pos.parentOffset !== 0) return null;
        state.tr.setNodeAttribute($pos.before(1), 'element', to);
        more?.(state, range.to);
      },
    });
  return [
    rule(SCENE_START, 'action', 'sceneHeading'),
    rule(TRANSITION_LINE, 'action', 'transition'),
    rule(/^\($/, 'dialogue', 'parenthetical', ({ tr }, end) => {
      tr.insertText(')', end);
      tr.setSelection(TextSelection.create(tr.doc, end));
    }),
  ];
}

/** `step`: called around an automatic change, so that Undo can take back only that. */
export const SmartType = Extension.create<{ step: () => void }>({
  name: 'smartType',
  addOptions() {
    return { step: () => undefined };
  },
  addInputRules() {
    return smartTypeRules();
  },
  addProseMirrorPlugins() {
    const { step } = this.options;
    let changed = false;
    return [
      new Plugin({
        filterTransaction(tr) {
          const automatic = Boolean(tr.getMeta('inputRule'));
          if (automatic || changed) step();
          changed = automatic;
          return true;
        },
      }),
    ];
  },
});
