// Finished sheets as they come from `sheets()` in packages/shared: for versions, for printing and for readers. The PDF draws
// the same ones. What stands where is not decided here.
import { memo, type CSSProperties, type ReactNode } from 'react';
import { signsOf, WATERMARK_GREY, watermarkShape, type FormatProfile, type Sheet, type SheetRow, type TextRun } from '@writers-room/shared';
import './sheets.css';

/**
 * These are all as wide as they should be, with the accents behind them. They come from Courier Prime or, for example
 * ọ, ₦, Greek and Cyrillic, from Noto Sans Mono. Measured in both, see docs/decisions.md, Stage 4.
 */
const EVEN =
  /^(?:[\x20-\x7e\xa0-\xac\xae-\u01a1\u01a3-\u01c3\u01cd-\u01f0\u01f4-\u0236\u0384-\u03e1\u03f0-\u0467\u048a-\u0517\u1e00-\u1eff\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020\u2022\u2026\u2032\u2033\u2039\u203a\u20a0-\u20a7\u20a9-\u20ac\u2116\u2122\u2212][\u0300\u0301\u0303\u0304\u0308\u0309\u0323\u0329]*)*$/;

interface Piece {
  text: string;
  /** `box`: gets the room that was counted for it, wherever its letters come from. */
  is: 'even' | 'phrase' | 'box';
  cells: number;
}

/** Words of other scripts stay together with what stands between them. Otherwise nobody could find them, and Hebrew would run from left to right. */
function piecesOf(text: string): Piece[] {
  const out: Piece[] = [];
  for (const { from, to, cells } of signsOf(text)) {
    const sign = text.slice(from, to);
    const is = EVEN.test(sign) ? 'even' : /^\p{L}/u.test(sign) ? 'phrase' : 'box';
    const between = is === 'phrase' && out.at(-1)?.is === 'even' && out.at(-2)?.is === 'phrase' && !/\p{L}/u.test(out.at(-1)!.text) ? out.pop()! : null;
    const last = out.at(-1);
    if (last?.is === is && is !== 'box') {
      last.text += (between?.text ?? '') + sign;
      last.cells += (between?.cells ?? 0) + cells;
    } else out.push({ text: sign, is, cells });
  }
  return out;
}

function Letters({ text }: { text: string }): ReactNode {
  if (EVEN.test(text)) return text;
  return piecesOf(text).map(({ text, is, cells }, i) =>
    is === 'even' ? (
      text
    ) : (
      // Chinese, Japanese and Korean signs are square, and get the room of two letters.
      <span key={i} className={is === 'phrase' && cells === 2 * signsOf(text).length ? 'sign square' : 'sign'} style={{ width: `calc(${cells} * var(--cell))` }}>
        {text}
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
