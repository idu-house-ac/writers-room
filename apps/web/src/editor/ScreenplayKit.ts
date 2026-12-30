import { Extension } from '@tiptap/core';
import { Plugin, TextSelection, type Command, type Transaction } from '@tiptap/pm/state';
import { ELEMENT_TYPES, type ElementType, type FormatProfile } from '@writers-room/shared';
import { backspaceAtTop, backspaceInBrackets, enterCommand, sameElementCommand, setElement, tabCommand, tabWayPlugin } from './commands';
import type { ScriptUndo } from './sync/undo';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    screenplay: {
      setElement: (type: ElementType) => ReturnType;
    };
  }
}

export interface ScreenplayOptions {
  profile: FormatProfile;
  undo: ScriptUndo;
  /** Tab leaves the script this time, because Esc was pressed just before. */
  leaving: () => boolean;
  /** Tab was pressed with lines selected that are different elements. */
  onMixed: () => void;
}

/** Keyboard behaviour of the screenplay editor: Enter, Tab, Shift+Tab, Mod+1..8, Undo and Redo. */
export const ScreenplayKit = Extension.create<ScreenplayOptions>({
  name: 'screenplayKit',
  addOptions() {
    return { profile: undefined, undo: undefined, leaving: () => false, onMixed: () => undefined } as unknown as ScreenplayOptions;
  },
  addCommands() {
    const { undo } = this.options;
    return {
      setElement:
        (type) =>
        ({ state, dispatch }) => {
          // A step of its own for Undo. This runs before the editor has carried it out.
          if (dispatch) undo.alone();
          return setElement(type)(state, dispatch);
        },
    };
  },
  addKeyboardShortcuts() {
    const { profile, undo, leaving, onMixed } = this.options;
    const { editor } = this;
    /** Each of these is a step of its own for Undo, when it changes anything. */
    const run = (command: Command) => () => {
      const { view } = editor;
      const dispatch = (tr: Transaction) => {
        if (tr.docChanged) undo.alone();
        view.dispatch(tr);
      };
      return command(view.state, dispatch, view);
    };
    const tab = (step: 1 | -1) => () => !leaving() && run(tabCommand(profile, step, onMixed))();
    /** Take back what the last letter has set off by itself (see smartType.ts). The caret goes behind that letter again. */
    const takeBack = () => {
      const last = editor.state.plugins.find(({ spec }) => spec.isInputRules as unknown)?.getState(editor.state) as { to: number } | null | undefined;
      return Boolean(last) && editor.chain().undoInputRule().command(({ tr }) => Boolean(tr.setSelection(TextSelection.create(tr.doc, last!.to)))).run();
    };
    const back = () => (editor.isEditable && undo.undo(editor.state), true);
    const again = () => (editor.isEditable && undo.redo(editor.state), true);
    const shortcuts: Record<string, () => boolean> = {
      Enter: run(enterCommand(profile)),
      'Shift-Enter': run(sameElementCommand(profile)),
      Tab: tab(1),
      'Shift-Tab': tab(-1),
      Backspace: () => takeBack() || run(backspaceInBrackets())() || run(backspaceAtTop())(),
      'Mod-z': back,
      'Shift-Mod-z': again,
      'Mod-y': again,
    };
    ELEMENT_TYPES.forEach((type, i) => {
      shortcuts[`Mod-${i + 1}`] = () => editor.commands.setElement(type);
    });
    return shortcuts;
  },
  addProseMirrorPlugins() {
    const { undo } = this.options;
    return [
      tabWayPlugin(),
      new Plugin({
        props: {
          handleDOMEvents: {
            // Undo in the browser's own menu, or by shaking a phone. It also comes when somebody has taken back
            // everything in a text field and goes on: some browsers have one list of steps for the whole page.
            beforeinput(view, event) {
              const back = event.inputType === 'historyUndo';
              if (!back && event.inputType !== 'historyRedo') return false;
              event.preventDefault();
              if (view.editable && view.hasFocus()) undo[back ? 'undo' : 'redo'](view.state);
              return true;
            },
          },
        },
      }),
    ];
  },
});
