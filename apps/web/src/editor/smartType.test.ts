// @vitest-environment jsdom
// What a line becomes by itself while somebody types in it (BRIEF.md, "Smart typing").
import { describe, expect, it } from 'vitest';
import type { ElementType } from '@writers-room/shared';
import { page } from '../../test/editor';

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
