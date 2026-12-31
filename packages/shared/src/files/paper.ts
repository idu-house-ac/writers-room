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
  isTransition: (words: string) => boolean;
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
const COUNTED =
  /\b(?:DAY|NIGHT|WEEK|MONTH|YEAR|HOUR|MINUTE|TAKE|ROUND|STRIKE|PART|CHAPTER|ACT|SCENE|EPISODE|LEVEL|LESSON|RULE|ROOM|FLOOR|DOOR|GATE|UNIT|NUMBER|NO|SONG|VERSE|TRACK|QUESTION|TEST|STEP|STAGE|PHASE|GAME|SET|QUARTER|INNING|LAP|HOLE|MILE|CHANNEL|STATION|EXHIBIT|LOG)\W*$/i;
/** Lines that begin like this are seen in the film. */
const SEEN = /^(?:SUPER|TITLE|CARD|CAPTION|CHYRON|INSERT|ON SCREEN|SIGN|CLOSE|ANGLE)\b/i;
/** What changes in the headers of a script from one revision to the next, apart from its numbers. */
const REVISED = /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|(?:double|2nd|second|3rd|third)?\s*(?:white|blue|pink|yellow|green|gold(?:enrod)?|buff|salmon|cherry|tan|gr[ae]y|ivory|lavender))\b/gi;
/** The number of a scene in both margins, which some programs give as a line of its own. */
const SCENE_NUMBER = /^([A-Z]{0,2}\d[\w.-]{0,8})\s+\1$/;

/** A line that has a number at its edge. */
interface Numbered {
  /** Its place among the lines. */
  at: number;
  /** 12A comes after 12 and before 13. */
  n: number;
  kind: 'number' | 'date' | 'draft' | 'gap' | 'plain';
  /** The headers of all pages have the same words, apart from the numbers in them. */
  same: string;
  /** Each word begins with a capital, as in a title. */
  isTitle: boolean;
  /** Written as no name with a number is: "THE LONG BOAT 12.", "12 The Long Boat". */
  isNoName: boolean;
}

function gather<T, K = string>(all: readonly T[], by: (one: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const one of all) {
    const group = groups.get(by(one));
    if (group) group.push(one);
    else groups.set(by(one), [one]);
  }
  return groups;
}

