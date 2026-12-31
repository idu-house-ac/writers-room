// What the list of reading links says about each of them.
import { isSentTo, type ReadLink } from '@writers-room/shared';
import { capital } from '../lib/accountWords';
import { DAY_MS, dayOf, shortDay as day, timeAgo } from '../lib/time';

/** The last day on which somebody can open a link from the morning to the evening, also in another part of the world. The server lets it work for two days longer than was chosen. */
const lastDay = (expiresAt: string, now: number) => day(Date.parse(expiresAt) - 2 * DAY_MS, now);

/** What somebody reads with a link. The draft that was made for them is called after them, which says nothing here. */
export const readsText = ({ draft }: Pick<ReadLink, 'draft'>, now = Date.now()): string => (!draft ? 'Always the newest script' : isSentTo(draft.name) ? `The script as it was on ${day(draft.createdAt, now)}` : draft.name);

/** "not opened yet", "opened once, 2 h ago", "opened 3 times, last yesterday". Nobody knows whether they have also read it. */
export function openedText({ opened, openedAt }: Pick<ReadLink, 'opened' | 'openedAt'>, now = Date.now()): string {
  if (!opened || !openedAt) return 'not opened yet';
  const last = dayOf(openedAt, now) === 'Yesterday' ? 'yesterday' : timeAgo(openedAt, now);
  return opened === 1 ? `opened once, ${last}` : `opened ${opened} times, last ${last}`;
}

/** How long a link works, or why it does not. */
export function stateText({ state, expiresAt, endedAt, createdBy, stoppedBy }: Pick<ReadLink, 'state' | 'expiresAt' | 'endedAt' | 'createdBy' | 'stoppedBy'>, now = Date.now()): string {
  const when = endedAt ? ` ${day(endedAt, now)}` : '';
  switch (state) {
    case 'works':
      return expiresAt ? `works until ${lastDay(expiresAt, now)}` : 'works until you stop it';
    case 'over':
      return expiresAt ? `worked until ${lastDay(expiresAt, now)}` : 'ended';
    case 'stopped':
      return `stopped${stoppedBy ? ` by ${stoppedBy.name}` : ''}${when}`;
    case 'maker':
      return `ended${when}, because ${createdBy.name} was no longer an Owner`;
    case 'backup':
      return `ended${when}, when a backup was put back`;
    case 'broken':
      return 'does not work any more. Make a new one';
  }
}

/** What somebody sees with this link that is not the usual. */
export const withText = ({ titlePage, watermark, buttons }: Pick<ReadLink, 'titlePage' | 'watermark' | 'buttons'>): string =>
  capital([...(titlePage ? [] : ['without the title page']), ...(watermark ? [`“${watermark}” across every page`] : []), ...(buttons ? [] : ['no buttons for downloading and printing'])].join(' · '));
