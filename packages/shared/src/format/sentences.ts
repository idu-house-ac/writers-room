// Where a sentence ends: a page break in a speech or in action goes there.

/** Dots, question and exclamation marks and semicolons (as in Final Draft), with the quotes and brackets that close behind them, and the space after it. */
const END = /[.!?…;]+(["'”’»)\]]*)(\s*)/gu;
/** Words that have a dot and go on. */
const SHORT = /(?:^|[\s("'“‘[])(?:Mr|Mrs|Ms|Mx|Dr|St|Jr|Sr|Prof|Capt|Lt|Sgt|Cpl|Col|Gen|Maj|Rev|Hon|Gov|Sen|Rep|Det|Insp|Mt|Ft|No|vs|approx|e\.g|i\.e|[A-HJ-Z])\.$/u;

/** Offsets behind each end of a sentence between `from` and `to`, the space after it included. */
export function sentenceEnds(text: string, from: number, to: number): number[] {
  const ends: number[] = [];
  // Only this piece is looked at: a page asks for every line of a text that can be as long as a book.
  for (const m of text.slice(from, to).matchAll(END)) {
    const at = from + m.index;
    const behind = at + m[0].length;
    if (!m[2] && behind < text.length) continue;
    // "What?" he asks. - The sentence goes on.
    if (m[1] && behind < text.length && /\p{Ll}/u.test(text[behind]!)) continue;
    if (m[0][0] === '.' && m[0][1] !== '.' && SHORT.test(text.slice(Math.max(0, at - 8), at + 1))) continue;
    ends.push(behind);
  }
  return ends;
}
