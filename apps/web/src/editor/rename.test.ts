import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { baseExtensions } from './elements';
import { newName, renameCharacter, usesOf } from './rename';

const schema = getSchema(baseExtensions);
type Line = [ElementType, string | PmNode[]];
const make = (...lines: Line[]) =>
  EditorState.create({
    doc: schema.nodes.doc!.create(null, lines.map(([element, x], i) => schema.nodes.line!.create({ element, id: `l${i}` }, typeof x !== 'string' ? x : x ? schema.text(x) : null))),
  });
const uses = (name: string, ...lines: Line[]) => usesOf(make(...lines).doc, name, FEATURE_PROFILE);
/** Every other place as "before[text]after", with a + in front of what is ticked. */
const listed = (name: string, ...lines: Line[]) => uses(name, ...lines).mentions.map(({ ticked, before, text, after }) => `${ticked ? '+' : '-'} ${before}[${text}]${after}`);
/** The script after renaming the cues and all that is ticked. */
const renamed = (name: string, typed: string, ...lines: Line[]) => {
  const state = make(...lines);
  const { cues, mentions } = usesOf(state.doc, name, FEATURE_PROFILE);
  const { doc } = renameCharacter(state, [...cues, ...mentions.filter(({ ticked }) => ticked)], newName(typed)!);
  return doc.children.map((line) => line.textContent);
};

describe('the cues of a character', () => {
  it('are found with extensions, and however they were typed', () => {
    const state = make(['character', 'WILL'], ['character', 'Will (V.O.)'], ['character', " WILL (O.S.) (CONT'D)"], ['character', 'WILLIAM'], ['action', 'WILL']);
    expect(usesOf(state.doc, 'WILL', FEATURE_PROFILE).cues.map(({ from, to }) => state.doc.textBetween(from, to))).toEqual(['WILL', 'Will', 'WILL']);
  });
  it('can have the name once more behind it', () => {
    expect(listed('TOM', ['character', 'TOM (TO TOM BLOOM)'])).toEqual(['+ TOM (TO [TOM] BLOOM)']);
  });
  it('are none when a colleague has changed them all', () => {
    expect(uses('TOM', ['character', 'BEN'], ['action', 'Then Tom sits.'])).toMatchObject({ cues: [], mentions: [{ text: 'Tom', ticked: true }] });
    expect(uses('TOM', ['action', ''])).toEqual({ cues: [], mentions: [] });
  });
});

describe('where else a name stands', () => {
  const will: Line = ['character', 'WILL'];
  it('is ticked if it is written like a name', () => {
    expect(listed('TOMAS', ['character', 'TOMAS'], ['action', 'TOMAS, 60s, enters. Rain. Tomas drags a chair. Then Tomas sits.'])).toEqual([
      '+ [TOMAS], 60s, enters. Rain. Tomas drags a chair.…',
      '+ TOMAS, 60s, enters. Rain. [Tomas] drags a chair. Then Tomas sits.',
      '+ …enters. Rain. Tomas drags a chair. Then [Tomas] sits.',
    ]);
  });
  it('is not ticked in small letters, or if nobody can tell the name from the word', () => {
    expect(
      listed(
        'WILL',
        will,
        ['dialogue', 'You will have to read it. Will you?'],
        ['dialogue', 'Will you? “Will you?” I asked Will. Did WILL?'],
        ['parenthetical', '(Will nods)'],
        ['dialogue', 'I WILL!'],
        ['action', 'WILL.'],
      ),
    ).toEqual([
      '- You [will] have to read it. Will you?',
      '- You will have to read it. [Will] you?',
      '- [Will] you? “Will you?” I asked Will. Did WILL?',
      '- Will you? “[Will] you?” I asked Will. Did WILL?',
      '+ Will you? “Will you?” I asked [Will]. Did WILL?',
      '+ Will you? “Will you?” I asked Will. Did [WILL]?',
      '- ([Will] nods)',
      '- I [WILL]!',
      '+ [WILL].',
    ]);
  });
  it('counts as an ordinary word if the script uses it as one', () => {
    const guard: Line[] = [['character', 'PORTER'], ['action', 'Porter opens the door.']];
    expect(listed('PORTER', ...guard)).toEqual(['+ [Porter] opens the door.']);
    expect(listed('PORTER', ...guard, ['action', 'A porter sleeps.'])).toEqual(['- [Porter] opens the door.', '- A [porter] sleeps.']);
  });
  it('is shown as on the page, and in capitals only as a doubt if all is in capitals there', () => {
    expect(listed('TOM', ['character', 'TOM'], ['sceneHeading', "int. tom's flat - day"])).toEqual(["+ INT. [TOM]'S FLAT - DAY"]);
    expect(listed('GRACE', ['character', 'GRACE'], ['sceneHeading', 'ext. grace church - day'])).toEqual(['- EXT. [GRACE] CHURCH - DAY']);
  });
  it('knows accents, apostrophes, full stops and names of several words', () => {
    expect(listed('REN', ['character', 'REN'], ['character', 'RENÉ'], ['action', 'Then Ren and René, rené\u0301e and Ren.'])).toEqual([
      '+ Then [Ren] and René, rené\u0301e and Ren.',
      '+ Then Ren and René, rené\u0301e and [Ren].',
    ]);
    expect(listed('ÉLODIE', ['character', 'Élodie'], ['action', 'Mélodie sees Élodie.'])).toEqual(['+ Mélodie sees [Élodie].']);
    expect(listed('MRS. BLOOM', ['character', 'MRS. BLOOM'], ['action', "Mrs. Bloom's hat. Mr. Bloom."])).toEqual(["+ [Mrs. Bloom]'s hat. Mr. Bloom."]);
    expect(listed("O'BRIEN", ['character', "O'BRIEN"], ['action', 'So O’Brien stands up.'])).toEqual(['+ So [O’Brien] stands up.']);
    expect(listed('STRASSE', ['character', 'Straße'], ['action', 'Dann Straße. STRASSE.'])).toEqual(['+ Dann [Straße]. STRASSE.', '+ Dann Straße. [STRASSE].']);
  });
  it('lists the cues of others that have the name in them, and ticks it where it stands alone', () => {
    const { cues, mentions } = uses('TOM', ['character', 'TOM'], ['character', 'TOM & ANN (O.S.)'], ['character', 'ANN AND TOM'], ['character', 'YOUNG TOM'], ['character', 'TOMAS'], ['action', 'We see YOUNG TOM and Tom.']);
    expect(cues.length).toBe(1);
    expect(mentions.map(({ before, text, after, isOtherCue, ticked }) => [before + text + after, isOtherCue, ticked])).toEqual([
      ['TOM & ANN (O.S.)', true, true],
      ['ANN AND TOM', true, true],
      ['YOUNG TOM', true, false],
      // Part of somebody else's name here too.
      ['We see YOUNG TOM and Tom.', false, false],
      ['We see YOUNG TOM and Tom.', false, true],
    ]);
  });
  it('is told by its line and its number in it', () => {
    expect(uses('TOM', ['action', 'So Tom, Tom.'], ['character', 'TOM'], ['action', 'Tom.']).mentions.map(({ id, row }) => [id, row])).toEqual([['l0:0', 0], ['l0:1', 0], ['l2:0', 2]]);
  });
  it('is found in a script of 4,000 lines without a wait', () => {
    const lines = Array.from({ length: 1000 }, (): Line[] => [['sceneHeading', "INT. NADIA'S FLAT - DAY"], ['action', 'Rain. Then Tomas drags a chair under the awning, and Nadia looks up from her phone.'], ['character', 'TOMAS'], ['dialogue', 'Every business has a moment when it becomes a family, Nadia.']]).flat();
    const { doc } = make(...lines);
    usesOf(doc, 'TOMAS', FEATURE_PROFILE);
    const began = performance.now();
    expect(usesOf(doc, 'NADIA', FEATURE_PROFILE).mentions.length).toBe(3000);
    expect(performance.now() - began).toBeLessThan(200);
  });
});

