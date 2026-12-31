import { Extension } from '@tiptap/core';
import { Plugin, type Command, type Transaction } from '@tiptap/pm/state';
import { ELEMENT_TYPES, type ElementType, type FormatProfile } from '@writers-room/shared';
import { cameByItself, takeBack } from './byItself';
import { backspaceAtTop, backspaceInBrackets, enterAfterSuggestion, enterCommand, hasCorrectedName, idBelow, isInBrackets, sameElementCommand, readsLikeTransition, setElement, tabCommand, tabWayPlugin, transitionAbove } from './commands';
import { Leaving } from './leaving';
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
  leaving: Leaving;
  /** Tab was pressed with lines selected that are different elements. */
  onMixed: () => void;
}

/** Keyboard behaviour of the screenplay editor: Enter, Tab, Shift+Tab, Mod+1..8, Undo and Redo. */
export const ScreenplayKit = Extension.create<ScreenplayOptions>({
  name: 'screenplayKit',
  addOptions() {
    return { profile: undefined, undo: undefined, leaving: new Leaving(), onMixed: () => undefined } as unknown as ScreenplayOptions;
  },
  addCommands() {
    const { undo } = this.options;
    return {
      setElement:
        (type) =>
        ({ state, dispatch }) =>
          setElement(type)(state, dispatch && ((tr) => {
            // A step of its own for Undo. This runs before the editor has carried it out.
            if (tr.docChanged) undo.alone();
            dispatch(tr);
          })),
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
    const tab = (step: 1 | -1) => () => !leaving.get() && run(tabCommand(profile, step, onMixed))();
    /** "Cut to:" becomes a transition when it is finished. Undo takes back only that, and not the new line. */
    const enter = () => {
      const line = readsLikeTransition(editor.state);
      const below = idBelow(editor.state);
      const isSplit = isInBrackets(editor.state);
      const { last } = undo;
      const isDone = run((hasCorrectedName(editor.state) ? enterAfterSuggestion : enterCommand)(profile))();
      if (line && run(transitionAbove(line))()) cameByItself(editor.view, undo);
      // Backspace goes back out of a line that was there already, and does not join the two. When a parenthetical was
      // split, it also takes away the brackets that came with that.
      if (isSplit || (below && editor.state.selection.$head.parent.attrs.id === below)) cameByItself(editor.view, undo, undo.last === last ? 0 : 1);
      return isDone;
    };
    const backspace = () => takeBack(editor.view, undo) || run(backspaceInBrackets())() || run(backspaceAtTop())();
    const back = () => (editor.isEditable && undo.undo(editor.state), true);
    const again = () => (editor.isEditable && undo.redo(editor.state), true);
    const shortcuts: Record<string, () => boolean> = {
      Enter: enter,
      'Shift-Enter': () => {
        const isSplit = isInBrackets(editor.state);
        const isDone = run(sameElementCommand(profile))();
        if (isSplit) cameByItself(editor.view, undo);
        return isDone;
      },
      Tab: tab(1),
      'Shift-Tab': tab(-1),
      Backspace: backspace,
      // The last two take out a whole word, which would be one of the brackets.
      'Shift-Backspace': backspace,
      'Mod-Backspace': backspace,
      'Alt-Backspace': backspace,
      'Mod-z': back,
      'Shift-Mod-z': again,
      'Mod-y': again,
    };
    ELEMENT_TYPES.forEach((type, i) => {
      shortcuts[`Mod-${i + 1}`] = () => editor.commands.setElement(type);
    });
    return shortcuts;
  },
  onTransaction({ transaction }) {
    // See smartType.ts.
    if (transaction.getMeta('inputRule')) cameByItself(this.editor.view, this.options.undo);
  },
  addProseMirrorPlugins() {
    const { undo, leaving } = this.options;
    return [
      leaving.plugin(),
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
