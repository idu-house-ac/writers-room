// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { Pen, ScriptDoc } from '@writers-room/shared/script';
import { baseExtensions } from '../elements';
import { EditorPlugins } from '../extensions';
import { ScreenplayKit } from '../ScreenplayKit';
import { SmartType } from '../smartType';
import { ScriptBinding } from './binding';
import { ScriptUndo } from './undo';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

/** The whole editor of a page, and somebody who types in it without a pause. The caret is at the end. */
async function page(...lines: [ElementType, string][]) {
  document.body.replaceChildren();
  const script = new ScriptDoc(new Y.Doc());
  script.doc.transact(() => new Pen(script).rewrite(lines.map(([element, text], i) => ({ id: `l${i}`, element, runs: text ? [{ text }] : [] }))));
  const binding = new ScriptBinding(script, { now: () => 0 });
  const undo = new ScriptUndo(binding);
  const presence = { clientID: 1, getStates: () => new Map(), setLocalStateField: () => undefined, on: () => undefined, off: () => undefined };
  const editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: [
      ...baseExtensions,
      ScreenplayKit.configure({ profile: FEATURE_PROFILE, undo }),
      SmartType.configure({ step: () => undo.pause() }),
      EditorPlugins.configure({ profile: FEATURE_PROFILE, mode: 'draft', binding, undo, presence }),
    ],
  });
  editors.push(editor);
  await Promise.resolve();
  const { view } = editor;
  view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
  return {
    type(text: string) {
      for (const char of text) {
        const { from, to } = view.state.selection;
        const insert = () => view.state.tr.insertText(char, from, to);
        if (!view.someProp('handleTextInput', (f) => f(view, from, to, char, insert))) view.dispatch(insert());
      }
    },
    press(key: string, more: KeyboardEventInit = {}) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
      return Boolean(view.someProp('handleKeyDown', (f) => f(view, event)));
    },
    undo: () => undo.undo(view.state),
    redo: () => undo.redo(view.state),
    /** The lines as "element text", with | at the caret. */
    get reads() {
      const { $head } = view.state.selection;
      return script.lines.map(({ id, element, runs }) => {
        const text = runs.map((run) => run.text).join('');
        return `${element} ${$head.parent.attrs.id === id ? `${text.slice(0, $head.parentOffset)}|${text.slice($head.parentOffset)}` : text}`;
      });
    },
  };
}

describe('one press of Undo', () => {
  it('takes back what was typed, then the element of the line, then the line', async () => {
    const p = await page(['action', 'One.']);
    p.press('Enter');
    p.press('Tab');
    p.type('nadia');
    expect(p.reads).toEqual(['action One.', 'character nadia|']);
    p.undo();
    expect(p.reads).toEqual(['action One.', 'character |']);
    p.undo();
    expect(p.reads).toEqual(['action One.', 'action |']);
    p.undo();
    expect(p.reads).toEqual(['action One.|']);
    p.redo();
    p.redo();
    p.redo();
    expect(p.reads).toEqual(['action One.', 'character nadia|']);
  });

  it('takes back only the element that a line was given automatically', async () => {
    const p = await page(['action', '']);
    p.type('int. kitchen');
    expect(p.reads).toEqual(['sceneHeading int. kitchen|']);
    p.undo();
    expect(p.reads).toEqual(['sceneHeading int. |']);
    p.undo();
    expect(p.reads).toEqual(['action int. |']);
  });

  it('leaves the text alone when Backspace refuses an automatic change', async () => {
    const p = await page(['action', '']);
    p.type('int. ');
    expect(p.reads).toEqual(['sceneHeading int. |']);
    p.press('Backspace');
    expect(p.reads).toEqual(['action int. |']);
    p.type('x');
    expect(p.reads).toEqual(['action int. x|']);
  });

  it('gives a line its old element back, and its words with it', async () => {
    const p = await page(['action', 'Nadia waits.']);
    p.press('1', { ctrlKey: true, code: 'Digit1' });
    expect(p.reads).toEqual(['sceneHeading Nadia waits.|']);
    p.type(' Alone');
    p.undo();
    expect(p.reads).toEqual(['sceneHeading Nadia waits.|']);
    p.undo();
    expect(p.reads).toEqual(['action Nadia waits.|']);
  });
});
