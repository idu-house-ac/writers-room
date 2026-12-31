// An answer to an email repeats what it answers, with ">" in front of every line.
import { lettersOf } from './clean';
import { plainCharacters } from './script';

const QUOTE = /^[ \t]*>(?:[ \t]?>)*[ \t]?/;

/**
 * Scenes from an answer to an email, where every line begins with ">". Null when it is something else: in Fountain, single
 * lines begin with it, and those that are centred end with "<". `old`: which letter of the text a letter of this one was.
 */
export function unquoted(text: string): { text: string; old: number[] } | null {
  const lines = plainCharacters(text).split('\n');
  const filled = lines.flatMap((line, i) => (!line.trim() ? [] : [i]));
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
