// Comparing two versions of a line's text.
import { MARKS, type MarkName, type TextRun } from './model';

export interface TextChange {
  start: number;
  removed: number;
  inserted: string;
}

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** True when cutting `text` at `at` would split an emoji (or another two-part character) in half. */
function cutsPair(text: string, at: number): boolean {
  return at > 0 && at < text.length && isHigh(text.charCodeAt(at - 1)) && isLow(text.charCodeAt(at));
}

/** The one replacement that turns `before` into `after`, or null when they are the same. */
export function diffText(before: string, after: string): TextChange | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let start = 0;
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  if (cutsPair(before, start) || cutsPair(after, start)) start--;
  let end = 0;
  while (end < max - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
  if (end > 0 && (cutsPair(before, before.length - end) || cutsPair(after, after.length - end))) end--;
  return { start, removed: before.length - start - end, inserted: after.slice(start, after.length - end) };
}

function markFlags(runs: readonly TextRun[], mark: MarkName): boolean[] {
  const flags: boolean[] = [];
  for (const run of runs) {
    const on = run.marks?.includes(mark) ?? false;
    for (let i = 0; i < run.text.length; i++) flags.push(on);
  }
  return flags;
}

/** Ranges [from, to, on] where a mark has to be set or cleared to get from `have` to `want`. */
export function differingMarks(have: readonly TextRun[], want: readonly TextRun[], mark: MarkName): [number, number, boolean][] {
  if (![...have, ...want].some((run) => run.marks?.includes(mark))) return [];
  const h = markFlags(have, mark);
  const w = markFlags(want, mark);
  const out: [number, number, boolean][] = [];
  for (let i = 0; i < w.length; i++) {
    const on = w[i]!;
    if (on === (h[i] ?? false)) continue;
    const last = out[out.length - 1];
    if (last && last[1] === i && last[2] === on) last[1] = i + 1;
    else out.push([i, i + 1, on]);
  }
  return out;
}

export function marksDiffer(have: readonly TextRun[], want: readonly TextRun[]): boolean {
  return MARKS.some((mark) => differingMarks(have, want, mark).length > 0);
}
