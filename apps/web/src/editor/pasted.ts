// What is said when text from another program was pasted that looks like a script, and the button to have it the other way.
import { nameOf, type FileLine } from '@writers-room/shared';
import { sameRuns, type Line } from '@writers-room/shared/script';
import type { Toast, ToastButton } from '../components/Toasts';
import type { Pasted } from './clipboard';
import type { OpenScript } from './collab';
import { OWN_ACTION } from './sync/undo';

/** So long the way to have it differently is offered, unless somebody goes on writing before. */
const OFFERED_S = 20;
/** What the button has done is only said in passing. */
const DONE_S = 8;

/** "3 scenes, 5 characters" */
export function countOf(script: readonly FileLine[]): string {
  const some = (count: number, what: string) => (count ? [`${count} ${what}${count > 1 ? 's' : ''}`] : []);
  const names = new Set(script.filter(({ element }) => element === 'character').map((line) => nameOf(line).toUpperCase()));
  return [...some(script.filter(({ element }) => element === 'sceneHeading').length, 'scene'), ...some(names.size, 'character')].join(', ');
}

/**
 * The headers of pages have words of their own, so the message says that they are gone. Page numbers, "(MORE)", "CONTINUED"
 * and the numbers of scenes are not worth a sentence: pages here have them by themselves.
 */
export function leftOutOf(headers: readonly string[]): string {
  if (!headers.length) return '';
  const words = headers.reduce((most, one) => (letters(one) > letters(most) ? one : most));
  const shown = words.length > MOST_SHOWN ? `${words.slice(0, MOST_SHOWN - 1).trimEnd()}…` : words;
  return headers.length > 1 ? ` Left out as page headers: “${shown}” and ${headers.length - 1} more.` : ` Left out as a page header: “${shown}”.`;
}
const MOST_SHOWN = 30;
const letters = (text: string) => text.replace(/\P{L}+/gu, '').length;

/**
 * Tells once that these lines are not as they are now any more, or that this person has done something else in the script
 * since (`mine`). What colleagues write elsewhere does not count.
 */
export function onceTouched({ script, binding }: Pick<OpenScript, 'script' | 'binding'>, ids: Pasted['ids'], reader: (mine: boolean) => void): () => void {
  const { doc } = script;
  const place = () => script.lines.findIndex(({ id }) => id === ids[0]);
  const from = place();
  const were = script.lines.slice(from, from + ids.length);
  const isSame = (now: Line | undefined, was: Line) => now === was || (now?.id === was.id && now.element === was.element && sameRuns(now.runs, was.runs));
  const look = (_update: Uint8Array, origin: unknown) => {
    const mine = origin === binding || origin === OWN_ACTION;
    const at = place();
    if (!mine && at >= 0 && were.every((was, i) => isSame(script.lines[at + i], was))) return;
    stop();
    reader(mine);
  };
  const stop = () => doc.off('update', look);
  doc.on('update', look);
  return stop;
}

interface Messages {
  stay: (text: string, seconds: number, button?: ToastButton, aside?: string) => Toast['id'];
  withoutButton: (id: Toast['id']) => void;
  close: (id: Toast['id']) => void;
}

/** `change`: takes the paste back and does this instead, as one step. False when nobody can write here now. `undoKey`: the keys for Undo on this computer. */
export function tellPasted(pasted: Pasted, open: Pick<OpenScript, 'script' | 'binding' | 'undo'>, change: (work: () => void) => boolean, { stay, withoutButton, close }: Messages, undoKey: string): void {
  const count = `${countOf(pasted.script)}.${leftOutOf(pasted.headers)}`;
  const run = async () => {
    stop();
    if (!change(pasted.other)) return;
    // In place of the message with the button, as the one about the next paste comes in place of this.
    stay(pasted.isScript ? 'Pasted as plain lines.' : `It is a script now: ${count}`, DONE_S);
  };
  const id = stay(
    pasted.isScript ? `Pasted as a script: ${count}` : 'Pasted as plain lines. It looks like a script.',
    OFFERED_S,
    { label: pasted.isScript ? 'Paste as plain lines' : 'Make it a script', run },
    `Esc and then Tab lead to the button. ${undoKey} takes back what was pasted.`,
  );
  const stop = onceTouched(open, pasted.ids, (mine) => (mine ? close : withoutButton)(id));
}
