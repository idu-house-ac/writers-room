// Text with bold, italics and underlines: pieces that look the same throughout.

export const MARKS = ['bold', 'italic', 'underline'] as const;
export type MarkName = (typeof MARKS)[number];

export interface TextRun {
  text: string;
  marks?: MarkName[];
}

export function runsText(runs: readonly TextRun[]): string {
  let text = '';
  for (const run of runs) text += run.text;
  return text;
}

export function sameMarks(a: readonly MarkName[] = [], b: readonly MarkName[] = []): boolean {
  return a.length === b.length && a.every((mark) => b.includes(mark));
}

/** Add text to a list of runs, joining it to the last one when it looks the same. */
export function pushRun(runs: TextRun[], text: string, marks: readonly MarkName[] = []): void {
  if (!text) return;
  const last = runs[runs.length - 1];
  if (last && sameMarks(last.marks, marks)) last.text += text;
  else runs.push(marks.length ? { text, marks: MARKS.filter((mark) => marks.includes(mark)) } : { text });
}

/** The text of several pieces behind each other. */
export function joinRuns(pieces: readonly { runs: readonly TextRun[] }[]): TextRun[] {
  const out: TextRun[] = [];
  for (const { runs } of pieces) for (const { text, marks } of runs) pushRun(out, text, marks);
  return out;
}

export function sameRuns(a: readonly TextRun[], b: readonly TextRun[]): boolean {
  return a === b || (a.length === b.length && a.every((run, i) => run.text === b[i]!.text && sameMarks(run.marks, b[i]!.marks)));
}

/** The part of some marked text between two offsets. */
export const sliceRuns = (runs: readonly TextRun[], from: number, to = Infinity): TextRun[] => slicer(runs)(from, to);

/**
 * Cuts one part after the other out of some marked text. It goes on from where the last part began, so that a text in very many
 * pieces is gone through once and not again for every row of a page.
 */
export function slicer(runs: readonly TextRun[]): (from: number, to?: number) => TextRun[] {
  let at = 0;
  let pos = 0;
  return (from, to = Infinity) => {
    if (from < pos) at = pos = 0;
    for (; at < runs.length && pos + runs[at]!.text.length <= from; at++) pos += runs[at]!.text.length;
    const out: TextRun[] = [];
    for (let i = at, start = pos; i < runs.length && start < to; start += runs[i++]!.text.length) {
      pushRun(out, runs[i]!.text.slice(Math.max(0, from - start), to - start), runs[i]!.marks);
    }
    return out;
  };
}
