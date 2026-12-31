// Which typeface draws which sign. Courier Prime has the letters of most languages of Europe; what it lacks comes from Noto Sans
// Mono (ẹ ọ ṣ ₦, Greek, Cyrillic, Vietnamese) and Noto Emoji. The files and their licences are in apps/server/assets/fonts.
import { readFileSync } from 'node:fs';
import * as fontkit from 'fontkit';
import type { Font } from 'fontkit';
import { signsOf } from '@writers-room/shared';

export interface Face {
  key: string;
  font: Font;
  /** It has no italics of its own and is slanted. */
  slant: boolean;
}

/** Signs in a row that are drawn in the same way. */
export interface Piece {
  text: string;
  face: Face;
  /** In cells from the beginning of the text. A cell is the width of one letter. */
  at: number;
  cells: number;
  /** Size of the typeface, for one point of the size of the script. */
  size: number;
  /** Stretched sideways by this. */
  wide: number;
  /** In cells: moves a sign to the middle of its place. */
  shift: number;
}

const ASSETS = new URL('../../assets/fonts/', import.meta.url);
/** Read when it is needed for the first time, and then used for every PDF. */
function once(file: string): () => Font {
  let font: Font | undefined;
  return () => (font ??= fontkit.create(readFileSync(new URL(file, ASSETS))) as Font);
}
/** Regular, bold, italic, bold italic. */
const COURIER = ['Regular', 'Bold', 'Italic', 'BoldItalic'].map((style) => once(`courier-prime/CourierPrime-${style}.ttf`));
const NOTO = ['Regular', 'Bold'].map((style) => once(`noto-sans-mono/NotoSansMono-${style}.ttf`));
const EMOJI = once('noto-emoji/NotoEmoji-Variable.ttf');

/** The width of a letter of Courier Prime, for one point of its size: 7.2 points at 12. */
export const CELL_EM = 0.6;
/** The letters of Noto Sans Mono are taller. With this an x is as high as one of Courier Prime (0.451 em against 0.536). */
const LETTER = 0.451 / 0.536;
/** Courier Prime lacks these, and has one that looks the same. */
const ALIKE: Record<string, string> = { '\u2010': '-', '\u2012': '–', '\u2015': '—', '\u2043': '•', '\u202f': '\u00a0' };
const SPACE = /^[\t\u1680\u2000-\u200a\u205f\u3000]$/;
const INVISIBLE = /[\p{Cf}\p{Cc}\ufe00-\ufe0f\u115f\u1160\u3164]/gu;
/** Courier Prime has all of these, and each takes one cell. */
const PLAIN = /^[\x20-\x7e\xa1-\xac\xae-\xff\u2013\u2014\u2018\u2019\u201c\u201d\u2026]*$/;
/** Stands where a sign should be that none of the typefaces has. */
const BOX = '\u25a1';
/**
 * One sign can be a letter with a hundred thousand accents, and the time for that grows with the square of them, while everybody
 * waits. The longest that anybody means are families and flags, with ten or so.
 */
const MOST_PARTS = 16;

export const courierOf = (bold: boolean, italic: boolean): Font => COURIER[(bold ? 1 : 0) + (italic ? 2 : 0)]!();

const has = (font: Font, sign: string) => Array.from(sign.replace(INVISIBLE, '')).every((letter) => font.hasGlyphForCodePoint(letter.codePointAt(0)!));
const naturalWidth = (font: Font, text: string) => font.layout(text).advanceWidth / font.unitsPerEm;

/** Whether the typefaces have all signs of a text. Those that they lack are boxes in the PDF. */
export const canDraw = (text: string): boolean => text.includes(BOX) || !piecesOf(text, { bold: true }).some((piece) => piece.text.includes(BOX));

export function piecesOf(text: string, { bold = false, italic = false }: { bold?: boolean; italic?: boolean } = {}): Piece[] {
  if (!text) return [];
  const courier: Face = { key: `courier${bold ? '-bold' : ''}${italic ? '-italic' : ''}`, font: courierOf(bold, italic), slant: false };
  if (PLAIN.test(text)) return [{ text, face: courier, at: 0, cells: text.length, size: 1, wide: 1, shift: 0 }];
  const out: Piece[] = [];
  let at = 0;
  for (const { from, to, cells } of signsOf(text)) {
    if (!cells) continue;
    const typed = Array.from(text.slice(from, Math.min(to, from + 2 * MOST_PARTS))).slice(0, MOST_PARTS).join('').normalize('NFC');
    let shown = SPACE.test(typed) ? ' ' : (ALIKE[typed] ?? typed);
    const noto: Face = { key: `noto${bold ? '-bold' : ''}`, font: NOTO[bold ? 1 : 0]!(), slant: italic };
    let face = [courier, noto].find(({ font }) => has(font, shown)) ?? (has(EMOJI(), shown) ? { key: 'emoji', font: EMOJI(), slant: false } : null);
    if (!face) [face, shown] = [noto, BOX];
    let [size, wide, shift] = [1, 1, 0];
    if (face !== courier || cells !== 1) {
      const room = cells * CELL_EM;
      const natural = naturalWidth(face.font, shown);
      if (face === noto && /^[\p{L}\p{Sc}]/u.test(shown) && Math.abs(natural - room) < 0.01) [size, wide] = [LETTER, 1 / LETTER];
      else size = Math.min(1, room / natural);
      shift = (room - natural * size * wide) / 2 / CELL_EM;
    }
    const last = out.at(-1);
    // Neighbours become one piece: the file is smaller, and a word in Hebrew or Arabic is written from right to left.
    if (last?.face.key === face.key && last.wide === wide && [last.shift, shift, last.size - size].every((off) => Math.abs(off) < 0.001)) {
      last.text += shown;
      last.cells += cells;
    } else out.push({ text: shown, face, at, cells, size, wide, shift });
    at += cells;
  }
  return out;
}
