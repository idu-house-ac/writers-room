// The same script has to come out with the same pages as long as PAGE_RULES stays the same: the numbers of pages that are
// stored were counted with it, and pages that are open in two browsers draw their own page breaks.
import { expect, it } from 'vitest';
import { getProfile, HEADING_SPACES, PAGE_RULES } from '../src/format/profiles';
import { paginate, type ScriptBlock } from '../src/format/pagination';

const WORDS = 'the rain window nobody Adéọlá door harbour-master well-worn 1987 10-12 somewhere “never” rock’n’roll (almost) lantern of a in and then she he it was cold café INT./EXT. $20 captain'.split(' ');
const ENDS = ['. ', '. ', '. ', '? ', '! ', '... ', '--', '—', ' -- ', ', ', ', ', '… ', '." ', '.” '];

/** An invented script that is always the same: speeches and paragraphs of every length, and everything that a line can break at. */
function sample(): ScriptBlock[] {
  let seed = 2026;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const words = (n: number) => Array.from({ length: n }, () => WORDS[random(WORDS.length)]! + (random(4) ? ' ' : ENDS[random(ENDS.length)]!)).join('').trim();
  const blocks: ScriptBlock[] = [];
  const add = (type: ScriptBlock['type'], text: string) => blocks.push({ type, text });
  for (let scene = 1; scene <= 60; scene++) {
    add('sceneHeading', `int. ${words(2)} ${scene} - night`);
    for (let i = random(4); i >= 0; i--) add('action', words(1 + random(random(5) ? 40 : 160)));
    for (let i = random(6); i >= 0; i--) {
      add('character', ['Ben', 'Adéọlá (V.O.)', 'The harbour-master of the northern islands'][random(3)]!);
      for (let k = random(3); k >= 0; k--) {
        if (random(3) === 0) add('parenthetical', '(beat)');
        add('dialogue', words(1 + random(random(4) ? 30 : 140)));
      }
    }
    if (random(3) === 0) add(random(2) ? 'transition' : 'shot', 'cut to:');
    if (random(8) === 0) add('centered', words(9));
  }
  return blocks;
}

it('gives the same pages as before, or PAGE_RULES goes up', () => {
  const blocks = sample();
  const pages = HEADING_SPACES.map((headingSpace) => {
    const { pages } = paginate(blocks, getProfile({ formatProfile: 'feature', headingSpace }));
    const begins = pages.map(({ entries: [first], usedLines }) => `${first!.block} ${first!.charFrom} ${first!.contdCue ?? ''} ${usedLines}`).join('\n');
    // Good enough to see that something is different.
    return `${pages.length} pages, ${Array.from(begins).reduce((sum, char) => (Math.imul(sum, 31) + char.codePointAt(0)!) >>> 0, 7)}`;
  });
  // Is it different on purpose? Then raise PAGE_RULES as well: only with that are the stored numbers counted anew.
  expect({ rules: PAGE_RULES, pages }).toEqual({ rules: 4, pages: ['80 pages, 4105989892', '79 pages, 2388554518'] });
});
