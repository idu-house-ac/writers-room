// Finished sheets as they come from `sheets()` in packages/shared: for versions, for printing and for readers. The PDF draws
// the same ones. What stands where is not decided here.
import { memo, type CSSProperties, type ReactNode } from 'react';
import { signsOf, WATERMARK_GREY, watermarkShape, type FormatProfile, type Sheet, type SheetRow, type TextRun } from '@writers-room/shared';
import './sheets.css';

/** Courier Prime has all of these. Whatever is not among them can come from another typeface, with letters of another width. */
const OWN = /^[\x20-\x7e\xa0-\xac\xae-\u017f\u2013\u2014\u2018-\u201a\u201c-\u201e\u2026\u20ac]*$/;

function Letters({ text }: { text: string }): ReactNode {
  if (OWN.test(text)) return text;
  // Every sign gets the room that was counted for it, wherever it comes from.
  return signsOf(text).map(({ from, to, cells }) =>
    OWN.test(text.slice(from, to)) ? (
      text.slice(from, to)
    ) : (
      <span key={from} className="sign" style={{ width: `calc(${cells} * var(--cell))` }}>
        {text.slice(from, to)}
      </span>
    ),
  );
}

const Run = ({ text, marks = [] }: TextRun) => (marks.length ? <span className={marks.join(' ')}><Letters text={text} /></span> : <Letters text={text} />);

/** `where` is what a screen reader takes for one paragraph. */
interface Paragraph {
  key: string;
  heading: boolean;
  /** Stands on the paper for the eyes only. */
  hidden: boolean;
  rows: SheetRow[];
}

/** The rows of one line of the script belong together. */
function paragraphsOf({ rows, scenes }: Sheet): Paragraph[] {
  const out: Paragraph[] = [];
  const headings = new Set(scenes.map(({ row }) => row));
  rows.forEach((row, i) => {
    const last = out.at(-1);
    if (row.kind === 'text' && last?.rows[0]!.kind === 'text' && last.rows[0]!.line === row.line) last.rows.push(row);
    else out.push({ key: `${row.kind} ${row.line ?? ''} ${i}`, heading: row.kind === 'text' && headings.has(row.row), hidden: row.kind !== 'text' && row.kind !== 'titlePage', rows: [row] });
  });
  return out;
}

const SheetView = memo(function SheetView({ sheet, watermark, profile }: { sheet: Sheet; watermark: string | null; profile: FormatProfile }) {
  const mark = watermark ? watermarkShape(watermark, profile) : null;
  return (
    <section className="sheet" aria-label={sheet.number === null ? 'Title page' : `Page ${sheet.number}`} data-page={sheet.number ?? 0}>
      {mark && (
        <div className={/\p{Extended_Pictographic}/u.test(watermark!) ? 'sheet-mark pictures' : 'sheet-mark'} aria-hidden="true" style={{ fontSize: `${mark.sizePt}pt`, transform: `translate(-50%, -50%) rotate(${-mark.degrees}deg)`, opacity: 1 - WATERMARK_GREY }}>
          {watermark}
        </div>
      )}
      {paragraphsOf(sheet).map(({ key, heading, hidden, rows }) => {
        const Tag = heading ? 'h3' : 'p';
        return (
          <Tag key={key} aria-hidden={hidden || undefined} className={rows[0]!.kind === 'text' ? undefined : `row-${rows[0]!.kind}`}>
            {rows.map(({ row, xIn, runs, goesOn }) => (
              <span key={row} className="row-of-text" style={{ '--row': row, left: `${xIn}in` } as CSSProperties}>
                {runs.map((run, i) => (
                  <Run key={i} {...run} />
                ))}
                {goesOn === 'space' && ' '}
              </span>
            ))}
          </Tag>
        );
      })}
    </section>
  );
});

export function Sheets({ sheets, profile, watermark = null }: { sheets: readonly Sheet[]; profile: FormatProfile; watermark?: string | null }) {
  const { widthIn, heightIn, topIn, linesPerInch, charsPerInch, fontSizePt } = profile.page;
  const paper = { '--sheet-width': `${widthIn}in`, '--sheet-height': `${heightIn}in`, '--sheet-top': `${topIn}in`, '--line': `calc(1in / ${linesPerInch})`, '--cell': `calc(1in / ${charsPerInch})`, fontSize: `${fontSizePt}pt` } as CSSProperties;
  return (
    <div className="sheets" style={paper}>
      {sheets.map((sheet, i) => (
        <SheetView key={i} sheet={sheet} watermark={watermark} profile={profile} />
      ))}
    </div>
  );
}
