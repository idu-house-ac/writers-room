/** Up to this width of the window there is no room for the list of scenes, see editor.css. */
export const NARROW_PX = 800;
export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 1.6;
/** Left and right of the page in a narrow window. */
const MARGINS_PX = 24;
const PX_PER_INCH = 96;

/** How large a page is shown when a script is opened: in a narrow window so that its whole width fits. */
export function firstZoom(pageWidthIn: number, windowPx: number): number {
  if (windowPx > NARROW_PX) return 1;
  const fits = Math.floor(((windowPx - MARGINS_PX) / (pageWidthIn * PX_PER_INCH)) * 100) / 100;
  return Math.min(1, Math.max(MIN_ZOOM, fits));
}

/** The next step, larger or smaller. Steps are tenths, wherever it began. */
export function nextZoom(zoom: number, direction: 1 | -1): number {
  const tenths = Math.round(zoom * 100) / 10;
  const next = (direction === 1 ? Math.floor(tenths) + 1 : Math.ceil(tenths) - 1) / 10;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
}
