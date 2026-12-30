// A comment stays on its words, whatever happens to the line they are in and whoever does it.
import { describe, expect, it } from 'vitest';
import { FEATURE_PROFILE, type CommentThread } from '@writers-room/shared';
import { Pen, type ScriptLine } from '@writers-room/shared/script';
import { enterCommand, setElement } from '../editor/commands';
import { newName, renameCharacter, usesOf } from '../editor/rename';
import { L, Room, type Person } from '../../test/room';
import { anchorsOf, commentRanges } from './anchors';

const script = [
  L('hA', 'int. kitchen - day', 'sceneHeading'),
  L('a1', 'Anna pours coffee. The pot is empty.'),
  L('c1', 'Bob', 'character'),
  L('d1', 'Is there any left?', 'dialogue'),
  L('hB', 'ext. yard - night', 'sceneHeading'),
  L('b1', 'Rain.'),
];

/** Two people; Ann has put a comment on some words. */
function commented(words: string, row: number) {
  const room = new Room(script);
  const [ann, ben] = [room.join('Ann', 5), room.join('Ben', 9)];
  const offset = ann.lines[row]!.text.indexOf(words);
  ann.goTo(row, offset, row, offset + words.length);
  const anchors = anchorsOf(ann.binding, ann.state, FEATURE_PROFILE)!;
  const thread = { id: 't', ...anchors } as unknown as CommentThread;
  /** The words under the comment, as each of them sees it. */
  const seen = () => {
    room.settle();
    return [ann, ben].map((p: Person) => {
      const range = commentRanges(p.script, p.state.doc, [thread]).get('t');
      return range ? p.state.doc.textBetween(range.from, range.to, '|') : null;
    });
  };
  return { room, ann, ben, anchors, seen };
}

const command = (p: Person, run: ReturnType<typeof enterCommand>) => run(p.state, (tr) => p.view.dispatch(tr));

describe('a comment', () => {
  it('quotes its words as the page shows them', () => {
    expect(commented('kitchen', 0).anchors.quotedText).toBe('KITCHEN');
    expect(commented('coffee', 1).anchors.quotedText).toBe('coffee');
    const { ann } = commented('Bob', 2);
    ann.goTo(1, 34, 3, 2);
    expect(anchorsOf(ann.binding, ann.state, FEATURE_PROFILE)!.quotedText).toBe('y.\nBOB\nIs');
    ann.goTo(1, 3);
    expect(anchorsOf(ann.binding, ann.state, FEATURE_PROFILE)).toBeNull();
  });
  it('stays while colleagues write around and in it', () => {
    const { ann, ben, seen } = commented('pours coffee', 1);
    ben.goTo(1, 0);
    ben.type('Early. ');
    ann.goTo(1, ann.lines[1]!.text.indexOf('coffee'));
    ann.type('hot ');
    ben.goTo(0, 0);
    ben.enter();
    expect(seen()).toEqual(['pours hot coffee', 'pours hot coffee']);
  });
  it('stays when its line becomes another element', () => {
    const { ben, seen } = commented('Bob', 2);
    ben.goTo(2, 1);
    command(ben, setElement('action'));
    expect(seen()).toEqual(['Bob', 'Bob']);
  });
  it('stays when its scene is dragged away', () => {
    const { ben, seen } = commented('any left', 3);
    ben.dragScene(4, null);
    ben.type('x');
    expect(ben.lines[0]!.id).toBe('hB');
    expect(seen()).toEqual(['any left', 'any left']);
  });
  it('stays when somebody presses Enter in front of it, or in the middle of it', () => {
    const { ben, seen } = commented('The pot', 1);
    ben.goTo(1, 19);
    command(ben, enterCommand(FEATURE_PROFILE));
    expect(seen()).toEqual(['The pot', 'The pot']);
    ben.goTo(2, 3);
    command(ben, enterCommand(FEATURE_PROFILE));
    expect(seen()).toEqual(['The| pot', 'The| pot']);
    ben.goTo(3, 0);
    ben.backspace();
    expect(seen()).toEqual(['The pot', 'The pot']);
  });
  it('stays when its line is joined to the one above', () => {
    const { ben, seen } = commented('any left', 3);
    ben.goTo(3, 0);
    ben.backspace();
    expect(ben.lines[2]!.text).toBe('BobIs there any left?');
    expect(seen()).toEqual(['any left', 'any left']);
  });
  it('goes to the new name when a character is renamed', () => {
    const { ben, seen } = commented('Bob', 2);
    ben.view.dispatch(renameCharacter(ben.state, usesOf(ben.state.doc, 'BOB', FEATURE_PROFILE).cues, newName('Raymond')!));
    expect(seen()).toEqual(['Raymond', 'Raymond']);
  });
  it('travels with a scene that is cut and pasted, also when only the empty line is left there', () => {
    for (const leaves of [false, true]) {
      for (const [words, row] of [['kitchen', 0], ['any left', 3]] as const) {
        const { ben, ann, seen } = commented(words, row);
        const lines = ben.cut(0, 4, leaves);
        expect(seen()).toEqual([null, null]);
        // Meanwhile Ann writes on.
        ann.goTo(ann.lines.length - 1, 5);
        ann.type(' Thunder.');
        ann.enter();
        seen();
        ben.paste(ben.lines.length - 1, lines);
        expect(seen()).toEqual([words, words]);
        expect(ben.lines.map((l) => l.element).slice(-4)).toEqual(['sceneHeading', 'action', 'character', 'dialogue']);
      }
    }
  });
  it('is loose when its words are gone, and back when they come back', () => {
    const { ben, seen } = commented('pours coffee', 1);
    ben.goTo(1, 5, 1, 18);
    ben.backspace();
    expect(seen()).toEqual([null, null]);
    ben.undo.undo(ben.state);
    expect(seen()).toEqual(['pours coffee', 'pours coffee']);
  });
  it('is still there after going back to an earlier version', () => {
    const { room, ben, seen } = commented('pours coffee', 1);
    const version: ScriptLine[] = JSON.parse(JSON.stringify(room.script.version()));
    ben.goTo(1, 0, 1, 36);
    ben.type('Nothing.');
    ben.dragScene(4, null);
    room.settle();
    room.doc.transact(() => new Pen(room.script, null, 'placed').rewrite(version));
    expect(seen()).toEqual(['pours coffee', 'pours coffee']);
  });
  it('says nothing about places that make no sense', () => {
    const { ann } = commented('Rain', 5);
    const odd = ['', 'x', '1', '1.2.3', '-1.2', '99999999999.1', 'AAAA=='].map((anchor, i) => ({ id: String(i), anchorStart: anchor, anchorEnd: anchor }) as unknown as CommentThread);
    expect([...commentRanges(ann.script, ann.state.doc, odd).values()]).toEqual(odd.map(() => null));
  });
});
