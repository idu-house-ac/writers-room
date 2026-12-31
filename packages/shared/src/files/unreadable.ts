import { SCRIPT_LIMITS } from './index';

const count = (n: number) => n.toLocaleString('en-US');

/** What to say when a file cannot come in. */
export const UNREADABLE = {
  empty: 'There is nothing in this file.',
  'too large': 'This file is too large to be a script. Most likely there are pictures in it. Save it without them, and choose that one.',
  'too long': `This file has more than ${count(SCRIPT_LIMITS.lines)} lines, so it is more than one script. Divide it, and bring in the parts one after the other.`,
  'long line': `One paragraph of this file has more than ${count(SCRIPT_LIMITS.lineChars)} characters. Divide it, or see whether the file has lost its line breaks.`,
  pdf: 'This is a PDF. It only has the look of a script, and does not say what is a heading and who speaks. Save the script as Final Draft (.fdx) or Fountain in the program in which it was written, and choose that file. If you only have the PDF, copy its text and paste it into an empty project here.',
  document:
    'Writers Room cannot read this kind of file. Open it in the program it comes from and look there for Export or Download, then Final Draft (.fdx) or Fountain. If there is no such thing, select everything there, copy it, and paste it into an empty project here.',
  'not Final Draft': 'This is not a Final Draft script.',
  damaged: 'This file is damaged: a part of it is missing or was changed. Open it in the program it comes from, save it once more, and choose that one.',
} as const;

export class UnreadableFile extends Error {
  constructor(readonly why: keyof typeof UNREADABLE, options?: ErrorOptions) {
    super(UNREADABLE[why], options);
  }
}
