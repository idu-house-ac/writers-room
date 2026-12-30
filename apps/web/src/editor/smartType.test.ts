// @vitest-environment jsdom
// What a line becomes by itself while somebody types in it (BRIEF.md, "Smart typing").
import { describe, expect, it } from 'vitest';
import { TextSelection } from '@tiptap/pm/state';
import type { ElementType } from '@writers-room/shared';
import { page } from '../../test/editor';

const SCENE: [ElementType, string][] = [
  ['sceneHeading', 'INT. KITCHEN - NIGHT'],
  ['action', 'A tap drips.'],
  ['action', 'The door opens.'],
  ['character', 'TOMAS'],
  ['dialogue', 'Hello.'],
  ['character', 'ANN'],
  ['dialogue', 'You never call.'],
  ['dialogue', 'Not once in thirty years.'],
];

const typed = async (element: ElementType, text: string) => {
  const p = await page([element, '']);
  p.type(text);
  return p.reads;
};

describe('a line becomes a scene heading', () => {
  it.each(['INT.', 'EXT.', 'int.', 'INT./EXT.', 'EXT./INT.', 'I/E', 'I/E.', 'EST.'])('when it begins with %s', async (start) => {
    expect(await typed('action', start)).toEqual([`action ${start}|`]);
    expect(await typed('action', `${start} a room`)).toEqual([`sceneHeading ${start} a room|`]);
  });

  it.each([
    ['INT kitchen', 'INT. kitchen'],
    ['ext kitchen', 'ext. kitchen'],
    ['Int/Ext car', 'Int./Ext. car'],
    ['ext/int. car', 'ext./int. car'],
    ['INT.KITCHEN', 'INT. KITCHEN'],
  ])('also when "%s" lacks something, which is put in', async (text, heading) => {
    expect(await typed('action', text)).toEqual([`sceneHeading ${heading}|`]);
    expect(await typed('sceneHeading', text)).toEqual([`sceneHeading ${heading}|`]);
  });

  it.each(['INTERIOR monologue', 'He says INT. and means it', 'Exterior lights go on', 'Est. 1962', 'est. in Rome', 'INT.6'])('but not when it reads "%s"', async (text) => {
    expect(await typed('action', text)).toEqual([`action ${text}|`]);
  });

  it('only where an action was, and one Backspace takes it back', async () => {
    expect(await typed('dialogue', 'INT. is short for interior')).toEqual(['dialogue INT. is short for interior|']);
    const p = await page(['action', '']);
    p.type('Ext ');
    expect(p.reads).toEqual(['sceneHeading Ext. |']);
    p.press('Backspace');
    expect(p.reads).toEqual(['action Ext |']);
    p.type('214 rings.');
    expect(p.reads).toEqual(['action Ext 214 rings.|']);
  });

  it.each([
    ['INT', 'INT.'],
    ['INT.', 'INT.'],
  ])('one Backspace also takes back what Enter has made of "%s"', async (text, heading) => {
    const p = await page(['action', 'x']);
    p.press('Enter');
    p.type(text);
    p.press('Enter');
    expect(p.reads[1]).toBe(`sceneHeading ${heading}|`);
    p.press('Backspace');
    expect(p.reads).toEqual(['action x', `action ${text}|`]);
  });
});

describe('a line becomes a transition', () => {
  it.each(['CUT TO:', 'SMASH CUT TO:', "BACK TO ANNA'S ROOM, 10 YEARS AGO. DISSOLVE TO:"])('when it reads %s', async (text) => {
    expect(await typed('action', text)).toEqual([`transition ${text}|`]);
  });

  it('but not in small letters, where it can be a sentence, and only where an action was', async () => {
    for (const text of ['He walked to:', 'Cut to: the kitchen.', 'Back to:']) expect(await typed('action', text)).toEqual([`action ${text}|`]);
    expect(await typed('dialogue', 'CUT TO:')).toEqual(['dialogue CUT TO:|']);
  });
});

