// Text that comes from another program by the clipboard. Mostly it comes twice: with its look, and as plain text.
import { runsText, type MarkName, type TextRun } from '../script/runs';
import { lettersOf, plainLine } from './clean';
import { markedRuns, readPlainText, type Recognised } from './plainText';
import { linesOfRuns, mapRuns, plainCharacters } from './script';

export interface PastedText {
  /** Its lines, without empty ones. Only the first or the last one is empty, when it begins or ends with a line break. */
  lines: TextRun[][];
  /** What the lines are if it is a script. `names`: who speaks in the script that it goes into. `asked`: somebody has said that it is one. */
  read: (names: readonly string[], asked?: boolean) => Recognised;
}

/** Capitals that only the page shows make no difference. The Turkish one with a dot is the only one that would become longer. */
const same = (a: string, b: string) => small(a) === small(b);
const small = (text: string) => lettersOf(text).replaceAll('\u0130', 'i').toLowerCase();
/** Only one of the two forms may say that something was shown in capitals. `text` as it looked, from the letters of `shown`. */
function withCapitals(text: string, shown: string): string {
  if (lettersOf(text) === shown) return text;
  let next = 0;
  return text.replace(/\S/g, (unit) => {
    if (!lettersOf(unit)) return unit;
    const other = shown[next++]!;
    return other !== unit && other === unit.toUpperCase() ? other : unit;
  });
}

const isBlank = (text: string | undefined) => !text?.trim();

const QUOTE = /^[ \t]*>(?:[ \t]?>)*[ \t]?/;

/**
 * Scenes from an answer to an email, where every line begins with ">". Null when it is something else: in Fountain, single
 * lines begin with it, and those that are centred end with "<". `old`: which letter of the text a letter of this one was.
 */
function unquoted(text: string): { text: string; old: number[] } | null {
  const lines = plainCharacters(text).split('\n');
  const filled = lines.flatMap((line, i) => (isBlank(line) ? [] : [i]));
  const quoted = filled.filter((i) => QUOTE.test(lines[i]!));
  const between = filled.filter((i) => i >= quoted[0]! && i <= quoted.at(-1)!);
  if (quoted.length < 3 || quoted.length < between.length * 0.9 || quoted.length < filled.length / 2 || quoted.some((i) => /<\s*$/.test(lines[i]!))) return null;
  const old: number[] = [];
  let letter = 0;
  const rest = lines.map((line) => {
    const sign = QUOTE.exec(line)?.[0] ?? '';
    letter += lettersOf(sign).length;
    for (let i = lettersOf(line.slice(sign.length)).length; i; i--) old.push(letter++);
    return line.slice(sign.length);
  });
  return { text: rest.join('\n'), old };
}

/**
 * `shown`: its lines with bold, italics and underlines. `text`: the same as plain text, which knows better where lines end and
 * where empty ones are: one paragraph of a web page can have many lines in it. `isLook`: bold belongs to these words, and is
 * not only what somebody was typing in here.
 */
export function pastedText(shown: readonly (readonly TextRun[])[], text: string, isLook: boolean): PastedText {
  const looks = shown.flatMap((runs) => linesOfRuns(mapRuns(runs, plainCharacters)));
  const seen = looks.map(runsText);
  const letters = lettersOf(seen.join(''));
  const pages = text.split('\f').map(plainCharacters).join('\f');
  // Some programs write *signs* for bold into the plain text, or leave words out. Then only what is shown counts.
  const isSame = same(pages, letters);
  const all = isSame ? withCapitals(pages, letters) : seen.join('\n');
  const rows = all.split(/[\n\f]/);

  const marks: (readonly MarkName[])[] = [];
  for (const run of looks.flat()) for (let i = lettersOf(run.text).length; i; i--) marks.push(run.marks ?? []);
  const marksOf = marks.some((each) => each.length) ? (letter: number) => marks[letter] ?? [] : null;
  /** In which paragraph each letter stands. */
  const paragraphs = shown.flatMap((runs, i) => Array<number>(lettersOf(plainCharacters(runsText(runs))).length).fill(i));

  let next = 0;
  const lines = rows.map((row, i) => {
    const line = plainLine(row, i > 0, i < rows.length - 1);
    const runs = markedRuns(line, next, marksOf);
    next += lettersOf(line).length;
    return runs;
  });
  const several = rows.length > 1 && shown.length > 1;
  return {
    lines: [
      ...(several && isBlank(rows[0]) && isBlank(runsText(shown[0]!)) ? [[]] : []),
      ...(rows.length > 1 ? lines.filter((runs) => !isBlank(runsText(runs))) : lines),
      ...(several && isBlank(rows.at(-1)) && isBlank(runsText(shown.at(-1)!)) ? [[]] : []),
    ],
    read: (names, asked) => {
      const answer = unquoted(all);
      if (!isLook) return readPlainText(answer?.text ?? all, names, { asked });
      const old = (letter: number) => (answer ? answer.old[letter]! : letter);
      return readPlainText(answer?.text ?? all, names, {
        asked,
        marksOf: marksOf && ((letter) => marksOf(old(letter))),
        isNew: (letter) => paragraphs[old(letter)] !== paragraphs[old(letter - 1)],
      });
    },
  };
}
