// A script as plain text: written with the places that everything has on the page, and recognised in text that
// comes from a PDF, a word processor, an e-mail or another writing program.
import type { FormatProfile } from '../format/elements';
import type { TitlePage } from '../format/titlePage';
import { cellsOf, wrapText } from '../format/wrap';
import { pushRun, runsText, type MarkName, type TextRun } from '../script/runs';
import { lettersOf, plainSigns } from './clean';
import { isHeader, pageNumberOf, paperOf } from './paper';
import { plainCharacters, shownRuns, TAB, tidyLines, tidyValue, type FileLine, type Left } from './script';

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
      const room = across - cellsOf(line);
      const free = align === 'right' ? room : align === 'center' ? Math.floor(room / 2) : 0;
      out.push(line ? ' '.repeat(Math.max(0, margin + at + free)) + line : '');
    }
  };
  const titles = script.titlePage;
  if (titles) {
    for (const field of ['title', 'credit', 'authors', 'basedOn', 'draft', 'date', 'contact'] as const) {
      const value = tidyValue(titles[field]);
      if (!value) continue;
      if (out.length) out.push('');
      for (const line of value.split('\n')) put(line, 0, width, field === 'draft' || field === 'date' || field === 'contact' ? 'left' : 'center');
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
  /** A paragraph begins here where it comes from, so it is not the rest of the line above. */
  isNew: boolean;
  indent: number;
  /** Empty lines above it. */
  above: number;
  /** A page ended above it, so the empty lines say nothing. */
  page: boolean;
  /** "(MORE)" stood above it. */
  more: boolean;
  /** It has a scene number in the margin. */
  numbered: boolean;
  /** What was taken out between it and the row above. */
  out: Omit<Left, 'line'>[];
}

const PREFIX = String.raw`(?:INT\.?\s?\/\s?EXT|EXT\.?\s?\/\s?INT|I\.?\/E|INT|EXT|EST)`;
const NUMBER = String.raw`[A-Z]{0,2}\d{1,4}[A-Z]{0,2}`;
/** A scene number, or those of several omitted scenes, in front of a heading or of "OMITTED". More words can follow there when the number comes once more behind them. */
const NUMBERED = new RegExp(String.raw`^(${NUMBER}(?:-${NUMBER})?)\.?\s+(?=${PREFIX}[. ]|OMIT(?:TED)?[.:]?(?:\s*\*+)?$|OMIT(?:TED)?\b.*\s\1\.?(?:\s*\*+)?$)`);
/** In a script with scene numbers: a number in the margin and then capitals, whatever they say. */
const MARGIN = /^([A-Z]{0,2}\d{1,4}[A-Z]{0,2})\.?\s{2,}(?=[^\p{Ll}]*\p{Lu}[^\p{Ll}]*$)/u;
const HEADING = new RegExp(String.raw`^${PREFIX}(?:\.\s*|\s+)\S`);
const LOOSE_HEADING = new RegExp(String.raw`^${PREFIX}\.\s*\S.*\s[-–—]\s*\S`, 'i');
/** Reads like the beginning of a heading, in small letters too. That is enough when somebody has said that it is a script. */
const HALF_HEADING = /^(?:(?:INT\.?\s?\/\s?EXT|EXT\.?\s?\/\s?INT|I\.?\/E)(?:\.\s*|\s+)|(?:INT|EXT)\.\s*)\p{L}/iu;
const TRANSITION = /^[^\p{Ll}]{0,40}\bTO:$|^(?:FADE OUT|FADE TO BLACK|CUT TO BLACK|SMASH TO BLACK|END CREDITS)[.:]?$/u;
/** Single lines in capitals that are no names. */
const NO_NAME = /\b(?:POV|P\.O\.V|LATER|CONTINUOUS|ANGLE|CLOSE|WIDE|INSERT|MONTAGE|INTERCUT|SERIES|FLASHBACK|CREDITS?|TITLES?|SUPER|THE END|END OF|BLACK|BACK TO|DAY|NIGHT|MORNING|EVENING|SHOT|ACT|SCENE|CHAPTER|PART|EPISODE|FADE|VERSE|CHORUS|REFRAIN|BRIDGE|WARNING|NOTES?)\b/;
/** Lines in capitals that nobody is called, and below which a page can end. */
const NOBODY = /\bLATER$|^(?:THE )?END\b|^OMIT|^(?:INSERT|INTERCUT|MONTAGE|FLASHBACK|BACK TO)\b/;
/** Lines with one of those words that are no names either when they come back often. NIGHT NURSE and MR. BLACK are. */
const NEVER = /^(?:LATER|CONTINUOUS|BLACK|DAY|NIGHT|MORNING|EVENING|MONTAGE|SERIES|TITLES?|CREDITS?|SUPER|REFRAIN|BRIDGE|WARNING|NOTES?|(?:ACT|SCENE|CHAPTER|PART|EPISODE|VERSE|CLOSE|WIDE|ANGLE|FADE)\b.*|.*\b(?:POV|SHOT|LATER|ANGLE))$/;
const PLACE = /^(?:ON|AT|IN|INSIDE|OUTSIDE|UNDER|OVER|BACK|FROM|NEAR|BEHIND|ACROSS|FURTHER|MEANWHILE|SAME|VARIOUS|HOURS|MINUTES|MOMENTS)\b/;
const EXTENSION = /\((?:V\.?\s?O\.?|O\.?\s?S\.?|O\.?\s?C\.?|CONT[’'.]?D?\.?|ON (?:THE )?PHONE|FILTERED|PRE-?LAP|SUBTITLED?)[^()]*\)/i;
const CONTINUED = /\(\s*CONT(?:[’'.]?D|INUED|INUING)?\.?\s*\)/i;

const inCapitals = (text: string) => text === text.toUpperCase() && text !== text.toLowerCase();
/** Names in capitals can have small letters in them: McCLANE, DeSHAWN, GROß. */
const allCapitals = (name: string) => name.replaceAll('ß', 'ẞ').replace(/(?<!\p{L})(?:Mc|Mac|De|Di|Du|La|Le|Van|Von)(?=\p{Lu}{2})/gu, (all) => all.toUpperCase());
/** "INT. BAR. EVENING." ends with a full stop. In small letters that is a sentence, unless nothing but a time of the day stands there. */
const STOP = /^(?!EST)[^\p{Ll}]*[^\p{Ll}.]\.$/u;
const TIME = /[-–—.]\s*(?:DAY|NIGHT|MORNING|AFTERNOON|EVENING|NOON|MIDNIGHT|DAWN|DUSK|SUNRISE|SUNSET|LATER|CONTINUOUS)\.$/i;
const isHeading = (text: string, asked = false) =>
  text.length < 120 &&
  ((((HEADING.test(text) && inCapitals(text.replace(/\([^()]*\)/g, ''))) || LOOSE_HEADING.test(text)) && (!/[.!?]$/.test(text) || STOP.test(text) || TIME.test(text))) || (asked && HALF_HEADING.test(text)));

/** What only the paper needs is taken out: page numbers, headers, "(MORE)", "CONTINUED", numbers and stars in the margins. `out`: what stood below the last row. */
function rowsOf(text: string, isNew: (letter: number) => boolean): { rows: Row[]; out: Row['out'] } {
  const lines: { letters: number; words: string; star: boolean; indent: number; above: number; page: number }[] = [];
  let [letters, above] = [0, 0];
  // Stars in the margin mark what is new in a revision. From some PDFs they come right behind the words, one at a time.
  const stars = (text.match(/[^\s*][ \t]\*[ \t]*$/gm) ?? []).length > 2 ? /(?<=[^\s*])(?:\s+\*|\s{2,}\*+)$/ : /(?<=[^\s*])\s{2,}\*+$/;
  text.split('\f').forEach((page, at) => {
    for (const raw of plainCharacters(page).split('\n')) {
      const line = plainSigns(raw).replaceAll('\t', TAB);
      const all = line.trim().replace(/\s{4,}/g, '   ');
      const words = all.replace(stars, '');
      if (words) lines.push({ letters, words, star: words !== all, indent: line.length - line.trimStart().length, above, page: at });
      above = words ? 0 : above + 1;
      letters += lettersOf(line).length;
    }
  });
  const paper = paperOf(lines, { couldBeName: (words) => couldBeName(words) && !NOBODY.test(words.replace(NUMBERED, '')), isFixed: (words) => HEADING.test(words.replace(NUMBERED, '')) || isHeading(words) || TRANSITION.test(words), isTransition: (words) => TRANSITION.test(words) });
  const numbers = lines.some(({ words }) => NUMBERED.test(words)) ? MARGIN : NUMBERED;
  const inFront = (words: string) => NUMBERED.exec(words) ?? numbers.exec(words);
  /** The same number once more at the end of the line. */
  const atEnd = (words: string, number: string, gap: string) => new RegExp(String.raw`${gap}${number}\.?$`).exec(words)?.[0];
  const isOmitted = (words: string, [front]: RegExpExecArray) => /^OMIT(?:TED)?\b/.test(words.slice(front.length));
  const fronts = lines.flatMap(({ words }) => {
    const front = inFront(words);
    return front && !isOmitted(words, front) ? [{ words, number: front[1]! }] : [];
  });
  // "12 INT. ROOM 12" where no other scene has its number in both margins: that is the name of the room.
  const gap = fronts.filter(({ words, number }) => atEnd(words, number, String.raw`\s`)).length * 2 < fronts.length ? String.raw`\s{3}` : String.raw`\s+`;
  const rows: Row[] = [];
  let [empty, page, more, out]: [number, boolean, boolean, Row['out']] = [0, false, false, []];
  lines.forEach(({ words, indent, ...at }, i) => {
    empty += at.above;
    page ||= i > 0 && at.page !== lines[i - 1]!.page;
    const what = paper.get(i);
    if (what) {
      out.push({ what, text: words.replace(/\s+/g, ' ') });
      page ||= what === 'paper';
      more ||= /MORE/i.test(words);
      return;
    }
    let own = words;
    if (at.star) out.push({ what: 'revision', text: words });
    const front = inFront(own);
    if (front) own = own.slice(front[0].length);
    const back = front ? atEnd(own, front[1]!, isOmitted(words, front) ? String.raw`\s+` : gap) : HEADING.test(own) ? /\s{3,}[A-Z]?\d{1,4}[A-Z]?\.?$/.exec(own)?.[0] : undefined;
    if (back) own = own.slice(0, -back.length);
    const number = front?.[1] ?? back?.trim().replace('.', '');
    if (number) out.push({ what: 'sceneNumber', text: number });
    rows.push({ text: own.replace(/\s{3,}/g, ' '), from: at.letters + lettersOf(front?.[0] ?? '').length, isNew: isNew(at.letters), indent: indent + (front?.[0].length ?? 0), above: empty, page, more, numbered: front !== null, out });
    [empty, page, more, out] = [0, false, false, []];
  });
  return { rows, out };
}

const isEnd = (text: string) => /[.!?:…]["”’')]*$/.test(text);
const isSentence = ({ runs }: FileLine) => /[.!?…—–-]["'”’)]*$/.test(runsText(runs));
const bareName = (text: string) => text.replace(/\s*\([^()]*\)/g, '').trim();

function couldBeName(text: string): boolean {
  const name = bareName(text);
  if (name.length > 38 || name.split(/\s+/).length > 6 || /^[(>]/.test(text) || !inCapitals(allCapitals(name)) || isHeading(text) || TRANSITION.test(text)) return false;
  return !/[.!?,;:…–—-]$|["“”]/.test(name) || /\b(?:JR|SR|MR|MRS|MS|DR|ST|NO)\.$/.test(name);
}

export interface Recognised {
  lines: FileLine[];
  /** Whether this really looks like a script. If not, pasted text has to stay as it is. */
  isScript: boolean;
  /** One of the lines begins like a scene heading, so it could be one after all. */
  hasHeading: boolean;
  /** What is not in the lines, because only the paper needs it or because pages here have it by themselves. */
  left: Left[];
  /** The headers of pages among that. They have words of their own. */
  headers: string[];
  /** The numbers of pages, as "12A". They could be words of the script after all. */
  numbers: string[];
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
  /** Whether a paragraph begins with this letter where the text comes from. Without that, short lines can be the pieces of a paragraph. */
  isNew?: (letter: number) => boolean;
}

/** `names`: who already speaks in the script that this is pasted into. */
export function readPlainText(text: string, names: readonly string[] = [], { asked = false, marksOf = null, isNew = () => false }: HowToRead = {}): Recognised {
  const { rows, out } = rowsOf(text, isNew);
  // Some programs make a paragraph of each line of a printed page. Then some of them begin in the middle of a sentence,
  // because there was no room for their first word in the line above.
  const inside = rows.filter((row, i) => i && row.isNew && /^\p{Ll}/u.test(row.text) && rows[i - 1]!.text.length + row.text.split(' ')[0]!.length > 34 && !isEnd(rows[i - 1]!.text) && !inCapitals(rows[i - 1]!.text)).length;
  if (inside > rows.length / 15) for (const row of rows) row.isNew = false;
  const inner = rows.slice(1).filter((row) => !row.page);
  const withSpace = inner.filter((row) => row.above).length / Math.max(1, inner.length);
  const isSpoken = (row: Row | undefined): row is Row => row !== undefined && !row.numbered && !isHeading(row.text, asked) && !TRANSITION.test(row.text);
  /** Those that could be names, and what stands below them. */
  const cues = rows.flatMap((row, i) => (!row.numbered && isSpoken(rows[i + 1]) && !rows[i + 1]!.page && couldBeName(row.text) ? [rows[i + 1]!] : []));
  /**
   * Some paragraphs have an empty line between them and some do not: then the empty lines mean something. On web pages they
   * can stand between a name and its speech as well, and mean nothing. So do they when only headings or action have them, and
   * the names that come back stand directly below other lines.
   */
  const directly = rows.filter((row, i) => i > 0 && !row.page && !row.numbered && isSpoken(rows[i + 1]) && !rows[i + 1]!.above && !rows[i + 1]!.page && couldBeName(row.text));
  const often = new Map<string, number>();
  for (const { text } of directly) often.set(bareName(text), (often.get(bareName(text)) ?? 0) + 1);
  const again = directly.filter(({ text }) => often.get(bareName(text))! > 1);
  const spacesTell = withSpace > 0.1 && withSpace < 0.95 && again.filter((row) => row.above).length >= again.length * 0.8 && cues.filter((below) => below.above).length * 2 <= cues.length;
  const longest = rows.reduce((most, row) => Math.max(most, row.text.length), 0);
  /** Lines broken where the column ends, as on paper; otherwise each line is a whole paragraph. */
  const broken = longest <= 80 && rows.length > 2 && rows.some((row, i) => i > 0 && !row.isNew);

  // Names: capitals above a line of text. One that comes back, or that says (V.O.), is surely one.
  const seen = new Map<string, number>();
  const candidates = rows.map((row, i) => {
    const next = rows[i + 1];
    if (row.numbered || !isSpoken(next) || !couldBeName(row.text)) return false;
    if (spacesTell && ((!row.above && !row.page && i > 0) || (next.above > 0 && !next.page))) return false;
    seen.set(bareName(row.text), (seen.get(bareName(row.text)) ?? 0) + 1);
    return true;
  });
  const known = new Set(names.map((name) => name.toUpperCase()));
  const sure = (i: number) => {
    const name = bareName(rows[i]!.text);
    return known.has(name.toUpperCase()) || EXTENSION.test(rows[i]!.text) || (seen.get(name)! > (NO_NAME.test(name) ? 2 : 1) && name.length > 1 && !NEVER.test(name) && !NOBODY.test(name) && !PLACE.test(name)) || /^\([^()]*\)?$/.test(rows[i + 1]!.text);
  };
  // Where action stands. A page number can stand further to the left.
  const margin = rows.reduce((least, row, i) => (candidates[i] || !/\p{L}/u.test(row.text) ? least : Math.min(least, row.indent)), Infinity);
  const deep = rows.filter((row, i) => candidates[i] && row.indent - margin >= 8).length;
  const placed = deep > 0 && deep >= 0.6 * candidates.filter(Boolean).length;
  // How wide the columns are. A few longer lines (a title, a line that was changed by hand) say nothing.
  const wide = (lengths: number[], usual: number) => (lengths.length < 20 ? Math.max(usual, ...lengths) : lengths.sort((a, b) => a - b)[Math.floor(lengths.length * 0.95)]!);
  const width = wide(rows.map((row) => row.text.length).filter((length) => length > 45), 60);
  const speechWidth = wide(rows.filter((row, i) => candidates[i - 1] && row.text.length <= 45).map((row) => row.text.length), 35);
  const isName = rows.map((row, i) => {
    if (!candidates[i] || /^OMIT/.test(row.text)) return false;
    const next = rows[i + 1]!.text;
    if (placed) return row.indent - margin >= 8;
    if (row.more || CONTINUED.test(row.text)) return true;
    // The rest of a sentence, unless it is a paragraph of its own.
    if (!spacesTell && /^\p{Ll}/u.test(next) && !(rows[i + 1]!.isNew && sure(i))) return false;
    if (sure(i)) return true;
    return !NO_NAME.test(row.text) && !PLACE.test(row.text) && !(broken && next.length > speechWidth + 3);
  });

  /** Whether the line above was only broken because the next word had no room. */
  const wentOn = (above: Row, row: Row, across: number) =>
    broken && !row.isNew && (above.text.length + 1 + row.text.split(' ')[0]!.length > across || (/^\p{Ll}/u.test(row.text) && !isEnd(above.text)));
  const lines: FileLine[] = [];
  const left: Left[] = [];
  const headers: string[] = [];
  const numbers: string[] = [];
  const leave = (all: Row['out']) => {
    for (const one of all) {
      left.push({ ...one, line: lines.length - 1 });
      if (one.what !== 'paper') continue;
      const number = pageNumberOf(one.text);
      if (number) numbers.push(number);
      else if (isHeader(one.text)) headers.push(one.text);
    }
  };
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
  let [speech, open, speaker, headings, places, speeches, certain] = [false, 0, '', 0, 0, 0, 0];
  rows.forEach((row, i) => {
    const above = rows[i - 1];
    const last = lines[lines.length - 1];
    /** No empty line that means something. */
    const close = !row.above || row.page || !spacesTell;
    const unfinished = row.page && above !== undefined && !/[.!?:…"”)]$/.test(above.text);
    const words = row.text;
    leave(row.out);
    if (row.isNew) open = 0;
    if (open && last) {
      goOn(row, above!.text);
      open = words.includes(')') ? 0 : open - 1;
    } else if (row.numbered || isHeading(words, asked)) {
      add('sceneHeading', row);
      headings++;
      if (!/^OMIT/.test(words)) places++;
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
      } else left.push({ what: 'paper', text: words, line: lines.length - 1 });
      speech = true;
    } else if (speech && last && words.startsWith('(') && (close || placed) && !(placed && row.indent - margin < 3)) {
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

  leave(out);

  function goesOnSpeaking(row: Row, i: number): boolean {
    if (isName[i - 1]) return true;
    if (placed) return row.indent - margin >= 3;
    const above = rows[i - 1]!;
    if (lines[lines.length - 1]!.element === 'parenthetical' && (row.isNew || /^\(.*\)$|^[^(]*\)$/.test(above.text))) return true;
    if (spacesTell) return (!row.above || row.page) && !(broken && row.text.length > speechWidth + 5);
    return broken && !row.above && row.text.length <= speechWidth + 3 && wentOn(above, row, speechWidth);
  }

  const enough =
    // A heading alone could be a quotation in a letter, and a list of what is new in a revision says OMITTED too.
    (places > 0 && (headings + speeches > 1 || rows.length < 12)) ||
    // Two speeches, and at least one name that is surely one. A list with titles in capitals has words below them, but hardly any sentences.
    (speeches > 1 && certain > 0 && lines.filter(({ element }, i) => element === 'dialogue' && lines[i + 1]?.element !== 'dialogue').filter(isSentence).length * 2 >= speeches) ||
    // Everybody who speaks is already in this script.
    (speeches > 0 && certain === speeches && known.size > 0) ||
    // Name, speech and action stand in three columns.
    (placed && speeches > 0 && rows.some((row, i) => isName[i - 1] && row.indent - margin >= 3));
  return { lines, isScript: rows.length > 1 && enough, hasHeading: headings > 0 || rows.some((row) => isHeading(row.text, true)), left, headers, numbers };
}
