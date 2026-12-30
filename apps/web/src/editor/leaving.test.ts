// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from '../../test/editor';

// jsdom cannot tell where a click is.
beforeEach(() => void Object.assign(document, { elementFromPoint: () => null }));
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => void vi.useRealTimers());

async function start() {
  const p = await page(['action', '']);
  const { dom } = p.view;
  const key = (name: string, on: EventTarget = dom) => on.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  return { ...p, dom, key };
}

it('Tab leaves the script after Esc, until another key, a click, or ten seconds later', async () => {
  const { leaving, dom, key, view } = await start();
  const element = () => view.state.selection.$from.parent.attrs.element as string;
  expect(leaving.get()).toBe(false);
  leaving.next();
  key('Shift');
  // The page moves on by itself, and nothing changes in the script.
  expect(key('Tab')).toBe(true);
  expect([leaving.get(), element()]).toEqual([true, 'action']);
  key('ArrowUp');
  expect(leaving.get()).toBe(false);
  expect(key('Tab')).toBe(false);
  expect(element()).toBe('character');
  leaving.next();
  dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  expect(leaving.get()).toBe(false);
  leaving.next();
  vi.advanceTimersByTime(9_000);
  expect(leaving.get()).toBe(true);
  vi.advanceTimersByTime(1_000);
  expect(leaving.get()).toBe(false);
});

it('and whoever came with Tab goes on with it, however long that takes', async () => {
  const { leaving, dom, key } = await start();
  key('Tab', document.body);
  dom.dispatchEvent(new FocusEvent('focus'));
  vi.advanceTimersByTime(60_000);
  expect(leaving.get()).toBe(true);
  key('ArrowDown');
  expect(leaving.get()).toBe(false);
});

it('but not whoever came in another way, some time after a Tab', async () => {
  const { leaving, dom, key } = await start();
  key('Tab', document.body);
  vi.advanceTimersByTime(1);
  dom.dispatchEvent(new FocusEvent('focus'));
  expect(leaving.get()).toBe(false);
});
