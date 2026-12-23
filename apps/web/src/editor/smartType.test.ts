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

  it('for nothing else, and only where an action was', async () => {
    expect(await typed('action', 'INTERIOR monologue')).toEqual(['action INTERIOR monologue|']);
    expect(await typed('action', 'He says INT. and means it')).toEqual(['action He says INT. and means it|']);
    expect(await typed('dialogue', 'INT. is short for interior')).toEqual(['dialogue INT. is short for interior|']);
  });
});

describe('a line becomes a transition', () => {
  it.each(['CUT TO:', 'SMASH CUT TO:', "BACK TO ANNA'S ROOM, 10 YEARS AGO. DISSOLVE TO:"])('when it reads %s', async (text) => {
    expect(await typed('action', text)).toEqual([`transition ${text}|`]);
  });

  it('only in capitals, and only where an action was', async () => {
    expect(await typed('action', 'He walked to:')).toEqual(['action He walked to:|']);
    expect(await typed('action', 'Cut TO:')).toEqual(['action Cut TO:|']);
    expect(await typed('dialogue', 'CUT TO:')).toEqual(['dialogue CUT TO:|']);
  });
});

describe('an opening bracket', () => {
  it('at the beginning of a line of dialogue makes it a parenthetical, and is closed', async () => {
    expect(await typed('dialogue', '(')).toEqual(['parenthetical (|)']);
    expect(await typed('dialogue', '(beat)')).toEqual(['parenthetical (beat)|']);
  });

  it('is only a bracket anywhere else', async () => {
    expect(await typed('dialogue', 'Well (he')).toEqual(['dialogue Well (he|']);
    expect(await typed('action', '(he')).toEqual(['action (he|']);
  });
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
