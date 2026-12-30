// What somebody sees who opens a reading link. They have no account: nothing here asks who they are, and nothing of the editor is
// loaded. The sheets are the same ones as in the PDF.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { getProfile, NO_NAME, runsText, sheets as sheetsOf, type FormatProfile, type ReadingScript } from '@writers-room/shared';
import { api, ApiError } from '../api';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { pagesText } from '../lib/pages';
import { timeAgo } from '../lib/time';
import { isNewVisit, keyIn, loadPlace, loadSize, storePlace, storeSize, storeVisit, type Place } from '../reading/kept';
import { fit, nextSize, PX_PER_INCH } from '../reading/trim';
import { usePrintable } from '../sheets/print';
import { Sheets } from '../sheets/Sheets';
import './reading.css';

/** So long the script has to be in sight before the link counts as opened. */
const LOOKED_AT_MS = 5000;

/** "Dec 30", and "Dec 30, 2025" when that is not this year. */
const dayText = (iso: string): string => {
  const day = new Date(iso);
  return day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(day.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
};

function Message({ title, children, button }: { title: string; children?: ReactNode; button?: ReactNode }) {
  return (
    <main className="reading-message stack">
      <h1>{title}</h1>
      {children && <p role="alert">{children}</p>}
      {button && <div>{button}</div>}
    </main>
  );
}

type State = { is: 'loading' } | { is: 'there'; script: ReadingScript } | { is: 'unknown' | 'ended' } | { is: 'away'; text: string };

export function ReadingPage() {
  return (
    <ErrorBoundary text="Something on this page stopped working.">
      <Reading />
    </ErrorBoundary>
  );
}

function Reading() {
  const [key] = useState(() => keyIn(location.pathname));
  const [state, setState] = useState<State>(() => ({ is: key ? 'loading' : 'unknown' }));
  const load = useCallback(() => {
    setState({ is: 'loading' });
    api<ReadingScript>(`/read/${key}`).then(
      (script) => setState({ is: 'there', script }),
      (err: unknown) => {
        const { status, message } = err instanceof ApiError ? err : { status: 0, message: '' };
        if (status === 404 || status === 410) return setState({ is: status === 404 ? 'unknown' : 'ended' });
        setState({ is: 'away', text: status === 429 ? message : 'Look whether you are online.' });
      },
    );
  }, [key]);
  useEffect(() => {
    if (key) load();
  }, [key, load]);

  switch (state.is) {
    case 'loading':
      return (
        <main className="reading-message stack" role="status">
          <div className="spinner" aria-hidden="true" />
          <p>Opening the script…</p>
        </main>
      );
    case 'unknown':
      return <Message title="This link leads to no script">Perhaps a part of it got lost on the way. Open it once more from the message in which you got it, or copy all of it.</Message>;
    case 'ended':
      return <Message title="This link has ended">Whoever sent it to you has stopped it, or its time is over. Ask them for a new one.</Message>;
    case 'away':
      return (
        <Message
          title="The script could not be loaded"
          button={
            <button className="btn btn-primary" onClick={load}>
              Try again
            </button>
          }
        >
          {state.text}
        </Message>
      );
    case 'there':
      return <Script readKey={key} script={state.script} />;
  }
}

/** The width that a page has in this window, without the bar for scrolling. */
function useWindowWidth(): number {
  const [width, setWidth] = useState(() => document.documentElement.clientWidth);
  useEffect(() => {
    const watch = new ResizeObserver(() => setWidth(document.documentElement.clientWidth));
    watch.observe(document.documentElement);
    return () => watch.disconnect();
  }, []);
  return width;
}

/** The link counts as opened when the script has been before somebody's eyes for a while, once for each visit. */
function useOpened(key: string): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      if (document.visibilityState !== 'visible' || !isNewVisit(key)) return;
      timer = setTimeout(() => {
        storeVisit(key);
        // Nobody who reads has to know when this does not get through.
        api(`/read/${key}/opened`, { method: 'POST' }).catch(() => undefined);
      }, LOOKED_AT_MS);
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [key]);
}

