// What the list of reading links says about each of them.
import { isSentTo, type ReadLink } from '@writers-room/shared';
import { capital } from '../lib/accountWords';
import { dayOf, timeAgo } from '../lib/time';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** What somebody reads with a link. The draft that was made for them is called after them, which says nothing here. */
export const readsText = ({ draft }: Pick<ReadLink, 'draft'>): string => (!draft ? 'Always the newest script' : isSentTo(draft.name) ? `The script as it was on ${day(draft.createdAt)}` : draft.name);

/** "not opened yet", "opened once, 2 h ago", "opened 3 times, last yesterday". Nobody knows whether they have also read it. */
export function openedText({ opened, openedAt }: Pick<ReadLink, 'opened' | 'openedAt'>, now = Date.now()): string {
  if (!opened || !openedAt) return 'not opened yet';
  const last = dayOf(openedAt, now) === 'Yesterday' ? 'yesterday' : timeAgo(openedAt, now);
  return opened === 1 ? `opened once, ${last}` : `opened ${opened} times, last ${last}`;
}

/** How long a link works, or why it does not. */
export function stateText({ state, expiresAt, endedAt, createdBy, stoppedBy }: Pick<ReadLink, 'state' | 'expiresAt' | 'endedAt' | 'createdBy' | 'stoppedBy'>): string {
  const when = endedAt ? ` ${day(endedAt)}` : '';
  switch (state) {
    case 'works':
      return expiresAt ? `works until ${day(expiresAt)}` : 'works until you stop it';
    case 'over':
      return `ended${when}`;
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