describe('an opening bracket', () => {
  it('in an empty line of dialogue makes it a parenthetical, and is closed', async () => {
    expect(await typed('dialogue', '(')).toEqual(['parenthetical (|)']);
    expect(await typed('dialogue', '(beat)')).toEqual(['parenthetical (beat)|']);
  });

  it('is only a bracket anywhere else', async () => {
    expect(await typed('dialogue', 'Well (he')).toEqual(['dialogue Well (he|']);
    expect(await typed('action', '(he')).toEqual(['action (he|']);
  });

  it('in front of a speech begins a line of its own above it', async () => {
    const p = await page(['character', 'ANNA'], ['dialogue', 'Hello there.']);
    p.goTo(1, 0);
    p.type('(softly)');
    expect(p.reads).toEqual(['character ANNA', 'parenthetical (softly)|', 'dialogue Hello there.']);
    expect(p.ids[2]).toBe('l1');
    p.press('Enter');
    expect(p.reads).toEqual(['character ANNA', 'parenthetical (softly)', 'dialogue |Hello there.']);
  });

  it('one Backspace takes only that back', async () => {
    const p = await page(['character', 'ANNA'], ['dialogue', 'Hello there.']);
    p.goTo(1, 0);
    p.type('(');
    p.press('Backspace');
    expect(p.reads).toEqual(['character ANNA', 'dialogue (|Hello there.']);
    p.undo();
    p.undo();
    expect(p.reads.join()).toMatch(/dialogue \(?\|?Hello there\./);
  });

  it('typed by habit after the one that Tab has put there is not a second one', async () => {
    const p = await page(['dialogue', 'Hello.']);
    p.press('Tab');
    p.type('(beat)');
    expect(p.reads).toEqual(['dialogue Hello.', 'parenthetical (beat)|']);
  });
});

describe('Enter behind a line that reads like a transition', () => {
  it.each([
    ['Cut to:', 'sceneHeading'],
    ['Cut to black.', 'action'],
  ])('makes one of "%s", and one Undo takes back only that', async (text, next) => {
    const p = await page(['action', 'x']);
    p.press('Enter');
    p.type(text);
    p.pause();
    p.press('Enter');
    expect(p.reads).toEqual(['action x', `transition ${text}`, `${next} |`]);
    p.undo();
    expect(p.reads).toEqual(['action x', `action ${text}`, 'action |']);
    p.undo();
    expect(p.reads).toEqual(['action x', `action ${text}|`]);
  });
  it('and so does Backspace', async () => {
    const p = await page(['action', 'x']);
    p.press('Enter');
    p.type('Cut to:');
    p.press('Enter');
    p.press('Backspace');
    expect(p.reads).toEqual(['action x', 'action Cut to:', 'action |']);
  });
});

it('Backspace takes back what came by itself, also when a colleague has written in the meantime', async () => {
  for (const [text, became] of [['CUT TO:', 'transition CUT TO:|'], ['INT. ', 'sceneHeading INT. |'], ['int ', 'sceneHeading int. |']] as const) {
    const p = await page(['action', 'x'], ['action', '']);
    p.type(text);
    expect(p.reads[1]).toBe(became);
    p.colleague(0, 'xyz');
    expect(p.reads).toEqual(['action xyz', became]);
    p.press('Backspace');
    expect(p.reads).toEqual(['action xyz', `action ${text}|`]);
  }
});

describe('what is written between lines that are there already', () => {
  it('leaves those as they are, whether or not suggestions are taken', async () => {
    for (const [time, name] of [['n', 'to'], ['night', 'tomas']] as const) {
      const p = await page(...SCENE);
      p.goTo(1, 'A tap drips.'.length);
      p.press('Enter');
      p.type(`int. barn - ${time}`);
      p.press('Enter');
      p.type('She waits.');
      p.press('Enter');
      p.press('Tab');
      p.type(name);
      p.press('Enter');
      p.type('Hello?');
      p.press('Enter');
      expect(p.reads.map((line) => line.toLowerCase())).toEqual([
        ...['sceneheading int. kitchen - night', 'action a tap drips.', 'sceneheading int. barn - night', 'action she waits.', 'character tomas', 'dialogue hello?', 'action |'],
        ...['action the door opens.', 'character tomas', 'dialogue hello.', 'character ann', 'dialogue you never call.', 'dialogue not once in thirty years.'],
      ]);
    }
  });

  it('somebody interrupts a speech, and it goes on', async () => {
    const p = await page(...SCENE);
    p.goTo(6, 'You never call.'.length);
    p.press('Enter');
    p.press('Tab');
    p.type('to');
    p.press('Enter');
    // Taken back and picked again: it is still a new line.
    p.press('Backspace');
    p.type('m');
    p.press('Enter');
    p.type('(beat)');
    p.press('Enter');
    p.type('I did!');
    p.press('Enter');
    p.press('Tab');
    p.type('an');
    p.press('Enter');
    expect(p.reads.slice(6)).toEqual(['dialogue You never call.', 'character TOMAS', 'parenthetical (beat)', 'dialogue I did!', 'character ANN', 'dialogue |', 'dialogue Not once in thirty years.']);
  });

  it('but a parenthetical in an older speech leads back into it', async () => {
    for (const [line, key] of [[5, 'Tab'], [5, 'Enter'], [6, 'Tab']] as const) {
      const p = await page(...SCENE);
      p.goTo(line, p.reads[line]!.length - p.reads[line]!.indexOf(' ') - 1);
      p.press(key);
      p.type('(softly)');
      p.press('Enter');
      expect(p.reads.slice(line + 1, line + 3)).toEqual(['parenthetical (softly)', `dialogue |${line === 5 ? 'You never call.' : 'Not once in thirty years.'}`]);
    }
  });
});

describe('a line that was left for a moment before it was finished', () => {
  it('still has nothing to do with the older ones below it', async () => {
    const p = await page(...SCENE);
    p.goTo(6, 'You never call.'.length);
    p.press('Enter');
    p.press('Tab');
    p.type('to');
    p.goTo(1, 3);
    p.goTo(7, 2);
    p.type('m');
    p.press('Enter');
    expect(p.reads.slice(6)).toEqual(['dialogue You never call.', 'character TOMAS', 'dialogue |', 'dialogue Not once in thirty years.']);
    const q = await page(...SCENE);
    q.goTo(1, 'A tap drips.'.length);
    q.press('Enter');
    q.type('int. barn - ');
    q.goTo(0, 3);
    q.goTo(2, 'int. barn - '.length);
    q.type('n');
    q.press('Enter');
    expect(q.reads.slice(1, 5)).toEqual(['action A tap drips.', 'sceneHeading int. barn - NIGHT', 'action |', 'action The door opens.']);
  });

  it('but a new name goes to the speech that was written behind it', async () => {
    const p = await page(...SCENE.slice(0, 2));
    p.press('Enter');
    p.press('Tab');
    p.type('ann');
    p.press('Enter');
    p.type('Yes.');
    p.goTo(2, 3);
    p.type('a');
    p.press('Enter');
    expect(p.reads.slice(2)).toEqual(['character anna', 'dialogue |Yes.']);
  });

  it('and neither has a heading that is typed over an older line', async () => {
    const p = await page(...SCENE);
    p.goTo(1, 'A tap drips.'.length);
    p.erase('A tap drips.'.length);
    p.type('int. barn - n');
    p.press('Enter');
    expect(p.reads.slice(1, 4)).toEqual(['sceneHeading int. barn - NIGHT', 'action |', 'action The door opens.']);
  });

  it('and neither has an older line that is made a heading first and then typed over', async () => {
    const p = await page(...SCENE);
    p.goTo(1, 0);
    const { state } = p.view;
    p.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, state.selection.from, state.selection.from + 'A tap drips.'.length)));
    p.press('1', { ctrlKey: true });
    p.type('int. barn - n');
    p.press('Enter');
    p.type('She waits.');
    expect(p.reads.slice(1, 4)).toEqual(['sceneHeading int. barn - NIGHT', 'action She waits.|', 'action The door opens.']);
  });
});