describe('a new name', () => {
  it.each([
    ['BILL', 'BILL', 'Bill'],
    [' bill ', 'BILL', 'Bill'],
    ['Older man', 'OLDER MAN', 'Older man'],
    ['WOMAN IN RED', 'WOMAN IN RED', 'Woman in Red'],
    ["MRS. O'BRIEN", "MRS. O'BRIEN", "Mrs. O'Brien"],
    ["TOM'S MOTHER", "TOM'S MOTHER", "Tom's Mother"],
    ['JEAN-LUC', 'JEAN-LUC', 'Jean-Luc'],
    ['élodie', 'ÉLODIE', 'Élodie'],
    ['MCCOY', 'MCCOY', 'McCoy'],
    ['TJ', 'TJ', 'TJ'],
    ['HENRY VIII', 'HENRY VIII', 'Henry VIII'],
    ['DR. NO', 'DR. NO', 'Dr. No'],
    ['COP  2', 'COP 2', 'Cop 2'],
    ['BILL (V.O.)', 'BILL', 'Bill'],
  ])('typed as %s is written as %s and as %s', (typed, capitals, name) => {
    expect(newName(typed)).toEqual({ capitals, name });
  });
  it('has to have something in it', () => {
    expect(['', '  ', '(V.O.)'].map(newName)).toEqual([null, null, null]);
  });
});

describe('renaming', () => {
  it('keeps extensions, the way a name was written, and ordinary words', () => {
    expect(
      renamed(
        'WILL',
        'bill',
        ['character', 'WILL (V.O.)'],
        ['dialogue', 'You will have to read it.'],
        ['character', 'will'],
        ['action', "WILL'S car. Then Will's hat, and a will."],
        ['character', 'WILL & ANN'],
        ['character', 'YOUNG WILL'],
        ['character', 'WILLIAM'],
      ),
    ).toEqual(['BILL (V.O.)', 'You will have to read it.', 'Bill', "BILL'S car. Then Bill's hat, and a will.", 'BILL & ANN', 'YOUNG WILL', 'WILLIAM']);
  });
  it('can make a name out of a role', () => {
    expect(renamed('WOMAN', 'GRACE', ['character', 'WOMAN'], ['action', 'The WOMAN reads. A woman can wait.'])).toEqual(['GRACE', 'The GRACE reads. A woman can wait.']);
  });
  it('changes a name of which only some letters are bold, and leaves what is around it alone', () => {
    const bold = schema.marks.bold!.create();
    const state = make(['character', 'TOM'], ['action', [schema.text('So '), schema.text('To', [bold]), schema.text('m sits. '), schema.text('Rain.', [bold])]]);
    const { cues, mentions } = usesOf(state.doc, 'TOM', FEATURE_PROFILE);
    const { doc } = renameCharacter(state, [...cues, ...mentions], newName('Bill')!);
    expect(doc.child(1).children.map(({ text, marks }) => [text, marks.length])).toEqual([['So ', 0], ['Bill', 1], [' sits. ', 0], ['Rain.', 1]]);
  });
  it('does not lose its place when the new name has the old one in it', () => {
    expect(renamed('TOM', 'TOM TOMSON', ['character', 'TOM'], ['action', 'So TOM and TOM.'])).toEqual(['TOM TOMSON', 'So TOM TOMSON and TOM TOMSON.']);
  });
});
