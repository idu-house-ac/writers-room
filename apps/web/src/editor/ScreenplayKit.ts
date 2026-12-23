import { Extension } from '@tiptap/core';
import { Plugin, type Command } from '@tiptap/pm/state';
import { ELEMENT_TYPES, type ElementType, type FormatProfile } from '@writers-room/shared';
import { backspaceAtTop, enterCommand, setElement, shiftTabCommand, skipClosingParen, tabCommand } from './commands';
import type { ScriptUndo } from './sync/undo';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    screenplay: {
      setElement: (type: ElementType) => ReturnType;
      screenplayEnter: () => ReturnType;
      screenplayTab: () => ReturnType;
    };
  }
}

export interface ScreenplayOptions {
  profile: FormatProfile;
  undo: ScriptUndo;
}

/** Keyboard behaviour of the screenplay editor: Enter, Tab, Shift+Tab, Mod+1..8, Undo and Redo. */
export const ScreenplayKit = Extension.create<ScreenplayOptions>({
  name: 'screenplayKit',
  addOptions() {
    return { profile: undefined, undo: undefined } as unknown as ScreenplayOptions;
  },
  addCommands() {
    const { profile, undo } = this.options;
    // Each of these is a step of its own for Undo. This runs before the editor has carried it out.
    const step =
      (command: Command) =>
      ({ state, dispatch }: { state: Parameters<Command>[0]; dispatch: Parameters<Command>[1] }) => {
        if (dispatch) undo.alone();
        return command(state, dispatch);
      };
    return {
      setElement: (type) => step(setElement(type)),
      screenplayEnter: () => step(enterCommand(profile)),
      screenplayTab: () => step(tabCommand(profile)),
    };
  },
  addKeyboardShortcuts() {
    const { undo } = this.options;
    const { editor } = this;
    const run = (command: Command) => command(editor.state, editor.view.dispatch);
    const back = () => (editor.isEditable && undo.undo(editor.state), true);
    const again = () => (editor.isEditable && undo.redo(editor.state), true);
    const shortcuts: Record<string, () => boolean> = {
      Enter: () => editor.commands.screenplayEnter(),
      Tab: () => editor.commands.screenplayTab(),
      'Shift-Tab': () => (undo.alone(), run(shiftTabCommand())),
      ')': () => run(skipClosingParen()),
      Backspace: () => editor.commands.undoInputRule() || run(backspaceAtTop()),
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
