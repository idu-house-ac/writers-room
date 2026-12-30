// Draws finished sheets into a PDF. Where everything stands comes from `sheets()` in packages/shared, which the page view and
// the count of pages also come from; nothing is laid out here.
import { setImmediate as breathe } from 'node:timers/promises';
import PDFDocument from 'pdfkit';
import { cellsOf, WATERMARK_GREY, watermarkShape, type FormatProfile, type Sheet, type SheetRow } from '@writers-room/shared';
import { CELL_EM, courierOf, piecesOf, type Piece } from './fonts';

export interface PdfOptions {
  title: string;
  author?: string;
  /** Written across every page, behind the text. */
  watermark?: string | null;
  created?: Date;
}

const POINTS = 72;
/** The highest and the lowest letters of Courier Prime, in thousandths of 2.048 em, as browsers measure a line with it. */
const [ASCENT, DESCENT, EM] = [1600, 700, 2048];
/** So many sheets are drawn at a time. In between, the server looks after everybody else. */
const AT_ONCE = 4;

/** What pdfkit can do and its types do not say. */
type Doc = Omit<PDFKit.PDFDocument, 'outline' | 'text'> & {
  _font: { widths: number[] };
  page: { xobjects: Record<string, unknown> };
  outline: { addItem(title: string, options: { pageNumber: number; fit: boolean; left: number; top: number; zoom: number }): unknown };
  text(text: string, x: number, y: number, options: { lineBreak: false; baseline: 'alphabetic'; features?: { liga: false }; oblique?: number }): unknown;
  ref(data: object): { end(content: Buffer): void };
  addContent(content: string): unknown;
};

export async function writePdf(sheets: readonly Sheet[], profile: FormatProfile, { title, author, watermark, created }: PdfOptions): Promise<Buffer> {
  const { widthIn, heightIn, topIn, charsPerInch, linesPerInch, fontSizePt: size } = profile.page;
  const [width, height, cell, line] = [widthIn * POINTS, heightIn * POINTS, POINTS / charsPerInch, POINTS / linesPerInch];
  /** From the top of a line to the foot of its letters, as a browser puts them. */
  const foot = (line - ((ASCENT + DESCENT) / EM) * size) / 2 + (ASCENT / EM) * size;
  const doc = new PDFDocument({
    size: [width, height],
    margin: 0,
    autoFirstPage: false,
    pdfVersion: '1.7',
    lang: 'en-US',
    displayTitle: true,
    info: { Title: title, ...(author && { Author: author }), Creator: 'Writers Room', Producer: 'Writers Room', CreationDate: created ?? new Date() },
  } as PDFKit.PDFDocumentOptions) as unknown as Doc;
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', resolve);
    doc.on('error', reject);
  });

  const fonts = new Map<string, { widths: number[] }>();
  const use = ({ key, font }: Piece['face']) => {
    if (!fonts.has(key)) doc.registerFont(key, font as never);
    doc.font(key);
    fonts.set(key, doc._font);
  };

  const drawRow = ({ row, xIn, runs }: SheetRow) => {
    const y = topIn * POINTS + row * line + foot;
    let x = xIn * POINTS;
    for (const { text, marks = [] } of runs) {
      const [bold, italic] = [marks.includes('bold'), marks.includes('italic')];
      for (const piece of piecesOf(text, { bold, italic })) {
        use(piece.face);
        doc.fontSize(size * piece.size);
        const left = x + (piece.at + piece.shift) * cell;
        if (piece.wide !== 1) doc.save().scale(piece.wide, 1, { origin: [left, y] });
        doc.text(piece.text, left, y, {
          lineBreak: false,
          baseline: 'alphabetic',
          // The italic faces have "fi" and "fl" as one letter, which takes one place instead of two.
          ...(italic && /f[fil]/.test(piece.text) && { features: { liga: false } }),
          ...(piece.face.slant && { oblique: 11 }),
        });
        if (piece.wide !== 1) doc.restore();
      }
      const cells = cellsOf(text);
      if (marks.includes('underline')) {
        const { unitsPerEm, underlinePosition, underlineThickness } = courierOf(bold, false);
        const em = size / unitsPerEm;
        doc.rect(x, y - (underlinePosition + underlineThickness / 2) * em, cells * cell, underlineThickness * em).fill();
      }
      x += cells * cell;
    }
  };

  try {
    const mark = watermark ? watermarkOf(doc, watermark, profile) : null;
    for (const [i, sheet] of sheets.entries()) {
      if (i && i % AT_ONCE === 0) await breathe();
      doc.addPage();
      mark?.();
      doc.fillColor('black');
      sheet.rows.forEach(drawRow);
      for (const { heading, row } of sheet.scenes) {
        // pdfkit 0.21.0 measures `left` from the right edge, so this is the left one. Its next version turns that round: the
        // test looks at what is in the file.
        doc.outline.addItem(heading, { pageNumber: i, fit: false, left: width, top: Math.max(0, topIn * POINTS + (row - 1) * line), zoom: 0 });
      }
    }
    // A letter of Courier Prime is 0.59961 em wide, and Chrome cuts the widths in a file to whole thousandths: at the end of a
    // line that is a third of a point. With 600 every program puts every letter exactly where it belongs. pdfkit does not
    // document `widths`: the test that reads the places back looks after it.
    for (const [key, font] of fonts) if (key.startsWith('courier')) font.widths.fill(1000 * CELL_EM);
  } finally {
    // Without an end nobody would let go of what has been drawn.
    doc.end();
  }
  await done;
  return Buffer.concat(chunks);
}

