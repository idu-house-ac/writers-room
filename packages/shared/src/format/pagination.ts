// The one pagination engine. The page view, the page count, the PDF, printing and the pages for readers all use this.
import { columnChars, linesPerPage, shownText, typedOffsets, type ElementType, type FormatProfile } from './elements';
import { characterName } from './script';
import { sentenceEnds } from './sentences';
import { cellsOf, wrapText, type WrappedLine } from './wrap';

export interface ScriptBlock {
  type: ElementType;
  /** As it was typed. Whether it is shown in capitals is up to the format profile. */
  text: string;
}

export interface PageEntry {
  /** Index into the blocks array. */
  block: number;
  type: ElementType;
  /** The lines of this block that stand on this page. A page break in the middle of a line begins a new one. */
  lines: WrappedLine[];
  /** Character range of the block's text shown on this page. It is the beginning of the block when `charFrom` is 0. */
  charFrom: number;
  charTo: number;
  /** Blank lines above this entry on the page (0 at the top of a page). */
  blankBefore: number;
  /** The speech has begun on an earlier page: "NAME (CONT'D)" stands above this entry, in the line above the first one of the page. */
  contdCue?: string;
  /** The speech goes on on the next page: "(MORE)" stands below this entry, below the last line of the page if there is no other room. */
  more?: boolean;
}

export interface Page {
  number: number;
  entries: PageEntry[];
  usedLines: number;
}

export interface PaginationResult {
  pages: Page[];
  /** Page number (1-based) on which each block starts. */
  pageOfBlock: number[];
  linesPerPage: number;
}

/** What has been wrapped already, by element and text. Never more than about a page of each. */
export type WrapCache = Map<string, WrappedLine[]>;

