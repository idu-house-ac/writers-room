// Fountain, read. It follows the page strictly where that is clear, and never drops a word: what is not printed (notes,
// sections, the text between /* and */) and what has no place here is in `left`.
import type { ElementType } from '../format/elements';
import { EMPTY_TITLE_PAGE, type TitlePage } from '../format/titlePage';
import { pushRun, runsText, type TextRun } from '../script/runs';
import { isEscape, readMarks } from './emphasis';
import { FIELD_OF, GAPS, isParenthetical, kindOf, NOTE, OMITTED, TITLE_KEY, titlePageEnd, withoutGaps, type Kind } from './fountain';
import { nameOf, plainCharacters, TAB, tidyValue, trimRuns, withMarks, withoutOddSigns, type FileLine, type Left, type ReadScript, type What } from './script';
import { draftAndDate, fitTitlePage } from './titlePages';

/** Where the next one of these signs is. Remembers the answer, so that a file full of "/*" is not searched again and again. */
function finder(text: string, sign: string): (from: number) => number {
  let found = -1;
  return (from) => {
    if (found < from) {
      const at = text.indexOf(sign, from);
      found = at < 0 ? Infinity : at;
    }
    return found;
  };
}

/** Notes and omitted text cut out; `pieces` are their words in the same order as the gaps. */
function cut(text: string): { text: string; pieces: string[] } {
  const [omittedEnd, noteEnd, emptyLine] = [finder(text, '*/'), finder(text, ']]'), finder(text, '\n\n')];
  const pieces: string[] = [];
  let out = '';
  for (let at = 0; at < text.length; ) {
    if (isEscape(text, at)) {
      out += text.slice(at, at + 2);
      at += 2;
      continue;
    }
    const two = text.slice(at, at + 2);
    let end = two === '/*' ? omittedEnd(at + 2) : two === '[[' ? noteEnd(at + 2) : Infinity;
    // A note may go over several lines, but not over an empty one.
    if (two === '[[' && emptyLine(at + 2) < end) end = Infinity;
    if (end === Infinity) {
      out += text[at++];
      continue;
    }
    const inside = text.slice(at + 2, end);
    pieces.push(inside.trim());
    at = end + 2;
    // Omitted lines leave an empty line behind: "CUT TO:", then a scene that is left out, then a heading.
    const wholeLines = inside.includes('\n') && !out.slice(out.lastIndexOf('\n') + 1).trim() && /^[ \t]*(\n|$)/.test(text.slice(at, at + 200));
    out += two === '[[' ? NOTE : wholeLines ? `\n${OMITTED}\n` : OMITTED;
  }
  return { text: out, pieces };
}

/** The runs without gaps. The space on one side of a gap goes with it. */
function takeGaps(runs: TextRun[]): TextRun[] {
  if (!runs.some((run) => run.text.search(GAPS) >= 0)) return runs;
  const out: TextRun[] = [];
  let last = '';
  let justCut = false;
  for (const { text, marks } of runs) {
    for (const char of text) {
      if (char === NOTE || char === OMITTED) {
        justCut = true;
        continue;
      }
      if (justCut && char === ' ' && (last === '' || last === ' ')) continue;
      justCut = false;
      last = char;
      pushRun(out, char, marks);
    }
  }
  return out;
}

const SCENE_NUMBER = /#([\p{L}\p{N}.-]{1,20})#[\s\0\x01]*$/u;

function readTitlePage(lines: readonly string[]): { titlePage: TitlePage | null; other: string[]; looks: string[] } {
  const values: { key: string; lines: string[] }[] = [];
  for (const line of lines) {
    const match = /^(?: {3}|\t)/.test(line) ? null : TITLE_KEY.exec(line);
    if (match) values.push({ key: match[1]!, lines: [match[2]!] });
    else values[values.length - 1]?.lines.push(line);
  }
  const page = { ...EMPTY_TITLE_PAGE };
  const other: string[] = [];
  const looks: string[] = [];
  const put = (field: keyof TitlePage, value: string) => (page[field] = [page[field], value].filter(Boolean).join('\n'));
  for (const { key, lines: raw } of values) {
    // An empty line would end the title page, so none can be part of it.
    const runs = raw.map(readMarks);
    const value = tidyValue(runs.map(runsText).join('\n')).replace(/\n+/g, '\n');
    if (!value) continue;
    if (runs.flat().some(({ marks }) => marks?.length)) looks.push(value);
    const field = FIELD_OF.get(key.toLowerCase());
    if (field === 'date' && value.includes('\n')) {
      const { draft, date } = draftAndDate(value.split('\n'));
      put('draft', draft);
      put('date', date);
    } else if (field) put(field, value);
    else other.push(`${key}: ${value}`);
  }
  const { titlePage, rest } = fitTitlePage(page);
  return { titlePage, other: [...rest, ...other], looks };
}