function Script({ readKey, script }: { readKey: string; script: ReadingScript }) {
  const { title, draft, newest, changedAt, lines, titlePage, setup, watermark, buttons } = script;
  const from = script.from === NO_NAME ? null : script.from;
  const profile = getProfile(setup);
  const isEmpty = useMemo(() => !lines.some(({ runs }) => runsText(runs).trim()), [lines]);
  const { sheets, pages } = useMemo(() => {
    const all = sheetsOf(lines, profile, { title, titlePage }).sheets;
    const written = isEmpty ? all.filter(({ number }) => number === null) : all;
    return { sheets: written, pages: written.filter(({ number }) => number !== null).length };
  }, [lines, profile, title, titlePage, isEmpty]);
  const [size, setSize] = useState(() => loadSize() ?? 1);
  const width = useWindowWidth();
  const { trim, scale } = useMemo(() => fit(profile, width), [profile, width]);
  const zoom = scale * size;

  useEffect(() => {
    document.title = `${title} · Writers Room`;
  }, [title]);
  useOpened(readKey);
  usePrintable(() => (buttons ? { sheets, profile, watermark } : { sheets: noPrinting(from, profile), profile }));

  const bar = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  /** Which sheet is being read. */
  const [at, setAt] = useState(0);
  const place = useRef<Place>(loadPlace(readKey) ?? { sheet: 0, part: 0 });

  /** How high a sheet is on the screen. All are the same, and browsers do not agree on how to measure in what is enlarged. */
  const high = (profile.page.heightIn - trim.top - trim.bottom) * PX_PER_INCH * zoom;
  const top = () => (paper.current?.getBoundingClientRect().top ?? 0) + window.scrollY - (bar.current?.offsetHeight ?? 0);

  const goTo = useCallback(
    ({ sheet, part }: Place) => {
      // At the very beginning, with the title above it.
      window.scrollTo({ top: sheet === 0 && part === 0 ? 0 : top() + sheet * (high + GAP_PX) + part * high });
    },
    [high],
  );

  // Where somebody was the last time, and where they are when the letters get another size or a phone is turned.
  useLayoutEffect(() => {
    history.scrollRestoration = 'manual';
    goTo(place.current);
  }, [goTo]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const keep = () => storePlace(readKey, place.current);
    const look = () => {
      // A browser can stop half a point before the place that it was sent to.
      const below = window.scrollY - top() + 1;
      const sheetAt = (y: number) => Math.max(0, Math.min(sheets.length - 1, Math.floor(y / (high + GAP_PX))));
      const sheet = sheetAt(below);
      place.current = { sheet, part: Math.min(1, Math.max(0, (below - 1 - sheet * (high + GAP_PX)) / high)) };
      // The page that is read is the one in the middle of the window.
      setAt(sheetAt(below + (window.innerHeight - (bar.current?.offsetHeight ?? 0)) / 2));
      clearTimeout(timer);
      timer = setTimeout(keep, 300);
    };
    look();
    window.addEventListener('scroll', look, { passive: true });
    window.addEventListener('pagehide', keep);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', look);
      window.removeEventListener('pagehide', keep);
    };
  }, [readKey, high, sheets.length]);

  const goToPage = (number: number) => {
    const sheet = sheets.findIndex((one) => one.number === number);
    goTo({ sheet, part: 0 });
    // The keyboard and a screen reader go on from there, and the keys on the screen of a phone go away.
    const there = paper.current?.querySelectorAll<HTMLElement>('.sheet')[sheet];
    if (!there) return;
    there.tabIndex = -1;
    there.focus({ preventScroll: true });
  };
  const resize = (to: number | null) => {
    if (!to) return;
    setSize(to);
    storeSize(to);
  };

  const shape = {
    '--window': `${width}px`,
    '--zoom': zoom,
    '--gap': `${GAP_PX}px`,
    '--trim-left': `${trim.left}in`,
    '--trim-right': `${trim.right}in`,
    '--trim-top': `${trim.top}in`,
    '--trim-bottom': `${trim.bottom}in`,
  } as CSSProperties;
  // What the writers call it on the title page, when the version has no name of its own.
  const facts = [draft ?? titlePage?.draft.trim().split('\n')[0], newest ? null : dayText(changedAt), pages > 0 ? pagesText(pages, '') : null].filter(Boolean).join(' · ');
  return (
    <div className="reading" style={shape}>
      <header className="reading-head">
        <div className="reading-title">
          <h1>{title}</h1>
          {facts && <p className="muted">{facts}</p>}
          <p>{from ? `${from} has sent you this to read.` : 'Somebody has sent you this to read.'}</p>
          {newest && <p className="small muted">Last changed {timeAgo(changedAt)}. Load the page again to see the newest.</p>}
          {watermark && <p className="sr-only">The name {watermark} stands across every page.</p>}
        </div>
        {buttons && sheets.length > 0 && (
          <div className="row">
            <a className="btn btn-sm" href={`/api/read/${readKey}/pdf`}>
              Download PDF
            </a>
            <button type="button" className="btn btn-sm" onClick={() => window.print()}>
              Print
            </button>
          </div>
        )}
      </header>
      {sheets.length > 0 && (
        <div className="reading-bar" ref={bar} role="group" aria-label="Pages and size">
          {pages > 0 && <GoToPage now={sheets[at]?.number ?? null} pages={pages} onGo={goToPage} />}
          <button type="button" className="btn btn-sm" aria-disabled={!nextSize(size, -1)} onClick={() => resize(nextSize(size, -1))}>
            Smaller
          </button>
          <button type="button" className="btn btn-sm" aria-disabled={!nextSize(size, 1)} onClick={() => resize(nextSize(size, 1))}>
            Larger
          </button>
          <span className="sr-only" role="status">
            Size {Math.round(size * 100)}%
          </span>
        </div>
      )}
      <main>
        {isEmpty && <p className="reading-empty">Nothing is written in it yet.</p>}
        {sheets.length > 0 && (
          <>
            <h2 className="sr-only">The script</h2>
            <div ref={paper} className="reading-paper">
              <Sheets sheets={sheets} profile={profile} watermark={watermark} />
            </div>
          </>
        )}
      </main>
    </div>
  );
}

/** Between two sheets. */
const GAP_PX = 16;

/** What comes out of a printer when whoever sent the script does not want that. */
const noPrinting = (from: string | null, profile: FormatProfile) =>
  sheetsOf([{ element: 'action', runs: [{ text: `This script is only for reading on the screen. Ask ${from ?? 'whoever sent it to you'} for a copy that can be printed.` }] }], profile, { title: '' }).sheets;

/** Shows the page that somebody is on, until they type another one. */
function GoToPage({ now, pages, onGo }: { now: number | null; pages: number; onGo: (page: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const go = (e: FormEvent) => {
    e.preventDefault();
    const page = Number(typed?.replace(/\D/g, ''));
    setTyped(null);
    if (page) onGo(Math.min(pages, page));
  };
  return (
    <form className="go-to-page" onSubmit={go}>
      <label htmlFor="go-to-page">Go to page</label>
      <input
        id="go-to-page"
        className="input"
        inputMode="numeric"
        enterKeyHint="go"
        autoComplete="off"
        placeholder="–"
        size={String(pages).length}
        value={typed ?? now ?? ''}
        onChange={(e) => setTyped(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => setTyped(null)}
      />
      <span>of {pages}</span>
    </form>
  );
}
