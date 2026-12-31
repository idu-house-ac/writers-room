// The finished pages, for everything that only shows them: the PDF, printing, versions in the history
// and the pages for readers. What stands where is worked out here and nowhere else.
import { pushRun, runsText, slicer, type TextRun } from '../script/runs';
import { shownText, type Align, type ElementType, type FormatProfile } from './elements';
import { paginate, type PaginationResult } from './pagination';
import { extractScenes } from './script';
import { isEmptyTitlePage, titlePageLines, type TitlePage } from './titlePage';
import { cellsOf } from './wrap';

export interface SheetLine {
  element: ElementType;
  runs: readonly TextRun[];
}

export interface SheetRow {
  /** Counted in lines from the top margin; the first one is 0. The page number stands above it. */
  row: number;
  /** Inches from the left edge of the paper. */
  xIn: number;
  /** As the page shows them, in capitals where it has some. */
  runs: TextRun[];
  kind: 'text' | 'more' | 'contd' | 'pageNumber' | 'sceneNumber' | 'titlePage';
  /** Which line of the script this belongs to. */
  line?: number;
  /** The line of the script goes on in the next row, behind a space or in the middle of a word. */
  goesOn?: 'space' | 'word';
}

export interface Sheet {
  /** Null on the title page. */
  number: number | null;
  rows: SheetRow[];
  /** The scenes that begin on this sheet, for the list of contents in a PDF. */
  scenes: { heading: string; row: number }[];
}

export interface SheetOptions {
  /** What the title page takes for a title when none is written on it. */
  title: string;
  /** Left out when it is null or nothing is written on it. */
  titlePage?: TitlePage | null;
  sceneNumbers?: boolean;
}

/** A part of a line as the page shows it. */
function shownRuns(profile: FormatProfile, element: ElementType, part: readonly TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const { text, marks } of part) pushRun(out, shownText(profile, element, text), marks);
  // Spaces at the end of a row hang over: they have no place on the page.
  for (let last = out.at(-1); last; last = out.at(-1)) {
    last.text = last.text.replace(/ +$/, '');
    if (last.text) break;
    out.pop();
  }
  return out;
}

export function sheets(lines: readonly SheetLine[], profile: FormatProfile, options: SheetOptions): { sheets: Sheet[]; result: PaginationResult } {
  const { page: paper, elements, continuation, sceneNumbers } = profile;
  const blocks = lines.map(({ element, runs }) => ({ type: element, text: runsText(runs) }));
  const result = paginate(blocks, profile);
  const scenes = new Map(extractScenes(blocks).map((scene) => [scene.block, scene]));
  const cells = (runs: readonly TextRun[]) => runs.reduce((sum, { text }) => sum + cellsOf(text), 0) / paper.charsPerInch;
  const left = (runs: readonly TextRun[], { leftIn, widthIn, align }: { leftIn: number; widthIn: number; align: Align }) =>
    align === 'left' ? leftIn : leftIn + (widthIn - cells(runs)) / (align === 'center' ? 2 : 1);

  /** The line that was cut last. A long one stands on several pages. */
  let cut: { block: number; part: ReturnType<typeof slicer> } | undefined;
  const out: Sheet[] = result.pages.map((page) => {
    const rows: SheetRow[] = [];
    const begins: Sheet['scenes'] = [];
    if (page.number > 1) {
      const runs = [{ text: `${page.number}.` }];
      // The middle of its line stands `pageNumberTopIn` below the edge of the paper.
      rows.push({ row: (paper.pageNumberTopIn - paper.topIn) * paper.linesPerInch - 0.5, xIn: paper.widthIn - paper.rightIn - cells(runs), runs, kind: 'pageNumber' });
    }
    let row = 0;
    for (const entry of page.entries) {
      const line = lines[entry.block]!;
      row += entry.blankBefore;
      if (entry.contdCue) rows.push({ row: row - 1, xIn: left([{ text: entry.contdCue }], elements.character), runs: [{ text: entry.contdCue }], kind: 'contd', line: entry.block });
      const scene = entry.charFrom === 0 ? scenes.get(entry.block) : undefined;
      if (scene) begins.push({ heading: scene.heading, row });
      if (scene && options.sceneNumbers) {
        const runs = [{ text: String(scene.number) }];
        rows.push({ row, xIn: sceneNumbers.leftIn, runs, kind: 'sceneNumber', line: entry.block });
        rows.push({ row, xIn: sceneNumbers.rightIn - cells(runs), runs, kind: 'sceneNumber', line: entry.block });
      }
      const length = blocks[entry.block]!.text.length;
      if (cut?.block !== entry.block) cut = { block: entry.block, part: slicer(line.runs) };
      for (const { start, end } of entry.lines) {
        const runs = shownRuns(profile, line.element, cut.part(start, end));
        const goesOn = end >= length ? undefined : blocks[entry.block]!.text[end - 1] === ' ' ? 'space' : 'word';
        if (runs.length) rows.push({ row, xIn: left(runs, elements[line.element]), runs, kind: 'text', line: entry.block, ...(goesOn && { goesOn }) });
        row++;
      }
      if (entry.more) {
        const runs = [{ text: continuation.more }];
        rows.push({ row, xIn: left(runs, elements.character), runs, kind: 'more', line: entry.block });
      }
    }
    return { number: page.number, rows, scenes: begins };
  });

  if (options.titlePage && !isEmptyTitlePage(options.titlePage)) {
    // Before anything is written there is only the title page.
    if (!blocks.some(({ text }) => text.trim())) out.length = 0;
    const rows = titlePageLines(options.titlePage, options.title, profile).map(({ row, xIn, text }): SheetRow => ({ row, xIn, runs: [{ text }], kind: 'titlePage' }));
    out.unshift({ number: null, rows, scenes: [] });
  }
  return { sheets: out, result };
}

/**
 * A name that stands across every page, behind the text: its middle is the middle of the paper, and it rises from the lower
 * left to the upper right. As long as there is room for on the diagonal, but not higher than an inch and a quarter.
 */
export function watermarkShape(text: string, { page }: FormatProfile): { sizePt: number; degrees: number; cells: number } {
  const cells = Math.max(1, cellsOf(text));
  /** For one point of its size. */
  const width = (cells * 72) / page.charsPerInch / page.fontSizePt;
  const diagonal = Math.hypot(page.widthIn, page.heightIn) * 72;
  return { sizePt: Math.min(90, (diagonal * 0.72) / width), degrees: (Math.atan2(page.heightIn, page.widthIn) * 180) / Math.PI, cells };
}

/** How dark it is, from 0 (black) to 1 (white). */
export const WATERMARK_GREY = 0.894;
