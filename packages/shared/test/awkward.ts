// Random scripts made of everything that is hard for a file format.
import type { ElementType } from '../src/format/elements';
import { isEmptyTitlePage, TITLE_PAGE_FIELDS, titlePageOf, USUAL_CREDIT, type TitlePage } from '../src/format/titlePage';
import type { ScriptFile } from '../src/files/index';
import { tidyValue, type FileLine } from '../src/files/script';
import { MARKS, pushRun, type MarkName, type TextRun } from '../src/script/runs';

/** The same numbers for the same seed, so that a failure can be repeated. */
export function numbers(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const WORDS = [
  'ANNA', 'Anna', 'McANNA', 'R2D2', '23', '1', 'Ümit', 'ŽOFIE', 'İpek', 'straße', '李雷', 'مرحبا', 'a', 'the door', 'BANG!', 'he said', 'don’t', "don't", 'naïve', '😀', '👩‍👩‍👧', 'e\u0301',
  'INT.', 'EXT.', 'INT./EXT.', 'I/E', 'EST.', 'est', 'Int', 'INTERIOR', 'INT. HOUSE - DAY', 'ext. garden - night', 'INT', 'EXT -', 'INT.-', 'DAY',
  'CUT TO:', 'cut to:', 'TO:', 'He listens to:', 'FADE OUT.', 'FADE IN:', 'CUT TO BLACK.', 'Fade out.', 'SMASH CUT TO:', 'TO: ',
  '(V.O.)', "(CONT'D)", '(beat)', '(', ')', '()', '(a) b (c)', '(softly', 'to him)', '(MORE)',
  '.', '..', '...', '.45', '!', '!!', '@', '@home', '>', '<', '> x <', '~', '~~', '#', '##', '#1#', '#1A#', '#12', '=', '==', '===', '====', '^', '^^', '&', ';', ':', ' : ', '|', '`', '$', '+', '-', '--',
  '*', '**', '***', '****', '_', '__', '_x_', '*x*', '\\', '\\\\', '\\*', '\\n', '/', '//', '/*', '*/', '/**/', '[', ']', '[[', ']]', '[[note]]', '[[[', '[x]', '{', '}',
  'Title: x', 'Title:', 'Author: y', 'Note: z', 'Contact:', 'DATE: ANNA', 'http://example.org/a_b_c?d=*', 'snake_case_name', '5*3*2', 'a/b',
];
const GLUE = ['', '', ' ', ' ', ' ', '  ', '   ', '\t', '\n', ' \n ', '\u00a0', '\r\n', '\u2028', '\f', '\0', '\x01', '\x02', '\ufeff', '\ud800'];

export function awkwardRuns(random: () => number): TextRun[] {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const runs: TextRun[] = [];
  const plain = random() < 0.4;
  const n = random() < 0.08 ? 0 : 1 + Math.floor(random() * (random() < 0.5 ? 2 : 7));
  for (let i = 0; i < n; i++) {
    const marks: MarkName[] = plain ? [] : MARKS.filter(() => random() < 0.35);
    pushRun(runs, (random() < 0.25 ? pick(GLUE) : '') + pick(WORDS), marks);
    if (random() < 0.8) pushRun(runs, pick(GLUE), random() < 0.5 ? marks : []);
  }
  return runs;
}

const TYPES: ElementType[] = ['sceneHeading', 'action', 'character', 'parenthetical', 'dialogue', 'transition', 'shot', 'centered'];
const USUAL: ElementType[] = ['sceneHeading', 'action', 'action', 'character', 'dialogue', 'parenthetical', 'dialogue', 'dialogue', 'transition'];

export function awkwardScript(random: () => number): { lines: FileLine[]; titlePage: TitlePage | null } {
  const lines: FileLine[] = [];
  const wild = random() < 0.5;
  const n = 1 + Math.floor(random() * 9);
  let at = Math.floor(random() * USUAL.length);
  for (let i = 0; i < n; i++) {
    const element = wild ? TYPES[Math.floor(random() * TYPES.length)]! : USUAL[at++ % USUAL.length]!;
    lines.push({ element, runs: awkwardRuns(random) });
  }
  const value = () => (random() < 0.4 ? '' : awkwardRuns(random).map((run) => run.text).join(''));
  const titlePage = random() < 0.4 ? titlePageOf(Object.fromEntries(TITLE_PAGE_FIELDS.map((field) => [field, value()]))) : null;
  return { lines, titlePage };
}

/** What a title page is after it was in a file: without empty lines, and with the name of the project when it had no title. */
export function cameBack({ title, titlePage }: ScriptFile): TitlePage | null {
  if (!titlePage || isEmptyTitlePage(titlePage)) return null;
  const page = Object.fromEntries(TITLE_PAGE_FIELDS.map((field) => [field, tidyValue(titlePage[field]).replace(/\n+/g, '\n')])) as unknown as TitlePage;
  return { ...page, title: page.title || title, credit: page.credit === USUAL_CREDIT && page.authors ? '' : page.credit };
}
