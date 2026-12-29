// What happens to the copies of scripts in this browser when somebody signs out, or somebody else signs in.
import { leaveBrowser } from '../editor/browserCopy';

/** Words that somebody typed a moment ago are most likely still on their way to the server. */
const ON_THEIR_WAY_MS = 3_000;
const LOOK_AGAIN_MS = 300;
const LAST_PERSON = 'wr-last-person';

/** Words that have not reached the server when somebody wants to sign out. */
export interface Behind {
  /** The scripts of which this browser keeps such words. */
  titles: string[];
  /** The open page has some that nothing keeps, so they are lost when it is left. */
  inPage: boolean;
}

/** An open script can object to being left, see `Behind.inPage`: it listens for this event on the window and prevents it. */
export const LEAVING = 'wr:leaving';
const onlyInPage = () => !window.dispatchEvent(new Event(LEAVING, { cancelable: true }));

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** What is still behind after what was on its way has had its time. */
export async function whatIsBehind(look: () => Promise<Behind>, { online = () => navigator.onLine, wait = pause } = {}): Promise<Behind | null> {
  for (let left = ON_THEIR_WAY_MS; ; left -= LOOK_AGAIN_MS) {
    const behind = await look();
    if (!behind.titles.length && !behind.inPage) return null;
    if (left <= 0 || !online()) return behind;
    await wait(LOOK_AGAIN_MS);
  }
}

/**
 * Before somebody signs out: asks when words would stay behind, and removes the copies of theirs that the server has
 * as well. That needs the server, so it comes before the end of the session. False when they would rather stay.
 */
export async function readyToLeave(person: string, ask: (behind: Behind) => Promise<boolean>): Promise<boolean> {
  const look = async () => ({ titles: await leaveBrowser(person, { look: true }).then((r) => r.unsent, () => []), inPage: onlyInPage() });
  const behind = await whatIsBehind(look);
  if (behind && !(await ask(behind))) return false;
  await leaveBrowser(person).catch(console.error);
  return true;
}

/** Not everybody signs out before somebody else signs in here. What is left of the last person goes then. */
export async function afterTheLastPerson(person: string): Promise<void> {
  try {
    const last = localStorage.getItem(LAST_PERSON);
    if (last === person) return;
    if (last) await leaveBrowser(last);
    localStorage.setItem(LAST_PERSON, person);
  } catch (error) {
    // It is tried again when a page is opened next.
    console.error(error);
  }
}
