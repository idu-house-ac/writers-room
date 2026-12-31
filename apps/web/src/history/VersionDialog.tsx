import { startTransition, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { can, getProfile, runsText, sheets, type ProjectDetail, type SnapshotDetail } from '@writers-room/shared';
import { Dialog } from '../components/Dialog';
import { profileCss } from '../editor/pageStyles';
import { DownloadDialog } from '../files/DownloadDialog';
import { Fitted, fitInto, useRoom } from '../sheets/fit';
import { usePrintable } from '../sheets/print';
import { Sheets } from '../sheets/Sheets';
import { Comparison, ComparisonKey, fitComparison, sideName, TitlePageCompared, type Side } from './Comparison';
import { asShown, diffScripts, diffSummary } from './diff';
import { aboutPages, snapshotName } from './names';
import './history.css';

interface Restoring {
  canRestore: boolean;
  onRestore: (version: SnapshotDetail, byMouse: boolean) => void;
}

const PrintButton = () => (
  <button className="btn btn-sm" onClick={() => window.print()}>
    Print
  </button>
);

/** `called`: which one it is, where there are two. */
function RestoreButton({ version, called = 'this version', canRestore, onRestore }: { version: SnapshotDetail; called?: string } & Restoring) {
  if (!canRestore) return null;
  return (
    <button className="btn btn-primary btn-sm" onClick={(e) => onRestore(version, e.detail > 0)}>
      Restore {called}
    </button>
  );
}

/** What is scrolled. The arrow keys and Page Down work from the start. */
function useBody() {
  const [box, room] = useRoom<HTMLDivElement>();
  useEffect(() => box.current?.focus({ preventScroll: true }), [box]);
  return [box, room] as const;
}

/** False while a window opens. As long as only the beginning is drawn, it is there at once, however long the script is. */
function useAll(): boolean {
  const [all, setAll] = useState(false);
  useEffect(() => startTransition(() => setAll(true)), []);
  return all;
}

/** When the window gets another width, for example because a phone is turned, what somebody is reading stays in it. */
function useSamePlace(body: RefObject<HTMLElement | null>, zoom: number): void {
  const before = useRef(0);
  useLayoutEffect(() => {
    if (before.current) body.current!.scrollTop *= zoom / before.current;
    before.current = zoom;
  }, [body, zoom]);
}

export function PreviewDialog({ project, version, onClose, ...restoring }: { project: ProjectDetail; version: SnapshotDetail; onClose: () => void } & Restoring) {
  const profile = getProfile(project);
  const { title } = project;
  const drawn = useMemo(() => sheets(version.lines, profile, { title, titlePage: version.titlePage }).sheets, [version, profile, title]);
  const hasTitlePage = drawn[0]?.number === null;
  const isWritten = version.lines.some(({ runs }) => runsText(runs));
  usePrintable(() => ({ sheets: drawn, profile }));
  const [body, room] = useBody();
  const fit = fitInto(room, profile);
  useSamePlace(body, fit.zoom);
  const all = useAll();
  const [isDownloading, setDownloading] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      <Dialog title={`Preview: ${snapshotName(version)}`} onClose={onClose} wide="xl">
        <div className="row wrap version-tools">
          <span className="small muted">Read-only copy. {aboutPages(isWritten ? drawn.length - Number(hasTitlePage) : 0, hasTitlePage)}</span>
          <div className="grow" />
          {can(project.myRole, 'export') && (
            <button
              className="btn btn-sm"
              onClick={() => {
                setDone(null);
                setDownloading(true);
              }}
            >
              Download…
            </button>
          )}
          <PrintButton />
          <RestoreButton version={version} {...restoring} />
        </div>
        <div role="status">{done && <p className="notice">{done}</p>}</div>
        <div className="version-body" ref={body} tabIndex={0} role="region" aria-label="Pages of this version">
          {room > 0 && (
            <Fitted fit={fit} profile={profile}>
              <Sheets sheets={all ? drawn : drawn.slice(0, 3)} profile={profile} />
            </Fitted>
          )}
        </div>
      </Dialog>
      {isDownloading && (
        <DownloadDialog
          project={project}
          script={null}
          version={{ id: version.id, name: snapshotName(version), createdAt: version.createdAt }}
          onClose={(file) => {
            setDownloading(false);
            setDone(file ?? null);
          }}
        />
      )}
    </>
  );
}