describe('a parenthetical that is put into a speech written a moment ago', () => {
  it('leads back into it, in front of it and in the middle', async () => {
    for (const [offset, speech] of [[0, []], ['I did! '.length, ['dialogue I did! ']]] as const) {
      const p = await page(...SCENE);
      p.press('Enter');
      p.press('Tab');
      p.type('tomas');
      p.press('Enter');
      p.type('I did! But no.');
      p.goTo(9, offset);
      if (offset) p.press('Enter');
      p.type('(angrily)');
      p.press('Enter');
      expect(p.reads.slice(8)).toEqual(['character tomas', ...speech, 'parenthetical (angrily)', `dialogue |${offset ? '' : 'I did! '}But no.`]);
    }
  });
});

describe('Backspace right after Enter has gone to a line that was there already', () => {
  const LOW: [ElementType, string][] = [['character', 'ANN'], ['parenthetical', '(low)'], ['dialogue', 'Yes.']];
  it('goes back out of it, and the two lines stay apart', async () => {
    const p = await page(...SCENE);
    p.goTo(5, 3);
    p.erase(3);
    p.type('tomas');
    p.press('Enter');
    // A colleague writes in both of them meanwhile.
    p.colleague(6, 'You never, ever call.');
    p.colleague(4, 'Hello there.');
    p.press('Backspace');
    expect(p.reads.slice(4, 7)).toEqual(['dialogue Hello there.', 'character tomas|', 'dialogue You never, ever call.']);
    const q = await page(...LOW);
    q.goTo(1, 5);
    q.press('Enter');
    q.press('Backspace');
    expect(q.reads).toEqual(['character ANN', 'parenthetical (low)|', 'dialogue Yes.']);
  });
  it('also takes away the bracket that Enter has put in', async () => {
    const p = await page(...LOW);
    p.goTo(1, 5);
    p.erase(1);
    p.press('Enter');
    expect(p.reads).toEqual(['character ANN', 'parenthetical (low)', 'dialogue |Yes.']);
    p.press('Backspace');
    expect(p.reads).toEqual(['character ANN', 'parenthetical (low|', 'dialogue Yes.']);
  });
  it('but joins the lines once something was typed there, as ever', async () => {
    const p = await page(...LOW);
    p.goTo(1, 5);
    p.press('Enter');
    p.type('x');
    p.erase(1);
    p.press('Backspace');
    expect(p.reads[1]).toBe('parenthetical (low)|Yes.');
  });
});