const isTitle = (words: string) => words.split(/[^\p{L}\p{N}’']+/u).every((word) => !/^\p{Ll}/u.test(word) || word.length < 3 || /^(?:and|for|from|the|with)$/.test(word));
const digitless = (words: string) => words.replace(/\s+/g, ' ').replace(/\d+/g, '#').toLowerCase();
const valueOf = (digits: string, letter = '') => Number(digits) + (letter ? (letter.toUpperCase().charCodeAt(0) - 64) / 100 : 0);

function numbered(words: string, at: number): Numbered | null {
  const alone = NUMBER.exec(words);
  if (alone) return { at, n: valueOf(alone[1] ?? alone[3]!, alone[2] ?? alone[4]), kind: 'number', same: '', isTitle: false, isNoName: true };
  if (words.length > 120 || SEEN.test(words)) return null;
  const [end, start] = [AT_END.exec(words), AT_START.exec(words)];
  // The same number in both margins belongs to a scene.
  if (end && start && end[3] === start[1]) return null;
  const text = end?.[1] ?? start?.[4];
  if (!text) return null;
  const hasGap = end !== null && end[2]!.length > 2;
  // "PAGE 12" is no part of a script, but "She opens it on page 12." is.
  const kind = end && DATE.test(text) ? 'date' : end && DRAFT.test(text) && isTitle(text) ? 'draft' : hasGap ? 'gap' : 'plain';
  if (end && !hasGap && COUNTED.test(kind === 'plain' ? digitless(text) : text)) return null;
  const same = kind === 'date' || kind === 'draft' ? text.replace(REVISED, '*') : text;
  return { at, n: end ? valueOf(end[3]!, end[4]) : valueOf(start![1]!, start![2]), kind, same: `${end ? 'end' : 'start'} ${digitless(same)}`, isTitle: isTitle(text), isNoName: !end || kind !== 'plain' || words.endsWith('.') };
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
const ENOUGH = { number: 2, date: 2, draft: 3, gap: 3, title: 3, same: 5, plain: 8 };
/** A page can have its header at the top and once more at its foot, so the numbers count and not the lines. */
const numbersIn = (marks: readonly Numbered[]) => new Set(marks.map(({ n }) => n)).size;

/**
 * Which lines belong to the paper and not to the script, and which are only the number of a scene. A page turns at a page
 * break. In a text without them it takes numbers that rise from page to page, about as far apart as pages are long, or a
 * "(MORE)" or "CONTINUED" beside the number.
 */
export function paperOf(lines: readonly PaperLine[], { couldBeName, isFixed, isTransition }: Judge): Map<number, Extract<What, 'paper' | 'sceneNumber'>> {
  const paper = new Map<number, 'paper' | 'sceneNumber'>();
  const wordsAt = (i: number) => lines[i]?.words ?? '';
  let rows = 0;
  const rowAt = lines.map(({ words }) => (rows += Math.max(1, Math.ceil(words.length / 62))));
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
  /** Some viewers give the "NAME (CONT'D)" of the next page before the number of this one. Then the speech goes on behind it. */
  const isBeforeSpeech = (i: number) => i > 0 && i + 1 < lines.length && REPEATED.test(wordsAt(i - 1)) && directly(i) && directly(i + 1) && !NUMBER.test(wordsAt(i + 1)) && !isFixed(wordsAt(i + 1)) && !couldBeName(wordsAt(i + 1));
  /** A header can stand directly below the last line of the page before it. */
  const couldBePage = ({ at, kind }: Numbered) => (!isBelowName(at) || isBeforeSpeech(at)) && ((kind !== 'number' && kind !== 'plain') || !isRest(at));
  /** In the middle of a sentence, which goes on below it in small letters. */
  const isInSentence = (i: number) => i > 0 && i + 1 < lines.length && isOpen(i - 1) && /^\p{Ll}/u.test(wordsAt(i + 1));
  /** Ends without a sign, and is not a name. */
  const isOpen = (i: number) => /[\p{L}\p{N},]$/u.test(wordsAt(i)) && wordsAt(i).includes(' ') && !couldBeName(wordsAt(i)) && !isFixed(wordsAt(i));
  const isAboveSpeech = (i: number) => couldBeName(wordsAt(i)) && i + 1 < lines.length && directly(i + 1) && !paper.has(i + 1) && !isFixed(wordsAt(i + 1)) && !couldBeName(wordsAt(i + 1));

  lines.forEach(({ words }, i) => {
    // "(more)" below a name says how something is spoken.
    if ((MORE.test(words) && (/MORE/.test(words) || !isBelowName(i))) || CONTINUED.test(words)) paper.set(i, 'paper');
  });
  // The number of a scene from the margin, as a line of its own directly below its heading. A number that stands apart is seen
  // in the film, as in a countdown.
  const isPair = lines.map(({ words, above }) => !above && SCENE_NUMBER.test(words));
  const pairs = isPair.filter(Boolean).length;
  const isHeading = (i: number) => isFixed(wordsAt(i)) || /^OMIT/i.test(wordsAt(i));
  const below = lines.flatMap(({ words }, i) => (/^\d{1,3}[A-Z]?$/.test(words) && !lines[i]!.above && isHeading(i - 1) && !isTransition(wordsAt(i - 1)) ? [i] : []));
  const rising = below.filter((i, k) => k && parseInt(wordsAt(i)) >= parseInt(wordsAt(below[k - 1]!))).length;
  if (below.length > 2 && rising >= (below.length - 1) * 0.8) for (const i of below) paper.set(i, 'sceneNumber');
  isPair.forEach((is, i) => {
    if (is && (isHeading(i - 1) || paper.has(i - 1) || (pairs > 2 && !isBelowName(i)))) paper.set(i, 'sceneNumber');
  });

  const marks = lines.flatMap(({ words }, i) => (paper.has(i) || isFixed(words) ? [] : (numbered(words, i) ?? [])));
  const groups = [...gather(marks, ({ same }) => same).values()];
  const take = (all: readonly Numbered[]) => all.forEach(({ at }) => paper.set(at, 'paper'));
  const isPageApart = (far: number, step: number) => far >= PAGE.least && far <= PAGE.most * Math.max(1, step);

  // The title of the script in a line of its own, and the number below it, with the draft or alone. Nobody is called like that
  // who only says numbers.
  const times = new Map<string, number>();
  for (const { words } of lines) times.set(words, (times.get(words) ?? 0) + 1);
  const titled = marks.filter(({ at, kind }) => kind !== 'plain' && at > 0 && directly(at) && couldBeName(wordsAt(at - 1)) && !wordsAt(at - 1).includes('('));
  for (const [title, all] of gather(titled, ({ at, same }) => `${wordsAt(at - 1)}\n${same}`)) {
    const rise = longestRise(all, (at) => rowAt[at]!, isPageApart, PAGE.most * MOST_STEP);
    if (rise.length < ENOUGH[all[0]!.kind === 'number' ? 'title' : all[0]!.kind] || times.get(title.split('\n')[0]!)! > rise.length * 1.1) continue;
    take(rise);
    for (const { at } of rise) paper.set(at - 1, 'paper');
  }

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
    for (let times = 0; times < MOST_RISES; times++) {
      const rest = group.filter((one) => isEdge[one.at] && !paper.has(one.at) && (REPEATED.test(wordsAt(one.at - 1)) || couldBePage(one)));
      const rise = longestRise(rest, (at) => pageAt[at]!, (far, step) => far > 0 && far <= Math.max(1, step) + 2, 10);
      const span = rise.length ? pageAt[rise.at(-1)!.at]! - pageAt[rise[0]!.at]! + 1 : 0;
      if (rise.length < 3 || rise.length < span / 2) break;
      // A name with a number stands in the middle of pages, too.
      if (first!.kind === 'plain' && numbersIn(group.filter(({ at }) => !paper.has(at))) > rise.length * 1.1) break;
      take(rise);
      isCounted = true;
    }
  }
  // Only a few pages: what stands right beside the break.
  if (!isCounted && pages.length > 1) {
    const byPlace = new Map(marks.map((mark) => [mark.at, mark]));
    for (const { from, to } of pages) {
      for (const [start, way] of [[from, 1], [to, -1]] as const) {
        if (way === 1 ? !from : to === lines.length - 1) continue;
        let i = start;
        while (paper.has(i) && i > from && i < to) i += way;
        const mark = byPlace.get(i);
        if (!mark || mark.kind === 'plain' || times.get(wordsAt(i))! > 1 || !couldBePage(mark)) continue;
        // "exactly / 42." is the end of a sentence, unless that goes on behind the break.
        if (way === -1 && i > from && isOpen(i - 1) && !/^\p{Ll}/u.test(wordsAt(to + 1))) continue;
        paper.set(i, 'paper');
      }
    }
  }

  // Anywhere else.
  for (const group of groups) {
    const { kind } = group[0]!;
    for (let times = 0; times < MOST_RISES; times++) {
      const rest = group.filter((one) => !paper.has(one.at) && couldBePage(one));
      const rise = longestRise(rest, (at) => rowAt[at]!, isPageApart, PAGE.most * MOST_STEP);
      if (rise.length < 2) break;
      const [from, to] = [rise[0]!, rise.at(-1)!];
      // What a script counts begins with 1. The first page has no number, or has it at its foot.
      const isCount = from.n === 1 && (rowAt[from.at]! < PAGE.usual || rowAt[from.at]! > PAGE.most) && lines.slice(0, from.at).some(({ words }) => isFixed(words));
      const isName = rise.some(({ at }) => isAboveSpeech(at));
      if (rise.length < ENOUGH[kind !== 'plain' || !from.isTitle || isName || isCount || to.n - from.n >= rise.length ? kind : from.isNoName ? 'title' : 'same']) break;
      if (rowAt[to.at]! - rowAt[from.at]! < PAGE.usual * (rise.length - 1)) break;
      if (rise.length === 2 && to.n - from.n !== 1) break;
      // Titles that a script counts stand beside its headings, in any language: "KAPITEL 3", "2 DAYS LATER". Pages turn anywhere.
      if (kind === 'plain' && rise.filter(({ at }) => isFixed(wordsAt(at - 1)) || isFixed(wordsAt(at + 1))).length > rise.length * 0.8) break;
      if (kind === 'plain' && (numbersIn(group.filter(({ at }) => !paper.has(at))) > rise.length * 1.25 || to.n - from.n > rise.length * 1.3)) break;
      if (isCount && rowAt[from.at]! < PAGE.usual) break;
      take(rise);
      // These words are a header then, also where a page is short or at the edge of the text.
      if (kind !== 'number' && from.isTitle && from.isNoName) take(rest.filter(({ n }) => n >= from.n - 1 && n <= to.n + 1));
    }
  }
  // Below a name as well, when it is just the number that is missing between those of the pages before and behind it. Viewers can
  // give the number of a page last, behind the name that it repeats for a speech. At the edge of a text one neighbour is enough then.
  const numbers = marks.filter(({ kind }) => kind === 'number');
  /** What stands above a line, apart from numbers that belong to the paper. */
  const wordsAbove = (at: number) => {
    let i = at - 1;
    while (paper.has(i) && NUMBER.test(wordsAt(i))) i--;
    return wordsAt(i);
  };
  const areBeside = (one: Numbered | undefined, other: Numbered | undefined) => one !== undefined && other !== undefined && other.at === one.at + 1 && other.n === one.n + 1;
  for (let isDone = false; !isDone; ) {
    const found = numbers.filter(({ at }) => paper.has(at));
    /** Pages can say their number at the top and at the foot. Then "46." and "47." stand below each other. */
    const most = numbersIn(found) < found.length || numbers.filter((one, i) => areBeside(one, numbers[i + 1]) && (paper.has(one.at) || paper.has(one.at + 1))).length * 2 > found.length ? 2 : 1;
    const follows = (one: Numbered, other: Numbered) => {
      const step = other.n - one.n;
      return step >= 2 - most && step <= 3 && (isPageApart(rowAt[other.at]! - rowAt[one.at]!, step) || (most === 2 && areBeside(one, other)));
    };
    let next = 0;
    const missing = numbers.filter((one) => {
      while (next < found.length && found[next]!.at < one.at) next++;
      if (paper.has(one.at) || (isRest(one.at) && !isBelowName(one.at))) return false;
      const [before, after] = [found[next - 1], found[next]];
      if (before && after) return after.n - before.n <= 4 && follows(before, one) && follows(one, after);
      return REPEATED.test(wordsAbove(one.at)) && (before ? follows(before, one) && one.n - before.n < 2 : after !== undefined && follows(one, after) && after.n - one.n < 2);
    });
    isDone = true;
    for (const [n, all] of gather(missing, (one) => one.n)) {
      if (all.length + found.filter((one) => one.n === n).length > most) continue;
      take(all);
      isDone = false;
    }
  }
  const left = lines.reduce((least, { indent }) => Math.min(least, indent), Infinity);
  for (const mark of marks) {
    const { at, kind } = mark;
    if (paper.has(at) || kind === 'plain' || kind === 'draft') continue;
    const isBeside = (paper.has(at - 1) && /MORE|CONTINUED/i.test(wordsAt(at - 1))) || (paper.has(at + 1) && /CONTINUED/.test(wordsAt(at + 1)));
    // Nothing of a script stands so far to the right but transitions.
    const isFarRight = kind === 'number' && lines[at]!.indent - left >= 45 && lines[at]!.above > 0 && (lines[at + 1]?.above ?? 1) > 0;
    if (((isBeside || isFarRight) && couldBePage(mark)) || (kind === 'number' && (isInSentence(at) || isBeforeSpeech(at)))) paper.set(at, 'paper');
  }

  // A header without a number, or one that has its number in another line: the same words at most of the places where a page turns.
  const same = lines.map(({ words }) => digitless(words));
  const often = gather(same, (words) => words);
  const numberAt = new Map(marks.map(({ at, n }) => [at, n]));
  for (let found = true; found; ) {
    found = false;
    let turns = 0;
    /** At which turn each of these lines stands. */
    const beside = new Map<number, number>();
    for (let i = 0; i <= lines.length; i++) {
      const from = i;
      let isTurn = breaks(i);
      for (; paper.has(i); i++) isTurn ||= breaks(i) || paper.get(i) === 'paper';
      if (!isTurn) continue;
      turns++;
      if (from) beside.set(from - 1, turns);
      if (i < lines.length) beside.set(i, turns);
    }
    for (const [key, places] of gather([...beside.keys()], (i) => same[i]!)) {
      const words = wordsAt(places[0]!);
      if (places.length < 3 || places.length < turns / 2 || often.get(key)!.length > places.length * 1.1) continue;
      if (isFixed(words) || REPEATED.test(words) || COUNTED.test(words) || places.some((i) => REPEATED.test(wordsAbove(i)))) continue;
      // "She draws a 7." and "She draws a 9." are not the same. Numbers in a header are, or they go on from page to page.
      const [first] = places;
      if (places.some((i) => wordsAt(i) !== words && numberAt.get(i)! - numberAt.get(first!)! !== beside.get(i)! - beside.get(first!)!)) continue;
      for (const i of places) paper.set(i, 'paper');
      found = true;
    }
  }
  return paper;
}

/** Whether these words, which were left out, are more than a page number, "(MORE)", "CONTINUED" or a repeated name. Pages here have all of that by themselves. */
export const isHeader = (words: string) => !NUMBER.test(words) && !MORE.test(words) && !CONTINUED.test(words) && !REPEATED.test(words);
/** "12A" of "- 12A -", when there are no other words. */
export function pageNumberOf(words: string): string | null {
  const alone = NUMBER.exec(words);
  return alone && `${alone[1] ?? alone[3]}${alone[2] ?? alone[4] ?? ''}`;
}
