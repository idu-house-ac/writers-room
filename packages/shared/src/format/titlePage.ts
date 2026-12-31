// The title page: what its fields are, and where they stand on the sheet. The places are those of the
// template that comes with Final Draft 13: the title a third of the way down, contact at the bottom
// left, draft and date at the bottom right.
import type { FormatProfile } from './elements';
import { linesPerPage } from './elements';
import { cellsOf, wrapText } from './wrap';

export const TITLE_PAGE_FIELDS = ['title', 'credit', 'authors', 'basedOn', 'draft', 'date', 'contact'] as const;
export type TitlePageField = (typeof TITLE_PAGE_FIELDS)[number];
export type TitlePage = Record<TitlePageField, string>;

export const EMPTY_TITLE_PAGE: TitlePage = { title: '', credit: '', authors: '', basedOn: '', draft: '', date: '', contact: '' };

/** What stands above the names when nothing else was chosen. */
export const USUAL_CREDIT = 'Written by';

/** How much goes into a field: characters, and lines. With these everything has room on one sheet. */
export const TITLE_PAGE_LIMITS: Record<TitlePageField, { chars: number; lines: number }> = {
  title: { chars: 200, lines: 3 },
  credit: { chars: 60, lines: 1 },
  authors: { chars: 240, lines: 5 },
  basedOn: { chars: 240, lines: 5 },
  draft: { chars: 75, lines: 3 },
  date: { chars: 50, lines: 1 },
  contact: { chars: 400, lines: 10 },
};

/** What the fields are called wherever people see them. */
export const TITLE_PAGE_LABELS: Record<TitlePageField, string> = {
  title: 'Title',
  credit: 'Line above the names',
  authors: 'Names',
  basedOn: 'Based on',
  draft: 'Draft',
  date: 'Date',
  contact: 'Contact',
};

const withoutHalf = (text: string) => text.replace(/[\uD800-\uDBFF]$/, '');

/** Without control characters and halves of signs. Of a very long text, only the beginning is looked at. */
export const titlePageLetters = (value: string): string =>
  value
    .slice(0, 10_000)
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    .replace(/\t/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '')
    // The database refuses them.
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');

/**
 * A field as it is stored while somebody types in it: with the space at the end that the next word goes behind, but without
 * control characters and without more than there is room for.
 */
export const titlePageTyped = (field: TitlePageField, value: string): string => titlePageRoom(field, '', value, Infinity);

/**
 * As much of what somebody puts into a field as there is room for beside what is in it already: characters, and lines.
 */
export function titlePageRoom(field: TitlePageField, beside: string, value: string, lines = TITLE_PAGE_LIMITS[field].lines): string {
  const text = withoutHalf(titlePageLetters(value).slice(0, Math.max(0, TITLE_PAGE_LIMITS[field].chars - beside.length)));
  const more = Math.max(0, lines - beside.split('\n').length);
  return text.split('\n').slice(0, more + 1).join('\n');
}

/** A field as it goes onto paper, into versions and files, whatever somebody has typed or sent. */
export function titlePageText(field: TitlePageField, value: unknown): string {
  if (typeof value !== 'string') return '';
  const { chars, lines } = TITLE_PAGE_LIMITS[field];
  const text = titlePageTyped(field, value)
    .split('\n')
    .map((line) => line.trimEnd());
  // What is behind the last line that has room is not thrown away, it goes on in that line.
  const kept = text.length > lines ? [...text.slice(0, lines - 1), text.slice(lines - 1).filter(Boolean).join(' ')] : text;
  return withoutHalf(kept.join('\n').slice(0, chars)).trimEnd();
}

export const titlePageOf = (fields: Partial<Record<TitlePageField, unknown>> | null | undefined): TitlePage =>
  Object.fromEntries(TITLE_PAGE_FIELDS.map((field) => [field, titlePageText(field, fields?.[field])])) as TitlePage;

export const isEmptyTitlePage = (page: TitlePage | null | undefined): boolean => !page || TITLE_PAGE_FIELDS.every((field) => !page[field].trim());

export const sameTitlePage = (a: TitlePage | null | undefined, b: TitlePage | null | undefined): boolean => TITLE_PAGE_FIELDS.every((field) => (a?.[field] ?? '') === (b?.[field] ?? ''));

/** A line of text on the title page. */
export interface TitleLine {
  /** Counted from the top margin; the first one is 0. */
  row: number;
  /** Inches from the left edge of the paper. */
  xIn: number;
  text: string;
}

/** Rows between the title and the credit, the credit and the names, the names and what it is based on. */
const GAPS = { credit: 4, authors: 2, basedOn: 4 };
/** The same when there is so much text that it would not fit otherwise. */
const NARROW = { credit: 2, authors: 1, basedOn: 2 };
const TITLE_ROW = 17;
/** Characters in a row. The two blocks at the bottom stand beside each other. */
const CONTACT_CHARS = 35;
const DRAFT_CHARS = 24;

/** Where everything stands. `title`: the name of the project, for a title page on which no title was written. */
export function titlePageLines(page: TitlePage, title: string, profile: FormatProfile): TitleLine[] {
  const { page: paper } = profile;
  const rows = linesPerPage(profile);
  const { charsPerInch, leftIn, rightIn, widthIn } = paper;
  const inches = (text: string) => cellsOf(text) / charsPerInch;
  const wrapped = (text: string, chars: number) => (text.trim() ? text.split('\n').flatMap((line) => wrapText(line, chars).map((part) => part.text)) : []);
  // Centred on the paper and not between the margins.
  const chars = Math.floor((widthIn - 2 * leftIn) * charsPerInch);

  /** From the title downwards, counted from the title. */
  const arrange = (gaps: typeof GAPS): Omit<TitleLine, 'xIn'>[] => {
    const lines: Omit<TitleLine, 'xIn'>[] = [];
    const add = (text: string, gap: number) => {
      const from = lines.length ? lines[lines.length - 1]!.row + gap : 0;
      wrapped(text, chars).forEach((line, i) => lines.push({ row: from + i, text: line }));
    };
    add(page.title.trim() ? page.title : title, 0);
    if (page.authors.trim()) {
      add(page.credit.trim() ? page.credit : USUAL_CREDIT, gaps.credit);
      add(page.authors, gaps.authors);
    }
    add(page.basedOn, gaps.basedOn);
    return lines;
  };

  const contact = wrapped(page.contact, CONTACT_CHARS);
  const draft = [...wrapped(page.draft, DRAFT_CHARS), ...wrapped(page.date, DRAFT_CHARS)];
  const bottom = Math.max(contact.length, draft.length);
  /** The row for the title: when there is a lot, it goes up as far as it has to. */
  const topOf = (lines: readonly { row: number }[]) => Math.min(TITLE_ROW, rows - (bottom && bottom + 1) - 1 - (lines.at(-1)?.row ?? 0));
  let middle = arrange(GAPS);
  if (topOf(middle) < 0) middle = arrange(NARROW);
  const top = Math.max(0, topOf(middle));

  return [
    ...middle.map(({ row, text }) => ({ row: top + row, xIn: (widthIn - inches(text)) / 2, text })),
    ...contact.map((text, i) => ({ row: rows - contact.length + i, xIn: leftIn, text })),
    ...draft.map((text, i) => ({ row: rows - draft.length + i, xIn: widthIn - rightIn - inches(text), text })),
  ].filter(({ text }) => text.trim());
}
