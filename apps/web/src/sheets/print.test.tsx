// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { getProfile, sheets, type SheetLine } from '@writers-room/shared';
import { usePrintable, type Printable } from './print';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const profile = getProfile({ formatProfile: 'feature' });
const script = (text: string): Printable => ({ profile, sheets: sheets([{ element: 'action', runs: [{ text }] } satisfies SheetLine], profile, { title: 'Any' }).sheets });

function Screen({ what }: { what: Printable | null }) {
  usePrintable(() => what);
  return null;
}
/** The script lies below, and a window over it. */
function show(...what: (Printable | null)[]) {
  const root = createRoot(document.createElement('div'));
  act(() => root.render(what.map((each, i) => <Screen key={i} what={each} />)));
  return () => act(() => root.unmount());
}
let close = () => {};
afterEach(() => close());

/** What is on the paper when somebody prints now. */
function printed(): string | null {
  window.dispatchEvent(new Event('beforeprint'));
  const paper = document.querySelector('.print-sheets')?.textContent ?? null;
  window.dispatchEvent(new Event('afterprint'));
  expect(document.querySelector('.print-sheets')).toBeNull();
  return paper;
}

describe('printing', () => {
  it('gives what lies on top', () => {
    close = show(script('The script.'), script('An older version.'));
    expect(printed()).toBe('An older version.');
  });

  it('gives the script below a window that has nothing to print yet', () => {
    close = show(script('The script.'), null);
    expect(printed()).toBe('The script.');
  });

  it('leaves the page alone when there is nothing', () => {
    close = show(null);
    expect(printed()).toBeNull();
  });
});
