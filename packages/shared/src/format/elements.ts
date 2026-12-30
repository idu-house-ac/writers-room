// Screenplay elements and format profiles.
// Every number the page view, the PDF and the page count need comes from a profile object,
// never from CSS or export code (see BRIEF.md, "Screenplay formatting spec").

import type { FormatProfileId } from '../index';

/** Table order from the brief; Cmd/Ctrl+1..8 follow this order. */
export const ELEMENT_TYPES = [
  'sceneHeading',
  'action',
  'character',
  'parenthetical',
  'dialogue',
  'transition',
  'shot',
  'centered',
] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

export type TextCase = 'upper' | 'lower' | 'asTyped';
export type Align = 'left' | 'right' | 'center';
/** How the pagination engine may split a block across pages. */
export type Splittable = 'none' | 'anywhere' | 'sentence';

export interface ElementRule {
  label: string;
  /** Distance from the left edge of the page to the element's left edge, inches. */
  leftIn: number;
  /** Width of the element's text column, inches. */
  widthIn: number;
  align: Align;
  textCase: TextCase;
  blankLinesBefore: number;
  enterTo: ElementType;
  tabTo: ElementType;
  /** Never let a page end with this element. */
  keepWithNext: boolean;
  /** Never let a page start with this element (transitions stay with the content above). */
  keepWithPrevious: boolean;
  splittable: Splittable;
}

export interface PageGeometry {
  widthIn: number;
  heightIn: number;
  topIn: number;
  bottomIn: number;
  leftIn: number;
  rightIn: number;
  charsPerInch: number;
  linesPerInch: number;
  fontSizePt: number;
  /** The middle of the line with the page number is this far from the top edge. It ends at the right margin. */
  pageNumberTopIn: number;
}

export interface FormatProfile {
  id: FormatProfileId;
  name: string;
  page: PageGeometry;
  elements: Record<ElementType, ElementRule>;
  continuation: { more: string; contd: string };
  /** Beside a scene heading: where the number on the left begins and the one on the right ends, inches from the left edge. */
  sceneNumbers: { leftIn: number; rightIn: number };
  /** Smallest number of lines a split may leave on either side of a page break. */
  minSplitLines: number;
  /** The most lines that a page may stay empty so that a long sentence is not cut. */
  maxGapLines: number;
}

export function elementLabel(profile: FormatProfile, type: ElementType): string {
  return profile.elements[type].label;
}

/**
 * A block's text as the page shows it. The script keeps what was typed; capitals are only shown, so
 * they go away again when a line becomes another element. ("lower" is a habit, not a rule: names in a
 * parenthetical keep their capitals.)
 */
export function shownText(profile: FormatProfile, type: ElementType, text: string): string {
  return profile.elements[type].textCase === 'upper' ? text.toUpperCase() : text;
}

/** The same with every letter in its old place: an ß stays one, although it is shown as SS. */
export function shownInPlace(profile: FormatProfile, type: ElementType, text: string): string {
  const shown = shownText(profile, type, text);
  return shown.length === text.length ? shown : Array.from(text, (char) => (char.toUpperCase().length === char.length ? shownText(profile, type, char) : char)).join('');
}

/**
 * Which character of the typed text an offset in the shown text belongs to. They differ after an ß,
 * which is shown as SS. To be asked with rising offsets: it goes through the text only once.
 */
export function typedOffsets(typed: string): (offset: number) => number {
  let shown = 0;
  let at = 0;
  return (offset) => {
    while (at < typed.length) {
      const char = String.fromCodePoint(typed.codePointAt(at)!);
      const next = shown + char.toUpperCase().length;
      if (next > offset) break;
      shown = next;
      at += char.length;
    }
    return at;
  };
}

/** Characters per line for an element, from its width and the page's pitch. */
export function columnChars(profile: FormatProfile, type: ElementType): number {
  return Math.round(profile.elements[type].widthIn * profile.page.charsPerInch);
}

/** Text lines that fit between the top and bottom margins. */
export function linesPerPage(profile: FormatProfile): number {
  const p = profile.page;
  return Math.round((p.heightIn - p.topIn - p.bottomIn) * p.linesPerInch);
}