/**
 * It is drawn as shapes and not as text, so it is not in
 * the way when somebody selects, copies or searches the script. The shapes are in the file once.
 */
function watermarkOf(doc: Doc, text: string, profile: FormatProfile): () => void {
  const { sizePt: size, degrees, cells } = watermarkShape(text, profile);
  const [width, height, angle] = [profile.page.widthIn * POINTS, profile.page.heightIn * POINTS, (degrees * Math.PI) / 180];
  const n = (value: number) => Number(value.toFixed(3));
  const [cos, sin] = [n(Math.cos(angle)), n(Math.sin(angle))];
  const out = [`${WATERMARK_GREY} g`, `${cos} ${sin} ${-sin} ${cos} ${n(width / 2)} ${n(height / 2)} cm`];
  for (const { text: signs, face, at, size: part, wide, shift } of piecesOf(text, { bold: true })) {
    const em = (size * part) / face.font.unitsPerEm;
    const { glyphs, positions } = face.font.layout(signs, { liga: false });
    let pen = (at + shift - cells / 2) * size * CELL_EM;
    glyphs.forEach((glyph, i) => {
      const { xAdvance, xOffset, yOffset } = positions[i]!;
      const point = (x: number, y: number) => `${n(pen + (xOffset + x) * em * wide)} ${n((yOffset + y) * em - size * 0.3)}`;
      let [px, py] = [0, 0];
      for (const { command, args } of glyph.path.commands) {
        const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = args;
        if (command === 'moveTo') out.push(`${point(a, b)} m`);
        else if (command === 'lineTo') out.push(`${point(a, b)} l`);
        // PDF has no curves with one handle.
        else if (command === 'quadraticCurveTo') out.push(`${point(px + (2 / 3) * (a - px), py + (2 / 3) * (b - py))} ${point(c + (2 / 3) * (a - c), d + (2 / 3) * (b - d))} ${point(c, d)} c`);
        else if (command === 'bezierCurveTo') out.push(`${point(a, b)} ${point(c, d)} ${point(e, f)} c`);
        else out.push('h');
        if (args.length) [px, py] = args.slice(-2) as [number, number];
      }
      pen += xAdvance * em * wide;
    });
  }
  out.push('f');
  const shapes = doc.ref({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, width, height], Resources: {} });
  shapes.end(Buffer.from(out.join('\n')));
  return () => {
    doc.page.xobjects.Watermark = shapes;
    doc.addContent(`q 1 0 0 -1 0 ${height} cm /Watermark Do Q`);
  };
}
