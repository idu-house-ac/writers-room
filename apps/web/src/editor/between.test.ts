// @vitest-environment jsdom
// Writes random scenes in the middle of a script. The same keys have to give the same lines there as at the end of it,
// and what was there before has to stay as it is.
import { expect, it } from 'vitest';
import type { ElementType } from '@writers-room/shared';
import { page } from '../../test/editor';
import { random } from '../../test/simulate';

/** Behind every action line stands something else. */
const OLD: [ElementType, string][] = [
  ['sceneHeading', 'INT. KITCHEN - NIGHT'],
  ['action', 'A tap drips.'],
  ['action', 'The door opens.'],
  ['character', 'TOMAS'],
  ['dialogue', 'Hello.'],
  ['action', 'He sits.'],
  ['sceneHeading', 'EXT. YARD - DAY'],
  ['action', 'Rain.'],
  ['transition', 'CUT TO:'],
  ['sceneHeading', 'INT. BARN - SAME TIME'],
  ['action', 'Dark.'],
  ['dialogue', 'Who is there?'],
  ['action', 'Steps.'],
  ['parenthetical', '(aside)'],
  ['dialogue', 'Nobody.'],
  ['action', 'Silence.'],
  ['dialogue', 'Anybody?'],
  ['action', 'The end.'],
];
const WORDS = ['tom', 'TOMAS', 'tomas ', 'ann', 'int. ', 'ext bar', 'int. kit', 'int. barn', ' - ', 'n', 'day', 'same', 'She waits.', 'Hello', '(', '(beat)', 'softly', ' (v', 'Cut to:', 'Fade out.', 'CUT TO:', ' '];
/** They look something up in an older line, and come back. */
const AWAY = 'Away';
/** What people do one after the other. */
const PIECES = [
  ['int. kit', 'Enter', 'n', 'Enter'],
  ['int. barn - same', 'Enter', 'She waits.', 'Enter'],
  ['ext. yard', 'Tab', 'd', 'Tab'],
  ['Tab', 'to', 'Enter', 'Hello', 'Enter'],
  ['Tab', 'tomas', 'Enter', '(beat)', 'Enter', 'Hello', 'Enter'],
  ['Tab', 'tom', 'Tab', 'softly', 'Enter'],
  ['Tab', 'to', 'Enter', 'Backspace', 'Enter'],
  ['Tab', 'to', AWAY, 'Enter', 'Hello', 'Enter'],
  ['int. barn - ', AWAY, 'n', 'Enter', 'She waits.', 'Tab'],
];
const KEYS = ['Enter', 'Enter', 'Enter', 'Tab', 'Tab', 'Shift+Enter', 'ArrowDown', 'Escape', 'Backspace', AWAY];

const SESSIONS = Number(process.env.BETWEEN_SESSIONS ?? 40);
const FROM = Number(process.env.BETWEEN_FROM ?? 1);

/** Writes behind the last line, or behind another action line. Gives what is new, as "element text". */
async function write(row: number, steps: readonly string[]): Promise<string[]> {
  const p = await page(...OLD);
  p.goTo(row, OLD[row]![1].length);
  p.press('Enter');
  /** The place of the caret, counted from the first new line. */
  const line = () => p.reads.findIndex((each) => each.includes('|')) - row - 1;
  for (const step of steps) {
    if (step === 'Backspace') {
      // Not into what was there before.
      if (line() > 0 || !p.reads[row + 1]!.includes(' |')) p.erase(1);
    } else if (step === AWAY) {
      const { $head } = p.view.state.selection;
      // Whoever comes back to a speech adds to it, and goes on in the speech below, also when that is an older one.
      if ($head.parent.attrs.element === 'dialogue') continue;
      const back = [$head.index(0), $head.parentOffset] as const;
      p.goTo(0, 3);
      p.goTo(...back);
    } else if (KEYS.includes(step)) p.press(step.replace('Shift+', ''), { shiftKey: step.startsWith('Shift') });
    else p.type(step);
  }
  const count = p.reads.length - OLD.length;
  const old = [...p.reads.slice(0, row + 1), ...p.reads.slice(row + 1 + count)];
  expect(old, `row ${row}: ${JSON.stringify(steps)}`).toEqual(OLD.map(([element, text]) => `${element} ${text}`));
  return p.reads.slice(row + 1, row + 1 + count);
}

it('what is written between older lines is what it would be at the end, and leaves them alone', async () => {
  const last = OLD.length - 1;
  const rows = OLD.flatMap(([element], row) => (element === 'action' && row < last ? [row] : []));
  for (let seed = FROM; seed < FROM + SESSIONS; seed++) {
    const next = random(seed);
    const pick = <T,>(all: readonly T[]) => all[Math.floor(next() * all.length)]!;
    const steps = Array.from({ length: 2 + Math.floor(next() * 8) }, () => (next() < 0.3 ? pick(PIECES) : [pick(next() < 0.5 ? WORDS : KEYS)])).flat();
    const row = pick(rows);
    expect(await write(row, steps), `seed ${seed}, row ${row}: ${JSON.stringify(steps)}`).toEqual(await write(last, steps));
  }
}, 120_000);
