import { isEmptyTitlePage, type LiveMessage, type SnapshotDetail, type SnapshotSummary, type TitlePage } from '@writers-room/shared';
import { pagesText } from '../lib/pages';
import { whenOf } from '../lib/time';

/** What a version is called in the list, where the day and the time stand next to it. */
export function snapshotTitle(s: SnapshotSummary): string {
  if (s.name) return s.name;
  return s.kind === 'pre_restore' ? 'Before restore' : s.kind === 'offline' ? `Own copy of ${s.createdBy?.name ?? 'somebody'}` : 'Automatic';
}

const when = (s: SnapshotSummary, now?: number) => whenOf(s.createdAt, s.sameMinute, now);

/** The same where it stands alone, for example at the top of a window. */
export const snapshotName = (s: SnapshotSummary, now?: number): string => `${snapshotTitle(s)} (${when(s, now)})`;

/** The same in the middle of a sentence. */
export function snapshotLabel(s: SnapshotSummary, now?: number): string {
  const label = s.name ?? (s.kind === 'pre_restore' ? 'the copy from before a restore' : s.kind === 'offline' ? `${s.createdBy?.name ?? 'somebody'}\u2019s own copy` : 'the automatic version');
  return `${label} (${when(s, now)})`;
}

/** What stands above the pages of a version. */
export function aboutPages(pages: number, hasTitlePage: boolean): string {
  if (!pages) return hasTitlePage ? 'Only a title page is written in it.' : 'Nothing is written in it.';
  return `${pagesText(pages, '')}${hasTitlePage ? ' and a title page' : ''}.`;
}

/** What becomes of the title page when somebody goes back to a version. `today`: the one that the script has now. */
function titlePageThen({ titlePage }: Pick<SnapshotDetail, 'titlePage'>, today: TitlePage | null): string {
  if (!isEmptyTitlePage(titlePage)) return ' Its title page comes back as well.';
  if (isEmptyTitlePage(today)) return '';
  return titlePage ? ' Its title page was empty, so what is on the title page now goes as well.' : ' The title page stays as it is today, because this version is from before there was one.';
}

/** What is asked before everybody gets an earlier version. */
export const goBackQuestion = (version: SnapshotDetail, today: TitlePage | null, now?: number): string =>
  `Restore ${snapshotLabel(version, now)}? Everybody in the project gets this version.${titlePageThen(version, today)} What is in the script now stays in History, under \u201cBefore restore\u201d.`;

/** What everybody who has the script open is told when somebody has gone back to a version. */
export function wentBack({ by, version, before }: Extract<LiveMessage, { type: 'restore' }>, now?: number): string {
  const who = before ? 'You' : by;
  // Whoever may not see versions is not told which one it is, nor where the others are.
  if (!version) return `${who} went back to an earlier version.`;
  return `${who} went back to ${snapshotLabel(version, now)}. What was there before is in History, under \u201cBefore restore\u201d.`;
}
