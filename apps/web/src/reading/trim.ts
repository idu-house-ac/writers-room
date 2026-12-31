// How a finished sheet gets into a window: as it is, or without its white margins when the window is narrower than the paper.
import { linesPerPage, type FormatProfile } from '@writers-room/shared';

export const PX_PER_INCH = 96;

/** How much is cut off on each side, in inches. */
export interface Trim {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const NO_TRIM: Trim = { left: 0, right: 0, top: 0, bottom: 0 };

/** So much white stays around the text. */
const RIM_IN = 0.15;

/** All that nothing is written on in this format: the text, the number of the page and (MORE) stay. */
export function trimOf(profile: FormatProfile): Trim {
  const { page, elements } = profile;
  const all = Object.values(elements);
  const left = Math.min(...all.map(({ leftIn }) => leftIn));
  const right = Math.max(page.widthIn - page.rightIn, ...all.map(({ leftIn, widthIn }) => leftIn + widthIn));
  // (MORE) can stand below the last row, and a row is as high as its letters.
  const lowest = page.topIn + (linesPerPage(profile) + 1) / page.linesPerInch;
  return {
    left: left - RIM_IN,
    right: page.widthIn - right - RIM_IN,
    top: page.pageNumberTopIn - 0.5 / page.linesPerInch - RIM_IN,
    bottom: Math.max(0, page.heightIn - lowest - RIM_IN),
  };
}

/** Beside the paper, when there is room for all of it. */
const BESIDE_PX = 24;

/** `scale`: so that the sheet fits. In a window that is wide enough it is as large as on paper. */
export function fit(profile: FormatProfile, windowPx: number): { trim: Trim; scale: number } {
  const paper = profile.page.widthIn * PX_PER_INCH;
  if (windowPx >= paper + 2 * BESIDE_PX) return { trim: NO_TRIM, scale: 1 };
  const trim = trimOf(profile);
  // It never gets larger than on paper by itself.
  return { trim, scale: Math.min(1, windowPx / (paper - (trim.left + trim.right) * PX_PER_INCH)) };
}

export const SIZES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5] as const;

/** One step larger or smaller, or null when there is none. */
export function nextSize(size: number, direction: 1 | -1): number | null {
  return (direction === 1 ? SIZES.find((one) => one > size) : SIZES.filter((one) => one < size).at(-1)) ?? null;
}
