// What stands around a script on paper: page numbers, headers and footers, "(MORE)", "CONTINUED". As plain text these are lines
// like all the others, and the words of a script can look the same: a name like COP 1, an answer like "42.", a title like DAY 3.
// So such a line only counts as one of the paper when a page really turns there. In doubt it stays in the script.
import type { What } from './script';

export interface PaperLine {
  /** Without spaces at its edges. Three spaces stand for a wide gap. */
  words: string;
  indent: number;
  /** Empty lines above it. */
  above: number;
  /** How many page breaks the text has in front of it. */
  page: number;
}

/** What the reader knows about the words of a line. */
export interface Judge {
  couldBeName: (words: string) => boolean;
  /** A scene heading or a transition. */
  isFixed: (words: string) => boolean;
}

const MORE = /^\(?\s*MORE\s*\)$/i;
const CONTINUED = /^\(?\s*CONTINUED\s*:?\s*\)?\s*(?:\(\d+\))?$|^[A-Z]{0,2}\d[\w.-]*\s+CONTINUED:?(?:\s+\(\d+\))?(?:\s+[A-Z]{0,2}\d[\w.-]*)?$/;
/** A name that a page repeats because its speech goes on there. */
const REPEATED = /\([^()]*\bCONT(?:[’'.]?D|INUED|INUING)?\b[^()]*\)\s*$/i;
const NUMBER = /^(?:p(?:age|g\.?|\.)\s?)?(\d{1,3})([A-Z]?)\.?(?:\s?(?:of|\/)\s?\d{1,4})?$|^[([–—-]\s?(\d{1,3})([A-Z]?)\s?[)\]–—-]$/i;
const AT_END = /^(.*\S)(\s+)(\d{1,3})([A-Z]?)\.?$/;
const AT_START = /^(\d{1,3})([A-Z]?)\.?(\s+)(\S.*)$/;
const DATE = /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/;
const DRAFT = /\b(?:draft|rev|revis(?:ions?|ed)|pages?|pg)\b/i;
/** Words that are counted in a script: "SUPER: DAY 3", "Take 2". */
const COUNTED = /\b(?:DAY|NIGHT|WEEK|MONTH|YEAR|HOUR|TAKE|ROUND|STRIKE|PART|CHAPTER|ACT|SCENE|EPISODE|LEVEL|LESSON|RULE|ROOM|FLOOR|NUMBER|NO)\W*$/i;
/** The number of a scene in both margins, which some programs give as a line of its own. */
const SCENE_NUMBER = /^([A-Z]{0,2}\d[\w.-]{0,8})\s+\1$/;

/** A line that has a number at its edge. */
interface Numbered {
  /** Its place among the lines. */
  at: number;
  /** 12A comes after 12 and before 13. */
  n: number;
  kind: 'number' | 'date' | 'draft' | 'gap' | 'plain';
  /** Headers of the same kind have the same words, apart from the numbers in them. */
  same: string;
}

function gather<T>(all: readonly T[], by: (one: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const one of all) {
    const group = groups.get(by(one));
    if (group) group.push(one);
    else groups.set(by(one), [one]);
  }
  return groups;
}

const digitless = (words: string) => words.replace(/\s+/g, ' ').replace(/\d+/g, '#').toLowerCase();
const valueOf = (digits: string, letter = '') => Number(digits) + (letter ? (letter.toUpperCase().charCodeAt(0) - 64) / 100 : 0);

function numbered(words: string, at: number): Numbered | null {
  const alone = NUMBER.exec(words);
  if (alone) return { at, n: valueOf(alone[1] ?? alone[3]!, alone[2] ?? alone[4]), kind: 'number', same: '' };
  if (words.length > 120) return null;
  const [end, start] = [AT_END.exec(words), AT_START.exec(words)];
  // The same number in both margins belongs to a scene.
  if (end && start && end[3] === start[1]) return null;
  const text = end?.[1] ?? start?.[4];
  if (!text) return null;
  const kind = end && DATE.test(text) ? 'date' : end && DRAFT.test(text) ? 'draft' : end && end[2]!.length > 2 ? 'gap' : 'plain';
  return { at, n: end ? valueOf(end[3]!, end[4]) : valueOf(start![1]!, start![2]), kind, same: kind === 'date' || kind === 'draft' ? 'draft' : `${end ? 'end' : 'start'} ${digitless(text)}` };
}

/** So many numbers can be missing between two pages: those of scenes that were taken out. */
const MOST_STEP = 5;

/** A page can say its number at the top and once more at its foot. */
const MOST_RISES = 12;

/** The longest row of numbers that rise from page to page. `place`: where a line stands. `near`: how far apart two pages are whose numbers are `step` apart. */
function longestRise(marks: readonly Numbered[], place: (at: number) => number, near: (far: number, step: number) => boolean, farthest: number): Numbered[] {
  const length = marks.map(() => 1);
  const before = marks.map(() => -1);
  let last = 0;
  marks.forEach((mark, i) => {
    for (let k = i - 1; k >= 0; k--) {
      const far = place(mark.at) - place(marks[k]!.at);
      if (far > farthest) break;
      const step = mark.n - marks[k]!.n;
      if (step > 0 && step <= MOST_STEP && length[k]! + 1 > length[i]! && near(far, step)) [length[i], before[i]] = [length[k]! + 1, k];
    }
    if (length[i]! > length[last]!) last = i;
  });
  const rise: Numbered[] = [];
  for (let i = marks.length ? last : -1; i >= 0; i = before[i]!) rise.unshift(marks[i]!);
  return rise;
}

/** How many lines a page has, without the empty ones: a few at the end of an act, and never more than this. */
const PAGE = { least: 8, usual: 18, most: 75 };
/** How many pages have to have such a line one after the other, when the text does not say where its pages end. */
const ENOUGH = { number: 2, date: 2, draft: 3, gap: 3, plain: 8 };

/**
 * Which lines belong to the paper and not to the script, and which are only the number of a scene. A page turns at a page
 * break. In a text without them it takes numbers that rise from page to page, about as far apart as pages are long, or a
 * "(MORE)" or "CONTINUED" beside the number.
 */
export function paperOf(lines: readonly PaperLine[], { couldBeName, isFixed }: Judge): Map<number, Extract<What, 'paper' | 'sceneNumber'>> {
  const paper = new Map<number, 'paper' | 'sceneNumber'>();
  const wordsAt = (i: number) => lines[i]?.words ?? '';
  const breaks = (i: number) => i > 0 && i < lines.length && lines[i]!.page !== lines[i - 1]!.page;

  // On some web pages an empty line stands below names as well, and says nothing.
  let [close, apart] = [0, 0];
  lines.forEach(({ words }, i) => {
    if (i + 1 < lines.length && couldBeName(words)) lines[i + 1]!.above ? apart++ : close++;
  });
  const directly = (i: number) => !breaks(i) && (close < apart || !lines[i]!.above);
  /** Where a speech stands: below a name, perhaps with "(beat)" or other numbers between them. */
  const isBelowName = (at: number): boolean => {
    for (let i = at; i > 0 && directly(i) && !paper.has(i - 1); i--) {
      // So many numbers below each other are a list.
      if (at - i > 12) return true;
      // The words of a speech never stand to the right of its name.
      if (lines[at]!.indent > lines[i - 1]!.indent + 10) return false;
      if (couldBeName(wordsAt(i - 1))) return true;
      if (!NUMBER.test(wordsAt(i - 1)) && !/^\(.*\)$/.test(wordsAt(i - 1))) return false;
    }
    return false;
  };
  // Where paragraphs have empty lines between them, a number without one is the rest of the line above.
  const spaces = lines.filter(({ above }) => above).length / Math.max(1, lines.length);
  const isRest = (i: number) => spaces > 0.2 && i > 0 && !lines[i]!.above && !breaks(i) && !breaks(i + 1) && !paper.has(i - 1) && !/[.!?]$/.test(wordsAt(i - 1)) && lines[i]!.indent <= lines[i - 1]!.indent + 10;
  const couldBePage = (i: number) => !isBelowName(i) && !isRest(i);
  const isAboveSpeech = (i: number) => couldBeName(wordsAt(i)) && i + 1 < lines.length && directly(i + 1) && !paper.has(i + 1) && !isFixed(wordsAt(i + 1)) && !couldBeName(wordsAt(i + 1));

  lines.forEach(({ words }, i) => {
    // "(more)" below a name says how something is spoken.
    if ((MORE.test(words) && (/MORE/.test(words) || !isBelowName(i))) || CONTINUED.test(words)) paper.set(i, 'paper');
  });
  // The number of a scene from the margin, as a line of its own.
  const isPair = lines.map(({ words }) => SCENE_NUMBER.test(words));
  const pairs = isPair.filter(Boolean).length;
  const isHeading = (i: number) => isFixed(wordsAt(i)) || /^OMIT/i.test(wordsAt(i));
  const below = lines.flatMap(({ words }, i) => (/^\d{1,3}[A-Z]?$/.test(words) && isHeading(i - 1) ? [i] : []));
  if (below.length > 2) for (const i of below) paper.set(i, 'sceneNumber');
  isPair.forEach((is, i) => {
    if (is && (isHeading(i - 1) || paper.has(i - 1) || (pairs > 2 && !isBelowName(i)))) paper.set(i, 'sceneNumber');
  });

  const marks = lines.flatMap(({ words }, i) => (paper.has(i) || isFixed(words) ? [] : (numbered(words, i) ?? [])));
  const groups = [...gather(marks, ({ same }) => same).values()];
  const take = (all: readonly Numbered[]) => all.forEach(({ at }) => paper.set(at, 'paper'));

  // Beside a page break: the first and the last few lines of each page.
  const edge = 4;
  const pages = lines.reduce<{ from: number; to: number }[]>((all, _line, i) => {
    if (!i || breaks(i)) all.push({ from: i, to: i });
    else all.at(-1)!.to = i;
    return all;
  }, []);
  const pageAt = lines.map(() => 0);
  const isEdge = lines.map(() => false);
  pages.forEach(({ from, to }, page) => {
    for (let i = from; i <= to; i++) [pageAt[i], isEdge[i]] = [page, pages.length > 1 && (i < from + edge || i > to - edge)];
  });
  let isCounted = false;
  for (const group of groups) {
    const [first] = group;
    if (first!.kind === 'plain' && COUNTED.test(first!.same)) continue;
    for (let times = 0; times < MOST_RISES; times++) {
      // Some viewers give the "NAME (CONT'D)" of the next page before the number of this one.
      const rest = group.filter(({ at, kind }) => isEdge[at] && !paper.has(at) && (kind !== 'number' || REPEATED.test(wordsAt(at - 1)) || couldBePage(at)));
      const rise = longestRise(rest, (at) => pageAt[at]!, (far, step) => far > 0 && far <= Math.max(1, step) + 2, 10);
      const span = rise.length ? pageAt[rise.at(-1)!.at]! - pageAt[rise[0]!.at]! + 1 : 0;
      if (rise.length < 3 || rise.length < span / 2) break;
      // A name with a number stands in the middle of pages, too.
      if (first!.kind === 'plain' && group.length > rise.length * 1.1) break;
      take(rise);
      isCounted = true;
    }
  }
  // Only a few pages: what stands right beside the break.
  if (!isCounted && pages.length > 1) {
    const times = new Map<string, number>();
    for (const { words } of lines) times.set(words, (times.get(words) ?? 0) + 1);
    const byPlace = new Map(marks.map((mark) => [mark.at, mark]));
    for (const { from, to } of pages) {
      for (const [start, way] of [[from, 1], [to, -1]] as const) {
        if (way === 1 ? !from : to === lines.length - 1) continue;
        let i = start;
        while (paper.has(i) && i > from && i < to) i += way;
        const mark = byPlace.get(i);
        if (mark && mark.kind !== 'plain' && times.get(wordsAt(i)) === 1 && (mark.kind !== 'number' || couldBePage(i))) paper.set(i, 'paper');
      }
    }
  }

  // Anywhere else.
  let rows = 0;
  const rowAt = lines.map(({ words }) => (rows += Math.max(1, Math.ceil(words.length / 62))));
  for (const group of groups) {
    const { kind, same } = group[0]!;
    if (kind === 'plain' && COUNTED.test(same)) continue;
    for (let times = 0; times < MOST_RISES; times++) {
      const rest = group.filter(({ at }) => !paper.has(at) && (kind !== 'number' || couldBePage(at)));
      const rise = longestRise(rest, (at) => rowAt[at]!, (far, step) => far >= PAGE.least && far <= PAGE.most * Math.max(1, step), PAGE.most * MOST_STEP);
      if (rise.length < ENOUGH[kind]) break;
      const [from, to] = [rise[0]!, rise.at(-1)!];
      if (rowAt[to.at]! - rowAt[from.at]! < PAGE.usual * (rise.length - 1)) break;
      if (rise.length === 2 && to.n - from.n !== 1) break;
      if (kind === 'plain' && (group.length > rise.length * 1.1 || to.n - from.n > rise.length * 1.3)) break;
      if (kind !== 'number' && kind !== 'date' && rise.some(({ at }) => isAboveSpeech(at))) break;
      take(rise);
    }
  }
  const left = lines.reduce((least, { indent }) => Math.min(least, indent), Infinity);
  for (const { at, kind } of marks) {
    if (paper.has(at) || kind === 'plain' || kind === 'draft') continue;
    const isBeside = (paper.has(at - 1) && /MORE|CONTINUED/i.test(wordsAt(at - 1))) || (paper.has(at + 1) && /CONTINUED/.test(wordsAt(at + 1)));
    // Nothing of a script stands so far to the right but transitions.
    const isFarRight = kind === 'number' && lines[at]!.indent - left >= 45 && lines[at]!.above > 0 && (lines[at + 1]?.above ?? 1) > 0;
    if ((isBeside || isFarRight) && couldBePage(at)) paper.set(at, 'paper');
  }

  // A header without a number, or one that has its number in another line: the same words at most of the places where a page turns.
  const same = lines.map(({ words }) => digitless(words));
  const often = gather(same, (words) => words);
  for (let found = true; found; ) {
    found = false;
    let turns = 0;
    const beside = new Set<number>();
    for (let i = 0; i <= lines.length; i++) {
      const from = i;
      let isTurn = breaks(i);
      for (; paper.has(i); i++) isTurn ||= breaks(i) || paper.get(i) === 'paper';
      if (!isTurn) continue;
      turns++;
      if (from) beside.add(from - 1);
      if (i < lines.length) beside.add(i);
    }
    for (const [key, places] of gather([...beside], (i) => same[i]!)) {
      const words = wordsAt(places[0]!);
      if (places.length < 3 || places.length < turns / 2 || often.get(key)!.length > places.length * 1.1) continue;
      if (isFixed(words) || REPEATED.test(words) || COUNTED.test(words) || places.some(isAboveSpeech)) continue;
      for (const i of places) paper.set(i, 'paper');
      found = true;
    }
  }
  return paper;
}

/** Whether these words, which were left out, are more than a page number, "(MORE)", "CONTINUED" or a repeated name. Pages here have all of that by themselves. */
export const isHeader = (words: string) => !NUMBER.test(words) && !MORE.test(words) && !CONTINUED.test(words) && !REPEATED.test(words);
