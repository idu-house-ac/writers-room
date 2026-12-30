// A script as a file for other programs. The PDF is made on the server (apps/server/src/pdf).
import type { PageSetup } from '../format/profiles';
import type { SheetLine } from '../format/sheets';
import type { TitlePage } from '../format/titlePage';

export const FILE_KINDS = ['pdf', 'fdx', 'fountain', 'txt'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** Everything that goes into a file. */
export interface ScriptFile {
  /** The name of the project. The title page can have another title. */
  title: string;
  lines: readonly SheetLine[];
  /** Null: without one. */
  titlePage: TitlePage | null;
  setup: PageSetup;
}

/** Pages in a PDF. No script has so many, and drawing them keeps the server busy. */
export const MOST_PAGES = 1_000;
/** Letters in a name that stands across every page. */
export const MOST_WATERMARK = 60;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** What the script is called on its title page, or else in the list of projects. */
export const titleOf = ({ title, titlePage }: Pick<ScriptFile, 'title' | 'titlePage'>): string => oneLine(titlePage?.title ?? '') || title;

/**
 * "The Long Night - Second draft.pdf". `version`: the name of the version it is made of. Without that, the draft on the title
 * page is taken, or else the day.
 */
export function fileName(script: Pick<ScriptFile, 'title' | 'titlePage'>, kind: FileKind, day: string, version?: string | null): string {
  const parts = [titleOf(script), oneLine(version || script.titlePage?.draft || '') || day];
  // No program can store a file with these in its name, and one that begins with a dot is hidden.
  const clean = parts.map((part) => oneLine(part.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, ' ')));
  const name = clean.filter(Boolean).join(' - ').replace(/^[. ]+/, '');
  return `${Array.from(name).slice(0, 120).join('').replace(/[. ]+$/, '') || 'Script'}.${kind}`;
}
