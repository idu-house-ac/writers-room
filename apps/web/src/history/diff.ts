// Compare two versions of a script: first which lines are in both, then word by word what became of the others, and what has
// only become bold, italic or underlined.
import { MARKS, runsText, shownText, TITLE_PAGE_FIELDS, TITLE_PAGE_LABELS, type ElementType, type FormatProfile, type MarkName, type SheetLine, type TextRun, type TitlePage } from '@writers-room/shared';
import { differingMarks, pushRun, sameRuns, sliceRuns } from '@writers-room/shared/script';

export interface WordPiece {
  op: 'same' | 'add' | 'del';
  text: string;
}

export interface Piece {
  /** 'marks': the words are the same, only bold, italics or underlines are different. */
  op: WordPiece['op'] | 'marks';
  runs: TextRun[];
  /** With 'marks': how they looked before. */
  was?: TextRun[];
}

export interface DiffBlock {
  /** 'marks': not a word has changed, only what they look like. */
  op: Piece['op'] | 'change';
  element: ElementType;
  /** None in a line without text. */
  pieces: Piece[];
  /** What the words that stayed look like now: "now bold". */
  marks: string[];
}

/** So many cells of a table are filled in at once. With more, a script of 200 pages would need 100 MB for it. */
const MOST_CELLS = 2 ** 20;

/**
 * What stays of two lists: the longest list that is in both, in the same order. Large ones are cut in two where the longest
 * list goes through (Hirschberg 1975), so it needs no more room than the lists themselves.
 */
function lcs(before: readonly string[], after: readonly string[]): { keepA: Uint8Array; keepB: Uint8Array } {
  const numbers = new Map<string, number>();
  const numbered = (list: readonly string[]) => Int32Array.from(list, (item) => numbers.get(item) ?? (numbers.set(item, numbers.size), numbers.size - 1));
  const [a, b] = [numbered(before), numbered(after)];
  const [keepA, keepB] = [new Uint8Array(a.length), new Uint8Array(b.length)];
  look({ list: a, keep: keepA, from: 0, to: a.length }, { list: b, keep: keepB, from: 0, to: b.length });
  return { keepA, keepB };
}

interface Part {
  list: Int32Array;
  keep: Uint8Array;
  from: number;
  to: number;
}

function look(a: Part, b: Part): void {
  let [from, start] = [a.from, b.from];
  let [to, end] = [a.to, b.to];
  // Most of a script is the same at the beginning and at the end.
  for (; from < to && start < end && a.list[from] === b.list[start]; from++, start++) a.keep[from] = b.keep[start] = 1;
  for (; from < to && start < end && a.list[to - 1] === b.list[end - 1]; to--, end--) a.keep[to - 1] = b.keep[end - 1] = 1;
  const [n, m] = [to - from, end - start];
  if (!n || !m) return;
  const [x, y] = [
    { ...a, from, to },
    { ...b, from: start, to: end },
  ];
  if (n * m <= MOST_CELLS) return byTable(x, y);
  if (n < m) return look(y, x);
  const middle = from + (n >> 1);
  const [above, below] = [lengths(x, middle, y, 1), lengths(x, middle, y, -1)];
  let cut = 0;
  for (let j = 1; j <= m; j++) if (above[j]! + below[j]! > above[cut]! + below[cut]!) cut = j;
  look({ ...x, to: middle }, { ...y, to: start + cut });
  look({ ...x, from: middle }, { ...y, from: start + cut });
}

/** How long the list can get that is in one half of `a`, above or below the middle, and in `b` up to each of its places, or from there on. */
function lengths(a: Part, middle: number, b: Part, step: 1 | -1): Uint32Array {
  const others = b.list.subarray(b.from, b.to);
  const m = others.length;
  let [row, last] = [new Uint32Array(m + 1), new Uint32Array(m + 1)];
  const [first, behind] = step === 1 ? [a.from, middle] : [a.to - 1, middle - 1];
  for (let i = first; i !== behind; i += step) {
    [row, last] = [last, row];
    const item = a.list[i];
    if (step === 1) for (let j = 0; j < m; j++) row[j + 1] = others[j] === item ? last[j]! + 1 : Math.max(last[j + 1]!, row[j]!);
    else for (let j = m - 1; j >= 0; j--) row[j] = others[j] === item ? last[j + 1]! + 1 : Math.max(last[j]!, row[j + 1]!);
  }
  return row;
}

function byTable(a: Part, b: Part): void {
  const [n, m] = [a.to - a.from, b.to - b.from];
  const wide = m + 1;
  const table = new Uint32Array((n + 1) * wide);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const at = i * wide + j;
      table[at] = a.list[a.from + i] === b.list[b.from + j] ? table[at + wide + 1]! + 1 : Math.max(table[at + wide]!, table[at + 1]!);
    }
  }
  for (let i = 0, j = 0; i < n && j < m; ) {
    const at = i * wide + j;
    if (a.list[a.from + i] === b.list[b.from + j]) a.keep[a.from + i++] = b.keep[b.from + j++] = 1;
    else if (table[at + wide]! >= table[at + 1]!) i++;
    else j++;
  }
}

const words = (s: string) => s.split(/(\s+)/).filter((w) => w !== '');

/** What became of the words of a line. */
export function diffWords(oldText: string, newText: string): WordPiece[] {
  const a = words(oldText);
  const b = words(newText);
  const { keepA, keepB } = lcs(a, b);
  const out: WordPiece[] = [];
  const push = (op: WordPiece['op'], text: string) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += text;
    else out.push({ op, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && !keepA[i]) push('del', a[i++]!);
    else if (j < b.length && !keepB[j]) push('add', b[j++]!);
    else {
      push('same', a[i]!);
      i++;
      j++;
    }
  }
  return out;
}