it('Undo takes back what was typed behind a name from the list, and not the new line with it', async () => {
  const p = await page(...SCENE);
  p.press('Enter');
  p.press('Tab');
  p.type('to');
  p.press('Enter');
  p.type('Hel');
  p.undo();
  expect(p.reads.slice(8)).toEqual(['character TOMAS', 'dialogue |']);
});

describe('Enter behind an older name', () => {
  it('that was just corrected goes to the speech, also when the new one was typed in full', async () => {
    const p = await page(...SCENE);
    p.goTo(5, 3);
    p.erase(3);
    p.type('tomas');
    p.press('Enter');
    expect(p.reads.slice(5, 7)).toEqual(['character tomas', 'dialogue |You never call.']);
    p.press('Enter');
    const q = await page(['character', 'ANN'], ['parenthetical', '(softly)'], ['dialogue', 'Yes.']);
    q.goTo(0, 3);
    q.type('A');
    q.press('Enter');
    expect(q.reads).toEqual(['character ANNA', 'parenthetical (softly|)', 'dialogue Yes.']);
    q.press('Enter');
    expect(q.reads).toEqual(['character ANNA', 'parenthetical (softly)', 'dialogue |Yes.']);
  });
  it('that nobody has changed begins a new line, and so does one that is gone', async () => {
    const p = await page(...SCENE);
    p.goTo(5, 3);
    p.press('Enter');
    expect(p.reads.slice(5, 8)).toEqual(['character ANN', 'dialogue |', 'dialogue You never call.']);
    const q = await page(...SCENE);
    q.goTo(5, 3);
    q.erase(3);
    q.press('Enter');
    expect(q.reads.slice(5, 7)).toEqual(['action |', 'dialogue You never call.']);
  });
});