export function readFountain(source: string): ReadScript {
  const { text, pieces } = cut(plainCharacters(source));
  const raw = text.split('\n');
  const lines: FileLine[] = [];
  const left: Left[] = [];
  const leave = (what: What, words: string, line = lines.length - 1) => left.push({ what, line, text: words });
  let nextPiece = 0;
  /** The words of all the notes and omitted passages in a line. */
  const leavePieces = (line: string, at = lines.length - 1) => {
    for (const char of line.match(GAPS) ?? []) leave(char === NOTE ? 'note' : 'omittedText', pieces[nextPiece++] ?? '', at);
  };

  const start = titlePageEnd(raw);
  let titlePage: TitlePage | null = null;
  if (start) {
    const page = readTitlePage(raw.slice(0, start).map(withoutGaps));
    titlePage = page.titlePage;
    for (const words of page.other) leave('titlePage', words);
    for (const words of page.looks) leave('look', words);
    for (const line of raw.slice(0, start)) leavePieces(line);
  }

  // A line that only held notes is no line, and no empty one either.
  const body: { text: string; gone: boolean }[] = raw.slice(start).map((line) => ({ text: line.replaceAll('\t', TAB), gone: /[\0\x01]/.test(line) && !withoutGaps(line).trim() }));
  const isEmpty = (line: string | undefined) => line === undefined || !withoutGaps(line).trim();
  const below = (i: number) => {
    while (body[i]?.gone) i++;
    return isEmpty(body[i]?.text);
  };

  /** Adds a line, and what was cut out of it. */
  const add = (element: ElementType, content: string, italic = false) => {
    const runs = trimRuns(takeGaps(readMarks(withoutOddSigns(element, content))), element !== 'action' || italic);
    if (runs.length) lines.push({ element, runs: italic ? withMarks(runs, ['italic']) : runs });
    leavePieces(content);
  };

  let speech = false;
  /** Empty lines since the last line, and those inside a speech that wait for the next line of it. */
  let empty = 0;
  let waiting = 0;
  let last: Kind | null = null;
  let afterGone = false;
  let scenes = 0;
  let speaker = '';
  /** How many empty lines each heading has above it. */
  const above: number[] = [];

  body.forEach(({ text: line, gone }, i) => {
    if (gone) {
      leavePieces(line);
      afterGone = true;
      return;
    }
    if (isEmpty(line)) {
      if (speech && line === '  ') return void waiting++;
      speech = false;
      waiting = 0;
      if (!afterGone || !empty) empty++;
      return;
    }
    const spaces = empty;
    const fresh = spaces > 0 || last === null || last === 'section' || last === 'synopsis' || last === 'pageBreak';
    empty = 0;
    afterGone = false;
    const bare = withoutGaps(line);
    if (speech) {
      const kind: Kind = isParenthetical(bare) ? 'parenthetical' : 'dialogue';
      const song = /^\s*~\S/.test(bare);
      if (kind === 'dialogue' && lines[lines.length - 1]?.element === 'dialogue') for (; waiting; waiting--) lines.push({ element: 'dialogue', runs: [] });
      waiting = 0;
      add(kind, song ? line.replace('~', '') : line, song);
      if (song) leave('song', runsText(lines[lines.length - 1]!.runs));
      last = kind;
      return;
    }
    const kind = kindOf(bare, fresh, below(i + 1), fresh || last === 'transition' || last === 'centered');
    const before = lines.length;
    if (spaces > 1 && lines.length && kind !== 'sceneHeading') leave('emptyLines', '');
    const without = (sign: RegExp) => line.replace(sign, (match) => match.replace(/[^\0\x01]/g, ''));
    switch (kind) {
      case 'pageBreak':
        leave('pageBreak', '');
        break;
      case 'section':
      case 'synopsis':
        leave(kind, bare.trim().replace(/^(?:=|#+)\s*/, ''));
        leavePieces(line);
        break;
      case 'song':
        add('action', without(/^[\s\0\x01]*~\s*/), true);
        if (lines.length > before) leave('song', runsText(lines[lines.length - 1]!.runs));
        break;
      case 'sceneHeading': {
        const number = SCENE_NUMBER.exec(line)?.[1];
        const content = (/^\s*\./.test(bare) ? without(/^[\s\0\x01]*\./) : line).replace(SCENE_NUMBER, (match) => match.replace(/[^\0\x01]/g, ''));
        add('sceneHeading', content);
        if (lines.length === before) break;
        scenes++;
        if (before) above.push(spaces);
        if (number && number !== String(scenes)) leave('sceneNumber', number);
        break;
      }
      case 'character': {
        const dual = /[^\\]\^\s*$/.test(bare);
        const content = (/^\s*@/.test(bare) ? without(/^[\s\0\x01]*@/) : line).replace(dual ? /\^(?=[\s\0\x01]*$)/ : /(?!)/, '');
        add('character', content);
        if (lines.length === before) break;
        speech = !below(i + 1);
        const name = nameOf(lines[before]!);
        if (dual) leave('dual', speaker ? `${speaker} and ${name}` : name);
        speaker = name;
        break;
      }
      case 'transition':
        add(kind, /^\s*>/.test(bare) ? without(/^[\s\0\x01]*>/) : line);
        break;
      case 'centered':
        add(kind, without(/^[\s\0\x01]*>/).replace(/<(?=[\s\0\x01]*$)/, ''));
        break;
      default:
        add('action', /^\s*!/.test(bare) ? without(/^[\s\0\x01]*!/) : line);
        if (!spaces && last === 'action' && lines.length > before) leave('tight', runsText(lines[lines.length - 1]!.runs));
    }
    last = kind;
  });

  // One empty line is what the format asks for, so it says nothing about the pages.
  const two = above.filter((n) => n > 1).length;
  return { lines, titlePage, headingSpace: two * 2 > above.length ? 2 : null, left };
}
