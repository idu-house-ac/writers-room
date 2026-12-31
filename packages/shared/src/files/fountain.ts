// Fountain, the plain-text form of a script (https://fountain.io/syntax/, version 1.1): what a line of it is.
// The reader (fountainRead.ts) and the writer (fountainWrite.ts) both go by this.
import type { ElementType } from '../format/elements';
import type { TitlePageField } from '../format/titlePage';
import { runsText } from '../script/runs';
import { readMarks } from './emphasis';

/** In the place of a note and of text between slash and star. `plainCharacters` has taken both out of the file before. */
export const NOTE = '\0';
export const OMITTED = '\x01';
export const GAPS = /[\0\x01]/g;
export const withoutGaps = (text: string) => text.replace(GAPS, '');

const HEADING = /^(?:INT\.?\/EXT|EXT\.?\/INT|I\.?\/E|E\.?\/I|INT|EXT|EST)[. -]/i;
const ENDING = /^(?:FADE OUT|FADE TO BLACK|CUT TO BLACK)\.$/;

export type Kind = ElementType | 'pageBreak' | 'song' | 'section' | 'synopsis';

/** The line without spaces and without the signs of bold, italics and underlining around it. */
function core(line: string): string {
  const text = line.trim().replace(/^[*_]+/, '');
  let end = text.length;
  while (text[end - 1] === '*' || text[end - 1] === '_') end--;
  return text.slice(0, end);
}

const inCapitals = (text: string) => text === text.toUpperCase() && text !== text.toLowerCase();

/** `above` and `below`: is there an empty line? Not for lines inside a speech. */
export function kindOf(line: string, above: boolean, below: boolean, headingMayFollow = above): Kind {
  const text = line.trim();
  if (/^={3,}$/.test(text)) return 'pageBreak';
  switch (text[0]) {
    case '!':
      return 'action';
    case '@':
      return text.length > 1 ? 'character' : 'action';
    case '~':
      return text.length > 1 ? 'song' : 'action';
    case '>':
      return /[^\\]<$/.test(text) ? 'centered' : text.length > 1 ? 'transition' : 'action';
    case '#':
      return 'section';
    case '=':
      return 'synopsis';
    case '.':
      if (/^\.[^.\s]/.test(text)) return 'sceneHeading';
  }
  const words = core(text);
  if (headingMayFollow && HEADING.test(words) && /[\p{L}\p{N}]/u.test(words.slice(words.search(/[. -]/)))) return 'sceneHeading';
  if (!above) return 'action';
  // "A space after the colon": the page wants such a line to stay action.
  if (below && inCapitals(words) && ((/\bTO:$/.test(words) && !/\s$/.test(line)) || ENDING.test(words))) return 'transition';
  if (!below && !words.startsWith('(') && inCapitals(words.replace(/\([^()]*\)/g, ''))) return 'character';
  return 'action';
}

const inBrackets = (text: string) => /^\(.*\)$/.test(text);
/** Brackets around all of it, as they are written and as they are read: a star in front of them can be a sign or a star. */
export const isParenthetical = (line: string) => inBrackets(core(line)) && inBrackets(runsText(readMarks(line)).trim());

/** The names of the fields on the title page, first the one that is written. Any other name is allowed as well. */
export const TITLE_KEYS: Record<TitlePageField, readonly [string, ...string[]]> = {
  title: ['Title'],
  credit: ['Credit'],
  authors: ['Author', 'Authors'],
  basedOn: ['Source'],
  draft: ['Draft', 'Revision', 'Revisions'],
  date: ['Draft date', 'Date'],
  contact: ['Contact', 'Contact info'],
};
export const FIELD_OF = new Map(Object.entries(TITLE_KEYS).flatMap(([field, keys]) => keys.map((key) => [key.toLowerCase(), field as TitlePageField])));
/** Others that programs write, and that we have no field for. */
const OTHER_KEYS = new Set(['copyright', 'notes', 'font', 'watermark', 'header', 'footer', 'format', 'tl', 'tc', 'tr', 'cc', 'bl', 'br']);

export const TITLE_KEY = /^(\p{L}[\p{L} _-]{0,30}?)\s*:(.*)$/u;
/** It belongs to the line above. */
export const GOES_ON = /^(?: {3}|\t)\s*\S/;

const isKnownKey = (line: string) => {
  const key = TITLE_KEY.exec(line)?.[1]?.toLowerCase();
  return key !== undefined && (FIELD_OF.has(key) || OTHER_KEYS.has(key));
};

/** How many of these lines are a title page. "FADE IN:" at the top is none. */
export function titlePageEnd(all: readonly string[]): number {
  // It ends in front of the first empty line. One with spaces in it counts, unless the title page clearly goes on behind it.
  const at = (i: number) => withoutGaps(all[i] ?? '');
  let start = 0;
  while (start < all.length && !all[start]!.trim()) start++;
  let end = start;
  while (end < all.length && all[end] && (at(end).trim() || all[end] !== at(end) || GOES_ON.test(at(end + 1)) || isKnownKey(at(end + 1)))) end++;
  const first = TITLE_KEY.exec(at(start));
  if (!first || (inCapitals(first[1]!) && !first[2]!.trim() && !FIELD_OF.has(first[1]!.toLowerCase()))) return 0;
  for (let i = start; i < end; i++) if (isKnownKey(at(i))) return end;
  return 0;
}
