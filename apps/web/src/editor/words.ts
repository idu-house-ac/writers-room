// What counts as a word in a script, and how other words take the place of some.
import type { Node as PmNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';

/** Small letters, each in its old place. The Turkish capital I with a dot is the only letter that would become longer. */
export const small = (text: string) => text.replaceAll('İ', 'i').toLowerCase();

/** One kind of apostrophe, of quotation mark and of space, each in its old place. Hardly anybody knows which one is in the script: pasted words often have the curly ones, and words from a file spaces at which no line may end. */
export const straight = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[\u00a0\u2000-\u200a\u202f\u205f]/g, ' ');

/** Both of them: what makes no difference when a word is looked for. */
export const plain = (text: string) => straight(small(text));

/** Letters of every language, with the accents that some keyboards write as a character of their own. */
const isLetter = (char: string | undefined) => char !== undefined && /[\p{L}\p{M}\p{N}_]/u.test(char);

/** Whether this piece of a text neither begins nor ends in the middle of a word: REN does not stand in RENÉ, but it does in "Ren's". */
export const isWhole = (text: string, from: number, to: number) =>
  !(isLetter(text[from - 1]) && isLetter(text[from])) && !(isLetter(text[to - 1]) && isLetter(text[to]));

/** Where these words begin in a text. Both have to be in small letters already if capitals do not matter. */
export function placesIn(text: string, words: string, wholeWords: boolean): number[] {
  const out: number[] = [];
  for (let at = text.indexOf(words); at >= 0; ) {
    const counts = !wholeWords || isWhole(text, at, at + words.length);
    if (counts) out.push(at);
    at = text.indexOf(words, at + (counts ? words.length : 1));
  }
  return out;
}

/** Two letters or more, and all of them capitals. */
export const inCapitals = (text: string) => (text.match(/\p{L}/gu)?.length ?? 0) > 1 && text === text.toUpperCase() && text !== text.toLowerCase();

/**
 * Puts other words in the place of some words of a line. They come out bold, in italics or underlined as those were:
 * each like the one that it replaces if there are as many of them, or else all like the first one.
 */
export function putInstead(tr: Transaction, from: number, to: number, words: string): Transaction {
  if (!words) return tr.delete(from, to);
  const { doc } = tr;
  const marksAt = (pos: number) => doc.resolve(pos).nodeAfter?.marks;
  // Each piece is a word with the space behind it.
  const old = pieces(doc.textBetween(from, to));
  const now = pieces(words);
  if (old.length !== now.length) return tr.replaceWith(from, to, doc.type.schema.text(words, marksAt(from)));
  let pos = from;
  const nodes: PmNode[] = now.map((word, i) => {
    const node = doc.type.schema.text(word, marksAt(pos));
    pos += old[i]!.length;
    return node;
  });
  return tr.replaceWith(from, to, nodes);
}

const pieces = (words: string) => words.match(/\s*\S+\s*/g) ?? [words];
