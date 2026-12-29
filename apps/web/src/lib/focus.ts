// For those who use the keyboard: where it is, must not get lost when something on the page goes away.

/** What somebody has pressed can go away, or be switched off for a moment. Then the first of these that can be used gets the keyboard. */
export function focusAgain(...places: (Element | null | undefined)[]): void {
  if ((document.activeElement ?? document.body) !== document.body) return;
  places.find((place): place is HTMLElement => place instanceof HTMLElement && place.isConnected && !place.matches(':disabled'))?.focus({ preventScroll: true });
}

/** For `ref`: a message that must be seen, wherever in the page or the window somebody is. */
export const inView = (message: Element | null): void => message?.scrollIntoView({ block: 'center' });
