// The title page of a file and ours: which words belong into which field, and what a field has room for.
import { isEmptyTitlePage, TITLE_PAGE_FIELDS, TITLE_PAGE_LABELS, TITLE_PAGE_LIMITS, titlePageText, USUAL_CREDIT, type TitlePage, type TitlePageField } from '../format/titlePage';
import type { ScriptFile } from './index';
import { tidyValue } from './script';

const DRAFT = /\b(?:draft|revis(?:ed|ion|ions)|shooting script|(?:version|polish|rewrite)(?=\W*(?:\d|$)))\b/i;
/** "1/2/2026", "2026-01-02", "3 May 2026", "3. Mai 2026", "May 3rd, 2026", "May 2026", "Spring 2026", "2026". */
const DATE = /^\W*(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}(?:st|nd|rd|th)?\.? \p{L}{3,12}\.?,? \d{4}|(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|spring|summer|autumn|fall|winter)\.?,? (?:\d{1,2}(?:st|nd|rd|th)?,? )?\d{4}|(?:19|20)\d\d)\W*$/iu;

export const isDay = (line: string) => DATE.test(line);
/** Whether a line that could be about anything is about the draft. */
export const isAboutDraft = (line: string) => DRAFT.test(line) || isDay(line);

/** Lines about the draft: its name, and its day. */
export function draftAndDate(lines: readonly string[]): Pick<TitlePage, 'draft' | 'date'> {
  const at = lines.findIndex(isDay);
  return { draft: lines.filter((_, i) => i !== at).join('\n'), date: lines[at] ?? '' };
}

const words = (text: string) => text.replace(/\s+/g, ' ').trim();

/** What a field has room for: all of it, or as many whole lines as possible, or the words at its beginning. */
function fit(field: TitlePageField, value: string): [kept: string, rest: string] {
  const { chars, lines: most } = TITLE_PAGE_LIMITS[field];
  // Empty lines go before any line has to share its place with another one.
  const text = value.split('\n').length > most ? value.replace(/\n+/g, '\n') : value;
  const whole = titlePageText(field, text);
  if (words(whole) === words(text)) return [whole, ''];
  const lines = text.split('\n');
  let count = 0;
  for (let length = -1; count < Math.min(most, lines.length); count++) {
    length += lines[count]!.length + 1;
    if (length > chars) break;
  }
  if (count) return [lines.slice(0, count).join('\n').trimEnd(), lines.slice(count).join('\n').trimStart()];
  const space = text.lastIndexOf(' ', chars);
  const cut = space > 0 ? space : /[\ud800-\udbff]/.test(text[chars - 1]!) ? chars - 1 : chars;
  return [text.slice(0, cut).trimEnd(), text.slice(cut).trimStart()];
}

/** The title page that was found in a file as ours can have it, and the words for which there is no room. */
export function fitTitlePage(found: TitlePage): { titlePage: TitlePage | null; rest: string[] } {
  const rest: string[] = [];
  const titlePage = Object.fromEntries(
    TITLE_PAGE_FIELDS.map((field) => {
      const [kept, more] = fit(field, tidyValue(found[field]));
      if (more) rest.push(`${TITLE_PAGE_LABELS[field]}: ${more}`);
      return [field, kept];
    }),
  ) as TitlePage;
  // Without a word of its own, ours says the same.
  if (titlePage.credit === USUAL_CREDIT && titlePage.authors) titlePage.credit = '';
  return { titlePage: isEmptyTitlePage(titlePage) ? null : titlePage, rest };
}

/** The title page as the sheet shows it: with the name of the project if it has no title, and with a line above the names, but only above names. */
export function titlePageForFile({ title, titlePage }: Pick<ScriptFile, 'title' | 'titlePage'>): TitlePage | null {
  if (!titlePage || isEmptyTitlePage(titlePage)) return null;
  const page = Object.fromEntries(TITLE_PAGE_FIELDS.map((field) => [field, tidyValue(titlePage[field])])) as TitlePage;
  return { ...page, title: page.title || tidyValue(title), credit: page.authors && (page.credit || USUAL_CREDIT) };
}
