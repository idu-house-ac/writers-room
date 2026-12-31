// A script as it is in a file, before it becomes a project and after it has left one.
import type { ElementType, FormatProfile } from '../format/elements';
import type { HeadingSpace } from '../format/profiles';
import type { SheetLine } from '../format/sheets';
import type { TitlePage } from '../format/titlePage';
import { pushRun, runsText, type MarkName, type TextRun } from '../script/runs';
import { plainSigns, withoutUnseen } from './clean';

export type FileLine = SheetLine;

/** What was in a file and has no place in a script here, or has another one now. */
export const WHAT = [
  'dual', 'note', 'alternative', 'omittedText', 'omittedScene', 'section', 'synopsis', 'song', 'tight', 'emptyLines', 'pageBreak', 'sceneNumber', 'titlePage',
  'otherKind', 'outline', 'look', 'tag', 'revision', 'picture', 'header', 'boards', 'continued', 'paper',
] as const;
export type What = (typeof WHAT)[number];

export interface Left {
  what: What;
  /** The line of the script that it stood in or behind; -1 in front of the first one. Null: it had no place among them, or the file does not say which. */
  line: number | null;
  /** Its words, or what it was about. */
  text: string;
}

export interface ReadScript {
  lines: FileLine[];
  /** Without what there is no room for on ours: that is in `left`. */
  titlePage: TitlePage | null;
  /** How many empty lines this file has above its headings, when it says so. */
  headingSpace: HeadingSpace | null;
  left: Left[];
}

/** Characters that a script has no use for: those that steer old printers, and halves of characters. Every kind of line break becomes one kind. */
export function plainCharacters(text: string): string {
  return text
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\0-\x08\x0e-\x1f\x7f-\x9f\ufeff\ufffe\uffff]/g, '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
}

export const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

export const TAB = '    ';

/**
 * A line of a file without what nobody sees. A space at which no line may end stays where it is, but "MR. SMITH" with
 * one is nobody else than without, and a place in a heading is the same place.
 */
export const withoutOddSigns = (element: ElementType, line: string) => (element === 'character' || element === 'sceneHeading' ? plainSigns(line) : withoutUnseen(line));

/** Marked text cut into its lines. */
export function linesOfRuns(runs: readonly TextRun[]): TextRun[][] {
  const lines: TextRun[][] = [[]];
  for (const { text, marks } of runs) {
    text.split('\n').forEach((part, i) => {
      if (i) lines.push([]);
      pushRun(lines[lines.length - 1]!, part, marks);
    });
  }
  return lines;
}

/** Without spaces at its beginning and its end. */
export function trimRuns(runs: readonly TextRun[], start = true): TextRun[] {
  const out = runs.map((run) => ({ ...run }));
  while (start && out[0]) {
    out[0].text = out[0].text.trimStart();
    if (out[0].text) break;
    out.shift();
  }
  while (out.length) {
    const last = out[out.length - 1]!;
    last.text = last.text.trimEnd();
    if (last.text) break;
    out.pop();
  }
  return out;
}

/** The same runs with their text changed, one after the other. */
export const mapRuns = (runs: readonly TextRun[], change: (text: string) => string): TextRun[] => {
  const out: TextRun[] = [];
  for (const { text, marks } of runs) pushRun(out, change(text), marks);
  return out;
};

export const withMarks = (runs: readonly TextRun[], add: readonly MarkName[]): TextRun[] => {
  const out: TextRun[] = [];
  for (const { text, marks = [] } of runs) pushRun(out, text, [...new Set([...marks, ...add])]);
  return out;
};

export const isSpeech = (element: ElementType | undefined) => element === 'character' || element === 'parenthetical' || element === 'dialogue';

/**
 * Lines as a file or a page wants them: one line of text each, without spaces at the edges (an action may be
 * indented) and without empty ones. Only between two lines of the same speech an empty one means something.
 * `at` says for each of the old lines where its words are now, or the nearest line above.
 */
export function tidy(lines: readonly FileLine[]): { lines: FileLine[]; at: number[] } {
  const out: FileLine[] = [];
  const at: number[] = [];
  /** Empty lines of a speech, until its next line shows that it goes on. */
  let waiting = 0;
  for (const { element, runs } of lines) {
    const clean = mapRuns(runs, (text) => withoutOddSigns(element, plainCharacters(text)).replaceAll('\t', TAB));
    const parts = element === 'action' || element === 'dialogue' || element === 'centered' ? linesOfRuns(clean) : [mapRuns(clean, (text) => text.replaceAll('\n', ' '))];
    for (const part of parts) {
      const trimmed = trimRuns(part, element !== 'action');
      if (!trimmed.length) {
        if (element === 'dialogue' && out[out.length - 1]?.element === 'dialogue') waiting++;
        continue;
      }
      if (element === 'dialogue') for (; waiting; waiting--) out.push({ element, runs: [] });
      waiting = 0;
      out.push({ element, runs: trimmed });
    }
    at.push(out.length - 1);
  }
  return { lines: out, at };
}

export const tidyLines = (lines: readonly FileLine[]) => tidy(lines).lines;

/** What is shown in capitals on the page, in capitals; character by character, so that the marks stay where they are. */
export function shownRuns(profile: FormatProfile, { element, runs }: FileLine): TextRun[] {
  return profile.elements[element].textCase === 'upper' ? mapRuns(runs, (text) => text.toUpperCase()) : runs.map((run) => ({ ...run }));
}

/** Who speaks, without "(V.O.)" and the like. */
export const nameOf = ({ runs }: FileLine) => runsText(runs).replace(/\([^()]*\)\s*$/, '').trim();

/** A field of the title page: no spaces at the edges of its lines, no empty lines around it. */
export const tidyValue = (value: string) =>
  plainCharacters(value)
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
