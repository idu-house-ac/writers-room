// Writes down what the layout works out by itself, so that it stays that way whatever happens next.
// It never changes anything that anybody sees.
import type { ScriptDoc } from './model';
import { eraseText } from './raw';

/** Whether there is anything for `tidy` to do. */
export function isUntidy(script: ScriptDoc): boolean {
  return script.layout().segments.some((segment) => segment.extra || segment.anyway);
}

/** Only the server does this, at quiet moments: in between two messages of somebody it could settle something that the next one is about. */
export function tidy(script: ScriptDoc): void {
  // Lines that were taken out or joined, but are shown all the same because of what somebody else did.
  const lines = script.layout().segments.filter((segment) => segment.anyway);
  for (const { map } of lines) map.set('off', { on: true });
  if (lines.length) script.forget();
  // Text that was put back twice. A line that held nothing else does not stay behind as an empty one.
  for (const { extra, ids, off, line, map } of script.layout().segments) if (extra && !ids.length && !off && !line) map.set('off', { gone: [] });
  eraseText(script, script.copies().extra);
}