describe('the brackets of a parenthetical', () => {
  const BEAT: [ElementType, string][] = [['character', 'ANN'], ['parenthetical', '(beat)'], ['dialogue', 'Yes.']];
  const select = (p: Awaited<ReturnType<typeof page>>, from: number, to: number) => {
    p.goTo(1, from);
    const { state } = p.view;
    p.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, state.selection.from, state.selection.from + to - from)));
  };
  it.each([
    ['all of it', 0, 6],
    ['the first one', 0, 5],
    ['the last one', 1, 6],
  ])('are there again when Enter or Tab leaves it after %s was typed over', async (_what, from, to) => {
    for (const key of ['Enter', 'Tab']) {
      const p = await page(...BEAT);
      select(p, from, to);
      p.type('quietly');
      p.goTo(1, p.view.state.selection.$from.parent.content.size);
      const before = p.reads;
      p.press(key);
      expect(p.reads).toEqual(['character ANN', 'parenthetical (quietly)', ...(key === 'Enter' ? ['dialogue |Yes.'] : ['dialogue |', 'dialogue Yes.'])]);
      p.undo();
      expect(p.reads).toEqual(before);
    }
  });
  it('stay as they were typed when there are more of them', async () => {
    for (const [text, then] of [['(softly) and (then)', '(softly) and (then)'], ['softly (then)', '(softly (then))'], ['(beat) I did!', '(beat) I did!'], ['(low', '(low)']] as const) {
      const p = await page(['parenthetical', text]);
      p.press('Enter');
      expect(p.reads).toEqual([`parenthetical ${then}`, 'dialogue |']);
    }
  });
  it('stay one pair in "(beat) " with a space behind it, as it is left when a speech is taken apart', async () => {
    const p = await page(['character', 'ANN'], ['dialogue', 'Hi. (beat) Bye.']);
    p.goTo(1, 'Hi. (beat) '.length);
    p.press('Enter');
    p.goTo(1, 'Hi. '.length);
    p.press('Enter');
    p.press('4', { ctrlKey: true });
    expect(p.reads).toEqual(['character ANN', 'dialogue Hi. ', 'parenthetical |(beat) ', 'dialogue Bye.']);
  });
  it('do not come around the speech that Enter parts from "(beat)"', async () => {
    const p = await page(['parenthetical', '(beat) I did!']);
    p.goTo(0, '(beat) '.length);
    p.press('Enter');
    expect(p.reads).toEqual(['parenthetical (beat) ', 'dialogue |I did!']);
    // The speech was joined to the line above by mistake.
    const q = await page(['parenthetical', '(low)'], ['dialogue', 'Yes.']);
    q.goTo(1, 0);
    q.press('Backspace');
    expect(q.reads).toEqual(['parenthetical (low)|Yes.']);
    q.press('Enter');
    expect(q.reads).toEqual(['parenthetical (low)', 'dialogue |Yes.']);
  });
  it('are the old ones again after Enter by mistake and Backspace', async () => {
    for (const more of [{}, { shiftKey: true }])
      for (const offset of [0, 1, 6, 7]) {
        const p = await page(['parenthetical', '(calm, to Tom)'], ['dialogue', 'Yes.']);
        p.goTo(0, offset);
        const before = p.reads;
        p.press('Enter', more);
        expect(p.reads).not.toEqual(before);
        p.press('Backspace');
        expect(p.reads).toEqual(before);
      }
  });
  it('are around both halves when Enter splits it, in one step for Undo', async () => {
    const p = await page(['parenthetical', '(calm, to Tom)'], ['dialogue', 'Yes.']);
    p.goTo(0, '(calm, '.length);
    p.press('Enter');
    expect(p.reads).toEqual(['parenthetical (calm,) ', 'parenthetical (|to Tom)', 'dialogue Yes.']);
    p.undo();
    expect(p.reads).toEqual(['parenthetical (calm, |to Tom)', 'dialogue Yes.']);
    p.goTo(0, 1);
    p.press('Enter');
    expect(p.reads).toEqual(['dialogue ', 'parenthetical (|calm, to Tom)', 'dialogue Yes.']);
  });
  it('are also closed with Shift+Enter', async () => {
    const p = await page(['parenthetical', 'softly)']);
    p.press('Enter', { shiftKey: true });
    expect(p.reads[0]).toBe('parenthetical (softly)');
  });
  it.each([{ shiftKey: true }, { ctrlKey: true }, { altKey: true }])('go together with Backspace and %o', async (more) => {
    const p = await page(['dialogue', '']);
    p.type('(');
    p.colleague(0, '()');
    p.goTo(0, 1);
    expect(p.press('Backspace', more)).toBe(true);
    expect(p.reads).toEqual(['dialogue |']);
  });
});

it('what stood behind a heading or a transition that was typed in front of it is an action again after Enter', async () => {
  const p = await page(...SCENE);
  p.goTo(2, 0);
  p.type('INT. cellar - day');
  p.press('Enter');
  expect(p.reads.slice(1, 4)).toEqual(['action A tap drips.', 'sceneHeading INT. cellar - day', 'action |The door opens.']);
  const q = await page(...SCENE);
  q.goTo(2, 0);
  q.type('CUT TO:');
  q.press('Enter');
  expect(q.reads.slice(1, 4)).toEqual(['action A tap drips.', 'transition CUT TO:', 'action |The door opens.']);
  const r = await page(['sceneHeading', 'INT. A - DAYEXT. B - DAY']);
  r.goTo(0, 'INT. A - DAY'.length);
  r.press('Enter');
  expect(r.reads).toEqual(['sceneHeading INT. A - DAY', 'sceneHeading |EXT. B - DAY']);
});

it('Esc, then Tab leaves the script also behind a name or a heading, when there is no list that Esc closes', async () => {
  const p = await page(...SCENE);
  p.goTo(5, 3);
  p.type(' SMITH');
  p.press('Escape');
  expect(p.leaving.get()).toBe(true);
  expect(p.press('Tab')).toBe(false);
  const q = await page(...SCENE, ['character', '']);
  q.type('tom');
  q.press('Escape');
  expect(q.leaving.get()).toBe(false);
  q.press('Tab');
  expect(q.reads.slice(8)).toEqual(['character tom', 'parenthetical (|)']);
});

