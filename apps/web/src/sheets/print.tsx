// Printing. The page as it stands on the screen would lose text at the right edge and take the toolbar along. So finished sheets
// are put in its place while the browser prints, whether somebody has pressed a button of ours, Ctrl+P, or chosen it in a menu.
import { useEffect, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { FormatProfile, Sheet } from '@writers-room/shared';
import { Sheets } from './Sheets';

/** Finished sheets, or something else that runs over as many pages as it needs. */
export type Printable = { profile: FormatProfile } & ({ sheets: readonly Sheet[]; watermark?: string | null } | { content: ReactNode });

/** What can be printed at the moment. What was opened last lies on top, and is what gets printed. When that has nothing to print yet, it is what lies below it. */
const open: (() => Printable | null)[] = [];
let shown: { root: Root; host: HTMLElement; paper: HTMLStyleElement } | null = null;

function begin(): void {
  end();
  let what: Printable | null = null;
  for (let i = open.length; !what && i--; ) what = open[i]!();
  if (!what) return;
  const { widthIn, heightIn, topIn, bottomIn } = what.profile.page;
  const paper = document.createElement('style');
  paper.textContent = `@page { size: ${widthIn}in ${heightIn}in; margin: ${'sheets' in what ? 0 : `${topIn}in 0 ${bottomIn}in`}; }`;
  document.head.append(paper);
  const host = document.createElement('div');
  host.className = 'print-sheets';
  document.body.append(host);
  const root = createRoot(host);
  shown = { root, host, paper };
  document.documentElement.classList.add('printing');
  flushSync(() => root.render('sheets' in what ? <Sheets {...what} /> : what.content));
}

function end(): void {
  if (!shown) return;
  document.documentElement.classList.remove('printing');
  shown.root.unmount();
  shown.host.remove();
  shown.paper.remove();
  shown = null;
}

/** As long as this is on the screen, printing gives what `make` says. It is asked when somebody prints. */
export function usePrintable(make: () => Printable | null): void {
  const latest = useRef(make);
  useEffect(() => {
    latest.current = make;
  });
  useEffect(() => {
    const ask = () => latest.current();
    open.push(ask);
    if (open.length === 1) {
      window.addEventListener('beforeprint', begin);
      window.addEventListener('afterprint', end);
    }
    // The browser would print letters of another typeface when one of these is needed for the first time.
    for (const face of ['400', '700', 'italic 400', 'italic 700']) void document.fonts?.load(`${face} 12pt "Courier Prime"`).catch(() => undefined);
    return () => {
      open.splice(open.indexOf(ask), 1);
      if (open.length) return;
      window.removeEventListener('beforeprint', begin);
      window.removeEventListener('afterprint', end);
      end();
    };
  }, []);
}
