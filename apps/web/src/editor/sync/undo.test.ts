// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { page } from '../../../test/editor';

describe('one press of Undo', () => {
  it('takes back what was written since the last pause', async () => {
    const p = await page(['action', '']);
    p.type('Rain.');
    p.pause();
    p.type(' And wind.');
    p.undo();
    expect(p.reads).toEqual(['action Rain.|']);
    p.redo();
    expect(p.reads).toEqual(['action Rain. And wind.|']);
    p.undo();
    p.undo();
    expect(p.reads).toEqual(['action |']);
  });

  it('takes back a whole letter that is composed slowly, and nothing else', async () => {
    const p = await page(['action', '']);
    const { view } = p;
    const put = (letter: string, instead: number) => view.dispatch(view.state.tr.insertText(letter, view.state.selection.head - instead, view.state.selection.head));
    /** Each takes the place of the one before it. The last one is only in the editor when the browser is done. */
    const compose = (...letters: string[]) => {
      p.pause();
      Object.defineProperty(view, 'composing', { value: true, configurable: true });
      for (const [i, letter] of letters.slice(0, -1).entries()) {
        put(letter, Math.min(i, 1));
        p.pause();
      }
      view.someProp('handleDOMEvents', (events) => void events.compositionend?.(view, new CompositionEvent('compositionend')));
      Object.defineProperty(view, 'composing', { value: false, configurable: true });
      put(letters.at(-1)!, 1);
    };
    p.type('Caf');
    compose('\u00b4', '\u00e9');
    compose('\u306b', '\u307b', '\u672c');
    p.pause();
    p.type('!');
    expect(p.reads).toEqual(['action Caf\u00e9\u672c!|']);
    const steps = [];
    for (let i = 0; i < 4; i++) steps.push((p.undo(), p.reads[0]));
    expect(steps).toEqual(['action Caf\u00e9\u672c|', 'action Caf\u00e9|', 'action Caf|', 'action |']);
  });

  it('keeps an element that is chosen in the middle of a word on a phone a step of its own', async () => {
    const p = await page(['action', 'Then ']);
    const { view } = p;
    Object.defineProperty(view, 'composing', { value: true, configurable: true });
    p.pause();
    p.type('wo');
    p.pause();
    p.alone();
    view.dispatch(view.state.tr.setNodeAttribute(0, 'element', 'shot'));
    p.pause();
    p.type('od');
    const steps = [p.reads[0]];
    for (let i = 0; i < 3; i++) steps.push((p.undo(), p.reads[0]));
    expect(steps).toEqual(['shot Then wood|', 'shot Then wo|', 'action Then wo|', 'action Then |']);
  });

  it('is not needed for an element that the line has already', async () => {
    const p = await page(['action', 'Then ']);
    const { view } = p;
    p.pause();
    expect(p.press('2', { ctrlKey: true })).toBe(true);
    Object.defineProperty(view, 'composing', { value: true, configurable: true });
    p.type('\u00b4');
    p.pause();
    p.erase(1);
    p.type('\u00e9');
    p.undo();
    expect(p.reads).toEqual(['action Then |']);
  });

  it('can only be taken back as long as nothing new was written', async () => {
    const p = await page(['action', '']);
    p.type('Rain.');
    p.undo();
    p.type('Sun.');
    p.redo();
    expect(p.reads).toEqual(['action Sun.|']);
    p.undo();
    p.redo();
    expect(p.reads).toEqual(['action Sun.|']);
  });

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
