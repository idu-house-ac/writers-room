export interface WrappedLine {
  /** As the page shows it. */
  text: string;
  /** Character offsets into the text as it was typed; `end` is exclusive and includes trailing spaces. */
  start: number;
  end: number;
}

/**
 * Greedy word wrap that mirrors how browsers wrap `white-space: pre-wrap` text in a monospaced column:
 * breaks at spaces (trailing spaces hang past the right edge) and after a hyphen between letters or
 * digits; a single word longer than the column is broken at the column width. Returns at least one line.
 * It can begin in the middle of the text and stop after some lines.
 */
export function wrapText(text: string, width: number, from = 0, most = Infinity): WrappedLine[] {
  if (width < 1) width = 1;
  const n = text.length;
  const lines: WrappedLine[] = [];
  let lineStart = from;

  while (lineStart < n && lines.length < most) {
    let i = lineStart;
    let lastBreak = -1;
    while (i < n) {
      if (text[i] === ' ') {
        let j = i;
        while (j < n && text[j] === ' ') j++;
        lastBreak = j; // the next word may start a new line here
        i = j;
        continue;
      }
      if (i - lineStart + 1 > width) break; // this character would overflow
      if (text[i] === '-' && i > lineStart && i + 1 < n && /[A-Za-z0-9]/.test(text[i - 1]!) && /[A-Za-z0-9]/.test(text[i + 1]!)) {
        lastBreak = i + 1;
      }
      i++;
    }
    let end: number;
    if (i >= n) end = n;
    else if (lastBreak > lineStart) end = lastBreak;
    else end = lineStart + width; // hard break inside an over-long word
    lines.push({ text: text.slice(lineStart, end).replace(/ +$/, ''), start: lineStart, end });
    lineStart = end;
  }
  if (lines.length === 0) lines.push({ text: '', start: from, end: from });
  return lines;
}

/** How many places of the width of one letter a text takes. */
export const cellsOf = (text: string): number => text.length;

/** One sign as people see it, which can be several characters, and how many places it takes. */
export interface Sign {
  from: number;
  to: number;
  cells: number;
}

export const signsOf = (text: string): Sign[] => Array.from(text, (_, i) => ({ from: i, to: i + 1, cells: 1 }));