it('Enter in front of a heading leaves the heading the same line', async () => {
  const p = await page(['action', 'x'], ['sceneHeading', 'INT. A']);
  p.goTo(1, 0);
  p.press('Enter');
  expect(p.reads).toEqual(['action x', 'action ', 'sceneHeading |INT. A']);
  expect([p.ids[0], p.ids[2]]).toEqual(['l0', 'l1']);
});

it('a scene is written with nothing but text, Enter and Tab', async () => {
  const p = await page(['action', '']);
  p.type('int. kitchen - day');
  p.press('Enter');
  p.type('Anna pours coffee.');
  p.press('Tab');
  p.type('anna');
  p.press('Enter');
  p.type('Morning.');
  p.press('Tab');
  p.type('yawning');
  p.press('Enter');
  p.type('Long night.');
  p.press('Enter');
  p.press('Tab');
  p.type('bob');
  p.press('Enter');
  p.type('(quietly)');
  p.press('Enter');
  p.type('Tell me about it.');
  p.press('Enter');
  p.type('CUT TO:');
  p.press('Enter');
  p.type('Ext. garden');
  expect(p.reads).toEqual([
    'sceneHeading int. kitchen - day',
    'action Anna pours coffee.',
    'character anna',
    'dialogue Morning.',
    'parenthetical (yawning)',
    'dialogue Long night.',
    'character bob',
    'parenthetical (quietly)',
    'dialogue Tell me about it.',
    'transition CUT TO:',
    'sceneHeading Ext. garden|',
  ]);
});

describe('Backspace right after a suggestion was taken', () => {
  const taken = async (key = 'Enter') => {
    const p = await page(['character', 'Tomas'], ['dialogue', 'Yes.'], ['character', '']);
    p.type('Tom');
    p.press(key);
    expect(p.reads[2]).toBe('character TOMAS');
    return p;
  };
  it.each(['Enter', 'Tab'])('brings back the name as it was typed (%s)', async (key) => {
    const p = await taken(key);
    p.press('Backspace');
    expect(p.reads).toEqual(['character Tomas', 'dialogue Yes.', 'character Tom|']);
    // It is a name of its own now: nothing is offered until something else is typed.
    p.press('Enter');
    expect(p.reads.slice(2)).toEqual(['character Tom', 'dialogue |']);
  });
  it('also in an older cue or heading, and leaves what stands below it alone', async () => {
    const p = await page(...SCENE);
    p.goTo(5, 3);
    p.erase(3);
    p.type('to');
    p.press('Enter');
    expect(p.reads.slice(5, 7)).toEqual(['character TOMAS', 'dialogue |You never call.']);
    p.press('Backspace');
    expect(p.reads.slice(5, 7)).toEqual(['character to|', 'dialogue You never call.']);
    p.goTo(0, 'INT. KITCHEN - NIGHT'.length);
    p.erase(5);
    p.type('da');
    p.press('Enter');
    expect(p.reads.slice(0, 2)).toEqual(['sceneHeading INT. KITCHEN - DAY', 'action |A tap drips.']);
    p.press('Backspace');
    expect(p.reads.slice(0, 2)).toEqual(['sceneHeading INT. KITCHEN - da|', 'action A tap drips.']);
  });
  it('also after a place, where the heading goes on in the same line', async () => {
    const p = await page(...SCENE, ['action', '']);
    p.type('int. kit');
    p.press('Enter');
    expect(p.reads.at(-1)).toBe('sceneHeading int. KITCHEN - |');
    p.press('Backspace');
    expect(p.reads.at(-1)).toBe('sceneHeading int. kit|');
  });
  it('and brings it only once, and not after something else was done', async () => {
    const p = await taken();
    p.type('a');
    p.press('Backspace');
    expect(p.reads[2]).toBe('character TOMAS');
    const q = await taken();
    q.goTo(1, 2);
    q.goTo(3, 0);
    q.press('Backspace');
    expect(q.reads[2]).toContain('TOMAS');
    const r = await taken();
    r.undo();
    expect(r.reads.slice(2)).toEqual(['character TOMAS|']);
    r.press('Backspace');
    expect(r.reads[2]).toContain('TOMAS');
  });
});
