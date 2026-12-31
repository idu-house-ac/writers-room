// Bold, italics and underlining the way Fountain writes them: **bold**, *italics*, ***both***, _underlined_.
//
// Each sign switches its style on or off. So `**AB***CD*` is bold AB and then CD in italics: the three
// stars end the one and begin the other. A sign only begins something in front of a letter and only ends it
// behind one ("the spaces around the emphasis characters are meaningful"), and only when the other half is
// in the same line. Whatever does not find its other half is text.
import { MARKS, pushRun, runsText, type MarkName, type TextRun } from '../script/runs';

/** What a backslash takes the meaning from. Everything else keeps its backslash. */
const ESCAPABLE = /[\\*_[\]~#=.!@><^()/$`+]/;
export const isEscape = (text: string, at: number) => text[at] === '\\' && ESCAPABLE.test(text[at + 1] ?? '');

const STARS: Record<number, readonly MarkName[]> = { 1: ['italic'], 2: ['bold'], 3: ['bold', 'italic'] };
const SIGN: Record<MarkName, string> = { bold: '**', italic: '*', underline: '_' };

/** Places where something was cut out of the text (see `cut` in fountain.ts). They are not letters. */
const isGap = (char: string | undefined) => char === '\0' || char === '\x01';
const isSpace = (char: string | undefined) => char === undefined || /\s/.test(char);

function neighbour(text: string, at: number, step: 1 | -1): string | undefined {
  while (isGap(text[at])) at += step;
  return text[at];
}

interface Sign {
  styles: readonly MarkName[];
  text: string;
  opens: boolean;
  closes: boolean;
  /** The styles that found their other half. */
  pairs: Set<MarkName>;
}

export function readMarks(text: string): TextRun[] {
  if (!/[*_\\]/.test(text)) return text ? [{ text }] : [];
  const parts: (string | Sign)[] = [];
  /** Plain text up to the next sign. */
  const plain = /[^*_\\]+/y;
  for (let at = 0; at < text.length; ) {
    const char = text[at]!;
    plain.lastIndex = at;
    const words = plain.exec(text)?.[0];
    if (words) {
      parts.push(words);
      at += words.length;
    } else if (isEscape(text, at)) {
      parts.push(text[at + 1]!);
      at += 2;
    } else if (char === '*' || char === '_') {
      let end = at + 1;
      while (text[end] === char) end++;
      const styles = char === '*' ? STARS[end - at] : end - at === 1 ? (['underline'] as const) : undefined;
      const sign = text.slice(at, end);
      parts.push(styles ? { styles, text: sign, opens: !isSpace(neighbour(text, end, 1)), closes: !isSpace(neighbour(text, at - 1, -1)), pairs: new Set() } : sign);
      at = end;
    } else {
      parts.push(char);
      at++;
    }
  }
  for (const style of MARKS) {
    let open: Sign | null = null;
    for (const sign of parts) {
      if (typeof sign === 'string' || !sign.styles.includes(style)) continue;
      if (open && sign.closes) {
        open.pairs.add(style);
        sign.pairs.add(style);
        open = null;
      } else if (sign.opens) open = sign;
    }
  }
  const runs: TextRun[] = [];
  const on = new Set<MarkName>();
  for (const part of parts) {
    if (typeof part === 'string') pushRun(runs, part, [...on]);
    else {
      for (const style of part.styles) {
        if (!part.pairs.has(style)) pushRun(runs, SIGN[style], [...on]);
        else if (!on.delete(style)) on.add(style);
      }
    }
  }
  return runs;
}

/** The styles of each character, without those of the spaces at the edges: nothing can be bold from a space on. */
function stylesOf(runs: readonly TextRun[]): { text: string; styles: Set<MarkName>[] } {
  const text = runs.map((run) => run.text).join('');
  const styles = runs.flatMap((run) => Array.from({ length: run.text.length }, () => new Set(run.marks)));
  for (const style of MARKS) {
    for (let at = 0; at < text.length; ) {
      if (!styles[at]!.has(style)) {
        at++;
        continue;
      }
      let end = at;
      while (end < text.length && styles[end]!.has(style)) end++;
      for (let i = at; i < end && isSpace(text[i]); i++) styles[i]!.delete(style);
      for (let i = end - 1; i >= at && isSpace(text[i]); i--) styles[i]!.delete(style);
      at = end;
    }
  }
  return { text, styles };
}

export const isMarked = (runs: readonly TextRun[]) => runs.some((run) => run.marks?.length);

/** Runs without the marks of spaces at the edges, which no file can say and nobody can see (except underlined ones). */
export function withoutLooseMarks(runs: readonly TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  if (!isMarked(runs)) {
    for (const { text } of runs) pushRun(out, text);
    return out;
  }
  const { text, styles } = stylesOf(runs);
  styles.forEach((set, i) => pushRun(out, text[i]!, [...set]));
  return out;
}

/** The text of one line with its signs. What `readMarks` makes of it is `withoutLooseMarks(runs)` again. */
export function writeMarks(runs: readonly TextRun[]): string {
  // Most lines are only words.
  if (!isMarked(runs) && !runs.some((run) => /[*_[/\\]/.test(run.text))) return runsText(runs);
  const { text, styles } = stylesOf(runs);
  /** What is written, and which of it is text and not a sign. */
  const parts: { text: string; plain: boolean }[] = [];
  let open: MarkName[] = [];
  for (let at = 0; at <= text.length; at++) {
    const want = styles[at] ?? new Set<MarkName>();
    for (const style of [...open].reverse()) if (!want.has(style)) parts.push({ text: SIGN[style], plain: false });
    open = open.filter((style) => want.has(style));
    for (const style of ['underline', 'bold', 'italic'] as const) {
      if (!want.has(style) || open.includes(style)) continue;
      open.push(style);
      parts.push({ text: SIGN[style], plain: false });
    }
    if (at < text.length) parts.push({ text: text[at]!, plain: true });
  }
  let out = '';
  // From the end, because a backslash needs to know what is written behind it.
  for (let i = parts.length - 1; i >= 0; i--) {
    const { text: char, plain } = parts[i]!;
    const [before, after] = [parts[i - 1], parts[i + 1]];
    const alone = (!before || (before.plain && isSpace(before.text))) && (!after || (after.plain && isSpace(after.text)));
    const escaped =
      plain &&
      (((char === '*' || char === '_') && !alone) ||
        (char === '[' && before?.plain === true && before.text === '[') ||
        (char === '/' && out[0] === '*') ||
        (char === '\\' && ESCAPABLE.test(out[0] ?? '')));
    out = (escaped ? '\\' : '') + char + out;
  }
  return out;
}
