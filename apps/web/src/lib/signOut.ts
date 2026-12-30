// What happens to the copies of scripts in this browser when somebody signs out, or somebody else signs in.
import { keptScripts, leaveBrowser, removeCopies, sentCopies } from '../editor/browserCopy';

/** Words that somebody typed a moment ago are most likely still on their way to the server. */
const ON_THEIR_WAY_MS = 3_000;
const LOOK_AGAIN_MS = 300;
const LAST_PERSON = 'wr-last-person';
/** Nobody waits longer than this for their script because of what the last person has left here. */
const CLEARING_MS = 4_000;

/** Words that have not reached the server when somebody wants to sign out. */
export interface Behind extends PageBehind {
  /** The scripts of which this browser keeps such words. */
  titles: string[];
}
export interface PageBehind {
  /** The open page has some that nothing keeps, so they are lost when it is left. */
  inPage: boolean;
  /** What is half-written in its comments. It is lost as well, and nobody but its writer can send it. */
  comment?: string;
  /** That is on its way to the server. */
  sending?: boolean;
}

/**
 * An open script can object to being left: it listens for this event on the window and prevents it, see `inPage`. What is
 * half-written in its comments goes into `detail.comment`.
 */
export const LEAVING = 'wr:leaving';
function onlyInPage(): PageBehind {
  const event = new CustomEvent<PageBehind>(LEAVING, { cancelable: true, detail: { inPage: false } });
  const inPage = !window.dispatchEvent(event);
  return { ...event.detail, inPage };
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** What is still behind after what was on its way has had its time. */
export async function whatIsBehind(look: () => Promise<Behind>, { online = () => navigator.onLine, wait = pause } = {}): Promise<Behind | null> {
  for (let left = ON_THEIR_WAY_MS; ; left -= LOOK_AGAIN_MS) {
    const behind = await look();
    // Waiting does not help a comment that nobody has sent.
    if (!behind.titles.length && !behind.inPage && !(behind.comment && behind.sending)) return behind.comment ? behind : null;
    if (left <= 0 || !online()) return behind;
    await wait(LOOK_AGAIN_MS);
  }
}

/**
 * Before somebody signs out: asks when words would stay behind. Null when they would rather stay. What comes back is to be
 * called once they are signed out, and removes the copies that the server has as well. Which ones these are has to be
 * asked before, while they are signed in. But signing out can fail, and then nothing may have changed.
 */
export async function readyToLeave(person: string, ask: (behind: Behind) => Promise<boolean>): Promise<(() => Promise<void>) | null> {
  const look = async () => ({ titles: await leaveBrowser(person, { look: true }).then((r) => r.unsent, () => []), ...onlyInPage() });
  const behind = await whatIsBehind(look);
  if (behind && !(await ask(behind))) return null;
  const sent = await sentCopies(await keptScripts());
  return () => clear(() => removeCopies(sent));
}

/** One tab after the other. Some browsers have nothing for that, then this one does not wait for the others. */
const oneTabAtATime = async (work: () => Promise<void>): Promise<void> => (navigator.locks ? navigator.locks.request(LAST_PERSON, work) : work());

let clearing: Promise<void> = Promise.resolve();
const clear = (work: () => Promise<void>): Promise<void> => (clearing = oneTabAtATime(work).catch(console.error));

/** Not everybody signs out before somebody else signs in here. What is left of the last person goes then. */
export const afterTheLastPerson = (person: string): Promise<void> =>
  clear(async () => {
    const last = localStorage.getItem(LAST_PERSON);
    if (last === person) return;
    if (last) await leaveBrowser(last);
    localStorage.setItem(LAST_PERSON, person);
    // When this does not work, it is tried again when a page is opened next.
  });

/** Until then a script that somebody opens would lose its new copy again, together with those of the last person. */
export const lastPersonIsGone = (): Promise<void> => Promise.race([clearing.then(() => oneTabAtATime(async () => undefined)).catch(() => undefined), pause(CLEARING_MS)]);
