/** The faces that a script is set in (bold and italic together are drawn from the italic one). */
const FACES = ['', 'bold ', 'italic '].map((face) => `${face}12pt "Courier Prime"`);

/** So long a script waits for them. A connection that is slower than that shows it in the substitute first. */
const WAIT_MS = 3000;

let there: Promise<unknown> | null = null;

/**
 * Fetch the typeface of the scripts, and wait for it. In the substitute the rows can end elsewhere. If the right one
 * only came when the script is on the screen already, everything would move, and the caret would leave the window.
 */
export function typeface(): Promise<unknown> {
  there ??= Promise.race([
    Promise.allSettled(FACES.map((face) => document.fonts.load(face))),
    new Promise((resolve) => setTimeout(resolve, WAIT_MS)),
  ]);
  return there;
}
