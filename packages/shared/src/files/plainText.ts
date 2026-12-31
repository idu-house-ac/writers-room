// A script as plain text: written with the places that everything has on the page, and recognised in text that
// comes from a PDF, a word processor, an e-mail or another writing program.
import type { FormatProfile } from '../format/elements';
import type { TitlePage } from '../format/titlePage';
import { wrapText } from '../format/wrap';
import { pushRun, runsText, type MarkName, type TextRun } from '../script/runs';
import { lettersOf, plainSigns } from './clean';
import { plainCharacters, shownRuns, TAB, tidyLines, tidyValue, type FileLine } from './script';

// ---------------------------------------------------------------- writing

export interface PlainTextOptions {
  sceneNumbers?: boolean;
  aboveHeadings?: 1 | 2;
}

/** With spaces in front of the lines, as on the page. No page breaks: every program that opens it has its own. */
export function writePlainText(script: { lines: readonly FileLine[]; titlePage: TitlePage | null }, profile: FormatProfile, options: PlainTextOptions = {}): string {
  const { elements, page } = profile;
  const cells = (inches: number) => Math.round(inches * page.charsPerInch);
  const out: string[] = [];
  const width = cells(elements.action.widthIn);
  /** Room for the scene numbers in front of the headings. */
  const margin = options.sceneNumbers ? 6 : 0;
  const put = (text: string, at: number, across: number, align: string) => {
    for (const { text: line } of wrapText(text, across)) {
      const free = align === 'right' ? across - line.length : align === 'center' ? Math.floor((across - line.length) / 2) : 0;
      out.push(line ? ' '.repeat(Math.max(0, margin + at + free)) + line : '');
    }
  };
  const titles = script.titlePage;
  if (titles) {
    for (const field of ['title', 'credit', 'authors', 'basedOn', 'draft', 'date', 'contact'] as const) {
      const value = tidyValue(titles[field]);
      if (!value) continue;
      if (out.length) out.push('');
      for (const line of value.split('\n')) put(field === 'title' ? line.toUpperCase() : line, 0, width, field === 'draft' || field === 'contact' ? 'left' : 'center');
    }
    if (out.length) out.push('', '');
  }
  let scenes = 0;
  tidyLines(script.lines).forEach((line, i) => {
    const { leftIn, widthIn, align, blankLinesBefore } = elements[line.element];
    const heading = line.element === 'sceneHeading';
    if (i) out.push(...Array<string>(heading ? (options.aboveHeadings ?? blankLinesBefore) : blankLinesBefore).fill(''));
    const from = out.length;
    put(runsText(shownRuns(profile, line)), cells(leftIn - elements.action.leftIn), cells(widthIn), align);
    if (heading && margin) out[from] = `${++scenes}`.padEnd(margin) + out[from]!.slice(margin);
  });
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------- recognising

interface Row {
  text: string;
  /** So many letters of the whole text stand in front of it, see `MarksOf`. */
  from: number;
  indent: number;
  /** Empty lines above it. */
  above: number;
  /** A page ended above it, so the empty lines say nothing. */
  page: boolean;
  /** "(MORE)" stood above it. */
  more: boolean;
  /** It has a scene number in the margin. */
  numbered: boolean;
}

const PREFIX = String.raw`(?:INT\.?\s?\/\s?EXT|EXT\.?\s?\/\s?INT|I\.?\/E|INT|EXT|EST)`;
const NUMBERED = new RegExp(String.raw`^([A-Z]{0,2}\d{1,4}[A-Z]{0,2})\.?\s+(?=${PREFIX}[. ])`);
/** In a script with scene numbers: a number in the margin and then capitals, whatever they say. */
const MARGIN = /^([A-Z]{0,2}\d{1,4}[A-Z]{0,2})\.?\s{2,}(?=[^\p{Ll}]*\p{Lu}[^\p{Ll}]*$)/u;
const HEADING = new RegExp(String.raw`^${PREFIX}(?:\.\s*|\s+)\S`);
const LOOSE_HEADING = new RegExp(String.raw`^${PREFIX}\.\s*\S.*\s[-–—]\s*\S`, 'i');
/** Reads like the beginning of a heading, in small letters too. That is enough when somebody has said that it is a script. */
const HALF_HEADING = /^(?:(?:INT\.?\s?\/\s?EXT|EXT\.?\s?\/\s?INT|I\.?\/E)(?:\.\s*|\s+)|(?:INT|EXT)\.\s*)\p{L}/iu;
const TRANSITION = /^[^\p{Ll}]{0,40}\bTO:$|^(?:FADE OUT|FADE TO BLACK|CUT TO BLACK|SMASH TO BLACK|END CREDITS)[.:]?$/u;
/** Single lines in capitals that are no names. */
const NO_NAME = /\b(?:POV|P\.O\.V|LATER|CONTINUOUS|ANGLE|CLOSE|WIDE|INSERT|MONTAGE|INTERCUT|SERIES|FLASHBACK|CREDITS?|TITLES?|SUPER|THE END|END OF|BLACK|BACK TO|DAY|NIGHT|MORNING|EVENING|SHOT|ACT|SCENE|CHAPTER|PART|EPISODE|FADE|VERSE|CHORUS|REFRAIN|BRIDGE|WARNING|NOTES?)\b/;
const PLACE = /^(?:ON|AT|IN|INSIDE|OUTSIDE|UNDER|OVER|BACK|FROM|NEAR|BEHIND|ACROSS|FURTHER|MEANWHILE|SAME|VARIOUS|HOURS|MINUTES|MOMENTS)\b/;
const EXTENSION = /\((?:V\.?\s?O\.?|O\.?\s?S\.?|O\.?\s?C\.?|CONT[’'.]?D?\.?|ON (?:THE )?PHONE|FILTERED|PRE-?LAP|SUBTITLED?)[^()]*\)/i;
const CONTINUED = /\(\s*CONT(?:[’'.]?D|INUED|INUING)?\.?\s*\)/i;

const inCapitals = (text: string) => text === text.toUpperCase() && text !== text.toLowerCase();
const isHeading = (text: string, asked = false) =>
  text.length < 120 &&
  ((((HEADING.test(text) && inCapitals(text.replace(/\([^()]*\)/g, ''))) || LOOSE_HEADING.test(text)) && !/[.!?]$/.test(text.replace(/\b(?:DAY|NIGHT)\.$/i, ''))) || (asked && HALF_HEADING.test(text)));

/** What only the paper needs is taken out: page numbers, headers, "(MORE)", "CONTINUED", numbers and stars in the margins. */
function rowsOf(text: string): Row[] {
  const pages = text.split('\f').map((page) => plainCharacters(page).split('\n').map((line) => plainSigns(line).replaceAll('\t', TAB)));
  const raw = pages.flat();
  /** The first line of each new page. */
  const tops = new Set<number>();
  let count = pages[0]!.length;
  for (const page of pages.slice(1)) {
    const first = page.findIndex((line) => line.trim());
    if (first >= 0) tops.add(count + first);
    count += page.length;
  }
  const digitless = (line: string) => line.trim().replace(/\s+/g, ' ').replace(/\d+/g, '#');
  const times = new Map<string, number>();
  for (const line of raw) times.set(digitless(line), (times.get(digitless(line)) ?? 0) + 1);
  const numbers = raw.some((line) => NUMBERED.test(line.trim())) ? MARGIN : NUMBERED;
  const rows: Row[] = [];
  let [above, page, more] = [0, false, false];
  let next = 0;
  raw.forEach((line, i) => {
    const letters = next;
    next += lettersOf(line).length;
    const words = line.trim().replace(/\s{4,}/g, '   ');
    if (!words) return void above++;
    const pageNumber = /^(?:page )?\(?\d{1,3}[A-Z]?\)?\.?$|^-\s?\d{1,3}\s?-$/i.test(words);
    // The same line again and again with another number in it, at its edge.
    const header = !pageNumber && /^\d{1,3}\.?\s|\s\d{1,3}[A-Z]?\.?$/.test(words) && (tops.has(i) || times.get(digitless(line))! > 2) && !HEADING.test(words.replace(NUMBERED, ''));
    const continued = /^\(?\s*CONTINUED\s*:?\s*\)?\s*(?:\(\d+\))?$/.test(words) || /^\d+[A-Z]?\s+CONTINUED:?(?:\s+\(\d+\))?(?:\s+\d+[A-Z]?)?$/.test(words);
    if (/^\(?\s*MORE\s*\)$/i.test(words)) return void ([page, more] = [true, true]);
    if (pageNumber || header || continued) return void (page = true);
    let own = words.replace(/\s{2,}\*+$/, '');
    const front = NUMBERED.exec(own) ?? numbers.exec(own);
    const number = front?.[1];
    const from = line.length - line.trimStart().length + (front?.[0].length ?? 0);
    if (front) own = own.slice(front[0].length);
    if (front || HEADING.test(own)) own = own.replace(number ? new RegExp(String.raw`\s+${number}\.?$`) : /\s{3,}[A-Z]?\d{1,4}[A-Z]?\.?$/, '');
    rows.push({ text: own.replace(/\s{3,}/g, ' '), from: letters + lettersOf(front?.[0] ?? '').length, indent: from, above, page, more, numbered: front !== null });
    [above, page, more] = [0, false, false];
  });
  return rows;
}

const isSentence = ({ runs }: FileLine) => /[.!?…—–-]["'”’)]*$/.test(runsText(runs));
const bareName = (text: string) => text.replace(/\s*\([^()]*\)/g, '').trim();

function couldBeName({ text }: Row): boolean {
  const name = bareName(text);
  if (name.length > 38 || name.split(/\s+/).length > 6 || text.startsWith('(') || !inCapitals(name) || isHeading(text) || TRANSITION.test(text)) return false;
  return !/[.!?,;:…–—-]$|["“”]/.test(name) || /\b(?:JR|SR|MR|MRS|MS|DR|ST|NO)\.$/.test(name);
}

export interface Recognised {
  lines: FileLine[];
  /** Whether this really looks like a script. If not, pasted text has to stay as it is. */
  isScript: boolean;
  /** One of the lines begins like a scene heading, so it could be one after all. */
  hasHeading: boolean;
}

/** Which marks a letter has. They are counted as `lettersOf` gives them, from the first one of the whole text. */
export type MarksOf = (letter: number) => readonly MarkName[];

/** A space has the marks that the letters on both sides have. */
const between = (marksOf: MarksOf, letter: number) => marksOf(letter - 1).filter((mark) => marksOf(letter).includes(mark));

/** A piece of the text with its marks. `from`: how many letters stand in front of it. */
export function markedRuns(text: string, from: number, marksOf: MarksOf | null): TextRun[] {
  const runs: TextRun[] = [];
  if (!marksOf) pushRun(runs, text);
  else for (const unit of text.split('')) pushRun(runs, unit, lettersOf(unit) ? marksOf(from++) : between(marksOf, from));
  return runs;
}

export interface HowToRead {
  /** Somebody has said that it is a script. */
  asked?: boolean;
  marksOf?: MarksOf | null;
}

/** `names`: who already speaks in the script that this is pasted into. */
export function readPlainText(text: string, names: readonly string[] = [], { asked = false, marksOf = null }: HowToRead = {}): Recognised {
  const rows = rowsOf(text);
  const inner = rows.slice(1).filter((row) => !row.page);
  const withSpace = inner.filter((row) => row.above).length / Math.max(1, inner.length);
  const isSpoken = (row: Row | undefined): row is Row => row !== undefined && !row.numbered && !isHeading(row.text, asked) && !TRANSITION.test(row.text);
  /** Those that could be names, and what stands below them. */
  const cues = rows.flatMap((row, i) => (!row.numbered && isSpoken(rows[i + 1]) && !rows[i + 1]!.page && couldBeName(row) ? [rows[i + 1]!] : []));
  /**
   * Some paragraphs have an empty line between them and some do not: then the empty lines mean something. On web pages they
   * can stand between a name and its speech as well, and mean nothing.
   */
  const spacesTell = withSpace > 0.1 && withSpace < 0.95 && cues.filter((below) => below.above).length * 2 <= cues.length;
  const longest = rows.reduce((most, row) => Math.max(most, row.text.length), 0);
  /** Lines broken where the column ends, as on paper; otherwise each line is a whole paragraph. */
  const broken = longest <= 80 && rows.length > 2;

  // Names: capitals above a line of text. One that comes back, or that says (V.O.), is surely one.
  const seen = new Map<string, number>();
  const candidates = rows.map((row, i) => {
    const next = rows[i + 1];
    if (row.numbered || !isSpoken(next) || !couldBeName(row)) return false;
    if (spacesTell && ((!row.above && !row.page && i > 0) || (next.above > 0 && !next.page))) return false;
    seen.set(bareName(row.text), (seen.get(bareName(row.text)) ?? 0) + 1);
    return true;
  });
  const known = new Set(names.map((name) => name.toUpperCase()));
  const sure = (i: number) => {
    const name = bareName(rows[i]!.text);
    return known.has(name) || EXTENSION.test(rows[i]!.text) || (seen.get(name)! > 1 && name.length > 1 && !NO_NAME.test(name) && !PLACE.test(name)) || /^\([^()]*\)?$/.test(rows[i + 1]!.text);
  };
  const left = rows.reduce((least, row, i) => (candidates[i] ? least : Math.min(least, row.indent)), Infinity);
  const deep = rows.filter((row, i) => candidates[i] && row.indent - left >= 8).length;
  const placed = deep > 0 && deep >= 0.6 * candidates.filter(Boolean).length;
  // How wide the columns are. A few longer lines (a title, a line that was changed by hand) say nothing.
  const wide = (lengths: number[], usual: number) => (lengths.length < 20 ? Math.max(usual, ...lengths) : lengths.sort((a, b) => a - b)[Math.floor(lengths.length * 0.95)]!);
  const width = wide(rows.map((row) => row.text.length).filter((length) => length > 45), 60);
  const speechWidth = wide(rows.filter((row, i) => candidates[i - 1] && row.text.length <= 45).map((row) => row.text.length), 35);
  const isName = rows.map((row, i) => {
    if (!candidates[i]) return false;
    const next = rows[i + 1]!.text;
    if (placed) return row.indent - left >= 8;
    if (!spacesTell && /^\p{Ll}/u.test(next)) return false;
    if (sure(i)) return true;
    return !NO_NAME.test(row.text) && !PLACE.test(row.text) && !(broken && next.length > speechWidth + 3);
  });

  /** Whether the line above was only broken because the next word had no room. */
  const wentOn = (above: Row, row: Row, across: number) =>
    broken && (above.text.length + 1 + row.text.split(' ')[0]!.length > across || (/^\p{Ll}/u.test(row.text) && !/[.!?:…]["”’')]*$/.test(above.text)));
  const lines: FileLine[] = [];
  const add = (element: FileLine['element'], row: Row) => lines.push({ element, runs: markedRuns(row.text, row.from, marksOf) });
  /** Behind the words of the row above. A word that was cut at its hyphen is one word again. */
  const goOn = (row: Row, above: string) => {
    const last = lines[lines.length - 1]!;
    const runs = [...last.runs];
    if (!/[\p{L}\p{N}]-$/u.test(above)) pushRun(runs, ' ', marksOf ? between(marksOf, row.from) : []);
    for (const run of markedRuns(row.text, row.from, marksOf)) pushRun(runs, run.text, run.marks);
    last.runs = runs;
  };
  /** `open`: how many more rows a parenthetical may take until its bracket has to close. */
  let [speech, open, speaker, headings, speeches, certain] = [false, 0, '', 0, 0, 0];
  rows.forEach((row, i) => {
    const above = rows[i - 1];
    const last = lines[lines.length - 1];
    /** No empty line that means something. */
    const close = !row.above || row.page || !spacesTell;
    const unfinished = row.page && above !== undefined && !/[.!?:…"”)]$/.test(above.text);
    const words = row.text;
    if (open && last) {
      goOn(row, above!.text);
      open = words.includes(')') ? 0 : open - 1;
    } else if (row.numbered || isHeading(words, asked)) {
      add('sceneHeading', row);
      headings++;
      speech = false;
    } else if (TRANSITION.test(words)) {
      add('transition', row);
      speech = false;
    } else if (isName[i]) {
      const same = row.more || (row.page && CONTINUED.test(words));
      if (!(same && speech && speaker === bareName(words))) {
        add('character', row);
        speeches++;
        if (sure(i)) certain++;
        speaker = bareName(words);
      }
      speech = true;
    } else if (speech && last && words.startsWith('(') && (close || placed) && !(placed && row.indent - left < 3)) {
      add('parenthetical', row);
      open = broken && !words.includes(')') ? 3 : 0;
    } else if (speech && last && goesOnSpeaking(row, i)) {
      if (last.element === 'dialogue' && (row.more || (above && !(row.above && !row.page) && wentOn(above, row, speechWidth)) || (unfinished && /^\p{Ll}/u.test(words)) || isName[i - 1])) goOn(row, above!.text);
      else add('dialogue', row);
    } else if (last?.element === 'sceneHeading' && !row.above && inCapitals(words) && wentOn(above!, row, width)) {
      goOn(row, above!.text);
    } else {
      const joined = !speech && last?.element === 'action' && above && (row.page ? unfinished : !row.above) && (row.page || wentOn(above, row, width));
      if (joined) goOn(row, above.text);
      else add('action', row);
      speech = false;
    }
  });

  function goesOnSpeaking(row: Row, i: number): boolean {
    if (isName[i - 1]) return true;
    if (placed) return row.indent - left >= 3;
    const above = rows[i - 1]!;
    if (/^\(.*\)$|^[^(]*\)$/.test(above.text) && lines[lines.length - 1]!.element === 'parenthetical') return true;
    if (spacesTell) return (!row.above || row.page) && !(broken && row.text.length > speechWidth + 5);
    return broken && !row.above && row.text.length <= speechWidth + 3 && wentOn(above, row, speechWidth);
  }

  const enough =
    // A heading alone could be a quotation in a letter.
    (headings > 0 && (headings + speeches > 1 || rows.length < 12)) ||
    // Two speeches, and at least one name that is surely one. A list with titles in capitals has words below them, but hardly any sentences.
    (speeches > 1 && certain > 0 && lines.filter(({ element }, i) => element === 'dialogue' && lines[i + 1]?.element !== 'dialogue').filter(isSentence).length * 2 >= speeches) ||
    // Everybody who speaks is already in this script.
    (speeches > 0 && certain === speeches && known.size > 0) ||
    // Name, speech and action stand in three columns.
    (placed && speeches > 0 && rows.some((row, i) => isName[i - 1] && row.indent - left >= 3));
  return { lines, isScript: rows.length > 1 && enough, hasHeading: headings > 0 || rows.some((row) => isHeading(row.text, true)) };
}
