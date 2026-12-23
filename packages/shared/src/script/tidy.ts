// Writes down what the layout works out by itself, so that it stays that way whatever happens next.
// It never changes anything that anybody sees.
import { joinsTo, isHead } from './layout';
import type { ScriptDoc } from './model';
import { eraseText } from './raw';

/** Whether there is anything for `tidy` to do. */
export function isUntidy(script: ScriptDoc): boolean {
  return script.layout().segments.some((segment) => segment.extra || segment.anyway);
}

/** Only the server does this, at quiet moments: in between two messages of somebody it could settle something that the next one is about. */
export function tidy(script: ScriptDoc): void {
  settleLines(script);
  // Text that was put back twice.
  eraseText(script, script.copies().extra);
}

/** Lines that were taken out or joined, but can be seen all the same because of what somebody else did, count from now on. */
export function settleLines(script: ScriptDoc): void {
  const seen = script.layout().segments.filter((segment) => segment.anyway);
  for (const segment of seen) segment.map.set('off', isHead(segment) ? { on: true } : { to: joinsTo(segment), held: true });
  if (seen.length) script.forget();
}
