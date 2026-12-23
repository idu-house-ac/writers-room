// @vitest-environment jsdom
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { page } from '../../test/editor';

// In jsdom the page never tells of a new caret by itself, just like a browser that has not got round to it yet.
describe('a key right after another one that has moved the caret', () => {
  const start = async () => {
    const p = await page(['action', 'One.'], ['action', 'Two.'], ['action', 'Three.']);
    p.view.focus();
    // From the middle of the first line to the middle of the last one.
    p.view.dispatch(p.view.state.tr.setSelection(TextSelection.create(p.view.state.doc, 3, 16)));
    const [first] = p.view.dom.querySelectorAll('.el');
    getSelection()!.collapse(first!.firstChild, 4);
    return p;
  };
  const key = (type: string, key: string, keyCode: number) => new KeyboardEvent(type, { key, keyCode, charCode: type === 'keypress' ? keyCode : 0, bubbles: true, cancelable: true });

  it('leaves alone what was selected before: Enter', async () => {
    const p = await start();
    p.view.dom.dispatchEvent(key('keydown', 'Enter', 13));
    expect(p.reads).toEqual(['action One.', 'action |', 'action Two.', 'action Three.']);
  });

  it('leaves alone what was selected before: a letter', async () => {
    const p = await start();
    p.view.dom.dispatchEvent(key('keydown', 'x', 88));
    p.view.dom.dispatchEvent(key('keypress', 'x', 120));
    // The browser writes the letter itself when only the caret is there.
    expect(p.reads).toEqual(['action One.|', 'action Two.', 'action Three.']);
  });

  it('leaves alone what was selected before: cutting with nothing selected', async () => {
    const p = await start();
    p.view.dom.dispatchEvent(new Event('cut', { bubbles: true, cancelable: true }));
    expect(p.reads).toEqual(['action One.|', 'action Two.', 'action Three.']);
  });
});