/** What is said when words have got a mark, when they have lost it, and when it stands on other words of the line. */
const SAID: Record<MarkName, [got: string, lost: string, both: string]> = {
  bold: ['now bold', 'no longer bold', 'other words bold'],
  italic: ['now in italics', 'no longer in italics', 'other words in italics'],
  underline: ['now underlined', 'no longer underlined', 'other words underlined'],
};

/** One line that is in both versions, with other words, or only with other marks. */
function compareLine(before: SheetLine, after: SheetLine): DiffBlock {
  const pieces: Piece[] = [];
  const changed = new Set<string>();
  /** The same words before and after. */
  const same = (was: TextRun[], runs: TextRun[]) => {
    if (sameRuns(was, runs)) return pieces.push({ op: 'same', runs });
    const text = runsText(runs);
    const differs = new Uint8Array(text.length);
    for (const mark of MARKS) {
      for (const [from, to, on] of differingMarks(was, runs, mark)) {
        // Nobody can see a space in bold.
        if (mark !== 'underline' && !text.slice(from, to).trim()) continue;
        differs.fill(1, from, to);
        changed.add(`${mark} ${on}`);
      }
    }
    for (let from = 0, to; from < text.length; from = to) {
      for (to = from + 1; to < text.length && differs[to] === differs[from]; ) to++;
      const part = sliceRuns(runs, from, to);
      pieces.push(differs[from] ? { op: 'marks', runs: part, was: sliceRuns(was, from, to) } : { op: 'same', runs: part });
    }
  };
  const [had, has] = [runsText(before.runs), runsText(after.runs)];
  const parts: WordPiece[] = had !== has ? diffWords(had, has) : has ? [{ op: 'same', text: has }] : [];
  let [i, j] = [0, 0];
  for (const { op, text } of parts) {
    const [was, runs] = [op === 'add' ? [] : sliceRuns(before.runs, i, (i += text.length)), op === 'del' ? [] : sliceRuns(after.runs, j, (j += text.length))];
    if (op === 'same') same(was, runs);
    else pieces.push({ op, runs: op === 'del' ? was : runs });
  }
  const marks = MARKS.flatMap((mark) => {
    const [got, lost] = [changed.has(`${mark} true`), changed.has(`${mark} false`)];
    return got || lost ? [SAID[mark][got && lost ? 2 : got ? 0 : 1]] : [];
  });
  const op = pieces.some((piece) => piece.op === 'add' || piece.op === 'del') ? 'change' : marks.length ? 'marks' : 'same';
  return { op, element: after.element, pieces, marks };
}

/** The lines as the page shows them: "int. bar" and "INT. BAR" are the same heading. */
export const asShown = (lines: readonly SheetLine[], profile: FormatProfile): SheetLine[] =>
  lines.map(({ element, runs }) => {
    const shown: TextRun[] = [];
    for (const { text, marks } of runs) pushRun(shown, shownText(profile, element, text), marks);
    return { element, runs: shown };
  });

/** Lines that are gone and lines that are new at the same place are taken for the same line when they are the same element. */
export function diffScripts(before: readonly SheetLine[], after: readonly SheetLine[]): DiffBlock[] {
  const keys = (lines: readonly SheetLine[]) => lines.map(({ element, runs }) => `${element} ${runsText(runs)}`);
  const { keepA, keepB } = lcs(keys(before), keys(after));
  const out: DiffBlock[] = [];
  const whole = (op: 'add' | 'del', { element, runs }: SheetLine) => out.push({ op, element, pieces: runs.length ? [{ op, runs: [...runs] }] : [], marks: [] });
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (keepA[i] && keepB[j]) {
      out.push(compareLine(before[i++]!, after[j++]!));
      continue;
    }
    const [dels, adds]: [SheetLine[], SheetLine[]] = [[], []];
    while (i < before.length && !keepA[i]) dels.push(before[i++]!);
    while (j < after.length && !keepB[j]) adds.push(after[j++]!);
    const pairs = lcs(dels.map(({ element }) => element), adds.map(({ element }) => element));
    for (let k = 0, l = 0; k < dels.length || l < adds.length; ) {
      if (k < dels.length && !pairs.keepA[k]) whole('del', dels[k++]!);
      else if (l < adds.length && !pairs.keepB[l]) whole('add', adds[l++]!);
      else out.push(compareLine(dels[k++]!, adds[l++]!));
    }
  }
  return out;
}

/** What is different, in a sentence. */
export function diffSummary(blocks: readonly DiffBlock[]): string {
  const count = (op: DiffBlock['op']) => blocks.filter((b) => b.op === op).length;
  const [added, removed, marks] = [count('add'), count('del'), count('marks')];
  const changed = count('change') + marks;
  const all = added + removed + changed;
  if (!all) return 'All lines are the same';
  const only = !marks ? '' : marks < changed ? ` (${marks} of them only bold, italics or underline)` : ' (only bold, italics or underline)';
  return `${changed} changed${only}, ${added} added, ${removed} removed ${all === 1 ? 'line' : 'lines'}`;
}

/** The fields of the title page that are different. None when one of the two has no title page. */
export function diffTitlePages(before: TitlePage | null, after: TitlePage | null): { label: string; was: string; now: string }[] {
  if (!before || !after) return [];
  return TITLE_PAGE_FIELDS.flatMap((field) => (before[field] === after[field] ? [] : [{ label: TITLE_PAGE_LABELS[field], was: before[field], now: after[field] }]));
}
