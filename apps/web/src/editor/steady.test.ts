// @vitest-environment jsdom
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { page } from '../../test/editor';
import { staysWith } from './steady';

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

// Every letter is a line. The capital ones are in the window.
describe('what the window stays with when the script changes', () => {
  const had = 'abcDEFGHIJklmnopq';

  it.each([
    ['somebody types', had, '', 'F', 'the caret'],
    ['lines come in above the caret', 'abcDE12345678FGHIJklmnopq', '', 'F', 'the caret'],
    ['the line of the caret goes, and the caret is at the end of the one above', 'abcDEGHIJklmnopq', '', 'E', 'the caret'],
    ['the first line in the window goes, and the caret is at the end of the one above', 'abcEFGHIJklmnopq', '', 'c', 'the caret'],
    ['everything in the window goes', 'abcklmnopq', '', 'c', 'the caret'],
    ['the line that the caret was in returns to the window', 'abcD12345EFGHIJklmnopq', '', '3', 'the caret'],
    ['the line that the caret was in returns right below the window', 'abcDEFGHIJ12345klmnopq', '', '3', 'the caret'],
    ['the line that the caret was in returns further down', 'abcDEFGHIJklm12345nopq', '', '3', 'D'],
    ['the line that the caret was in returns further up', 'a12345bcDEFGHIJklmnopq', '', '3', 'D'],
    ['the line that the caret was in returns at the very end', 'abcDEFGHIJklmnopq12345', '', '3', 'D'],
    ['two lines are moved down, with the caret', 'abcDGHIJklmnEFopq', 'EF', 'F', 'D'],
    ['two lines are moved up, with the caret', 'EFabcDGHIJklmnopq', 'EF', 'F', 'D'],
    ['two lines are moved, and the caret is in another one', 'abcDGHIJklmnEFopq', 'EF', 'H', 'the caret'],
    ['two lines are moved to another place in the window, with the caret', 'abcDGHIEFJklmnopq', 'EF', 'F', 'D'],
    ['two lines are moved to where they were, with the caret', had, 'EF', 'F', 'G'],
    ['a line that nobody has moved goes along with two others, with the caret', 'abcDHIJklmnEFGopq', 'EF', 'G', 'D'],
    ['the first line in the window is moved, with the caret', 'abcEFGHIJklmDnopq', 'D', 'D', 'E'],
    ['a scene that begins above the window is moved down, with the caret', 'aFGHIJklmnobcDEpq', 'bcDE', 'E', 'F'],
    ['a scene that begins above the window is moved to the top, with the caret', 'bcDEaFGHIJklmnopq', 'bcDE', 'E', 'F'],
    ['a scene that begins above the window is moved down in it, with the caret', 'aFGHIbcDEJklmnopq', 'bcDE', 'E', 'F'],
    ['a scene that ends below the window is moved up, with the caret', 'IJklabcDEFGHmnopq', 'IJkl', 'J', 'D'],
    ['a scene that ends below the window is moved down, with the caret', 'abcDEFGHmnopqIJkl', 'IJkl', 'J', 'D'],
    ['a long scene is moved above a shorter one, with the caret', 'abcIJklmnopDEFGHq', 'IJklmnop', 'J', 'D'],
    ['a scene is moved behind a longer one that has the caret', 'abcIJklmnopDEFGHq', 'DEFGH', 'J', 'the caret'],
    ['a long scene is moved behind the shorter one that has the caret', 'aIJkbcDEFGHlmnopq', 'bcDEFGH', 'J', 'the caret'],
    ['a scene is moved above a longer one, with the caret', 'aIJkbcDEFGHlmnopq', 'IJk', 'J', 'D'],
    ['most of the window is moved, with the caret', 'abcDJklmnoEFGHIpq', 'EFGHI', 'F', 'the caret'],
    ['most of the window is moved, and the caret stays', 'abcDJklmnoEFGHIpq', 'EFGHI', 'J', 'the caret'],
    ['nobody can see the caret: some lines are moved', 'abcFGHIJklmDEnopq', 'DE', null, 'F'],
    ['nobody can see the caret: most of the window is moved', 'abcDJklmnEFGHIopq', 'EFGHI', null, 'E'],
    ['nobody can see the caret: the first line in the window goes', 'abcEFGHIJklmnopq', '', null, 'E'],
    ['nobody can see the caret: everything in the window goes', 'abcklmnopq', '', null, 'nothing'],
  ])('%s', (_what, now, moved, caret, expected) => {
    const stays = staysWith([...'DEFGHIJ'], [...had], [...now], caret === null ? null : now.indexOf(caret), new Set(moved));
    expect(stays === 'caret' ? 'the caret' : (stays?.line ?? 'nothing')).toBe(expected);
  });

  it('a script that is all in the window', () => {
    expect(staysWith(['a', 'b', 'c'], ['a', 'b', 'c'], ['b', 'c', 'a'], 0, new Set('a'))).toBe('caret');
    expect(staysWith(['a', 'b', 'c'], ['a', 'b', 'c'], ['new'], 0, new Set())).toBe('caret');
  });
});
