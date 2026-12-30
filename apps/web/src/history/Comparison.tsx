// Two versions of a script compared, on the screen and on paper.
import { memo, type CSSProperties, type ReactNode } from 'react';
import { isEmptyTitlePage, type FormatProfile, type SheetLine, type SnapshotDetail, type TextRun, type TitlePage } from '@writers-room/shared';
import { fitInto, type Fit } from '../sheets/fit';
import { diffTitlePages, type DiffBlock, type Piece } from './diff';
import { snapshotLabel, snapshotName } from './names';

/** One of the two: a version, or the script as it is now. */
export interface Side {
  /** Null: the script as it is now. */
  version: SnapshotDetail | null;
  lines: readonly SheetLine[];
  titlePage: TitlePage | null;
}

export const sideName = ({ version }: Side) => (version ? snapshotName(version) : 'the script now');

/** Between the two versions when they stand side by side, see history.css. */
const GAP_IN = 1;

/** What there is room for in a width. Side by side, each of the two gets half of it. */
export function fitComparison(roomPx: number, profile: FormatProfile, side: boolean): Fit {
  if (!side) return fitInto(roomPx, profile);
  // Without the white at the sides, so that the letters are as large as they can be.
  const { widthIn, cutLeftIn } = fitInto(0, profile);
  return { widthIn, cutLeftIn, zoom: Math.min(1, Math.floor((roomPx / ((2 * widthIn + GAP_IN) * 96)) * 1000) / 1000) };
}

const Words = ({ runs }: { runs: readonly TextRun[] }): ReactNode =>
  runs.map(({ text, marks = [] }, i) =>
    marks.length ? (
      <span key={i} className={marks.map((mark) => `mark-${mark}`).join(' ')}>
        {text}
      </span>
    ) : (
      text
    ),
  );

function PieceView({ piece: { op, runs, was }, old }: { piece: Piece; old: boolean }) {
  if (op === 'add') return <ins className="diff-ins"><Words runs={runs} /></ins>;
  if (op === 'del') return <del className="diff-del"><Words runs={runs} /></del>;
  if (op === 'marks') return <span className="diff-marks"><Words runs={old ? was! : runs} /></span>;
  return <Words runs={runs} />;
}

/** `which`: everything in one line, or only what stands on the left or on the right. */
const Line = memo(function Line({ block: { op, element, pieces, marks }, which, number }: { block: DiffBlock; which: 'both' | 'old' | 'new'; number: number }) {
  if ((which === 'old' && op === 'add') || (which === 'new' && op === 'del')) return null;
  const Tag = element === 'sceneHeading' ? 'h3' : 'p';
  const shown = pieces.filter((piece) => piece.op !== (which === 'old' ? 'add' : which === 'new' ? 'del' : null));
  return (
    <Tag className={`el el-${element}${op === 'add' || op === 'del' ? ` diff-${op}` : ''}`} data-line={number} style={which === 'both' ? undefined : { gridArea: `${number + 2} / ${which === 'old' ? 1 : 2}` }}>
      {shown.map((piece, i) => (
        <PieceView key={i} piece={piece} old={which === 'old'} />
      ))}
      {!shown.length && ' '}
      {marks.length > 0 && which !== 'old' && <span className="diff-tag">formatting: {marks.join(', ')}</span>}
    </Tag>
  );
});

/** The lines of both. Side by side, the two of a line begin at the same height. */
export const Comparison = memo(function Comparison({ blocks, names, side, fit: { zoom, widthIn, cutLeftIn } }: { blocks: readonly DiffBlock[]; names: readonly [string, string]; side: boolean; fit: Fit }) {
  const style = { zoom, '--cut-left': `${cutLeftIn}in`, '--shown-width': `${widthIn}in`, width: `${side ? 2 * widthIn + GAP_IN : widthIn}in` } as CSSProperties;
  if (!side)
    return (
      <div className="paper compared" style={style}>
        {blocks.map((block, i) => (
          <Line key={i} block={block} which="both" number={i} />
        ))}
      </div>
    );
  return (
    <div className="paper compared side-by-side" style={style}>
      {names.map((name, i) => (
        <div key={i} className="whose">
          {name}
        </div>
      ))}
      {blocks.map((block, i) => [<Line key={`${i} old`} block={block} which="old" number={i} />, <Line key={`${i} new`} block={block} which="new" number={i} />])}
    </div>
  );
});

/** What is different on the title page. Nothing when it is the same. */
export function TitlePageCompared({ a, b }: { a: Side; b: Side }) {
  const without = [a, b].find(({ version, titlePage }) => version && !titlePage)?.version;
  const changes = diffTitlePages(a.titlePage, b.titlePage);
  // A version without one does not say that somebody has taken it away.
  const isMissing = without && ![a, b].every(({ titlePage }) => isEmptyTitlePage(titlePage));
  if (!changes.length && !isMissing) return null;
  return (
    <section className="card compared-title" aria-label="Title page">
      <h3>Title page</h3>
      {isMissing && <p>When {snapshotLabel(without)} was made, nobody had written a title page yet.</p>}
      {changes.length > 0 && (
        <dl>
          {changes.map(({ label, was, now }) => [
            <dt key={`${label} label`}>{label}</dt>,
            <dd key={label}>
              {was && <del className="diff-del">{was}</del>}
              {was && now && (/\n/.test(was + now) ? '\n' : ' → ')}
              {now && <ins className="diff-ins">{now}</ins>}
            </dd>,
          ])}
        </dl>
      )}
    </section>
  );
}

/** What the colours mean, and how much is different. */
export function ComparisonKey({ summary }: { summary: string }) {
  return (
    <>
      <span className="diff-key">
        <span className="diff-ins">added</span> <span className="diff-del">removed</span> <span className="diff-marks">formatting</span>
      </span>{' '}
      {summary}
    </>
  );
}