/** Between two notes in one pair of brackets, or at its edge. */
const CONTD_NOTE = /(?:^|[,/;&–—-]+)\s*CONT(?:['’]?D|INUED|INUING)?\.?\s*(?=$|[,/;&–—-])/giu;
/** With a D it cannot be anything else, even without a comma. */
const CONTD_WORD = /(?:^|[\s,/;&–—-]+)CONT['’]?D\b\.?/giu;

/** "BEN (V.O.)" for "BEN (V.O., CONT'D)", "BEN (V.O.) CONT'D" and however else somebody has written it. */
const withoutContd = (name: string) =>
  name
    .replace(/\s*\(([^()]*)\)/g, (whole, notes: string) => {
      const rest = notes.replace(CONTD_NOTE, '').replace(CONTD_WORD, '');
      const kept = rest.replace(/^[\s,/;&–—-]+/, '').trim();
      return rest === notes ? whole : kept && ` (${kept})`;
    })
    .replace(/(\S)\s+CONT['’]D\.?\s*$/iu, '$1');

/**
 * Name for the top of the next page. Notes such as (V.O.) stay, an earlier (CONT'D) goes. It has one line
 * and all the room to the right margin; when that is not enough, the notes go and then the end of the name.
 * Null when nobody has a name.
 */
export function contdCue(cue: string, profile: FormatProfile): string | null {
  const { page, elements, continuation } = profile;
  // One line of it is shown. A damaged file can have a name of a million letters.
  const name = withoutContd(shownText(profile, 'character', cue.slice(0, 500))).replace(/\s+/g, ' ').trim();
  if (!characterName(name)) return null;
  const room = Math.floor((page.widthIn - page.rightIn - elements.character.leftIn) * page.charsPerInch) - 1 - cellsOf(continuation.contd);
  const fits = (text: string) => cellsOf(text) <= room;
  let short = fits(name) ? name : name.replace(/\s*\(.*$/, '');
  if (!fits(short)) {
    const letters = Array.from(short);
    while (!fits(`${letters.join('')}…`)) letters.pop();
    short = `${letters.join('').trimEnd()}…`;
  }
  return `${short} ${continuation.contd}`;
}

const inSpeech = (type: ElementType) => type === 'dialogue' || type === 'parenthetical';

/** Where a page can end: in front of this character of this block. */
interface Break {
  block: number;
  /** Offset in the text as it is shown. */
  at: number;
  /** Lines of that block that stay on the page. */
  lines: number;
  /** Lines used on the page. */
  used: number;
}

/**
 * Paginate script blocks. The page is filled, and ends at the last place that is allowed:
 *
 * - never behind a scene heading, a shot, a character name or a parenthetical, also when one or two empty lines follow it,
 *   and never in front of a transition;
 * - in a speech or in action behind the end of a sentence, wherever in the line that is, with at least
 *   `minSplitLines` lines on both sides. What is left is wrapped anew on the next page;
 * - a speech is one thing, with all its parentheticals: when it is cut anywhere, (MORE) stands below it and
 *   the name above the rest. Both hang outside the lines of the page, as in Final Draft;
 * - when that would leave more than `maxGapLines` empty, or when no sentence ends, behind the last line that fits.
 *
 * No page ever has more lines than there is room for, whatever is written.
 */
export function paginate(blocks: ScriptBlock[], profile: FormatProfile, cache?: WrapCache): PaginationResult {
  const capacity = linesPerPage(profile);
  const { minSplitLines: least, maxGapLines } = profile;
  // The most lines of one block that can matter to one page.
  const enough = capacity + least;
  const pages: Page[] = [];
  const pageOfBlock: number[] = new Array(blocks.length).fill(1);

  // The name in front of each line of a speech.
  const cues: (string | null)[] = new Array(blocks.length).fill(null);
  blocks.forEach((b, i) => {
    if (b.type === 'character') cues[i] = contdCue(b.text, profile);
    else if (inSpeech(b.type) && i > 0) cues[i] = cues[i - 1]!;
  });
  /** Whether block i belongs to the same speech as the one in front of it. */
  const goesOn = (i: number) => i > 0 && i < blocks.length && inSpeech(blocks[i]!.type) && (inSpeech(blocks[i - 1]!.type) || blocks[i - 1]!.type === 'character');
  /** How many lines of a speech stand in block i and behind it. No more than `least` are counted. */
  const speechFrom = (i: number): number => {
    let sum = 0;
    for (let k = i; goesOn(k) && sum < least; k++) sum += linesOf(k, 0).length;
    return sum;
  };

  /** Whether a page must not end behind block i. An empty line or two behind a heading do not show that anything follows it; more are there on purpose. */
  const holds = (i: number): boolean => {
    for (let k = i; k >= 0 && i - k <= least; k--) {
      if (profile.elements[blocks[k]!.type].keepWithNext) return true;
      if (blocks[k]!.text.trim()) return false;
    }
    return false;
  };

  let shownBlock = -1;
  let shown = '';
  const textOf = (i: number) => {
    if (shownBlock !== i) [shownBlock, shown] = [i, shownText(profile, blocks[i]!.type, blocks[i]!.text)];
    return shown;
  };
  const linesOf = (i: number, from: number): WrappedLine[] => {
    const { type, text } = blocks[i]!;
    if (from > 0) return wrapText(textOf(i), columnChars(profile, type), from, enough);
    const key = `${type}\u0000${text}`;
    let lines = cache?.get(key);
    if (!lines) {
      lines = wrapText(textOf(i), columnChars(profile, type), 0, enough);
      cache?.set(key, lines);
    }
    return lines;
  };
  // Offsets are asked for from the front to the back, so that a long text is only gone through once.
  let typedBlock = -1;
  let typed: (offset: number) => number = (offset) => offset;
  const typedAt = (i: number, offset: number) => {
    const { text } = blocks[i]!;
    if (textOf(i).length === text.length) return offset;
    if (typedBlock !== i) [typedBlock, typed] = [i, typedOffsets(text)];
    return typed(offset);
  };

  let start = { block: 0, at: 0 };
  while (start.block < blocks.length) {
    const page: Page = { number: pages.length + 1, entries: [], usedLines: 0 };
    let used = 0;
    /** Lines of the speech that is being laid out, on this page and in front of block i. */
    let spoken = 0;
    /** The last place that keeps every rule, the last end of a line in a text that can be cut, and the last end of a line at all. */
    let best: Break | null = null;
    let anyLine: Break | null = null;
    let last: Break | null = null;
    const laid: { block: number; from: number; blank: number; lines: WrappedLine[] }[] = [];

    let i = start.block;
    for (; i < blocks.length; i++) {
      const rule = profile.elements[blocks[i]!.type];
      const from = i === start.block ? start.at : 0;
      const blank = laid.length === 0 ? 0 : rule.blankLinesBefore;
      const room = capacity - used - blank;
      if (room < 1) break;
      const lines = linesOf(i, from);
      laid.push({ block: i, from, blank, lines });
      if (!inSpeech(blocks[i]!.type)) spoken = 0;
      const end = textOf(i).length;
      // Of a very long text these are only the first lines: then there is enough behind them in any case.
      const whole = lines.at(-1)!.end >= end;
      const usable = Math.min(room, lines.length);
      const cut = (at: number, n: number): Break => ({ block: i, at, lines: n, used: used + blank + n });
      if (rule.splittable !== 'none') {
        /** Whether enough is left for the next page when `n` lines stay here and the rest begins at `at`. */
        const enoughBehind = (at: number, n: number) => {
          if (!whole) return true;
          const own = Math.min(lines.length - n, least);
          const left = own < least ? own : wrapText(textOf(i), columnChars(profile, blocks[i]!.type), at, least).length;
          return left >= least || left + speechFrom(i + 1) >= least;
        };
        let [found, foundAny] = [false, false];
        for (let n = usable; n > 0 && n + spoken >= least && !found; n--) {
          const line = lines[n - 1]!;
          if (!foundAny && line.end < end && enoughBehind(line.end, n)) {
            anyLine = cut(line.end, n);
            foundAny = true;
          }
          for (const at of sentenceEnds(textOf(i), line.start, line.end).reverse()) {
            if (at >= end || !enoughBehind(at, n)) continue;
            best = cut(at, n);
            found = true;
            break;
          }
        }
      }
      if (lines[usable - 1]!.end < end) last = cut(lines[usable - 1]!.end, usable);
      if (lines.length > room || !whole) break;
      used += blank + lines.length;
      if (inSpeech(blocks[i]!.type)) spoken += lines.length;
      const next = blocks[i + 1];
      if (next) {
        last = { block: i + 1, at: 0, lines: 0, used };
        const allowed = !holds(i) && !profile.elements[next.type].keepWithPrevious && (!goesOn(i + 1) || (spoken >= least && speechFrom(i + 1) >= least));
        if (allowed) best = last;
      }
    }

    let end: Break | null = null;
    if (i < blocks.length) {
      end = best;
      if (anyLine && (!end || (capacity - end.used > maxGapLines && anyLine.used > end.used))) end = anyLine;
      end ??= last!;
    }

    for (const { block, from, blank, lines } of laid) {
      if (end && (block > end.block || (block === end.block && end.at === 0))) break;
      const cutHere = end?.block === block;
      let shownLines = cutHere ? lines.slice(0, end!.lines) : lines;
      if (cutHere && shownLines.at(-1)!.end !== end!.at) {
        const { start: s } = shownLines.at(-1)!;
        shownLines = [...shownLines.slice(0, -1), { text: textOf(block).slice(s, end!.at).trimEnd(), start: s, end: end!.at }];
      }
      if (from === 0) pageOfBlock[block] = page.number;
      const inTyped = shownLines.map((line) => ({ text: line.text, start: typedAt(block, line.start), end: typedAt(block, line.end) }));
      page.entries.push({ block, type: blocks[block]!.type, lines: inTyped, charFrom: inTyped[0]!.start, charTo: inTyped.at(-1)!.end, blankBefore: blank });
    }
    const cue = inSpeech(blocks[start.block]!.type) && (start.at > 0 || goesOn(start.block)) ? cues[start.block] : null;
    if (cue) page.entries[0]!.contdCue = cue;
    if (end && inSpeech(blocks[end.block]!.type) && (end.at > 0 || goesOn(end.block)) && cues[end.block]) page.entries.at(-1)!.more = true;
    page.usedLines = end ? end.used : used;
    pages.push(page);
    if (!end) break;
    start = { block: end.block, at: end.at };
  }

  if (pages.length === 0) pages.push({ number: 1, entries: [], usedLines: 0 });
  return { pages, pageOfBlock, linesPerPage: capacity };
}

/** Rough runtime: one page is about one minute of screen time. */
export function estimateRuntimeMinutes(pageCount: number): number {
  return pageCount;
}
