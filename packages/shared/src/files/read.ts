// Which reader a file needs. A page loads this only when somebody brings a file.
import { runsText } from '../script/runs';
import { decodeText } from './encoding';
import { readFdx } from './fdxRead';
import { readFountain } from './fountainRead';
import { SCRIPT_LIMITS } from './index';
import { readPlainText } from './plainText';
import { unquoted } from './quoted';
import { oneLine, type ReadScript } from './script';
import { UnreadableFile } from './unreadable';

export interface ScriptFromFile extends ReadScript {
  kind: 'fdx' | 'fountain' | 'txt';
  /** What the project could be called. */
  title: string;
  /** Some words with accents that may be wrong, because the file does not say how its letters are written. */
  unsure: string[];
}

/** The longest script that we have seen has less than half a megabyte. Final Draft needs more signs around the words. */
export const MOST_BYTES = { fdx: 10 * 1024 * 1024, text: 3 * 1024 * 1024 };

/** Whether a text is far beyond what a script can have, before anybody looks at its words. */
function checkSize(text: string): void {
  let breaks = 0;
  let start = 0;
  for (const { index } of text.matchAll(/[\r\n]/g)) {
    // Half of the lines in a file are empty, and a speech is one line here and several there.
    if (++breaks > SCRIPT_LIMITS.lines * 10) throw new UnreadableFile('too long');
    if (index - start > SCRIPT_LIMITS.lineChars * 5) throw new UnreadableFile('long line');
    start = index;
  }
  if (text.length - start > SCRIPT_LIMITS.lineChars * 5) throw new UnreadableFile('long line');
}

const starts = (bytes: Uint8Array, text: string) => [...text].every((char, i) => bytes[i] === char.charCodeAt(0));

/** The first line of a title page in Fountain. */
const TITLE_PAGE = /^\s*(?:Title|Credit|Authors?|Source|Draft date|Contact):/;
/** Signs that nobody but Fountain uses for this. */
const SIGNS = /^\.[A-Z][^.]|^@\S.*\r?\n\S|^>.*<$|^={3,}$|^#{1,6} \S|\[\[[^\]]+\]\]|^.*\S #[\w.-]+#$|^!\S|^~\S/m;
/** A name in the middle of the paper, and its speech below it: this is how a page looks. There "=====" is only a row of signs, and lines end where the paper ends. */
const LAID_OUT = /^(?: {10,}|\t{2,})\S.*\r?\n(?: {4,}|\t)\S/m;
const isFountain = (text: string) => TITLE_PAGE.test(text) || (SIGNS.test(text) && !LAID_OUT.test(text));

function read(name: string, bytes: Uint8Array): ReadScript & Pick<ScriptFromFile, 'kind'> & { guessed: boolean } {
  if (starts(bytes, '%PDF')) throw new UnreadableFile('pdf');
  // Archives, old Office files and rich text.
  if (starts(bytes, 'PK\x03\x04') || starts(bytes, '\xd0\xcf\x11\xe0') || starts(bytes, '{\\rtf')) throw new UnreadableFile('document');
  if (bytes.length > MOST_BYTES.fdx) throw new UnreadableFile('too large');
  if (!bytes.some((byte) => byte > 32)) throw new UnreadableFile('empty');
  const { text, guessed } = decodeText(bytes);
  const top = text.slice(0, 200);
  if (/^\s*<(?:!doctype\s+)?html\b/i.test(top)) throw new UnreadableFile('document');
  if (/^\s*<(?:\?xml|FinalDraft)\b/.test(top) || /\.fdxt?$/i.test(name)) return { ...readFdx(text), kind: 'fdx', guessed };
  if (text.slice(0, 5000).includes('\0')) throw new UnreadableFile('document');
  if (bytes.length > MOST_BYTES.text) throw new UnreadableFile('too large');
  checkSize(text);
  if (/\.(?:fountain|spmd)$/i.test(name) || isFountain(text)) return { ...readFountain(text), kind: 'fountain', guessed };
  const { lines, left } = readPlainText(unquoted(text)?.text ?? text);
  return { lines, titlePage: null, headingSpace: null, left, kind: 'txt', guessed };
}

/** "The_Long_Night - 2026-12-30.fdx" is "The Long Night". Our own files have the day in their names. */
const nameWithout = (file: string) => oneLine(file.replace(/\.[a-z]{2,8}$/i, '').replaceAll('_', ' ').replace(/ - \d{4}-\d\d-\d\d$/, ''));

export function readScriptFile(name: string, bytes: Uint8Array): ScriptFromFile {
  const { guessed, ...script } = read(name, bytes);
  if (script.lines.length > SCRIPT_LIMITS.lines) throw new UnreadableFile('too long');
  if (script.lines.some(({ runs }) => runsText(runs).length > SCRIPT_LIMITS.lineChars)) throw new UnreadableFile('long line');
  // As it is sent to the server, with room for what else is sent with it.
  if (new TextEncoder().encode(JSON.stringify(script.lines)).length + script.lines.length * 40 + 50_000 > SCRIPT_LIMITS.bytes) throw new UnreadableFile('too large');
  // Without words there is nothing to bring in, only the frame of a file.
  if (!script.lines.length && !script.titlePage && !script.left.length) throw new UnreadableFile('empty');
  const title = Array.from(oneLine(script.titlePage?.title ?? '') || nameWithout(name)).slice(0, 200).join('');
  const unsure = guessed ? [...new Set(script.lines.flatMap(({ runs }) => runsText(runs).match(/[\p{L}\p{M}]*[^\0-\x7f\P{L}][\p{L}\p{M}]*/gu) ?? []))].slice(0, 6) : [];
  return { ...script, title, unsure };
}
