// How large pages are drawn on the screen. They never have to be moved sideways to be read: a window that is too narrow for
// whole sheets shows them without the white on the left and on the right, and that way the letters stay large enough.
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { FormatProfile } from '@writers-room/shared';

const PX_PER_INCH = 96;
/** A sheet is not drawn smaller than this as long as there is white that can go. */
const SMALLEST = 0.7;
/** So much of the white stays beside the text, in inches. */
const BESIDE = 0.15;

export interface Fit {
  zoom: number;
  /** What is shown of the width of a sheet, and what is cut off on its left, in inches. */
  widthIn: number;
  cutLeftIn: number;
}

export function fitInto(roomPx: number, { page }: FormatProfile): Fit {
  const fitted = (widthIn: number, cutLeftIn: number): Fit => ({ zoom: Math.min(1, Math.floor((roomPx / (widthIn * PX_PER_INCH)) * 1000) / 1000), widthIn, cutLeftIn });
  const whole = fitted(page.widthIn, 0);
  return whole.zoom >= SMALLEST ? whole : fitted(page.widthIn - page.leftIn - page.rightIn + 2 * BESIDE, page.leftIn - BESIDE);
}

/** The width that there is inside of an element, in pixels. It is 0 until the element is on the page. */
export function useRoom<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const box = useRef<T>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const look = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(box.current!);
      setRoom(box.current!.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight));
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  return [box, room];
}

/** Around `Sheets`. */
export function Fitted({ fit: { zoom, widthIn, cutLeftIn }, profile, children }: { fit: Fit; profile: FormatProfile; children: ReactNode }) {
  return (
    <div className="fitted" style={{ zoom, width: `${widthIn}in`, overflow: cutLeftIn ? 'clip' : undefined }}>
      <div style={{ width: `${profile.page.widthIn}in`, marginLeft: `${-cutLeftIn}in` }}>{children}</div>
    </div>
  );
}
