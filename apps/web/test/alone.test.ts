// Plays random sessions of one person alone and compares every step with a plain text and a perfect Undo.
// The same sessions every time. To look for rare faults, let it run longer with others:
//   ALONE_MINUTES=10 ALONE_FROM=5000 pnpm --filter @writers-room/web test alone
import { describe, expect, it } from 'vitest';
import { KINDS, plan, play, shrink, type Step } from './alone';

const minutes = Number(process.env.ALONE_MINUTES ?? 0);
const from = Number(process.env.ALONE_FROM ?? 1);
const SESSIONS = 60;

describe('one person alone', () => {
  it.each(Object.entries(KINDS))(
    '%s',
    (_name, kinds) => {
      const until = Date.now() + (minutes * 60_000) / Object.keys(KINDS).length;
      for (let seed = from; seed < from + SESSIONS || Date.now() < until; seed++) {
        const acts = plan(seed, kinds);
        if (!play(acts)) continue;
        const log: string[] = [];
        const found = play(shrink(acts), log);
        expect.fail(`seed ${seed}\n${log.join('\n')}\n=> ${found?.fault}`);
      }
      expect(true).toBe(true);
    },
    minutes * 60_000 + 60_000,
  );
});

/** What such sessions once found, as short as it gets. All of it is taken back at the end and done again. */
const FOUND: [what: string, ...steps: Step[]][] = [
  ['lines cut and put back: two of each', ['cut', 1, 1, 3, 0], ['paste', 1, 1], ['undo'], ['undo'], ['redo'], ['redo']],
  ['the end of a line and a heading, cut and put back', ['cut', 4, 5, 6, 2], ['+paste', 4, 5], ['undo'], ['redo']],
  ['dropped in front of what was cut, and that pasted', ['cut', 4, 5, 6, 0], ['+drop', 3, 0, 4, 8, 0, 0], ['paste', 4, 0], ['undo'], ['undo'], ['redo']],
  ['a line joined, and pasted in front of itself', ['cut', 5, 0, 6, 0], ['join', 4], ['paste', 3, 6], ['+cut', 2, 0, 5, 3], ['undo'], ['undo']],
  ['typed in after it was copied, and replaced', ['copy', 2, 3, 3, 6], ['paste', 3, 6], ['pasteOver', 7, 1, 7, 3], ['copy', 7, 0, 7, 1], ['type', 7, 1, '<1>'], ['+pasteOver', 7, 0, 8, 0], ['undo'], ['redo'], ['enter', 7, 7], ['+paste', 8, 0]],
  ['cut twice at once, and pasted higher up', ['cut', 3, 0, 5, 3], ['+cut', 1, 11, 3, 0], ['paste', 1, 3], ['undo'], ['redo']],
  ['pasted over what stood in front of it', ['cut', 4, 3, 6, 0], ['pasteOver', 3, 0, 4, 0], ['+cut', 3, 0, 5, 6], ['undo'], ['pasteOver', 3, 0, 4, 6]],
  ['pasted, cut with more, and pasted over that', ['cut', 4, 3, 6, 0], ['pasteOver', 3, 0, 4, 0], ['paste', 3, 0], ['+cut', 4, 0, 6, 3], ['undo'], ['pasteOver', 4, 0, 5, 6]],
  ['cut, joined and pasted in one go', ['cut', 2, 2, 5, 0], ['+join', 3], ['+pasteOver', 1, 6, 2, 8], ['undo'], ['redo'], ['undo']],
  ['a copy cut together with the lines below it', ['copy', 3, 0, 4, 0], ['paste', 5, 3], ['+cut', 6, 6, 7, 0], ['undo'], ['redo'], ['pasteOver', 5, 3, 6, 9], ['undo'], ['undo']],
  ['three steps there and back, and then something new', ['join', 6], ['cut', 1, 11, 3, 2], ['undo'], ['pasteOver', 3, 0, 3, 6], ['paste', 5, 0], ['+join', 4], ['cut', 3, 3, 5, 0], ['undo'], ['undo'], ['undo'], ['redo'], ['redo'], ['redo'], ['pasteOver', 2, 3, 4, 1], ['undo'], ['undo']],
  ['pasted over itself: Redo leaves the caret behind it', ['cut', 0, 4, 2, 0], ['cut', 3, 3, 4, 0], ['drop', 1, 0, 3, 6, 0, 4], ['pasteOver', 1, 5, 2, 0], ['undo'], ['redo']],
  ['pasted into the words that were pasted instead of others', ['copy', 1, 0, 3, 6], ['type', 3, 0, '<1>'], ['pasteOver', 1, 7, 3, 0], ['+paste', 1, 12], ['undo']],
  ['the same, and those words had been written into before', ['type', 1, 9, 'x'], ['undo'], ['copy', 1, 0, 3, 6], ['type', 3, 0, '<1>'], ['pasteOver', 1, 7, 3, 0], ['+paste', 1, 12], ['undo']],
  ['the same, and a letter in them had been erased', ['type', 1, 9, 'x'], ['erase', 1, 9, 1, 10], ['copy', 1, 0, 3, 6], ['type', 3, 0, '<1>'], ['pasteOver', 1, 7, 3, 0], ['+paste', 1, 12], ['undo']],
  ['every space replaced in what was pasted instead of something', ['copy', 2, 0, 3, 6], ['pasteOver', 0, 4, 2, 2], ['replace', ' ', '']],
  ['pasted twice into lines that were pasted themselves', ['element', 3, 'dialogue'], ['cut', 2, 0, 5, 3], ['paste', 0, 4], ['paste', 3, 1], ['paste', 1, 0]],
  ['lines cut, what was around them typed over, and pasted', ['cut', 2, 0, 4, 5], ['over', 1, 3, 3, 1, 'X'], ['over', 0, 2, 1, 6, 'Y'], ['paste', 0, 1]],
  ['a joined line cut into, and that pasted over the rest of it', ['erase', 3, 1, 5, 0], ['cut', 1, 4, 3, 2], ['pasteOver', 0, 2, 1, 6]],
  ['the whole script cut, and pasted behind a new word', ['cut', 0, 0, 6, 3], ['type', 0, 0, '<1>'], ['paste', 0, 3]],
  ['a script from elsewhere over almost everything, and as plain lines, which read the same', ['script', 0, 0, 4, 5, 0], ['other'], ['undo'], ['redo'], ['type', 1, 0, 'x']],
  ['a script into the middle of a line, as plain lines, and the caret goes somewhere else first', ['script', 1, 4, 1, 4, 1], ['select', 5, 0], ['other'], ['undo'], ['redo'], ['undo'], ['undo'], ['redo'], ['redo'], ['cut', 2, 0, 4, 1], ['paste', 1, 0]],
  ['half a heading over some words, and as a script', ['script', 1, 4, 4, 2, 3], ['other'], ['enter', 2, 3], ['undo'], ['undo'], ['undo'], ['redo']],
  ['the same with an empty line in it, and pasted where the word was', ['cut', 2, 0, 2, 3], ['cut', 0, 0, 6, 3], ['type', 0, 0, '<1>'], ['erase', 0, 0, 0, 3], ['paste', 0, 0]],
  ['pasted in the middle of a line, and into that again, so that a line break comes and goes there', ['cut', 0, 0, 1, 11], ['pasteOver', 0, 0, 1, 2], ['redo'], ['paste', 2, 3], ['enter', 0, 4], ['cut', 4, 3, 5, 0], ['pasteOver', 3, 2, 4, 0], ['+paste', 3, 5]],
  ['the same in fewer steps', ['copy', 0, 0, 1, 3], ['paste', 3, 5], ['over', 3, 4, 3, 9, 'xy'], ['+paste', 3, 5]],
  ['pasted into what was typed over something, and into that again', ['copy', 0, 0, 1, 3], ['over', 3, 4, 3, 6, 'xy'], ['+paste', 3, 5], ['paste', 4, 1]],
  ['two lines pasted over a letter that Undo has put back', ['cut', 6, 1, 6, 3], ['undo'], ['cut', 1, 0, 2, 3], ['pasteOver', 4, 1, 4, 2]],
  ['joined lines typed over, and pasted into that', ['copy', 0, 0, 1, 3], ['erase', 1, 11, 2, 0], ['over', 1, 0, 1, 14, 'xy'], ['+paste', 1, 1]],
  ['typed over, over a part of that and what comes behind it, and pasted into that', ['copy', 0, 0, 1, 3], ['over', 1, 0, 1, 3, 'xy'], ['over', 1, 1, 1, 10, 'xy'], ['+paste', 1, 2]],
  ['joined lines pasted over in the middle, all of that pasted over, and pasted into that', ['copy', 0, 0, 1, 3], ['erase', 0, 4, 1, 0], ['pasteOver', 0, 3, 0, 6], ['pasteOver', 0, 0, 1, 4], ['+paste', 0, 1]],
  ['typed, pasted over that, and pasted into that, all in one step', ['copy', 0, 0, 1, 3], ['type', 1, 1, '1'], ['+pasteOver', 1, 0, 1, 12], ['+paste', 2, 2]],
  ['pasted, pasted over a part of it, and pasted into that, all in one step', ['copy', 0, 0, 1, 3], ['paste', 1, 3], ['+pasteOver', 1, 4, 2, 0], ['+paste', 1, 5]],
];

it.each(FOUND)('%s', (_what, ...steps) => {
  const log: string[] = [];
  const found = play([...steps, ...steps.map((): Step => ['undo']), ...steps.map((): Step => ['redo'])], log);
  expect(found && `${log.join('\n')}\n=> ${found.fault}`).toBe(null);
});
