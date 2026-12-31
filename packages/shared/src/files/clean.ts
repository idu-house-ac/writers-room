// What nobody can see in text from another program: spaces of other widths, tabs, places where a word may be divided, signs
// without any width. In a script it would only be in the way: Find does not find such words, and lines break in odd places.

const ODD = /[\t\u00a0\u00ad\u2000-\u200f\u202a-\u202f\u205f-\u2069\ufffc]+/g;
const SPACE = /[\t\u00a0\u2000-\u200a\u202f\u205f]/;
/** Tie letters together or keep them apart, as in Persian, in the languages of India and in emoji. */
const JOINER = /[\u200c\u200d]/;
/** Say in which direction something is read. */
const DIRECTION = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** Thai, Lao, Burmese and Khmer have no spaces between words. There a sign without width can say where one ends. */
const WORD_END = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]\u200b/;
/** Older than this are only the alphabets of Europe, which need no joiners. */
const BEYOND_EUROPE = '\u0590';

/** `found` stands behind so many characters of a line. The place of a picture (U+FFFC) goes as well. */
function plain(found: string, offset: number, line: string): string {
  const [before = '', after = ''] = [line[offset - 1], line[offset + found.length]];
  const isInside = /\S/.test(before) && /\S/.test(after) && !SPACE.test(found);
  let out = '';
  for (const sign of found) {
    if (SPACE.test(sign)) out += sign === '\t' ? sign : ' ';
    else if (JOINER.test(sign) && isInside && (before >= BEYOND_EUROPE || after >= BEYOND_EUROPE)) out += sign;
    else if (DIRECTION.test(sign) && RIGHT_TO_LEFT.test(line)) out += sign;
    else if (sign === '\u200b' && isInside && WORD_END.test(before + sign)) out += sign;
  }
  return out;
}

/** A line of text with plain spaces only, and without what cannot be seen. Tabs stay: they can say where something stands on the page. */
export const plainSigns = (line: string): string => line.replace(ODD, plain);

/** The same, but its spaces stay. In the file of a script, one at which no line may end has been put there on purpose. */
export const withoutUnseen = (line: string): string => line.replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufffc]+/g, plain);

/** What can stand in front of the first letter of a line without being seen. */
const MARGIN = /^[\s\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufffc]+/;

/**
 * A line as it goes into a script, without tabs. `begins`, `ends`: this is where the line really begins and ends, not only
 * where somebody has begun and ended to select. There, what a word processor puts in to move it to the right vanishes; plain
 * spaces stay, because somebody has typed them.
 */
export function plainLine(line: string, begins = true, ends = true): string {
  const margin = MARGIN.exec(line)?.[0] ?? '';
  const from = SPACE.test(margin) && (begins || margin.includes('\t')) ? margin.length : 0;
  const text = plainSigns(line.slice(from)).replace(/\t+/g, ' ');
  return ends ? text.trimEnd() : text;
}

/** Only what can be seen of it. This is the same for a text and for its lines, however they are divided. */
export const lettersOf = (text: string): string => text.replace(/[\s\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufffc]+/g, '');
