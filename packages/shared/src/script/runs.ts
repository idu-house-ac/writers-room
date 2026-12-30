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
export function sliceRuns(runs: readonly TextRun[], from: number, to = Infinity): TextRun[] {
  const out: TextRun[] = [];
  let pos = 0;
  for (const run of runs) {
    pushRun(out, run.text.slice(Math.max(0, from - pos), Math.max(0, to - pos)), run.marks);
    pos += run.text.length;
  }
  return out;
}
