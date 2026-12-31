// The whole editor of a page in jsdom, and somebody who types in it. For tests that begin with "// @vitest-environment jsdom".
import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach } from 'vitest';
import * as Y from 'yjs';
import { FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { Pen, runsText, ScriptDoc } from '@writers-room/shared/script';
import { baseExtensions } from '../src/editor/elements';
import { EditorPlugins } from '../src/editor/extensions';
import { Leaving } from '../src/editor/leaving';
import { ScreenplayKit } from '../src/editor/ScreenplayKit';
import { SmartType } from '../src/editor/smartType';
import { ScriptBinding } from '../src/editor/sync/binding';
import { ScriptUndo } from '../src/editor/sync/undo';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

/** Somebody who types without a pause. The caret is at the end. */
export async function page(...lines: [ElementType, string][]) {
  document.body.replaceChildren();
  const script = new ScriptDoc(new Y.Doc());
  script.doc.transact(() => new Pen(script).rewrite(lines.map(([element, text], i) => ({ id: `l${i}`, element, runs: text ? [{ text }] : [] }))));
  let now = 0;
  const binding = new ScriptBinding(script, { now: () => now });
  const undo = new ScriptUndo(binding);
  const leaving = new Leaving();
  const presence = { clientID: 1, getStates: () => new Map(), setLocalStateField: () => undefined, on: () => undefined, off: () => undefined };
  const editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    // There is nothing to scroll in jsdom, and it cannot tell where a letter is.
    editorProps: { handleScrollToSelection: () => true },
    extensions: [
      ...baseExtensions,
      ScreenplayKit.configure({ profile: FEATURE_PROFILE, undo, leaving }),
      SmartType.configure({ step: () => undo.pause() }),
      EditorPlugins.configure({ profile: FEATURE_PROFILE, mode: 'draft', binding, undo, leaving, presence }),
    ],
  });
  editors.push(editor);
  await Promise.resolve();
  const { view } = editor;
  view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
  /** False when the editor leaves the key to the browser. */
  const press = (key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
    return Boolean(view.someProp('handleKeyDown', (f) => f(view, event)));
  };
  return {
    view,
    leaving,
    press,
    type(text: string) {
      for (const char of text) {
        if (press(char)) continue;
        const { from, to } = view.state.selection;
        const insert = () => view.state.tr.insertText(char, from, to);
        if (!view.someProp('handleTextInput', (f) => f(view, from, to, char, insert))) view.dispatch(insert());
      }
    },
    /** Hold Backspace for so many letters. */
    erase(count: number) {
      for (let i = 0; i < count; i++) {
        const { from } = view.state.selection;
        if (!press('Backspace')) view.dispatch(view.state.tr.delete(from - 1, from));
      }
    },
    /** Put the caret into a line, as with a click. */
    goTo(line: number, offset: number) {
      let pos = 0;
      for (let i = 0; i < line; i++) pos += view.state.doc.child(i).nodeSize;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1 + offset)));
    },
    get ids() {
      return script.lines.map(({ id }) => id);
    },
    pause: () => void (now += 1000),
    /** A colleague changes the words of a line. */
    colleague(line: number, text: string) {
      const theirs = new ScriptDoc(new Y.Doc());
      Y.applyUpdate(theirs.doc, Y.encodeStateAsUpdate(script.doc));
      theirs.doc.transact(() => new Pen(theirs).rewrite(theirs.lines.map((each, i) => (i === line ? { ...each, runs: [{ text }] } : each))));
      Y.applyUpdate(script.doc, Y.encodeStateAsUpdate(theirs.doc));
    },
    /** As the toolbar does before it changes something. */
    alone: () => undo.alone(),
    undo: () => undo.undo(view.state),
    redo: () => undo.redo(view.state),
    /** The lines as "element text", with | at the caret. */
    get reads() {
      const { $head } = view.state.selection;
      return script.lines.map(({ id, element, runs }) => {
        const text = runsText(runs);
        return `${element} ${$head.parent.attrs.id === id ? `${text.slice(0, $head.parentOffset)}|${text.slice($head.parentOffset)}` : text}`;
      });
    },
  };
}
