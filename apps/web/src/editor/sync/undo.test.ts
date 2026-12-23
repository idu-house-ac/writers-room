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

  it('can only be taken back as long as nothing new was written', async () => {
    const p = await page(['action', '']);
    p.type('Rain.');
    p.undo();
    p.type('Sun.');
    expect(p.redo()).toBe(false);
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
