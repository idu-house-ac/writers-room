// Smart typing (BRIEF.md): INT./EXT. starts a scene heading, "(" starts a parenthetical in dialogue,
// a line that reads like CUT TO: becomes a transition. Everything here can be taken back with one Backspace.
import { Extension, InputRule } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, TextSelection, type EditorState } from '@tiptap/pm/state';
import type { ElementType } from '@writers-room/shared';
import { typedBracket } from './commands';
import { LINE, elementOf } from './elements';

/** As soon as a space follows, or the first letter of the place. The dots may be missing; they are put in. */
const SCENE_START = /^(?:int\.?\s?\/\s?ext|ext\.?\s?\/\s?int|i\/e|int|ext)(?:\.?\s|\.\p{L})$/iu;
/** Only in capitals: "Est. 1962" is written on a sign. */
const ESTABLISHING = /^EST\.\s$/;
const TRANSITION_LINE = /^[A-Z][A-Z0-9 .,'-]*TO:$/;
/** These are transitions in small letters, too. "He walked to:" is not. */
const KNOWN_TRANSITION = /^(?:(?:(?:smash|match|jump|hard|quick|time|flash|crash) )?cut(?: back)?|intercut|(?:slow |quick )?(?:dissolve|fade|wipe)|cross ?fade) to:$/i;

/** The missing dots of "int/ext", and the space in "INT.KITCHEN". `from`: where the line begins. `end`: where the caret is. */
function tidyStart({ tr }: EditorState, from: number, end: number, typed: string): void {
  if (/\S$/.test(typed)) tr.insertText(' ', end - 1);
  for (const { index } of [...typed.matchAll(/(?:int|ext)(?!\.)/gi)].reverse()) tr.insertText('.', from + index + 3);
}

/** The line that is being written in, when what was typed is all that stands in front of the caret, and it is one of these elements. */
function lineAt({ doc }: EditorState, start: number, elements: readonly ElementType[]): PmNode | null {
  const $start = doc.resolve(start);
  const line = $start.parent;
  return $start.depth === 1 && $start.parentOffset === 0 && line.type.name === LINE && elements.includes(elementOf(line)) ? line : null;
}

function smartTypeRules(): InputRule[] {
  const becomes = (to: ElementType, from: readonly ElementType[], find: RegExp, tidy?: typeof tidyStart) =>
    new InputRule({
      find,
      handler: ({ state, range, match }) => {
        const line = lineAt(state, range.from, from);
        if (!line) return null;
        if (elementOf(line) !== to) state.tr.setNodeAttribute(range.from - 1, 'element', to);
        tidy?.(state, range.from, range.to, match[0]);
      },
    });
  return [
    becomes('sceneHeading', ['action', 'sceneHeading'], SCENE_START, tidyStart),
    becomes('sceneHeading', ['action'], ESTABLISHING),
    becomes('transition', ['action'], TRANSITION_LINE),
    becomes('transition', ['action'], KNOWN_TRANSITION),
    new InputRule({
      find: /^\($/,
      handler: ({ state, range: { from, to } }) => {
        const { tr } = state;
        const line = lineAt(state, from, ['dialogue']);
        if (!line) return null;
        // In front of a speech it is a line of its own above it. The speech stays what it is.
        if (line.content.size > to - from) tr.delete(from, to).insert(from - 1, line.type.create({ element: 'parenthetical' }, line.type.schema.text('()')));
        else tr.setNodeAttribute(from - 1, 'element', 'parenthetical').insertText(')', to);
        tr.setSelection(TextSelection.create(tr.doc, from + 1));
      },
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
        props: {
          handleTextInput(view, _from, _to, text) {
            const tr = typedBracket(view.state, text);
            if (tr) view.dispatch(tr);
            return tr !== null;
          },
        },
      }),
    ];
  },
});
