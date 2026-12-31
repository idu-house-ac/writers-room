import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { sheets, type FormatProfile, type Sheet, type TitlePage } from '@writers-room/shared';
import { Sheets } from '../sheets/Sheets';

const PX_PER_INCH = 96;
const EMPTY: Sheet = { number: null, rows: [], scenes: [] };

/** The title page as it goes onto paper, as large as there is room for. `title`: what it takes when no title is written on it. */
export function TitleSheet({ page, title, profile, hidden }: { page: TitlePage | null; title: string; profile: FormatProfile; /** From a screen reader: whoever has the fields does not need to hear it twice. */ hidden: boolean }) {
  const sheet = useMemo(() => sheets([], profile, { title, titlePage: page }).sheets.find(({ number }) => number === null), [page, title, profile]);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setWidth(box.current!.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="title-sheet" ref={box} aria-hidden={hidden || undefined}>
      <div style={{ zoom: width / (profile.page.widthIn * PX_PER_INCH) }}>
        <Sheets sheets={[sheet ?? EMPTY]} profile={profile} />
      </div>
      {!sheet && <p className="no-title-page">There is no title page yet.</p>}
    </div>
  );
}