/** With letters smaller than this, nobody can read two pages beside each other. */
const SMALLEST_SIDE_BY_SIDE = 0.5;

export function CompareDialog({ project, a, b, onClose, ...restoring }: { project: ProjectDetail; a: Side; b: Side; onClose: () => void } & Restoring) {
  const profile = getProfile(project);
  const [wantsSide, setWantsSide] = useState(false);
  const blocks = useMemo(() => diffScripts(asShown(a.lines, profile), asShown(b.lines, profile)), [a, b, profile]);
  const names = useMemo(() => [sideName(a), sideName(b)] as const, [a, b]);
  const summary = diffSummary(blocks);
  const [body, room] = useBody();
  const maySide = fitComparison(room, profile, true).zoom >= SMALLEST_SIDE_BY_SIDE;
  // The button answers at once, the lines a moment later.
  const wantsSideNow = useDeferredValue(wantsSide);
  const side = maySide && wantsSideNow;
  const fit = useMemo(() => fitComparison(room, profile, side), [room, profile, side]);
  useSamePlace(body, fit.zoom);
  const all = useAll();
  const shown = useMemo(() => (all ? blocks : blocks.slice(0, 100)), [all, blocks]);
  const place = useRef<{ line: string; top: number } | null>(null);
  /** What somebody is reading stays where it is in the window. */
  const lineUp = (isSide: boolean) => {
    const { top } = body.current!.getBoundingClientRect();
    const first = [...body.current!.querySelectorAll<HTMLElement>('[data-line]')].find((line) => line.getBoundingClientRect().bottom > top);
    place.current = first ? { line: first.dataset.line!, top: first.getBoundingClientRect().top } : null;
    setWantsSide(isSide);
  };
  useLayoutEffect(() => {
    const line = place.current && body.current!.querySelector(`[data-line="${place.current.line}"]`);
    if (line) body.current!.scrollTop += line.getBoundingClientRect().top - place.current!.top;
    place.current = null;
  }, [side, body]);
  const { widthIn } = profile.page;
  usePrintable(() => ({
    profile,
    content: (
      <div className="print-compared">
        <div className="head">
          <h1>{project.title}</h1>
          <p>
            Compared: {names[0]} → {names[1]}
          </p>
          <p>
            <ComparisonKey summary={summary} />
          </p>
        </div>
        <TitlePageCompared a={a} b={b} />
        <Comparison blocks={blocks} names={names} side={side} fit={side ? fitComparison((widthIn - 0.5) * 96, profile, true) : { zoom: 1, widthIn, cutLeftIn: 0 }} />
      </div>
    ),
  }));
  return (
    <Dialog title={`Compare: ${names[0]} → ${names[1]}`} onClose={onClose} wide="xl">
      <style>{profileCss(profile)}</style>
      <div className="row wrap version-tools">
        <span className="small muted">
          <ComparisonKey summary={summary} />
        </span>
        <div className="grow" />
        {maySide && (
          <div className="seg" role="group" aria-label="Layout">
            <button aria-pressed={!wantsSide} onClick={() => lineUp(false)}>
              Inline
            </button>
            <button aria-pressed={wantsSide} onClick={() => lineUp(true)}>
              Side by side
            </button>
          </div>
        )}
        <PrintButton />
        {a.version && <RestoreButton version={a.version} called={b.version ? names[0] : undefined} {...restoring} />}
      </div>
      <div className="version-body" ref={body} tabIndex={0} role="region" aria-label="What is different">
        {room > 0 && (
          <>
            <TitlePageCompared a={a} b={b} />
            <Comparison blocks={shown} names={names} side={side} fit={fit} />
          </>
        )}
      </div>
    </Dialog>
  );
}
