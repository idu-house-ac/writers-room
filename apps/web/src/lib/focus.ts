// For those who use the keyboard: where it is, must not get lost when something on the page goes away.
import { useEffect, useRef, type FocusEvent } from 'react';

/** What somebody has pressed can go away, or be switched off for a moment. Then the first of these that can be used gets the keyboard. */
export function focusAgain(...places: (Element | null | undefined)[]): void {
  if ((document.activeElement ?? document.body) !== document.body) return;
  places.find((place): place is HTMLElement => place instanceof HTMLElement && place.isConnected && !place.matches(':disabled'))?.focus({ preventScroll: true });
}

/**
 * For the `onFocus` of a window in which somebody else can take things away. When what the keyboard is on goes with one of
 * these changes, the headline above it gets the keyboard. Otherwise it would be behind the window.
 */
export function useKeptFocus(changes: unknown): (e: FocusEvent) => void {
  const held = useRef<{ on: Element; headline?: Element | null }>(null);
  useEffect(() => {
    if (held.current && !held.current.on.isConnected) focusAgain(held.current.headline);
  }, [changes]);
  return ({ target }) => {
    held.current = { on: target, headline: target.closest('section')?.querySelector('h3') };
  };
}

/** For `ref`: a message that must be seen, wherever in the page or the window somebody is. */
export const inView = (message: Element | null): void => message?.scrollIntoView({ block: 'center' });

/** An Enter that comes so soon after another one is still meant for the same button or field. */
const TWICE_MS = 500;
/**
 * The last Enter outside of the script, until something else is pressed. After the one that sends a comment, which has Ctrl
 * with it, and after one that chooses an element from the list, the next one is a new line.
 */
let enter: { at: number; twice: boolean } | null = null;

/** Holding down Enter on a button or in the field of a name, or pressing it twice, does not mean the script, where the keyboard is by then. */
window.addEventListener(
  'keydown',
  (e) => {
    const isIn = (place: string) => e.target instanceof Element && e.target.closest(place);
    if (e.key !== 'Enter') enter = null;
    else if (!isIn('.paper')) enter = e.repeat && enter ? enter : { at: Date.now(), twice: !e.ctrlKey && !e.metaKey && !isIn('[role^=menuitem]') };
    else if (enter && (e.repeat || (enter.twice && Date.now() - enter.at < TWICE_MS))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else enter = null;
  },
  true,
);
window.addEventListener('mousedown', () => (enter = null), true);
