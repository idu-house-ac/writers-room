import { describe, expect, it } from 'vitest';
import { AllSelection, type Command } from '@tiptap/pm/state';
import { FEATURE_PROFILE } from '@writers-room/shared';
import { setElement, tabCommand } from '../src/editor/commands';
import { usesOf, type LetterAt } from '../src/editor/rename';
import * as Y from 'yjs';
import { ScriptDoc, type ScriptLine } from '@writers-room/shared/script';
import { L, Room, schema, type Person } from './room';

/** When both change the same thing at the same moment, Ben's change is the one that counts. */
const two = (...lines: Parameters<typeof L>[]) => {
  const room = new Room(lines.map((l) => L(...l)));
  return { room, ann: room.join('Ann', 5), ben: room.join('Ben', 9) };
};

describe('two people in one script', () => {
  it('shows the same script to both', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two']);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'two']);
    ann.goTo(0, 3);
    ann.type(' more');
    room.settle();
    expect(ben.lines.map((l) => l.text)).toEqual(['one more', 'two']);
    expect(room.text).toBe('one more / two');
  });

  it('keeps carets where they are when identical lines are around', () => {
    const { room, ann, ben } = two(['1', 'YES'], ['2', 'YES'], ['3', 'YES']);
    ann.goTo(2, 1);
    ben.goTo(0, 0);
    ben.enter();
    ben.goTo(1, 3);
    ben.type('!');
    room.settle();
    expect(ann.picture).toBe(' / YES! / YES / Y|ES');
  });

  it('bold that somebody has chosen for the next words stays chosen while a colleague writes', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two']);
    const bold = schema.marks.bold!.create();
    ann.goTo(0, 3);
    ann.view.dispatch(ann.state.tr.addStoredMark(bold));
    ben.goTo(1, 3);
    ben.type('!');
    ben.goTo(0, 0);
    ben.type('>');
    room.settle();
    ann.type(' x');
    room.settle();
    expect(ben.script.lines[0]!.runs).toEqual([{ text: '>one' }, { text: ' x', marks: ['bold'] }]);
  });

  it('Enter at the end, in the middle and at the start', () => {
    const { room, ann, ben } = two(['1', 'hello world']);
    ann.goTo(0, 11);
    ann.enter();
    ann.type('next');
    ann.goTo(0, 5);
    ann.enter();
    ann.goTo(0, 0);
    ann.enter();
    room.settle();
    expect(room.text).toBe(' / hello /  world / next');
    expect(ben.lines).toEqual(ann.lines);
    expect(ann.lines[1]!.id).toBe('1');
  });

  it('typing at the end of a line somebody splits stays at its end', () => {
    const { room, ann, ben } = two(['1', 'The dog runs']);
    ann.goTo(0, 7);
    ben.goTo(0, 12);
    ann.enter();
    ben.type(' home');
    room.settle();
    expect(room.text).toBe('The dog /  runs home');
    expect(ben.picture).toBe('The dog /  runs home|');
    ben.type('.');
    room.settle();
    expect(ann.lines.map((l) => l.text)).toEqual(['The dog', ' runs home.']);
  });

  it('typing in the half that Enter carries off follows it', () => {
    const { room, ann, ben } = two(['1', 'The dog runs home']);
    ann.goTo(0, 12);
    ben.goTo(0, 3);
    ann.enter();
    ben.type(' big');
    ann.send();
    ben.receive();
    expect(ben.picture).toBe('The big| dog runs /  home');
    ben.type(' red');
    room.settle();
    expect(room.text).toBe('The big red dog runs /  home');
    expect(ann.lines).toEqual(ben.lines);
  });

  it('typing in a line that is joined to the one above follows it', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', ' two three']);
    ann.goTo(1, 0);
    ben.goTo(1, 4);
    ben.type(' and a half');
    ann.backspace();
    room.settle();
    expect(room.text).toBe('one two and a half three');
    expect(ben.picture).toBe('one two and a half| three');
  });

  it('a line somebody is typing in comes back when it is deleted', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ben.goTo(1, 3);
    ben.type(' x');
    ann.goTo(1, 0);
    ann.cut(1);
    room.settle();
    expect(room.text).toBe('one / two x / three');
    expect(ben.picture).toBe('one / two x| / three');
  });

  it('a line somebody has just typed in comes back when it is deleted by a colleague who has seen all of it, but not a while later', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ben.goTo(1, 3);
    ben.type(' x');
    room.settle();
    ann.cut(1);
    room.settle();
    expect(room.text).toBe('one / two x / three');
    expect(ben.picture).toBe('one / two x| / three');
    ben.clock += 10_000;
    ann.cut(1);
    room.settle();
    expect(room.text).toBe('one / three');
    expect(ben.picture).toBe('one| / three');
  });

  it('a line that comes back after it was cut, because a colleague was typing in it, is not doubled by pasting it', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    const line = ann.cut(1);
    ben.goTo(1, 3);
    ben.type('!');
    room.settle();
    expect(room.text).toBe('one / two! / three');
    ann.paste(0, line);
    room.settle();
    expect(room.text).toBe('two! / one / three');
    expect(ben.picture).toBe('two!| / one / three');
  });

  it('a line that Undo has changed since it was cut is pasted the way it was cut', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ann.goTo(1, 3);
    ann.type(' more');
    room.settle();
    ann.clock += 10_000;
    ann.undo.pause();
    const line = ann.cut(1);
    ben.goTo(1, 0);
    ben.type('x');
    ben.cut(1);
    room.settle();
    expect(room.text).toBe('one / three');
    // It is Ben who has taken the line out, so that is not Ann's to take back any more. Her word in it is.
    ann.undo.undo(ann.state);
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one / three');
    ann.paste(0, line);
    room.settle();
    expect(room.text).toBe('two more / one / three');
  });

  it('a line that is joined to the one above does not come back empty because somebody is typing in it', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two']);
    ann.goTo(1, 0);
    ann.backspace();
    ann.enter();
    room.settle();
    ben.goTo(1, 3);
    ben.type('!');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('onetwo!');
    expect(ben.picture).toBe('onetwo!|');
  });

  it('a word stays whole while somebody makes the text in front of it bold and presses Enter there', () => {
    for (const [a, b] of [[10, 20], [20, 10]] as const) {
      const room = new Room([L('1', 'one')]);
      const ann = room.join('Ann', a);
      const ben = room.join('Ben', b);
      ann.goTo(0, 3);
      ann.type('w');
      ben.goTo(0, 0, 0, 3);
      ben.mark('bold');
      ben.goTo(0, 3);
      ben.enter();
      ann.type('ord');
      room.settle();
      expect(room.text).toBe('oneword / ');
      expect(ann.picture).toBe('oneword| / ');
    }
  });

  it('emoji are typed, erased and split around without being cut in half', () => {
    const { room, ann, ben } = two(['1', 'a😀b'], ['2', '👩‍🚀']);
    ann.goTo(0, 3);
    ben.goTo(0, 1);
    ann.type('😁');
    ben.type('😂');
    room.settle();
    expect(room.text).toBe('a😂😀😁b / 👩‍🚀');
    ann.undo.pause();
    ann.goTo(0, 3, 0, 5);
    ann.backspace();
    ben.goTo(0, 5);
    ben.enter();
    room.settle();
    expect(room.text).toBe('a😂 / 😁b / 👩‍🚀');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('a😂😀 / 😁b / 👩‍🚀');
    expect(ann.lines).toEqual(ben.lines);
  });

  describe('Enter at the end of a line in which a colleague is still writing', () => {
    const start = () => {
      const { room, ann, ben } = two(['1', 'It rains.'], ['2', 'Next.']);
      /** What Ann adds at the end, bit by bit, with this in between. */
      const around = (work: () => void) => {
        ann.goTo(0, ann.lines[0]!.text.length);
        ann.type(' She walks t');
        room.settle();
        work();
        ann.type('o');
        room.settle();
        // This is still on its way when Ben presses Enter.
        ann.type(' the w');
        ben.enter();
        room.settle();
        ben.type('Ben is here.');
        ann.type('indow.');
        room.settle();
        expect(ben.lines).toEqual(ann.lines);
        return room.text;
      };
      return { room, ann, ben, around };
    };

    it('begins a new line below all of it', () => {
      const { ben, around } = start();
      expect(around(() => ben.goTo(0, 21))).toBe('It rains. She walks to the window. / Ben is here. / Next.');
    });

    it('also when that began while he was finishing his own words there', () => {
      const { room, ben, around } = start();
      ben.goTo(0, 9);
      ben.type(' Hard');
      room.settle();
      expect(around(() => ben.type('.'))).toBe('It rains. Hard. She walks to the window. / Ben is here. / Next.');
    });

    it('also when the line was still empty', () => {
      const { room, ann, ben, around } = start();
      ann.goTo(0, 0, 0, 9);
      ann.backspace();
      room.settle();
      ben.goTo(0, 0);
      expect(around(() => expect(ben.picture).toBe('| She walks t / Next.'))).toBe(' She walks to the window. / Ben is here. / Next.');
    });

    it.each<[string, (ben: Person) => void]>([
      ['clicked', (ben) => ben.goTo(0, 9)],
      ['used a key that leaves the caret where it is', (ben) => ben.binding.stay(ben.state)],
    ])('splits the line where he has %s since', (_what, choose) => {
      const { ben, around } = start();
      ben.goTo(0, 9);
      expect(around(() => choose(ben))).toBe('It rains. / Ben is here. She walks to the window. / Next.');
    });

    it('or where he has removed something of hers behind the caret', () => {
      const { ben, around } = start();
      ben.goTo(0, 9);
      expect(around(() => ben.view.dispatch(ben.state.tr.delete(10, 11)))).toBe('It rains. / Ben is here.She walks to the window. / Next.');
    });

    describe('that she goes on with while he clicks', () => {
      /** She writes on until `later` ms before he clicks behind "It rains. She". */
      const click = (later: number, choose: (ben: Person) => void = (ben) => ben.click(0, 13)) => {
        const { room, ann, ben } = start();
        ann.goTo(0, 9);
        ann.type(' She');
        room.settle();
        ben.clock += 10_000;
        ann.type(' walks');
        room.settle();
        ben.clock += later;
        choose(ben);
        ben.enter();
        ann.type(' home.');
        room.settle();
        ben.type('Ben.');
        room.settle();
        expect(ben.lines).toEqual(ann.lines);
        return room.text;
      };

      it('counts as behind it', () => {
        expect(click(1000)).toBe('It rains. She walks home. / Ben. / Next.');
      });

      it('also when he selects a word with it and writes another one', () => {
        expect(
          click(1000, (ben) => {
            ben.goTo(0, 10, 0, 13, true);
            ben.type('Ann');
          }),
        ).toBe('It rains. Ann walks home. / Ben. / Next.');
      });

      it('but not when he could see it for a while', () => {
        expect(click(2000)).toBe('It rains. She / Ben. walks home. / Next.');
      });

      it('nor when he goes there with a key', () => {
        expect(click(1000, (ben) => ben.goTo(0, 13))).toBe('It rains. She / Ben. walks home. / Next.');
      });

      it('nor when he clicks in front of something older', () => {
        expect(click(1000, (ben) => ben.click(0, 12))).toBe('It rains. Sh / Ben.e walks home. / Next.');
      });

      it.each([
        ['one second', 20, 'It rains. She walks home. / Ben. / Next.'],
        ['two seconds', 15, 'It rains. She w / Ben.alks home. / Next.'],
      ])('counts where the end was %s ago, when she writes a letter every 0.2 seconds', (_when, offset, text) => {
        const { room, ann, ben } = start();
        ann.goTo(0, 9);
        for (const letter of ' She walks home.') {
          ann.type(letter);
          room.settle();
          ben.clock += 200;
        }
        ben.click(0, offset);
        ben.enter();
        room.settle();
        ben.type('Ben.');
        room.settle();
        expect(room.text).toBe(text);
      });

      it('but not in the middle of words that have come in one piece', () => {
        const { room, ann, ben } = start();
        ann.goTo(1, 0, 1, 5);
        const copied = ann.copy();
        ann.goTo(0, 9);
        ann.insert(copied);
        room.settle();
        expect(ben.lines[0]!.text).toBe('It rains.Next.');
        ben.click(0, 11);
        ben.enter();
        room.settle();
        expect(room.text).toBe('It rains.Ne / xt. / Next.');
      });

      it('nor in front of what he has just written there himself, while she writes somewhere else', () => {
        const { room, ann, ben } = start();
        ben.goTo(0, 9);
        ann.goTo(1, 5);
        ann.type('!');
        room.settle();
        ben.type(' Hard.');
        ben.click(0, 9);
        ben.enter();
        expect(ben.picture).toBe('It rains. / | Hard. / Next.!');
      });

      it('nor in his own words, or in a script that has only just arrived', () => {
        const { room, ben } = start();
        ben.goTo(0, 9);
        ben.type(' Hard.');
        ben.click(0, 12);
        ben.enter();
        room.settle();
        expect(ben.picture).toBe('It rains. Ha / |rd. / Next.');
        const cai = room.join('Cai', 12);
        cai.click(0, 5);
        cai.enter();
        expect(cai.picture).toBe('It ra / |ins. Ha / rd. / Next.');
      });
    });

    it.each<[string, (ben: Person) => void]>([
      ['his Enter', (ben) => ben.enter()],
      ['his last words', (ben) => ben.type(' Hard.')],
      ['his last words, which he has brought again,', (ben) => (ben.type(' Hard.'), ben.undo.undo(ben.state), ben.undo.redo(ben.state))],
    ])('also after he has taken back %s', (_what, act) => {
      const { room, ann, ben, around } = start();
      ben.goTo(0, 9);
      const text = around(() => {
        act(ben);
        room.settle();
        ben.undo.undo(ben.state);
        room.settle();
        expect(ben.picture).toBe('It rains.| She walks t / Next.');
        ann.goTo(0, ann.lines[0]!.text.length);
      });
      expect(text).toBe('It rains. She walks to the window. / Ben is here. / Next.');
    });

    it.each([
      ['forwards', 3, 9],
      ['backwards', 9, 3],
    ])('also when he had selected the last word %s to write another one', (_how, from, to) => {
      const { ben, around } = start();
      ben.goTo(0, from, 0, to);
      expect(around(() => ben.type('snows.'))).toBe('It snows. She walks to the window. / Ben is here. / Next.');
    });

    it('but not when his selection only goes up to the beginning of that line', () => {
      const { room, ann, ben } = two(['1', 'It rains.'], ['2', '']);
      ben.goTo(0, 3, 1, 0);
      ann.goTo(1, 0);
      ann.type('She walks');
      room.settle();
      ben.enter();
      room.settle();
      expect(room.text).toBe('It  / She walks');
    });

    it.each<[string, (room: Room, ann: Person, ben: Person) => void]>([
      ['the line goes and returns', (room, ann, ben) => (ben.goTo(0, 9, 0, 2), ann.cut(0), room.settle(), ann.undo.undo(ann.state))],
      ['the line goes in which he had begun', (_room, ann, ben) => (ben.goTo(1, 5, 0, 2), ann.cut(1))],
      [
        'that line is gone when he takes back what he has done with it',
        (room, ann, ben) => (ben.goTo(1, 5, 0, 2), ben.mark('bold'), room.settle(), ben.undo.pause(), ann.cut(1), room.settle(), ben.undo.undo(ben.state)),
      ],
    ])('nor when he had selected backwards from there, and %s', (_what, act) => {
      const { room, ann, ben } = start();
      act(room, ann, ben);
      room.settle();
      expect(ben.picture).toMatch(/^It\| rains\./);
      ben.enter();
      expect(ben.picture).toMatch(/^It \/ \| rains\./);
    });

    it.each<[string, (ben: Person) => void]>([
      ['written', (ben) => ben.type(' hard')],
      ['removed all that was behind it', (ben) => ben.view.dispatch(ben.state.tr.delete(3, 10))],
    ])('nor when Undo has put him back into the middle, where he had %s', (_what, act) => {
      const { room, ben } = start();
      ben.goTo(0, 2);
      act(ben);
      room.settle();
      ben.undo.undo(ben.state);
      expect(ben.picture).toBe('It| rains. / Next.');
      ben.enter();
      expect(ben.picture).toBe('It / | rains. / Next.');
    });

    it('nor when his selection does not go that far any more, because she has taken back what she had erased in it', () => {
      const { room, ann, ben } = two(['1', 'It rains.'], ['2', 'Mine is here.'], ['3', 'Next.']);
      ann.goTo(1, 5, 1, 8);
      ann.backspace();
      room.settle();
      ben.goTo(0, 0, 1, 10);
      ann.undo.undo(ann.state);
      room.settle();
      ben.type('New.');
      expect(ben.picture).toBe('New.|is here. / Next.');
      ben.enter();
      room.settle();
      expect(room.text).toBe('New. / is here. / Next.');
    });

    it('but it is, when the end of the line above is all that is left of his selection', () => {
      const { room, ann, ben } = two(['1', 'It rains.'], ['2', 'Mine is here.'], ['3', 'Next.']);
      ben.goTo(1, 13, 0, 9);
      ann.cut(1);
      room.settle();
      expect(ben.picture).toBe('It rains.| / Next.');
      ann.goTo(0, 9);
      ann.type(' She walks');
      room.settle();
      ben.enter();
      room.settle();
      expect(room.text).toBe('It rains. She walks /  / Next.');
    });

    it('also when his own line has been taken out, and he waits at the end of the one above', () => {
      const { room, ann, ben } = two(['1', 'It rains.'], ['2', 'Mine'], ['3', 'Next.']);
      ben.goTo(1, 2);
      ann.cut(1);
      room.settle();
      expect(ben.picture).toBe('It rains.| / Next.');
      ann.goTo(0, 9);
      ann.type(' She walks');
      room.settle();
      ben.enter();
      room.settle();
      expect(room.text).toBe('It rains. She walks /  / Next.');
    });

    it('but when that line returns, he is in the middle of it again', () => {
      const { room, ann, ben } = two(['1', 'It rains.'], ['2', 'Mine'], ['3', 'Next.']);
      ben.goTo(1, 2);
      const line = ann.cut(1);
      room.settle();
      ann.paste(1, line);
      room.settle();
      expect(ben.picture).toBe('It rains. / Mi|ne / Next.');
      ben.enter();
      room.settle();
      expect(room.text).toBe('It rains. / Mi / ne / Next.');
    });

    it('or at the end of it again, also when it returns somewhere else', () => {
      const { room, ann, ben } = start();
      ben.goTo(0, 9);
      const line = ann.cut(0);
      room.settle();
      ann.paste(1, line);
      room.settle();
      expect(ben.picture).toBe('Next. / It rains.|');
      ann.goTo(1, 9);
      ann.type(' She walks');
      room.settle();
      ben.enter();
      room.settle();
      expect(room.text).toBe('Next. / It rains. She walks / ');
    });

    it('nor is it the end when he waits at the start of the next line', () => {
      const { room, ann, ben } = start();
      ben.goTo(0, 9);
      ann.cut(0);
      room.settle();
      expect(ben.picture).toBe('|Next.');
      ben.enter();
      room.settle();
      expect(room.text).toBe(' / Next.');
    });

    it('splits off a line that has been joined to it since', () => {
      const { room, ann, ben } = start();
      ben.goTo(0, 9);
      ann.goTo(1, 0);
      ann.backspace();
      room.settle();
      expect(ben.picture).toBe('It rains.|Next.');
      ben.enter();
      room.settle();
      expect(ben.picture).toBe('It rains. / |Next.');
      expect(room.text).toBe('It rains. / Next.');
    });
  });

  it('both press Enter at the same place, or join the same line', () => {
    const { room, ann, ben } = two(['1', 'hello world'], ['2', ' again']);
    ann.goTo(0, 5);
    ben.goTo(0, 5);
    ann.enter();
    ben.enter();
    room.settle();
    expect(room.text).toBe('hello /  world /  again');
    ann.goTo(2, 0);
    ben.goTo(2, 0);
    ann.backspace();
    ben.backspace();
    room.settle();
    expect(room.text).toBe('hello /  world again');
    expect(ann.lines).toEqual(ben.lines);
  });

  it('a new line in place of others stays where they were, also when an emptied line of before stands there', () => {
    const { ann, ben, room } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
    // What is left of the second line belongs to the first one. Ben makes a line in between.
    ann.goTo(1, 0);
    ann.backspace();
    ann.goTo(0, 3, 0, 6);
    ann.backspace();
    ben.goTo(0, 3);
    ben.enter();
    ben.type('new');
    room.settle();
    expect(room.text).toBe('one / new / three / four');
    ben.clock += 10_000;
    const { length } = ann.script.moves;
    ann.goTo(1, 0, 2, 2);
    ann.enter();
    room.settle();
    expect(room.text).toBe('one /  / ree / four');
    // Nothing had to be moved for that.
    expect(ann.script.moves.length).toBe(length);
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one / new / three / four');
    room.check();
  });
  it.each([5, 9])('Enter once more where both have pressed it at the same moment makes one more line (client %i)', (client) => {
    const room = new Room([L('1', 'Bar'), L('2', 'one two')]);
    const [ann, ben] = [room.join('Ann', client), room.join('Ben', 14 - client)];
    for (const person of [ann, ben]) {
      person.goTo(1, 4);
      person.enter();
    }
    room.settle();
    expect(room.text).toBe('Bar / one  / two');
    ann.goTo(2, 0);
    ann.enter();
    expect(ann.picture).toBe('Bar / one  /  / |two');
    room.settle();
    expect(room.text).toBe('Bar / one  /  / two');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('Bar / one  / two');
    room.check();
  });
  it.each([[5, 9], [9, 5]])('Enter works in, in front of and behind a word that both have put back (%i, %i)', (a, b) => {
    const text = 'one two three';
    const room = new Room([L('1', text), L('2', 'end')]);
    const [ann, ben] = [room.join('Ann', a), room.join('Ben', b)];
    for (const person of [ann, ben]) {
      person.goTo(0, 4, 0, 7);
      person.backspace();
    }
    room.settle();
    for (const person of [ann, ben]) person.undo.undo(person.state);
    room.settle();
    expect(room.text).toBe(`${text} / end`);
    for (const person of [ann, ben]) {
      for (const at of [4, 5, 6, 7]) {
        person.goTo(0, at);
        person.enter();
        expect(person.picture).toBe(`${text.slice(0, at)} / |${text.slice(at)} / end`);
        room.settle();
        expect(room.text).toBe(`${text.slice(0, at)} / ${text.slice(at)} / end`);
        person.backspace();
        room.settle();
        expect(room.text).toBe(`${text} / end`);
      }
    }
    room.check();
  });
  it('both split the same line at different places', () => {
    const { room, ann, ben } = two(['1', 'hello world foo']);
    ann.goTo(0, 5);
    ben.goTo(0, 11);
    ann.enter();
    ben.enter();
    room.settle();
    expect(room.text).toBe('hello /  world /  foo');
  });

  it('one splits a line while the other joins it', () => {
    const { room, ann, ben } = two(['0', 'zero '], ['1', 'hello world']);
    ann.goTo(1, 5);
    ben.goTo(1, 0);
    ann.enter();
    ben.backspace();
    room.settle();
    expect(room.text).toBe('zero hello /  world');
    expect(ann.picture).toBe('zero hello / | world');
    expect(ben.picture).toBe('zero |hello /  world');
  });

  /** Both join line 2 to line 1 at the same moment. Then Ben presses Enter there again and cuts that line. */
  const joinedAndCut = (annsId: number, bensId: number) => {
    const room = new Room([L('1', 'one'), L('2', 'two'), L('3', 'three')]);
    const [ann, ben] = [room.join('Ann', annsId), room.join('Ben', bensId)];
    ann.goTo(1, 0);
    ann.backspace();
    ben.goTo(1, 0);
    ben.backspace();
    ben.enter();
    expect(ben.picture).toBe('one / |two / three');
    return { room, ann, ben, nodes: ben.cut(1) };
  };

  it.each([[5, 9], [9, 5]])('a line stays cut when a colleague joined it to the one above at the same moment (%i, %i)', (a, b) => {
    const { room, ann, ben, nodes } = joinedAndCut(a, b);
    room.settle();
    expect(room.text).toBe('one / three');
    // It must not come back by itself either when there is nothing in between any more.
    ben.goTo(1, 0);
    ben.enter();
    room.settle();
    ben.goTo(2, 0);
    ben.backspace();
    room.settle();
    expect(room.text).toBe('one / three');
    ben.paste(2, nodes);
    room.settle();
    expect(room.text).toBe('one / three / two');
    expect(ann.lines).toEqual(ben.lines);
  });

  const ALL = 'a1 a2 b1 b2 c1 c2 c3 c4 d1 d2 e1 e2'.split(' ');
  it.each<[string, (ben: Person) => void, string[]?]>([
    ['presses Enter in it', (ben) => (ben.goTo(2, 5), ben.enter())],
    ['presses Enter in it and writes there', (ben) => (ben.goTo(2, 5), ben.enter(), ben.type('n1 '))],
    ['writes a new line behind it', (ben) => (ben.goTo(2, 11), ben.enter(), ben.type('n1'))],
    ['presses Enter in front of it', (ben) => (ben.goTo(2, 0), ben.enter())],
    ['joins it to the line above', (ben) => (ben.goTo(2, 0), ben.backspace())],
    ['joins the next line to it', (ben) => (ben.goTo(3, 0), ben.backspace())],
    ['writes in it', (ben) => (ben.goTo(2, 6), ben.type('n1 '))],
    ['erases a word in it', (ben) => (ben.goTo(2, 3, 2, 6), ben.backspace()), ['c2']],
    ['replaces all of it', (ben) => (ben.goTo(2, 0, 2, 11), ben.type('n1')), ['c1', 'c2', 'c3', 'c4']],
  ])('a line can be cut and pasted elsewhere while a colleague %s: every word is there once', (what, work, erased = []) => {
    for (const lines of [1, 2]) {
      for (const [a, b] of [[5, 9], [9, 5]] as const) {
        for (const heard of [false, true]) {
          for (const target of ['a1', 'b1', 'e1']) {
            const room = new Room([L('1', 'a1 a2'), L('2', 'b1 b2'), L('3', 'c1 c2 c3 c4'), L('4', 'd1 d2'), L('5', 'e1 e2')]);
            const [ann, ben] = [room.join('Ann', a), room.join('Ben', b)];
            const nodes = ann.cut(2, lines);
            work(ben);
            // Either she pastes at once, or she has seen what he did before that.
            if (heard) room.settle();
            // When he joins it to another line at the very same moment, his change can be the one that counts. Then
            // she sees that the line is still there, and what she pastes is a copy.
            const back = what.startsWith('joins it') && ann.lines.some((l) => l.text.includes('c1'));
            ann.paste(ann.lines.findIndex((l) => l.text.startsWith(target)), nodes);
            room.settle();
            const told = `${lines} cut, pasted at ${target}, ${a} and ${b}, ${heard ? 'after' : 'before'} she hears of it: ${room.text}`;
            const words = room.text.match(/[a-e]\d/g)!.sort();
            const twice = back ? ['c1', 'c2', 'c3', 'c4'] : [];
            expect(words, told).toEqual([...ALL.filter((word) => !erased.includes(word)), ...twice].sort());
            expect(room.text.split('n1').length, told).toBe(/writes|replaces/.test(what) ? 2 : 1);
            expect(ann.lines, told).toEqual(ben.lines);
            room.check();
          }
        }
      }
    }
  });
  it.each([[5, 9], [9, 5]])('the rest of a line stays when the word that kept it in the script goes (%i, %i)', (a, b) => {
    const { room, ann, ben } = joinedAndCut(a, b);
    ann.goTo(0, 4);
    ann.type('!');
    room.settle();
    const kept = room.text;
    expect(['onet!wo / three', 'one / t!wo / three']).toContain(kept);
    ann.undo.pause();
    ann.backspace();
    expect(ann.lines.map((l) => l.text).join(' / ')).toBe(kept.replace('!', ''));
    room.settle();
    expect(room.text).toBe(kept.replace('!', ''));
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe(kept);
    expect(ben.lines).toEqual(ann.lines);
  });
});

describe('moving scenes', () => {
  const scenes = () =>
    two(['a', 'INT. A', 'sceneHeading'], ['a1', 'in a'], ['b', 'INT. B', 'sceneHeading'], ['b1', 'in b'], ['c', 'INT. C', 'sceneHeading'], ['c1', 'in c']);

  it('typing in a scene that is being moved goes with it', () => {
    const { room, ann, ben } = scenes();
    ben.goTo(5, 4);
    ann.dragScene(4, null);
    ben.type(' and more');
    ben.enter();
    ben.type('new line');
    room.settle();
    expect(room.text).toBe('INT. C / in c and more / new line / INT. A / in a / INT. B / in b');
    expect(ben.picture).toBe('INT. C / in c and more / new line| / INT. A / in a / INT. B / in b');
    expect(ann.lines).toEqual(ben.lines);
  });

  it('a scene never lands inside another one', () => {
    for (let i = 0; i < 12; i++) {
      const { room, ann, ben } = scenes();
      ben.goTo(1, 4);
      ben.enter();
      ben.type('added');
      ann.dragScene(4, 'a1');
      if (i % 2) ann.send();
      room.settle();
      expect(room.text).toBe('INT. A / in a / added / INT. C / in c / INT. B / in b');
      expect(ben.picture).toBe('INT. A / in a / added| / INT. C / in c / INT. B / in b');
    }
  });

  it('two people drag the same scene', () => {
    const { room, ann, ben } = scenes();
    ann.dragScene(4, null);
    ben.dragScene(4, 'a1');
    room.settle();
    expect(room.text.split(' / ').filter((t) => t === 'INT. C')).toHaveLength(1);
    expect(room.text.split(' / ')).toHaveLength(6);
    expect(ann.lines).toEqual(ben.lines);
  });

  it('a page knows which lines have been moved, and which have only made room', () => {
    const { room, ann, ben } = scenes();
    ann.dragScene(0, 'b1');
    room.settle();
    expect(room.text).toBe('INT. B / in b / INT. A / in a / INT. C / in c');
    expect([...ben.moved]).toEqual(['a', 'a1']);
    ben.goTo(5, 4);
    ben.type('!');
    room.settle();
    expect([...ann.moved]).toEqual([]);
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('INT. A / in a / INT. B / in b / INT. C / in c!');
    expect([...ben.moved]).toEqual(['a', 'a1']);
    ann.paste(4, ann.cut(2, 2));
    room.settle();
    expect(room.text).toBe('INT. A / in a / INT. C / in c! / INT. B / in b');
    expect([...ben.moved]).toEqual(['b', 'b1']);
  });

  it('moves that make no sense stop nobody', () => {
    const { room, ann, ben } = scenes();
    room.doc.getArray('moves').push([null, 7, { at: 1 }, { at: 2, lines: [['a']], after: '' }, { at: 3, lines: [['a', 'nowhere'], ['c', 'b'], ['nowhere', '']], after: 'nowhere' }]);
    for (const p of [ann, ben]) p.connect();
    room.settle();
    expect([...ben.moved]).toEqual([]);
    ann.goTo(5, 4);
    ann.type('!');
    ann.dragScene(2, null);
    room.settle();
    expect(room.text).toBe('INT. B / in b / INT. A / in a / INT. C / in c!');
    expect([...ben.moved]).toEqual(['b', 'b1']);
  });

  it.each([[5, 9], [9, 5]])('a line that is cut while a colleague drags its scene is there once when it is pasted (%i, %i)', (a, b) => {
    for (const target of [0, 1, 2, 3, 4, 5]) {
      for (const heard of [false, true]) {
        const room = new Room([L('1', 'ONE', 'sceneHeading'), L('2', 'one'), L('3', 'more'), L('4', 'TWO', 'sceneHeading'), L('5', 'two'), L('6', 'THREE', 'sceneHeading'), L('7', 'three')]);
        const [ann, ben] = [room.join('Ann', a), room.join('Ben', b)];
        const nodes = ann.cut(1);
        ben.dragScene(0, '5');
        if (heard) room.settle();
        ann.paste(target, nodes);
        room.settle();
        const lines = room.text.split(' / ');
        expect([...lines].sort(), room.text).toEqual(['ONE', 'THREE', 'TWO', 'more', 'one', 'three', 'two']);
        expect(lines.indexOf('ONE'), room.text).toBeGreaterThan(lines.indexOf('two'));
        room.check();
      }
    }
  });
  it('undo takes back every drag of the same scene, one after the other', () => {
    const room = new Room(['ONE', 'TWO', 'THREE', 'FOUR'].flatMap((name, i) => [L(`h${i}`, name, 'sceneHeading'), L(`a${i}`, name.toLowerCase())]));
    const ann = room.join('Ann');
    const states = [room.text];
    const row = (text: string) => ann.lines.findIndex((l) => l.text === text);
    for (const [scene, behind] of [['ONE', 'two'], ['ONE', 'three'], ['ONE', 'four'], ['TWO', 'one'], ['ONE', null]] as const) {
      ann.dragScene(row(scene), behind && ann.lines[row(behind)]!.id);
      room.settle();
      expect(room.text).not.toBe(states[states.length - 1]);
      states.push(room.text);
    }
    for (let i = states.length - 2; i >= 0; i--) {
      ann.undo.undo(ann.state);
      room.settle();
      expect(room.text).toBe(states[i]);
    }
    for (let i = 1; i < states.length; i++) {
      ann.undo.redo(ann.state);
      room.settle();
      expect(room.text).toBe(states[i]);
    }
  });
  it('undo puts a scene back and leaves a colleague’s words in it', () => {
    const { room, ann, ben } = scenes();
    ann.dragScene(4, null);
    room.settle();
    ben.goTo(1, 4);
    ben.type('!');
    room.settle();
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('INT. A / in a / INT. B / in b / INT. C / in c!');
    expect(ben.picture).toBe('INT. A / in a / INT. B / in b / INT. C / in c!|');
    ann.undo.redo(ann.state);
    room.settle();
    expect(room.text).toBe('INT. C / in c! / INT. A / in a / INT. B / in b');
  });
});

describe('dragging text with the mouse', () => {
  const start = () => {
    const room = new Room([L('1', 'INT. BAR', 'sceneHeading'), L('2', 'Ann sings.'), L('3', 'Ben claps.'), L('4', 'It rains.')]);
    return { room, ann: room.join('Ann', 5), ben: room.join('Ben', 9) };
  };

  it('takes the words along that a colleague is writing in it', () => {
    const { room, ann, ben } = start();
    ann.goTo(1, 0, 3, 0);
    ben.goTo(1, 10);
    ben.type(' Loud.');
    // The first letters are there before Ann lets go, the last ones come after it.
    for (let i = 0; i < 3; i++) ben.send();
    for (let i = 0; i < 3; i++) ann.receive();
    ann.drop(0, 0);
    room.settle();
    expect(room.text).toBe('Ann sings. Loud. / Ben claps. / INT. BAR / It rains.');
    expect(ann.lines.map(({ id }) => id)).toEqual(['2', '3', '1', '4']);
    ben.type('!');
    room.settle();
    expect(room.text).toBe('Ann sings. Loud.! / Ben claps. / INT. BAR / It rains.');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('INT. BAR / Ann sings. Loud.! / Ben claps. / It rains.');
  });

  it('leaves the lines around it what they are, and what was dropped stays selected', () => {
    const { room, ann } = start();
    const before = ann.script.read();
    ann.goTo(0, 0, 1, 0);
    ann.drop(3, 0);
    expect(ann.lines.map(({ id, element, text }) => [id, element, text])).toEqual([
      ['2', 'action', 'Ann sings.'],
      ['3', 'action', 'Ben claps.'],
      ['1', 'sceneHeading', 'INT. BAR'],
      ['4', 'action', 'It rains.'],
    ]);
    const { $from, $to } = ann.state.selection;
    expect([$from.index(0), $from.parentOffset, $to.index(0), $to.parentOffset]).toEqual([2, 0, 3, 0]);
    room.settle();
    expect(room.script.read()).toEqual(ann.script.read());
    ann.undo.undo(ann.state);
    expect(ann.script.read()).toEqual(before);
  });

  it('changes nothing when it is dropped where it is', () => {
    const { room, ann } = start();
    const [before, state] = [ann.script.read(), Y.encodeStateVector(ann.doc)];
    ann.goTo(1, 4, 1, 9);
    for (const offset of [4, 7, 9]) ann.drop(1, offset);
    expect(ann.script.read()).toEqual(before);
    expect(Y.encodeStateVector(ann.doc)).toEqual(state);
    ann.drop(2, 4);
    room.settle();
    expect(room.text).toBe('INT. BAR / Ann . / Ben singsclaps. / It rains.');
    const { from, to } = ann.state.selection;
    expect(ann.state.doc.textBetween(from, to)).toBe('sings');
  });
});

describe('lines that are selected to the end while a colleague goes on writing there', () => {
  const start = () => {
    const room = new Room([L('1', 'INT. BAR', 'sceneHeading'), L('2', 'Ann sings.'), L('3', 'Ben claps.'), L('4', 'INT. HALL', 'sceneHeading'), L('5', 'It rains.')]);
    const [ann, ben] = [room.join('Ann', 5), room.join('Ben', 9)];
    ann.goTo(0, 0, 2, 10);
    ben.goTo(2, 10);
    ben.type(' Loud');
    room.settle();
    return { room, ann, ben };
  };

  it('are cut and pasted with all of it', () => {
    const { room, ann, ben } = start();
    const copied = ann.cutSelected();
    expect(copied.whole).toBe(true);
    ann.goTo(ann.lines.length - 1, 9);
    ann.insert(copied);
    ben.type('er and');
    room.settle();
    ben.type(' louder.');
    room.settle();
    expect(room.text).toBe('INT. HALL / It rains. / INT. BAR / Ann sings. / Ben claps. Louder and louder.');
    expect(ben.lines).toEqual(ann.lines);
  });

  it('are copied as lines, and dragged with all of it', () => {
    const { room, ann, ben } = start();
    expect(ann.copy().whole).toBe(true);
    ann.drop(4, 0);
    room.settle();
    ben.type('ly.');
    room.settle();
    expect(room.text).toBe('INT. HALL / INT. BAR / Ann sings. / Ben claps. Loudly. / It rains.');
  });

  it('but only what is selected goes from a single line, or when somebody has stopped in the middle of one', () => {
    const { room, ann } = start();
    ann.goTo(2, 0, 2, 4);
    ann.cutSelected();
    ann.goTo(0, 0, 1, 4);
    ann.cutSelected();
    room.settle();
    expect(room.text).toBe('sings. / claps. Loud / INT. HALL / It rains.');
  });

  it('and only what was selected goes when that is all of a single line', () => {
    const { room, ann, ben } = start();
    ann.goTo(4, 0, 4, 9);
    ben.goTo(4, 9);
    ben.type(' Har');
    room.settle();
    ann.cutSelected();
    room.settle();
    ben.type('d.');
    room.settle();
    expect(room.text).toBe('INT. BAR / Ann sings. / Ben claps. Loud / INT. HALL /  Hard.');
  });

  it.each([
    ['the mouse', true],
    ['the keys', false],
  ])('also when they are selected from there upwards, with %s', (_what, click) => {
    const { room, ann, ben } = start();
    ann.goTo(2, 15, 2, 15, click);
    ben.type('er');
    room.settle();
    ann.clock += 4000;
    for (const row of click ? [0] : [1, 0]) {
      ann.goTo(2, 15, row, 0, click);
      ben.type(row ? ' and' : ' lou');
      room.settle();
    }
    const copied = ann.cutSelected();
    ann.goTo(ann.lines.length - 1, 9);
    ann.insert(copied);
    ben.type(click ? 'd.' : 'der.');
    room.settle();
    expect(room.text).toBe(`INT. HALL / It rains. / INT. BAR / Ann sings. / Ben claps. Louder${click ? ' loud.' : ' and louder.'}`);
    expect(ben.lines).toEqual(ann.lines);
  });

  it('but nothing goes from an empty line that somebody has begun to select at', () => {
    const { room, ann, ben } = start();
    ben.goTo(4, 9);
    ben.enter();
    room.settle();
    ann.goTo(5, 0);
    ben.type('It pours');
    room.settle();
    ann.goTo(5, 0, 3, 0);
    ann.cutSelected();
    room.settle();
    ben.type('.');
    room.settle();
    expect(room.text).toBe('INT. BAR / Ann sings. / Ben claps. Loud / It pours.');
  });

  it('with what a colleague writes in front of the first one', () => {
    const { room, ann, ben } = start();
    ann.goTo(0, 0, 2, 15);
    ben.goTo(0, 0);
    ben.type('OLD ');
    room.settle();
    const copied = ann.cutSelected();
    ann.goTo(ann.lines.length - 1, 9);
    ann.insert(copied);
    room.settle();
    ben.type('AND NEW ');
    room.settle();
    expect(room.text).toBe('INT. HALL / It rains. / OLD AND NEW INT. BAR / Ann sings. / Ben claps. Loud');
    expect(ann.lines[2]!.element).toBe('sceneHeading');
  });

  it('also when they are selected from the end of the line above', () => {
    const { room, ann, ben } = start();
    ann.goTo(0, 8, 2, 15);
    ben.goTo(2, 15);
    ben.type(' Har');
    room.settle();
    const copied = ann.cutSelected();
    room.settle();
    ann.goTo(ann.lines.length - 1, 9);
    ann.insert(copied);
    ben.type('d.');
    room.settle();
    expect(room.text).toBe('INT. BAR / INT. HALL / It rains. / Ann sings. / Ben claps. Loud Hard.');
    expect(ben.lines).toEqual(ann.lines);
  });

  it('but not with the line above that a colleague has joined the first one to', () => {
    const { room, ann, ben } = start();
    ann.goTo(1, 0, 2, 15);
    ben.goTo(1, 0);
    ben.backspace();
    room.settle();
    expect(room.text).toBe('INT. BARAnn sings. / Ben claps. Loud / INT. HALL / It rains.');
    ann.cutSelected();
    room.settle();
    expect(room.text).toBe('INT. BAR / INT. HALL / It rains.');
  });

  it('but not with the beginning of the first line, when Undo has selected them again from behind it', () => {
    const { room, ann } = two(['1', 'Ann sings.'], ['2', 'Ben claps.'], ['3', 'It rains.']);
    ann.goTo(0, 4, 1, 10);
    ann.backspace();
    room.settle();
    ann.goTo(1, 0, 1, 2);
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('Ann sings. / Ben claps. / It rains.');
    ann.cutSelected();
    room.settle();
    expect(room.text).toBe('Ann  / It rains.');
  });
});

it('Enter begins a new line below, also after something was selected from the end upwards and Shift has gone back again', () => {
  const { room, ann, ben } = two(['1', 'Ann sings.'], ['2', 'Ben claps.'], ['3', 'It rains.']);
  ann.goTo(1, 10);
  ben.goTo(1, 10);
  ben.type(' Loud');
  room.settle();
  ann.goTo(1, 10, 0, 4);
  ann.goTo(1, 10, 1, 10, false, true);
  ann.enter();
  ben.type('ly.');
  room.settle();
  expect(room.text).toBe('Ann sings. / Ben claps. Loudly. /  / It rains.');
});

it('the whole script that is cut and pasted back is as it was, also with an empty last line, unless somebody has written there', () => {
  const room = new Room([L('1', 'INT. BAR', 'sceneHeading'), L('2', 'Ann sings.'), L('3', '', 'character')]);
  const ann = room.join('Ann', 5);
  const cutAll = () => {
    ann.view.dispatch(ann.state.tr.setSelection(new AllSelection(ann.state.doc)));
    return ann.cutSelected();
  };
  const reads = () => ann.lines.map(({ element, text }) => `${element} ${text}`);
  ann.insert(cutAll());
  expect(reads()).toEqual(['sceneHeading INT. BAR', 'action Ann sings.', 'character ']);
  expect(ann.picture).toBe('INT. BAR / Ann sings. / |');
  const copied = cutAll();
  ann.type('New.');
  ann.insert(copied);
  expect(reads()).toEqual(['action New.', 'sceneHeading INT. BAR', 'action Ann sings.']);
});

it('a version that this person goes back to themselves also takes out the line that they typed a moment ago', () => {
  const { room, ann, ben } = two(['1', 'one'], ['2', 'two']);
  const before = ann.script.read();
  for (const [p, row, text] of [[ann, 0, 'Ann’s'], [ben, 2, 'Ben’s']] as const) {
    p.goTo(row, 3);
    p.enter();
    p.type(text);
    room.settle();
  }
  expect(room.text).toBe('one / Ann’s / two / Ben’s');
  ann.binding.letGo();
  room.goBack(before);
  room.settle();
  // What a colleague is typing at that moment is kept.
  expect(room.text).toBe('one / two / Ben’s');
  expect(ben.lines).toEqual(ann.lines);
});

it('a place that somebody has ticked stays the same place when a colleague writes the name in front of it', () => {
  const { room, ann, ben } = two(['1', 'TOM', 'character'], ['2', 'Then Tom sits, and Tom waits.']);
  const letterAt: LetterAt = (doc, pos) => ann.binding.letterAt(doc, pos);
  const places = () => usesOf(ann.state.doc, 'TOM', FEATURE_PROFILE, letterAt).mentions.map(({ id, before }) => [before, id]);
  const [first, second] = places().map(([, id]) => id);
  // Also when the colleague erases it and takes that back.
  ben.goTo(1, 0, 1, 12);
  ben.view.dispatch(ben.state.tr.deleteSelection());
  room.settle();
  ben.undo.undo(ben.state);
  room.settle();
  expect(places()).toEqual([
    ['Then ', first],
    ['Then Tom sits, and ', second],
  ]);
  ben.goTo(1, 0);
  ben.type('Tom! ');
  room.settle();
  expect(places().slice(1)).toEqual([
    ['Tom! Then ', first],
    ['Tom! Then Tom sits, and ', second],
  ]);
});

describe('what this person does to a line that a colleague is writing in', () => {
  const run = (p: Person, command: Command) => (p.undo.alone(), command(p.state, (tr) => p.view.dispatch(tr)));
  const scenes = () => two(['h1', 'INT. A'], ['a1', 'Rain.'], ['h2', 'INT. B'], ['a2', 'Wind.'], ['h3', 'INT. C'], ['a3', 'Snow.']);

  it('whole lines that are pasted behind it go below it, also when the colleague has written on', () => {
    const { room, ann, ben } = scenes();
    ann.goTo(2, 0, 3, 5);
    const scene = ann.cutSelected();
    ann.goTo(1, 5);
    ben.goTo(1, 5);
    ben.type(' It is');
    room.settle();
    ann.insert(scene);
    room.settle();
    ben.type(' cold.');
    room.settle();
    expect(room.text).toBe('INT. A / Rain. It is cold. / INT. B / Wind. / INT. C / Snow.');
    expect(ben.picture).toContain('Rain. It is cold.|');
  });

  it('a scene that was cut at the top goes back to the caret, below what a colleague has put there', () => {
    const { room, ann, ben } = scenes();
    ann.goTo(0, 0, 1, 5);
    const scene = ann.cutSelected();
    room.settle();
    ben.goTo(0, 0);
    ben.enter();
    ben.goTo(0, 0);
    ben.type('TITLE');
    room.settle();
    ann.insert(scene);
    room.settle();
    expect(room.text).toBe('TITLE / INT. A / Rain. / INT. B / Wind. / INT. C / Snow.');
  });

  it('brackets that come by themselves go around the words that are being typed', () => {
    for (let i = 0; i < 40; i++) {
      const { room, ann, ben } = two(['1', 'TOM'], ['2', 'quietly']);
      ben.goTo(1, 7);
      ben.type(' an');
      ann.goTo(1, 0);
      run(ann, setElement('parenthetical'));
      room.settle();
      ben.type('d sadly');
      room.settle();
      expect(room.text).toBe('TOM / (quietly and sadly)');
      ann.undo.undo(ann.state);
      room.settle();
      expect(room.text).toBe('TOM / quietly and sadly');
    }
  });

  it('Tab leaves a line alone that was still empty when this person went there', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', ''], ['3', 'x']);
    ann.goTo(1, 0);
    ben.goTo(1, 0);
    ben.setElement('sceneHeading');
    ben.type('INT. BAR');
    room.settle();
    run(ann, tabCommand(FEATURE_PROFILE));
    room.settle();
    expect(ann.lines.map(({ element, text }) => `${element}: ${text}`)).toEqual(['action: one', 'sceneHeading: INT. BAR', 'action: ', 'action: x']);
  });
});

describe('undo', () => {
  it('never takes a colleague’s words away', () => {
    const { room, ann, ben } = two(['1', 'one']);
    ann.goTo(0, 3);
    ann.enter();
    ann.type('mine');
    room.settle();
    ben.goTo(1, 4);
    ben.type(' yours');
    room.settle();
    ann.undo.undo(ann.state);
    ann.undo.undo(ann.state);
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one /  yours');
    expect(ben.picture).toBe('one /  yours|');
  });

  describe('of what somebody has typed without a pause', () => {
    const typed = (...words: string[]) => {
      const { ann } = two(['1', '']);
      ann.goTo(0, 0);
      for (const each of words) ann.type(each);
      const texts: string[] = [];
      while (ann.undo.canUndo) (ann.undo.undo(ann.state), texts.push(ann.picture));
      const again: string[] = [];
      while (ann.undo.canRedo) (ann.undo.redo(ann.state), again.push(ann.picture));
      return { texts, again };
    };
    it('goes back sentence by sentence', () => {
      const { texts, again } = typed('She waits. “Really?” he asks. No.');
      expect(texts).toEqual(['She waits. “Really?” he asks.|', 'She waits. “Really?”|', 'She waits.|', '|']);
      expect(again).toEqual(['She waits.|', 'She waits. “Really?”|', 'She waits. “Really?” he asks.|', 'She waits. “Really?” he asks. No.|']);
    });
    it('and in a long sentence after some words, never in the middle of one', () => {
      const { texts } = typed('one two three four five six seven eight nine ten eleven twelve');
      expect(texts).toEqual(['one two three four five six seven|', '|']);
    });
    it('but a few words stay one step', () => {
      expect(typed('one two three').texts).toEqual(['|']);
    });
  });

  describe('takes back one thing with one press, also when that has been changed since', () => {
    const start = () => {
      const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
      const told: string[] = [];
      ann.undo.onNothing = (what) => told.push(what);
      const rest = () => {
        room.settle();
        ann.undo.pause();
        for (const p of [ann, ben]) p.clock += 10_000;
      };
      const press = (what: 'undo' | 'redo') => {
        ann.undo[what](ann.state);
        room.settle();
        return room.text;
      };
      // Ann moves the first line to the end. Without the second half of that, it would be gone.
      const line = ann.cut(0);
      rest();
      ann.paste(3, line);
      rest();
      expect(room.text).toBe('two / three / four / one');
      return { room, ann, ben, told, rest, press };
    };

    it('a line that is back at once, because a colleague is writing in it', () => {
      const { room, ann, ben, told, press } = start();
      ben.goTo(1, 5);
      ben.type('!');
      room.settle();
      ann.cut(1);
      room.settle();
      expect(room.text).toBe('two / three! / four / one');
      expect(press('undo')).toBe('two / three! / four / one');
      expect(told).toEqual(['undo']);
      expect(press('undo')).toBe('two / three! / four');
      expect(press('undo')).toBe('one / two / three! / four');
      expect(told).toEqual(['undo']);
      room.check();
    });

    it('a word that a colleague has erased', () => {
      const { room, ann, ben, told, rest, press } = start();
      ann.goTo(0, 3);
      ann.type(' more');
      rest();
      ben.goTo(0, 3, 0, 8);
      ben.backspace();
      rest();
      expect(press('undo')).toBe('two / three / four / one');
      expect(told).toEqual(['undo']);
      expect(press('undo')).toBe('two / three / four');
      expect(press('redo')).toBe('two / three / four / one');
      room.check();
    });

    it('words in a line that a colleague is moving: only the last ones go', () => {
      const { room, ann, ben, told, rest, press } = start();
      for (const word of [' a', ' b', ' c']) {
        ann.goTo(1, ann.lines[1]!.text.length);
        ann.type(word);
        rest();
      }
      const moved = ben.cut(1);
      rest();
      expect(press('undo')).toBe('two / four / one');
      expect(told).toEqual(['undo']);
      ben.paste(0, moved);
      rest();
      expect(room.text).toBe('three a b / two / four / one');
      expect(press('undo')).toBe('three a / two / four / one');
      expect(press('redo')).toBe('three a b / two / four / one');
      expect(press('redo')).toBe('three a b c / two / four / one');
      expect(told).toEqual(['undo']);
      room.check();
    });

    it('but does not count what came to nothing by itself', () => {
      const { ann, told, rest, press } = start();
      ann.goTo(0, 0, 0, 3);
      ann.mark('bold');
      ann.mark('bold');
      rest();
      expect(press('undo')).toBe('two / three / four');
      expect(told).toEqual([]);
    });

    it('nor two empty scene headings that have changed places', () => {
      const room = new Room([L('1', 'one'), L('2', '', 'sceneHeading'), L('3', '', 'sceneHeading')]);
      const ann = room.join('Ann');
      const told: string[] = [];
      ann.undo.onNothing = (what) => void told.push(what);
      ann.goTo(0, 3);
      ann.type('!');
      ann.dragScene(2, '1');
      expect(ann.lines.map((line) => line.id)).toEqual(['1', '3', '2']);
      ann.undo.undo(ann.state);
      expect(ann.lines.map((line) => `${line.id} ${line.text}`)).toEqual(['1 one', '2 ', '3 ']);
      ann.undo.redo(ann.state);
      expect(ann.lines.map((line) => `${line.id} ${line.text}`)).toEqual(['1 one!', '3 ', '2 ']);
      expect(told).toEqual([]);
    });
  });

  describe('of words that were written over several lines, after a colleague has pressed Enter in them', () => {
    const LINES: Parameters<typeof L>[] = [['1', 'INT. SHED', 'sceneHeading'], ['2', 'Ann ties the boat.'], ['3', 'Fog comes in.'], ['4', 'ANN', 'character'], ['5', 'Nobody has rung it.', 'dialogue'], ['6', 'A gull lands.']];
    const seen = (person: Person) => person.lines.map(({ element, text }) => `${element}: ${text}`);
    const choices: Record<string, [number, number, number, number]> = { 'two lines': [1, 8, 2, 3], 'a name and its speech': [3, 2, 4, 6], 'up to a name': [1, 8, 3, 2], 'up to a speech': [1, 8, 4, 6], 'up to the line below it': [1, 8, 5, 2], 'from the beginning of a line': [1, 0, 4, 6] };
    const deeds: Record<string, (ben: Person) => void> = {
      'Enter': (ben) => ben.enter(),
      'Enter twice': (ben) => (ben.enter(), ben.enter()),
      'Enter and a word': (ben) => (ben.enter(), ben.type('Hm')),
      'a word and Enter': (ben) => (ben.type('Hm'), ben.enter()),
      'Enter, and that taken back': (ben) => (ben.enter(), ben.backspace()),
    };
    it.each(Object.keys(choices).flatMap((over) => Object.keys(deeds).map((deed) => [over, deed])))('brings the lines back in their order: %s, %s', (over, deed) => {
      for (const behind of [0, 3, 9]) {
        const { room, ann, ben } = two(...LINES);
        const before = seen(ann);
        const [row, offset] = choices[over]!;
        ann.goTo(...choices[over]!);
        ann.type('new words');
        room.settle();
        ann.clock = ben.clock = 5000;
        ben.goTo(row, offset + behind);
        deeds[deed]!(ben);
        room.settle();
        ann.undo.undo(ann.state);
        room.settle();
        expect(seen(ben)).toEqual(seen(ann));
        // The Enter of the colleague may stay, in one of the lines.
        const now = seen(ann).map((line) => line.replace('Hm', '')).filter((line) => !line.endsWith(': '));
        expect(now.map((line) => line.replace(/^\w+: /, '')).join(''), `${behind} behind`).toBe(before.map((line) => line.replace(/^\w+: /, '')).join(''));
        expect(before.filter((line) => !now.includes(line)).length, `${behind} behind: ${now.join(' / ')}`).toBeLessThan(2);
        if (deed.includes('taken back')) expect(now).toEqual(before);
      }
    });
  });
  it('leaves two lines joined that a colleague has joined on purpose, after going back to a version', () => {
    for (const numbers of [[10, 20], [20, 10]] as const) {
      const room = new Room([L('1', 'Ann ties the boat.'), L('2', 'Fog comes in.')]);
      const [ann, ben] = [room.join('Ann', numbers[0]), room.join('Ben', numbers[1])];
      const version = room.script.version();
      ann.goTo(0, 17, 1, 1);
      ann.type(', f');
      room.settle();
      room.goBack(version);
      room.settle();
      ann.clock = ben.clock = 5000;
      ben.goTo(1, 0);
      ben.backspace();
      room.settle();
      const told: string[] = [];
      ann.undo.onNothing = (what) => told.push(what);
      ann.undo.undo(ann.state);
      room.settle();
      expect([ann, ben].map((person) => person.lines.map(({ text }) => text))).toEqual([['Ann ties the boat.Fog comes in.'], ['Ann ties the boat.Fog comes in.']]);
      expect(told).toEqual(['undo']);
    }
  });
  it('says whether there was nothing left to take back, or only nothing to show for it', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two']);
    const told: string[] = [];
    ann.undo.onNothing = (what, none) => told.push(`${what} ${none}`);
    ann.undo.undo(ann.state);
    ann.undo.redo(ann.state);
    expect(told).toEqual(['undo true', 'redo true']);
    ann.goTo(0, 3);
    ann.type('!');
    room.settle();
    ben.goTo(0, 4);
    for (let i = 0; i < 4; i++) ben.backspace();
    room.settle();
    ann.undo.undo(ann.state);
    expect(told.slice(2)).toEqual(['undo false']);
  });

  it('brings back the only word that kept a line in the script', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two words'], ['3', 'three']);
    ben.goTo(1, 3);
    ben.enter();
    ben.type('x');
    ann.goTo(1, 0);
    ann.cut(1);
    room.settle();
    expect(ben.picture).toBe('one / x| words / three');
    ben.undo.pause();
    ben.backspace();
    expect(ben.picture).toBe('one / | words / three');
    ben.undo.undo(ben.state);
    expect(ben.picture).toBe('one / x| words / three');
    ben.undo.redo(ben.state);
    expect(ben.picture).toBe('one / | words / three');
    room.settle();
    expect(ann.lines).toEqual(ben.lines);
  });

  it('puts lines back in their order next to one that was joined and emptied', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ann.goTo(1, 0);
    ann.backspace();
    ann.goTo(0, 3, 0, 6);
    ann.backspace();
    ann.enter();
    ann.type('new');
    expect(ann.picture).toBe('one / new| / three');
    ann.undo.pause();
    ann.goTo(0, 3, 2, 0);
    ann.backspace();
    expect(ann.picture).toBe('one|three');
    ann.undo.undo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'new', 'three']);
    ann.undo.redo(ann.state);
    expect(ann.picture).toBe('one|three');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one / new / three');
    expect(ben.lines).toEqual(ann.lines);
  });

  it('pasted lines keep their order next to what is left of a joined line', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four'], ['5', 'five'], ['6', 'six']);
    // What is left of line 5 is an empty part of line 4.
    ann.goTo(4, 0);
    ann.backspace();
    ann.goTo(3, 4, 3, 8);
    ann.backspace();
    room.settle();
    // Line 2 becomes a part of line 1 while it is on Ann's clipboard, so she pastes a copy of it.
    const held = ann.cut(1, 2);
    ben.goTo(1, 0);
    ben.backspace();
    room.settle();
    expect(ann.lines.map((l) => l.text)).toEqual(['onetwo', 'four', 'six']);
    ann.undo.pause();
    ann.paste(2, held);
    const pasted = ['onetwo', 'four', 'two', 'three', 'six'];
    expect(ann.lines.map((l) => l.text)).toEqual(pasted);
    ann.undo.undo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['onetwo', 'four', 'six']);
    ann.undo.redo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(pasted);
    room.settle();
    expect(ben.lines).toEqual(ann.lines);
  });

  it('leaves the rest of a line what it is when a colleague has written in one of the lines that were pasted into it', () => {
    const { room, ann, ben } = two(['1', 'Rain. He waits.']);
    const read = () => ben.lines.map(({ element, text }) => `${element}: ${text}`);
    ann.goTo(0, 5);
    ann.insertText('INT. SHED - DAY\n\nTOMAS\nNo.\n');
    room.settle();
    expect(read()).toEqual(['action: Rain.', 'sceneHeading: INT. SHED - DAY', 'character: TOMAS', 'dialogue: No.', 'action:  He waits.']);
    ben.goTo(3, 3);
    ben.type(' Never.');
    room.settle();
    const written = read();
    ann.undo.undo(ann.state);
    room.settle();
    expect(read()).toEqual(['action: Rain.', 'dialogue:  Never.', 'action:  He waits.']);
    ann.undo.redo(ann.state);
    room.settle();
    expect(read()).toEqual(written);
  });

  it('puts a line together again that somebody has divided twice in one go, whoever has written in its middle', () => {
    for (const writes of [false, true]) {
      const { room, ann, ben } = two(['1', 'one two three']);
      const at = ann.lines[0]!.pos + 1;
      ann.view.dispatch(ann.state.tr.split(at + 7).split(at + 3));
      room.settle();
      expect(room.text).toBe('one /  two /  three');
      if (writes) {
        ben.goTo(1, 4);
        ben.type('!');
      }
      room.settle();
      ann.undo.undo(ann.state);
      room.settle();
      expect(room.text).toBe(writes ? 'one two! three' : 'one two three');
    }
  });

  it('brings back all of a line whose other half a colleague has taken out', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ann.goTo(2, 0);
    ann.backspace();
    room.settle();
    ann.enter();
    ann.type('new ');
    ben.cut(1);
    room.settle();
    expect(room.text).toBe('one / new three');
    ann.undo.pause();
    ann.goTo(0, 1, 1, 6);
    ann.backspace();
    expect(ann.picture).toBe('o|ree');
    ann.undo.undo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'new three']);
    ann.undo.redo(ann.state);
    expect(ann.picture).toBe('o|ree');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one / new three');
    expect(ben.lines).toEqual(ann.lines);
  });

  it('keeps a joined line in one piece when a colleague has taken out the end of it', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ann.goTo(2, 0);
    ann.backspace();
    room.settle();
    for (const letter of ['x', 'y']) {
      ann.enter();
      ann.type(letter);
    }
    ann.goTo(3, 0);
    ann.backspace();
    ben.cut(1);
    room.settle();
    expect(room.text).toBe('one / xythree');
    ann.undo.pause();
    ann.goTo(0, 1, 1, 2);
    ann.backspace();
    expect(ann.picture).toBe('o|three');
    ann.undo.undo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'xythree']);
    room.settle();
    expect(ben.lines).toEqual(ann.lines);
  });

  it('takes out again all of what was pasted, also the part that a colleague moved away', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
    ben.goTo(2, 0);
    ben.backspace();
    const nodes = ben.cut(1);
    ann.undo.run((pen) => pen.move(['3'], '4'));
    room.settle();
    expect(room.text).toBe('one / four');
    ben.undo.pause();
    ben.paste(1, nodes);
    const pasted = ben.lines;
    expect(pasted.map((l) => l.text)).toEqual(['one', 'twothree', 'four']);
    ben.undo.undo(ben.state);
    expect(ben.lines.map((l) => l.text)).toEqual(['one', 'four']);
    ben.undo.redo(ben.state);
    expect(ben.lines).toEqual(pasted);
    room.settle();
    expect(ann.lines).toEqual(ben.lines);
  });

  describe('takes a line along that is there only because it had been cut with another one', () => {
    it('when that was pasted', () => {
      const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
      ben.goTo(2, 0);
      ben.backspace();
      const nodes = ben.cut(1);
      // At the same moment Ann puts the first half below the other one.
      ann.paste(2, ann.cut(1));
      room.settle();
      expect(room.text).toBe('one / four');
      ben.undo.pause();
      ben.paste(1, nodes);
      const pasted = ben.lines;
      expect(pasted.map((l) => l.text)).toEqual(['one', 'three', 'two', 'four']);
      ben.undo.undo(ben.state);
      expect(ben.lines.map((l) => l.text)).toEqual(['one', 'four']);
      ben.undo.redo(ben.state);
      expect(ben.lines).toEqual(pasted);
      room.settle();
      expect(ann.lines).toEqual(ben.lines);
    });

    it('when Undo had brought that back', () => {
      const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
      ben.goTo(2, 0);
      ben.backspace();
      ben.undo.pause();
      ben.cut(1);
      ann.paste(2, ann.cut(1));
      room.settle();
      ben.undo.undo(ben.state);
      const back = ben.lines;
      expect(back.map((l) => l.text)).toEqual(['one', 'three', 'two', 'four']);
      ben.undo.redo(ben.state);
      expect(ben.lines.map((l) => l.text)).toEqual(['one', 'four']);
      ben.undo.undo(ben.state);
      expect(ben.lines).toEqual(back);
      room.settle();
      expect(ann.lines).toEqual(ben.lines);
    });

    it('when it is what is left of a line break that somebody has taken back', () => {
      // Whose letters come first when two people write in the same place is up to chance, and something is only left in one of both cases.
      for (let i = 0; i < 12; i++) {
        const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
        const cat = room.join('Cat', 1);
        ben.goTo(1, 3);
        ben.type('!');
        ben.send();
        ann.receive();
        cat.goTo(1, 3);
        cat.type('?');
        cat.enter();
        while (cat.undo.canUndo) cat.undo.undo(cat.state);
        const nodes = ann.cut(1);
        ben.clock = cat.clock = 10_000;
        room.settle();
        expect(room.text).toBe('one / three');
        ann.undo.pause();
        ann.paste(1, nodes);
        const pasted = ann.lines;
        expect(['one / two! / three', 'one / two / ! / three']).toContain(pasted.map((l) => l.text).join(' / '));
        ann.undo.undo(ann.state);
        expect(ann.lines.map((l) => l.text)).toEqual(['one', 'three']);
        ann.undo.redo(ann.state);
        expect(ann.lines).toEqual(pasted);
        room.settle();
        expect(ben.lines).toEqual(ann.lines);
      }
    });

    it('but not with a word that a colleague has written in it since', () => {
      const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
      ben.goTo(2, 0);
      ben.backspace();
      const nodes = ben.cut(1);
      ann.paste(2, ann.cut(1));
      room.settle();
      ben.undo.pause();
      ben.paste(1, nodes);
      room.settle();
      ann.goTo(1, 5);
      ann.type(' hundred');
      ann.clock += 10_000;
      room.settle();
      ben.undo.undo(ben.state);
      room.settle();
      expect(room.text).toBe('one / three hundred / four');
    });
  });

  it('hides a pasted line again that a colleague had cut together with another one', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
    const nodes = ann.cut(2);
    ben.goTo(2, 0);
    ben.backspace();
    ben.cut(1);
    room.settle();
    expect(room.text).toBe('one / four');
    ann.undo.pause();
    ann.paste(1, nodes);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'three', 'four']);
    ann.undo.undo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'four']);
    ann.undo.redo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'three', 'four']);
    room.settle();
    expect(ben.lines).toEqual(ann.lines);
  });

  it('takes back joining a line whose text a colleague had cut as part of another one', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ann.goTo(2, 0);
    ann.backspace();
    ann.cut(1);
    ben.paste(2, ben.cut(2));
    ben.clock += 10_000;
    room.settle();
    expect(room.text).toBe('one / three');
    for (const person of [ann, ben]) {
      person.undo.pause();
      person.goTo(1, 0);
      person.backspace();
      expect(person.picture).toBe('one|three');
      person.undo.undo(person.state);
      expect(person.picture).toBe('one / |three');
      room.settle();
    }
    expect(ben.lines).toEqual(ann.lines);
  });

  it.each([
    [1, 't', 'wothree'],
    [3, 'two', 'three'],
    [5, 'twoth', 'ree'],
  ])('puts in both halves of a joined line that a colleague has split behind %i letters', (at, ...halves) => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
    ben.goTo(2, 0);
    ben.backspace();
    room.settle();
    const nodes = ann.cut(1);
    ben.goTo(1, at);
    ben.enter();
    ben.clock += 10_000;
    room.settle();
    expect(room.text).toBe('one / four');
    ann.paste(2, nodes);
    room.settle();
    expect(room.text).toBe(['one', 'four', ...halves].join(' / '));
  });

  it('keeps what had been joined together when a line is pasted that a colleague had split', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four'], ['5', 'five']);
    for (const line of [3, 2]) {
      ann.goTo(line, 0);
      ann.backspace();
    }
    const nodes = ann.cut(1);
    ben.goTo(1, 1);
    ben.enter();
    ben.clock += 10_000;
    room.settle();
    expect(room.text).toBe('one / five');
    ann.undo.pause();
    ann.paste(2, nodes);
    const pasted = ann.lines;
    expect(pasted.map((l) => l.text)).toEqual(['one', 'five', 't', 'wothreefour']);
    ann.undo.undo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'five']);
    ann.undo.redo(ann.state);
    expect(ann.lines).toEqual(pasted);
    room.settle();
    expect(ben.lines).toEqual(ann.lines);
  });

  it('brings along what a colleague has written in a line since it was copied, and puts nothing in twice', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ann.goTo(1, 0, 1, 3);
    ann.copy();
    const nodes = [ann.state.doc.child(1)];
    ben.goTo(1, 3);
    ben.type('!');
    room.settle();
    ben.clock += 10_000;
    ann.goTo(1, 0, 2, 0);
    ann.backspace();
    ben.type('?');
    ann.paste(1, nodes);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'two!', 'three']);
    room.settle();
    expect(room.text).toBe('one / two!? / three');
  });

  it('leaves out what was cut, also when a colleague joins it to something else at the same moment', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three four'], ['4', 'five']);
    ben.goTo(2, 0);
    ben.backspace();
    ben.undo.undo(ben.state);
    ann.goTo(1, 0);
    ann.backspace();
    room.settle();
    expect(room.text).toBe('onetwo / three four / five');
    // Ann takes out "two / three" and cuts the rest, while Ben joins the third line to the second again.
    ann.goTo(0, 3, 1, 5);
    ann.backspace();
    ann.enter();
    expect(ann.picture).toBe('one / | four / five');
    ann.cut(1, 1, true);
    ann.type('new');
    ben.undo.redo(ben.state);
    room.settle();
    expect(ann.picture).toBe('one / new| / five');
    ann.goTo(1, 0);
    ann.backspace();
    expect(ann.picture).toBe('one|new / five');
    room.settle();
    expect(room.text).toBe('onenew / five');
    expect(ben.lines).toEqual(ann.lines);
  });

  it('does not bring back what a colleague cut when the line above it goes', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    // Both join the same lines. Then Ben cuts them, while Ann goes on writing in between.
    for (const person of [ann, ben]) {
      person.goTo(1, 0);
      person.backspace();
    }
    ben.cut(0, 1);
    ann.type(' and');
    ann.enter();
    ann.goTo(0, 1);
    ann.enter();
    expect(ann.picture).toBe('o / |ne and / two / three');
    room.settle();
    expect(room.text).toBe('ne and /  / three');
    ann.goTo(1, 0);
    ann.backspace();
    expect(ann.picture).toBe('ne and| / three');
    room.settle();
    expect(room.text).toBe('ne and / three');
    expect(ben.lines).toEqual(ann.lines);
  });

  it('leaves out what both have taken out, also where one of them was writing in the rest of the line', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
    for (const person of [ann, ben]) {
      person.goTo(2, 0);
      person.backspace();
    }
    ann.goTo(1, 3);
    ann.type(' and');
    ann.enter();
    ann.cut(2);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'two and', 'four']);
    ben.goTo(1, 0);
    ben.backspace();
    ben.cut(0);
    expect(ben.lines.map((l) => l.text)).toEqual(['four']);
    room.settle();
    expect(room.text).toBe('onetwo and / four');
    expect(ben.lines).toEqual(ann.lines);
  });

  it('joins all of a line that is still there only because a colleague was writing in it', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three '], ['4', 'four'], ['5', 'five'], ['6', 'six']);
    for (const offset of [6, 10]) {
      ann.goTo(3, 0);
      ann.backspace();
      expect(ann.caret).toMatchObject({ row: 2, offset });
    }
    room.settle();
    // Ben joins the line to the one above, which Ann cuts while she writes in it. Then Ben cuts all of it.
    ben.goTo(2, 0);
    ben.backspace();
    while (ben.send());
    ann.goTo(2, 10);
    ann.type(' and ');
    ann.cut(1);
    while (ann.send());
    room.tidy();
    ben.cut(1);
    room.settle();
    expect(room.text).toBe('one / three four and five / six');
    ben.undo.pause();
    ben.goTo(1, 0);
    ben.backspace();
    expect(ben.picture).toBe('one|three four and five / six');
    room.settle();
    expect(room.text).toBe('onethree four and five / six');
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('one / three four and five / six');
    expect(ann.lines).toEqual(ben.lines);
  });

  it('brings words back into the empty line that is left when a colleague has cut the rest', () => {
    const { ann, ben, room } = two(['1', 'Bar'], ['2', 'waits for the bus'], ['3', 'She looks up']);
    const all = (row: number) => ben.goTo(row, 0, row, ben.lines[row]!.text.length);
    ann.goTo(1, 0, 1, 5);
    ann.backspace();
    room.settle();
    ann.clock += 10_000;
    all(1);
    const cut = ben.cutSelected();
    room.settle();
    expect(room.text).toBe('Bar /  / She looks up');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('Bar / waits / She looks up');
    ann.undo.redo(ann.state);
    room.settle();
    expect(room.text).toBe('Bar /  / She looks up');
    ann.undo.undo(ann.state);
    room.settle();
    ben.goTo(2, 0);
    ben.insert(cut);
    room.settle();
    expect(room.text).toBe('Bar / waits /  for the busShe looks up');
  });
  it('brings a line back in place of what a colleague has cut of the new one, who can still paste that', () => {
    const { ann, ben, room } = two(['1', 'Bar'], ['2', 'waits for the bus'], ['3', 'She looks up']);
    ann.goTo(1, 0, 1, 17);
    ann.type('leaves');
    room.settle();
    ann.clock += 10_000;
    ben.goTo(1, 0, 1, 6);
    const cut = ben.cutSelected();
    room.settle();
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('Bar / waits for the bus / She looks up');
    ben.goTo(0, 3);
    ben.enter();
    ben.insert(cut);
    room.settle();
    expect(room.text).toBe('Bar / leaves / waits for the bus / She looks up');
  });
  it('brings back both halves of a joined line, also when a colleague’s line has come back in between', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ann.goTo(1, 3);
    ann.type('!');
    ben.goTo(0, 3, 2, 0);
    ben.backspace();
    ben.clock += 1000;
    ben.goTo(0, 2, 0, 8);
    ben.backspace();
    expect(ben.picture).toBe('on|');
    room.settle();
    expect(room.text).toBe('on / two!');
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('one / two! / three');
  });

  it.each([5, 9])('keeps every letter that two put back, also when one of them does so again while offline (client %i)', (client) => {
    const room = new Room([L('1', 'one two')]);
    const [ann, dan] = [room.join('Ann', 14 - client), room.join('Dan', client)];
    room.settle();
    dan.goTo(0, 0, 0, 5);
    dan.backspace();
    dan.undo.undo(dan.state);
    ann.goTo(0, 2, 0, 6);
    ann.backspace();
    ann.undo.undo(ann.state);
    while (ann.send() || dan.send());
    // The server takes out what is there twice. Dan does not know of it yet.
    room.tidy();
    expect(room.text).toBe('one two');
    dan.goTo(0, 4, 0, 5);
    dan.backspace();
    expect(dan.picture).toBe('one |wo');
    dan.undo.undo(dan.state);
    room.settle();
    expect(room.text).toBe('one two');
    expect(ann.lines).toEqual(dan.lines);
  });

  it('puts a letter back where the word is by now', () => {
    const room = new Room([L('1', 'one two')]);
    const [ann, ben] = [room.join('Ann'), room.join('Ben')];
    room.settle();
    ann.goTo(0, 1);
    ann.type('John');
    while (ann.send());
    while (ben.receive());
    // Ben knows the word as it was typed, and not that Ann has taken it back and put it in again.
    ann.undo.undo(ann.state);
    ann.undo.redo(ann.state);
    ann.goTo(0, 3, 0, 4);
    ann.backspace();
    expect(ann.picture).toBe('oJo|nne two');
    ben.goTo(0, 0, 0, 11);
    ben.type('Z');
    room.settle();
    expect(room.text).toBe('ZJon');
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('oJohnne two');
  });

  describe('of two people at the same moment', () => {
    const text = 'one two three four five';
    /** Everything in every order: who has the lower number, and who sees what of the other one first. */
    const ways = [[5, 9], [9, 5]].flatMap(([a, b]) => [true, false].map((atOnce) => ({ a: a!, b: b!, atOnce })));
    it.each([
      ['next to each other', [4, 8], [8, 14]],
      ['overlapping', [4, 13], [8, 18]],
      ['inside of each other', [4, 18], [8, 13]],
      ['the same', [8, 14], [8, 14]],
    ] as const)('brings back words that both erased: %s', (_, mine, theirs) => {
      for (const { a, b, atOnce } of ways) {
        const room = new Room([L('1', text), L('2', 'end')]);
        const [ann, ben] = [room.join('Ann', a), room.join('Ben', b)];
        for (const [person, [from, to]] of [[ann, mine], [ben, theirs]] as const) {
          person.goTo(0, from, 0, to);
          person.backspace();
        }
        room.settle();
        ann.undo.undo(ann.state);
        if (!atOnce) room.settle();
        ben.undo.undo(ben.state);
        room.settle();
        expect(room.text, `${a} and ${b}, ${atOnce ? 'at once' : 'one after the other'}`).toBe(`${text} / end`);
        for (const person of [ann, ben]) person.undo.redo(person.state);
        room.settle();
        const [from, to] = [Math.min(mine[0], theirs[0]), Math.max(mine[1], theirs[1])];
        expect(room.text).toBe(`${text.slice(0, from)}${text.slice(to)} / end`);
        room.check();
      }
    });
    it.each([['Mary', 'Bob'], ['', 'Bob'], ['😀', '😁']])('leaves whole words when both have replaced the same one: “%s” and “%s”', (one, two) => {
      for (const { a, b, atOnce } of ways) {
        const room = new Room([L('1', 'Then John comes in.')]);
        const [ann, ben] = [room.join('Ann', a), room.join('Ben', b)];
        for (const [person, word] of [[ann, one], [ben, two]] as const) {
          person.goTo(0, 5, 0, 9);
          person.backspace();
          person.type(word);
        }
        room.settle();
        const told = `${a} and ${b}, ${atOnce ? 'at once' : 'one after the other'}`;
        expect([`Then ${one}${two} comes in.`, `Then ${two}${one} comes in.`], told).toContain(room.text);
        ann.undo.undo(ann.state);
        if (!atOnce) {
          room.settle();
          expect([`Then John${two} comes in.`, `Then ${two}John comes in.`], told).toContain(room.text);
        }
        ben.undo.undo(ben.state);
        room.settle();
        expect(room.text, told).toBe('Then John comes in.');
      }
    });
  });
  describe('brings a word back in one piece', () => {
    const start = () => two(['1', 'Bar'], ['2', 'I love cats'], ['3', 'She looks up']);
    const over = (person: Person, word: string, by: string) => {
      const row = person.lines.findIndex(({ text }) => text.includes(word));
      const at = person.lines[row]!.text.indexOf(word);
      person.goTo(row, at, row, at + word.length);
      person.type(by);
    };
    const takeBack = ({ ann, room }: ReturnType<typeof start>, before: string) => {
      room.settle();
      expect(room.text).toBe(before);
      ann.clock += 10_000;
      ann.undo.undo(ann.state);
      room.settle();
      const after = room.text;
      ann.undo.redo(ann.state);
      room.settle();
      expect(room.text).toBe(before);
      return after;
    };
    it('that a colleague had typed, and gone on writing behind what is there now', () => {
      const all = start();
      over(all.ben, 'love', 'like');
      all.room.settle();
      over(all.ann, 'like', 'hate');
      all.room.settle();
      all.ben.goTo(1, 6);
      all.ben.type(' all');
      expect(takeBack(all, 'Bar / I hate all cats / She looks up')).toBe('Bar / I like all cats / She looks up');
    });
    it('when a colleague has replaced what was typed instead', () => {
      const all = start();
      over(all.ann, 'love', 'like');
      all.ann.undo.pause();
      over(all.ann, 'like', 'hate');
      all.room.settle();
      over(all.ben, 'hate', 'draw');
      expect(takeBack(all, 'Bar / I draw cats / She looks up')).toBe('Bar / I likedraw cats / She looks up');
    });
    it.each([
      ['in front of', 0, '', 'Bar / I  / love cats / She looks up'],
      ['in front of, and written something in front of', 0, 'do ', 'Bar / I  / do love cats / She looks up'],
      ['in the middle of', 2, '', 'Bar / I love /  cats / She looks up'],
      ['in the middle of, and written something into', 2, 'n ', 'Bar / I love / n  cats / She looks up'],
      ['behind', 4, '', 'Bar / I love /  cats / She looks up'],
    ])('when a colleague has pressed Enter %s what was typed instead', (_, at, word, after) => {
      const all = start();
      over(all.ann, 'love', 'hate');
      all.room.settle();
      all.ben.goTo(1, 2 + at);
      all.ben.enter();
      if (word) all.ben.type(word);
      const before = `Bar / I ${'hate'.slice(0, at)} / ${word}${'hate'.slice(at)} cats / She looks up`;
      expect(takeBack(all, before)).toBe(after);
    });
  });
  it.each([
    ['its text', 1, 1, 'Bar /  / She looks up / Ben', 'Bar / She looks up / Ben'],
    ['the text of two lines', 1, 2, 'Bar /  / Ben', 'Bar / Ben'],
  ])('brings a line back with its words when a colleague has removed the empty line that was left of %s', (_, from, to, emptied, removed) => {
    const { ann, ben, room } = two(['1', 'Bar'], ['2', 'waits'], ['3', 'She looks up'], ['4', 'Ben']);
    const all = room.text;
    ann.goTo(from, 0, to, ann.lines[to]!.text.length);
    ann.backspace();
    room.settle();
    expect(room.text).toBe(emptied);
    ann.clock += 10_000;
    ben.goTo(2, 0);
    ben.backspace();
    room.settle();
    expect(room.text).toBe(removed);
    for (let i = 0; i < 2; i++) {
      ann.undo.undo(ann.state);
      room.settle();
      expect(room.text).toBe(all);
      ann.undo.redo(ann.state);
      room.settle();
      expect(room.text).toBe(removed);
    }
  });
  describe('of replacing a word everywhere', () => {
    const colleague: Record<string, (ben: Person, from: number, to: number) => void> = {
      'does nothing': () => undefined,
      'writes behind the first one': (ben, _, to) => (ben.goTo(1, to), ben.type('[B]')),
      'writes in front of the first one': (ben, from) => (ben.goTo(1, from), ben.type('[B]')),
      'presses Enter behind the first one': (ben, _, to) => (ben.goTo(1, to), ben.enter()),
      'presses Enter in front of the first one': (ben, from) => (ben.goTo(1, from), ben.enter()),
      'writes at the end of the line': (ben) => (ben.goTo(1, ben.lines[1]!.text.length), ben.type('[B]')),
    };
    it.each(Object.entries(colleague))('brings every word back, and Redo replaces them again, when a colleague %s', (_, work) => {
      for (const [text, from, to] of [
        ['a b a c a', 'a', 'or'],
        ['aa b aa c aa', 'aa', 'or'],
        ['a b a c a', 'a', ''],
        ['aba', 'a', 'x'],
        ['aab', 'a', 'x'],
        ['x and and x', 'and', 'or'],
      ] as const) {
        const { ann, ben, room } = two(['1', 'BAR'], ['2', text], ['3', text], ['4', 'END']);
        ann.replaceAll(from, to);
        room.settle();
        expect(room.text).toBe(`BAR / ${text.replaceAll(from, to)} / ${text.replaceAll(from, to)} / END`);
        for (const person of [ann, ben]) person.clock += 5000;
        ann.undo.pause();
        work(ben, text.indexOf(from), text.indexOf(from) + to.length);
        room.settle();
        const replaced = room.text;
        ann.undo.undo(ann.state);
        room.settle();
        // Apart from what Ben has done, everything is as it was.
        const bare = (words: string) => words.replaceAll('[B]', '').replaceAll(' / ', '');
        expect(bare(room.text), `${text}: ${replaced}`).toBe(bare(`BAR / ${text} / ${text} / END`));
        ann.undo.redo(ann.state);
        room.settle();
        expect(room.text).toBe(replaced);
        room.check();
      }
    });
  });
  describe('of taking out the second half of a line that was joined', () => {
    it.each<[string, (ben: Person) => void, string]>([
      ['has pressed Enter at the end', (ben) => (ben.goTo(1, 11), ben.enter()), 'BAR / Ann waits. She looks up. /  / END'],
      ['has pressed Enter in the first half', (ben) => (ben.goTo(1, 4), ben.enter()), 'BAR / Ann  / waits. She looks up. / END'],
      ['has pressed Enter in the line above', (ben) => (ben.goTo(0, 3), ben.enter()), 'BAR /  / Ann waits. She looks up. / END'],
      ['has joined the next line to it', (ben) => (ben.goTo(2, 0), ben.backspace()), 'BAR / Ann waits. She looks up.END'],
      ['has cut the next line', (ben) => (ben.goTo(2, 0, 2, 3), ben.cutSelected()), 'BAR / Ann waits. She looks up. / '],
    ])('brings it back when a colleague %s', (_, work, want) => {
      const { ann, ben, room } = two(['1', 'BAR'], ['2', 'Ann waits. '], ['3', 'She looks up.'], ['4', 'END']);
      const wait = () => {
        room.settle();
        for (const person of [ann, ben]) person.clock += 5000;
        ann.undo.pause();
      };
      ann.goTo(2, 0);
      ann.backspace();
      wait();
      ann.goTo(1, 11, 1, 24);
      ann.backspace();
      wait();
      expect(room.text).toBe('BAR / Ann waits.  / END');
      work(ben);
      wait();
      ann.undo.undo(ann.state);
      wait();
      expect(room.text).toBe(want);
      room.check();
    });
  });
  describe('puts a word back into the line that a colleague has taken out at the same moment', () => {
    const start = () => {
      const { ann, ben, room } = two(['1', 'Bar'], ['2', ''], ['3', 'one two'], ['4', 'Ben']);
      ann.goTo(2, 4, 2, 7);
      ann.backspace();
      ann.clock += 10_000;
      const lines = ben.cut(2);
      room.settle();
      expect(room.text).toBe('Bar /  / Ben');
      ben.clock += 10_000;
      ann.undo.undo(ann.state);
      room.settle();
      // The empty line above has nothing to do with it.
      expect(room.text).toBe('Bar /  / Ben');
      return { ann, ben, room, lines };
    };
    it('so that it is there when that line comes back', () => {
      const { ann, ben, room } = start();
      ben.undo.undo(ben.state);
      room.settle();
      expect(room.text).toBe('Bar /  / one two / Ben');
      ann.undo.redo(ann.state);
      room.settle();
      expect(room.text).toBe('Bar /  / one  / Ben');
      room.check();
    });
    it('so that it is there when that line is pasted', () => {
      const { ben, room, lines } = start();
      ben.paste(0, lines);
      room.settle();
      expect(room.text).toBe('one two / Bar /  / Ben');
      room.check();
    });
  });
  it.each([
    ['Ann', 'Ben'],
    ['Ben', 'Ann'],
  ] as const)('half of a line that was taken out stays when %s erases what was new in it and %s takes it out and back', (first, second) => {
    const { ann, ben, room } = two(['1', 'one two'], ['2', 'end']);
    const [a, b] = first === 'Ann' ? [ann, ben] : [ben, ann];
    // One makes two lines of it while the other takes it out. The half with a new word stays.
    a.goTo(0, 3);
    a.enter();
    a.type('new');
    b.cut(0);
    room.settle();
    expect(room.text).toBe('new two / end');
    for (const p of [a, b]) {
      p.clock += 10_000;
      p.undo.pause();
    }
    a.goTo(0, 0, 0, 3);
    a.backspace();
    b.cut(0);
    b.undo.undo(b.state);
    for (const p of [a, b]) p.clock += 10_000;
    room.settle();
    expect(room.text).toBe(' two / end');
    room.check();
  });
  it('a joined line that everybody could see stays when a line in between comes back', () => {
    const { ann, ben, room } = two(['1', 'one two'], ['2', 'mid'], ['3', 'three'], ['4', 'end']);
    const cat = room.join('Cat', 7);
    // Ann joins two lines and takes them out while Ben makes two lines of the first. His half stays, with what is joined to it.
    ann.goTo(0, 7, 2, 0);
    ann.backspace();
    ann.cut(0);
    ben.goTo(0, 3);
    ben.enter();
    ben.type('new');
    for (const p of [ann, ben]) while (p.send());
    room.tidy();
    for (const p of [ann, ben]) while (p.receive());
    expect(ann.lines.map((l) => l.text)).toEqual(['new twothree', 'end']);
    expect(ben.lines.map((l) => l.text)).toEqual(['new twothree', 'end']);
    // What Cat has written before any of that brings back the line in between.
    cat.goTo(1, 3);
    cat.type('!');
    room.settle();
    expect(room.text).toBe('new two / mid! / three / end');
    room.check();
  });

  it('what was joined to a line and taken out with it stays away when a line in between comes back', () => {
    const { ann, ben, room } = two(['1', 'one'], ['2', 'two three four'], ['3', 'end']);
    // Ann takes out a line while Ben makes three of it and writes in the last two. Those stay, also when he erases his words again.
    ann.cut(1);
    ben.goTo(1, 10);
    ben.enter();
    ben.type('!');
    ben.goTo(1, 4);
    ben.enter();
    ben.type('?');
    for (const p of [ann, ben]) p.clock += 10_000;
    room.settle();
    ben.backspace();
    ben.goTo(2, 1);
    ben.backspace();
    room.settle();
    expect(room.text).toBe('one / three  / four / end');
    // Ben joins them to the line above and cuts all of that. Then Ann takes back what she did.
    ben.goTo(2, 0);
    ben.backspace();
    ben.goTo(1, 0);
    ben.backspace();
    expect(ben.lines.map((l) => l.text)).toEqual(['onethree four', 'end']);
    ben.cut(0);
    ben.clock += 10_000;
    room.settle();
    expect(room.text).toBe('end');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('two  / end');
    room.check();
  });

  it('does not make an empty line appear when it takes back words that a colleague has taken out', () => {
    const { ann, ben, room } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    const wait = () => {
      ann.clock += 10_000;
      ann.undo.pause();
    };
    ann.goTo(1, 3);
    ann.type(' new');
    wait();
    room.settle();
    // Ben takes out the line at the moment in which Ann makes two of it.
    ann.goTo(1, 4);
    ann.enter();
    wait();
    ben.cut(1);
    room.settle();
    expect(room.text).toBe('one / three');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one / three');
    ann.undo.redo(ann.state);
    room.settle();
    expect(room.text).toBe('one / three');
    // When Ben takes that back, there are the words that are left, and Redo brings the others.
    ann.undo.undo(ann.state);
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('one / two / three');
    ann.undo.redo(ann.state);
    room.settle();
    expect(room.text).toBe('one / two  / new / three');
    room.check();
  });

  it('leaves the words of others in a line that a colleague has taken out, so that they come back with it', () => {
    const { ann, ben, room } = two(['1', 'one two'], ['2', 'end']);
    const cat = room.join('Cat', 7);
    ann.goTo(0, 7);
    ann.type(' new');
    room.settle();
    // Ben takes out the line at the moment in which Cat makes two of it.
    ben.cut(0);
    cat.goTo(0, 4);
    cat.enter();
    for (const p of [ann, ben, cat]) p.clock += 10_000;
    room.settle();
    expect(room.text).toBe('end');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('end');
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('one  / two / end');
    room.check();
  });

  it('does not bring back the second half of a line that a colleague has taken out', () => {
    const { ann, ben, room } = two(['1', 'x'], ['2', 'one two'], ['3', 'end']);
    // Ann joins two lines and then takes that line out. Ben has made two of the second one and an empty line between them.
    ann.goTo(1, 0);
    ann.backspace();
    while (ann.send());
    ben.goTo(1, 4);
    ben.enter();
    ben.goTo(0, 1);
    ben.enter();
    while (ben.send());
    room.tidy();
    ann.cut(0);
    for (const p of [ann, ben]) p.clock += 10_000;
    room.settle();
    expect(room.text).toBe(' / one  / end');
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('one  / end');
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('one  / end');
    // It is there again when Ann takes that back.
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('x / one  / two / end');
    room.check();
  });

  it('does not hide what has become a line of its own because of a colleague', () => {
    const { ann, ben, room } = two(['1', 'one'], ['2', 'two'], ['3', 'three four'], ['4', 'end']);
    const cat = room.join('Cat', 7);
    // Ben takes out everything from the first line to the middle of the third, and Ann then what is left of them.
    ben.goTo(0, 3, 2, 6);
    ben.backspace();
    while (ben.send());
    while (ann.receive());
    expect(ann.lines.map((l) => l.text)).toEqual(['onefour', 'end']);
    ann.cut(0);
    // Cat has written in the line in between, so that is there again, and on the server the rest of the third line stands behind it.
    cat.goTo(1, 3);
    cat.type('!');
    while (cat.send());
    while (ann.receive());
    expect(ann.lines.map((l) => l.text)).toEqual(['two!', 'end']);
    ann.goTo(0, 3);
    ann.enter();
    for (const p of [ann, ben, cat]) p.clock += 10_000;
    room.tidy();
    while (ann.receive());
    expect(ann.lines.map((l) => l.text)).toEqual(['two', '!', 'four', 'end']);
    ann.undo.undo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['two!', 'four', 'end']);
    ann.undo.redo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['two', '!', 'four', 'end']);
    room.settle();
    expect(room.text).toBe('two / ! / four / end');
    room.check();
  });

  it('takes a line apart again that was joined, also when it can only be seen because of a colleague', () => {
    const { ann, ben, room } = two(['1', 'one two'], ['2', 'three'], ['3', 'end']);
    ann.goTo(1, 0);
    ann.backspace();
    ann.clock += 10_000;
    ann.cut(0);
    ben.goTo(0, 3);
    ben.enter();
    ben.type('new');
    for (const p of [ann, ben]) p.clock += 10_000;
    room.settle();
    expect(room.text).toBe('new twothree / end');
    ann.undo.undo(ann.state);
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one / new two / three / end');
    room.check();
  });

  it('does not make an empty line vanish when it puts words into it that a colleague took out in another line', () => {
    const { ann, ben, room } = two(['1', 'one two'], ['2', 'end']);
    ann.goTo(0, 4);
    ann.enter();
    ann.goTo(1, 0, 1, 3);
    ann.undo.pause();
    ann.backspace();
    ben.cut(0);
    room.settle();
    expect(room.text).toBe(' / end');
    ann.clock += 10_000;
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('two / end');
    ann.undo.redo(ann.state);
    room.settle();
    expect(room.text).toBe(' / end');
    room.check();
  });
  it('brings everything back in its order around a line that a colleague has cut the rest of', () => {
    const { ann, ben, room } = two(['1', 'Bar'], ['2', 'waits'], ['3', 'She looks up'], ['4', 'Ben runs'], ['5', 'The end']);
    ann.goTo(1, 0, 3, 4);
    ann.cutSelected();
    room.settle();
    ann.clock += 10_000;
    ben.goTo(1, 0, 1, 4);
    ben.cutSelected();
    room.settle();
    expect(room.text).toBe('Bar /  / The end');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('Bar / waits / She looks up / Ben  / The end');
    ann.undo.redo(ann.state);
    room.settle();
    expect(room.text).toBe('Bar /  / The end');
  });
  it('leaves a new line right in front of the line that it was made at', () => {
    const { ann, ben, room } = two(['1', 'Bar'], ['2', 'waits'], ['3', 'She looks up']);
    ann.goTo(1, 0, 2, 0);
    ann.cutSelected();
    room.settle();
    ann.clock += 10_000;
    ben.goTo(1, 0);
    ben.enter();
    room.settle();
    expect(room.text).toBe('Bar /  / She looks up');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('Bar / waits /  / She looks up');
  });
  it('leaves a line alone in which a colleague has written since, and does not bring back words of a line that was removed', () => {
    const { ann, ben, room } = two(['1', 'Bar'], ['2', 'waits for the bus'], ['3', 'She looks up']);
    ann.goTo(1, 0, 1, 5);
    ann.backspace();
    room.settle();
    ann.clock += 10_000;
    ben.goTo(1, 0, 1, 12);
    ben.cutSelected();
    ben.type('runs');
    room.settle();
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('Bar / runs / She looks up');

    const other = two(['1', 'Bar'], ['2', 'waits for the bus'], ['3', 'She looks up']);
    other.ann.goTo(1, 0, 1, 5);
    other.ann.backspace();
    other.room.settle();
    other.ann.clock += 10_000;
    other.ben.cut(1);
    other.room.settle();
    other.ann.undo.undo(other.ann.state);
    other.room.settle();
    expect(other.room.text).toBe('Bar / She looks up');
  });
  it('takes back Enter, a joined line and a changed element', () => {
    const { room, ann } = two(['1', 'hello world'], ['2', 'two']);
    ann.goTo(0, 5);
    ann.enter();
    expect(ann.picture).toBe('hello / | world / two');
    ann.undo.undo(ann.state);
    expect(ann.picture).toBe('hello| world / two');
    ann.undo.redo(ann.state);
    expect(ann.picture).toBe('hello / | world / two');
    ann.undo.undo(ann.state);
    ann.undo.pause();
    ann.goTo(1, 0);
    ann.backspace();
    expect(ann.picture).toBe('hello world|two');
    ann.undo.undo(ann.state);
    expect(ann.picture).toBe('hello world / |two');
    ann.undo.pause();
    ann.setElement('character');
    ann.undo.undo(ann.state);
    expect(ann.lines[1]!.element).toBe('action');
    room.settle();
    expect(room.text).toBe('hello world / two');
  });
});

describe('text that only shows because somebody has written in it', () => {
  it('does not go when somebody takes back a change in it', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ben.goTo(1, 3);
    ben.type('s');
    ben.send();
    ben.clock += 10_000;
    ann.goTo(0, 3, 1, 3);
    ann.type('!');
    ann.receive();
    expect(ann.picture).toBe('one!| / twos / three');
    // Ben takes his word back while Ann corrects the line that it had brought back for her.
    ann.clock += 1000;
    ann.goTo(1, 3);
    ann.backspace();
    ann.clock += 10_000;
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('one! / tw / three');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one! / two / three');
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe('one / two / three');
  });

  it('goes again with Redo, also when a colleague has taken out the empty line that it was written in', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', ''], ['3', ''], ['4', 'four']);
    ann.goTo(2, 0);
    ann.type('two');
    ann.clock += 1000;
    ann.goTo(0, 3, 2, 3);
    ann.type('!');
    ann.undo.undo(ann.state);
    ben.cut(1, 2);
    room.settle();
    expect(room.text).toBe('one / two / four');
    ann.undo.redo(ann.state);
    room.settle();
    expect(room.text).toBe('one! / four');
  });

  it('stays where it is, and so does everything around it, when those words are erased', () => {
    const { room, ann, ben } = two(['1', 'heading'], ['2', 'one two'], ['3', 'three']);
    // Ann takes out line 2 and joins what is left of line 3 to the heading. Ben splits line 2 at that moment.
    ann.goTo(0, 7, 2, 2);
    ann.backspace();
    ben.goTo(1, 4);
    ben.enter();
    ben.type('new ');
    room.settle();
    expect(room.text).toBe('heading / new two / ree');
    ben.undo.pause();
    ben.goTo(1, 0, 1, 5);
    ben.backspace();
    expect(ben.picture).toBe('heading / |wo / ree');
    room.settle();
    expect(room.text).toBe('heading / wo / ree');
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('heading / new two / ree');
  });

  it('stays when somebody writes in the line below it', () => {
    const room = new Room([L('1', 'one'), L('2', 'T. '), L('3', 'AA'), L('4', 'four')]);
    const [ann, ben] = [room.join('Ann'), room.join('Ben')];
    room.settle();
    ben.goTo(1, 1, 2, 1);
    ben.type('x');
    ann.goTo(1, 1);
    ann.enter();
    ann.goTo(3, 2);
    ann.type('John');
    ann.clock += 10_000;
    ben.clock += 10_000;
    ben.cut(1);
    expect(ben.lines.map((l) => l.text)).toEqual(['one', 'four']);
    while (ann.send() || ben.send());
    while (ann.receive() || ben.receive());
    expect(ben.lines.map((l) => l.text)).toEqual(['one', 'T', 'x', 'AJohn', 'four']);
    ben.goTo(2, 1);
    ben.type('y');
    expect(ben.lines.map((l) => l.text)).toEqual(['one', 'T', 'xy', 'AJohn', 'four']);
    room.settle();
    expect(room.text).toBe('one / T / xy / AJohn / four');
  });
});

describe('after Undo', () => {
  const selected = (p: Person) => {
    const { from, to } = p.state.selection;
    return p.state.doc.textBetween(from, to, '/');
  };
  it('the words are selected again that something was typed over, so the next word replaces them', () => {
    const { ann, room } = two(['1', 'Tomas considers the sock']);
    ann.goTo(0, 6, 0, 15);
    ann.type('takes');
    ann.undo.undo(ann.state);
    expect(selected(ann)).toBe('considers');
    ann.undo.redo(ann.state);
    expect(ann.picture).toBe('Tomas takes| the sock');
    ann.undo.undo(ann.state);
    ann.type('drops');
    room.settle();
    expect(room.text).toBe('Tomas drops the sock');
  });
  it('a colleague’s words are never selected with them, and those of later stay out as well', () => {
    const { ann, ben, room } = two(['1', 'Tomas considers the sock'], ['2', 'He waits']);
    ann.goTo(0, 6, 1, 2);
    ann.type('stops.');
    room.settle();
    ben.goTo(0, 12);
    ben.type(' BEN');
    room.settle();
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toContain('considers the sock');
    expect(room.text).toContain('BEN');
    expect(selected(ann)).not.toContain('BEN');
    ann.type('x');
    room.settle();
    expect(room.text).toContain('BEN');
  });
  it('stays selected while a colleague writes, and nobody notices what is selected with Ctrl+A', () => {
    const { ann, ben, room } = two(['1', 'one'], ['2', 'two'], ['3', 'three']);
    ann.view.dispatch(ann.state.tr.setSelection(new AllSelection(ann.state.doc)));
    ann.type('x');
    ann.undo.undo(ann.state);
    expect([ann.picture, selected(ann)]).toEqual(['one / two / three|', 'one/two/three']);
    room.settle();
    ben.goTo(0, 0);
    ben.type('zero ');
    room.settle();
    expect(selected(ann)).toBe('one/two/three');
  });
});

describe('a caret that nobody has touched since', () => {
  it('goes back into words that a colleague takes out and puts back', () => {
    const { room, ann, ben } = two(['1', 'one two three'], ['2', 'four']);
    ben.goTo(0, 7);
    ann.goTo(0, 3, 0, 13);
    ann.backspace();
    room.settle();
    expect(ben.picture).toBe('one| / four');
    ann.undo.undo(ann.state);
    room.settle();
    expect(ben.picture).toBe('one two| three / four');
  });

  it('goes back to its line when only that returns, and to its words when they do', () => {
    const { room, ann, ben } = two(['1', 'one'], ['2', 'two three'], ['3', 'four']);
    ben.goTo(1, 9);
    ann.goTo(1, 3, 1, 9);
    ann.backspace();
    room.settle();
    expect(ben.picture).toBe('one / two| / four');
    ann.undo.pause();
    ann.cut(1);
    room.settle();
    expect(ben.picture).toBe('one| / four');
    ann.undo.undo(ann.state);
    room.settle();
    expect(ben.picture).toBe('one / two| / four');
    ann.undo.undo(ann.state);
    room.settle();
    expect(ben.picture).toBe('one / two three| / four');
  });

  it('is not carried along by what a colleague writes in place of the words', () => {
    const { room, ann, ben } = two(['1', 'one two three'], ['2', 'four']);
    ben.goTo(0, 7);
    ann.goTo(0, 4, 0, 13);
    ann.backspace();
    ann.type('new');
    room.settle();
    expect(ben.picture).toBe('one |new / four');
  });

  it.each([
    ['a click', (ben: Person) => ben.goTo(1, 2), 'one two three / fo|ur'],
    ['a click right where it is waiting', (ben: Person) => ben.goTo(0, 3), 'one| two three / four'],
    ['a letter', (ben: Person) => ben.type('!'), 'one!| two three / four'],
  ])('stays where it is after %s', (_what, does, expected) => {
    const { room, ann, ben } = two(['1', 'one two three'], ['2', 'four']);
    ben.goTo(0, 7);
    ann.goTo(0, 3, 0, 13);
    ann.backspace();
    room.settle();
    does(ben);
    room.settle();
    ann.undo.undo(ann.state);
    room.settle();
    expect(ben.picture).toBe(expected);
  });
});

describe('the page of somebody who only reads', () => {
  const bold = (person: Person, row: number, from: number, toRow: number, to: number) => {
    person.goTo(row, from, toRow, to);
    person.mark('bold');
  };
  it.each<[string, (ann: Person) => void]>([
    ['bold words next to each other', (ann) => (bold(ann, 0, 0, 0, 4), bold(ann, 0, 4, 0, 9))],
    ['bold words, and the space between them', (ann) => (bold(ann, 0, 0, 0, 3), bold(ann, 0, 4, 0, 9), bold(ann, 0, 3, 0, 4))],
    ['bold over two lines', (ann) => bold(ann, 0, 4, 1, 3)],
    ['italic inside of bold', (ann) => (bold(ann, 0, 0, 0, 14), ann.goTo(0, 5, 0, 9), ann.mark('italic'))],
    ['bold, and plain again', (ann) => (bold(ann, 0, 0, 0, 4), ann.mark('bold'))],
    ['a bold line that is erased letter by letter', (ann) => {
      bold(ann, 1, 0, 1, 9);
      ann.goTo(1, 9);
      for (let i = 0; i < 9; i++) ann.backspace();
    }],
  ])('writes nothing by itself: %s', (_, work) => {
    const { ann, ben, room } = two(['1', 'She waits for the bus'], ['2', 'It is late']);
    const readers = [ben.doc, new Y.Doc()];
    new ScriptDoc(readers[1]!);
    let wrote = 0;
    for (const doc of readers) doc.on('update', (_update: Uint8Array, origin: unknown) => void (origin === 'network' || wrote++));
    const pass = () => Y.applyUpdate(readers[1]!, Y.encodeStateAsUpdate(room.doc), 'network');
    pass();
    work(ann);
    room.settle();
    pass();
    ann.undo.undo(ann.state);
    room.settle();
    pass();
    expect(wrote).toBe(0);
  });
});
describe('what is selected', () => {
  /** Ann has selected line 2 with its line break; `text` is what she sees selected. */
  const selecting = () => {
    const all = two(['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four']);
    all.ann.goTo(1, 0, 2, 0);
    const text = () => {
      all.room.settle();
      const { from, to } = all.ann.state.selection;
      return all.ann.state.doc.textBetween(from, to, '/');
    };
    return { ...all, text };
  };
  it('never takes in a line that a colleague cuts and pastes into it', () => {
    const { ann, ben, room, text } = selecting();
    const cut = ben.cut(0);
    expect(text()).toBe('two/');
    ben.paste(1, cut);
    expect(text()).toBe('two');
    ann.backspace();
    room.settle();
    expect(room.text).toBe(' / one / three / four');
  });
  it('keeps the part with the most of it when a colleague drags a line into it', () => {
    const { ann, ben, text } = selecting();
    ann.goTo(0, 1, 3, 1);
    expect(text()).toBe('ne/two/three/f');
    // Line 5 was not selected.
    ann.goTo(3, 4);
    ann.enter();
    ann.type('five');
    ann.goTo(0, 1, 3, 1);
    text();
    ben.undo.run((pen) => pen.move([ben.lines[4]!.id!], '1'));
    expect(text()).toBe('two/three/f');
    ann.goTo(4, 1, 0, 1);
    ben.undo.run((pen) => pen.move(['3'], null));
    expect(ben.lines.map((l) => l.text)).toEqual(['three', 'one', 'five', 'two', 'four']);
    expect(text()).toBe('ne/five/two/f');
    expect(ann.state.selection.head).toBeLessThan(ann.state.selection.anchor);
  });
  it('never takes in what a colleague has written somewhere else since', () => {
    const { ann, ben, room, text } = selecting();
    ben.goTo(0, 0);
    ben.enter();
    ben.goTo(0, 0);
    ben.type('new');
    expect(text()).toBe('two/');
    ben.paste(1, ben.cut(0));
    expect(ben.lines.map((l) => l.text)).toEqual(['one', 'new', 'two', 'three', 'four']);
    ben.paste(2, ben.cut(1));
    expect(ben.lines.map((l) => l.text)).toEqual(['one', 'two', 'new', 'three', 'four']);
    expect(text()).toBe('two');
    ann.backspace();
    room.settle();
    expect(room.text).toBe('one /  / new / three / four');
  });
  it('takes in what a colleague writes in it, and Undo selects that again as well', () => {
    const { ann, ben, room, text } = selecting();
    ann.goTo(0, 1, 2, 2);
    ben.goTo(1, 1);
    ben.type('X');
    ben.enter();
    ben.type('new');
    expect(text()).toBe('ne/tX/newwo/th');
    // It goes on belonging to it.
    ben.paste(1, ben.cut(2));
    expect(text()).toBe('ne/newwo/tX/th');
    ben.clock += 10_000;
    ann.type('!');
    room.settle();
    expect(room.text).toBe('o!ree / four');
    ann.undo.undo(ann.state);
    expect(text()).toBe('ne/newwo/tX/th');
  });
  it('is not cut in two by a word that comes in before the browser has told of the selection', () => {
    const { ann, ben, room, text } = selecting();
    ann.goTo(0, 0);
    ben.goTo(1, 1);
    ben.type('X');
    ann.selecting = () => ann.goTo(0, 1, 2, 2);
    room.settle();
    expect(text()).toBe('ne/tXwo/th');
  });
  it('does not grow when a colleague brings back what stood right next to it', () => {
    const { ann, ben, room } = two(['1', 'one two three'], ['2', 'end']);
    for (const [from, to] of [[0, 4], [3, 9]] as const) {
      ben.goTo(0, from, 0, to);
      ben.backspace();
      ben.undo.pause();
    }
    room.settle();
    expect(room.text).toBe('two / end');
    ann.goTo(0, 0, 0, 3);
    for (let i = 0; i < 2; i++) {
      ben.undo.undo(ben.state);
      room.settle();
    }
    expect(room.text).toBe('one two three / end');
    const { from, to } = ann.state.selection;
    expect(ann.state.doc.textBetween(from, to)).toBe('two');
  });
  it('does not take back in what it has lost, when that is moved between its ends', () => {
    const { ann, ben, room } = two(
      ...['ONE', 'TWO', 'THREE', 'FOUR'].flatMap((name): [string, string, 'sceneHeading' | 'action'][] => [
        [name, name, 'sceneHeading'],
        [name.toLowerCase(), name.toLowerCase(), 'action'],
      ]),
    );
    const selected = () => {
      const { from, to } = ann.state.selection;
      return ann.state.doc.textBetween(from, to, ' / ');
    };
    ann.goTo(0, 0, 5, 5);
    expect(selected()).toBe('ONE / one / TWO / two / THREE / three');
    // A scene that was not selected comes in between, so only the larger part stays selected.
    ben.dragScene(6, 'one');
    room.settle();
    expect(room.text).toBe('ONE / one / FOUR / four / TWO / two / THREE / three');
    expect(selected()).toBe('TWO / two / THREE / three');
    ben.dragScene(0, 'two');
    room.settle();
    expect(room.text).toBe('FOUR / four / TWO / two / ONE / one / THREE / three');
    expect(selected()).toBe('THREE / three');
  });
  it('does not grow again when a colleague moves lines out of it and back', () => {
    const { ann, ben, room } = two(['1', 'ONE', 'sceneHeading'], ['2', 'one'], ['3', 'TWO', 'sceneHeading'], ['4', 'two'], ['5', 'THREE', 'sceneHeading'], ['6', 'three']);
    const selected = () => {
      const { from, to } = ann.state.selection;
      return ann.state.doc.textBetween(from, to, ' / ');
    };
    ann.goTo(1, 0, 4, 5);
    expect(selected()).toBe('one / TWO / two / THREE');
    // The end of the selection is right behind its beginning now.
    ben.dragScene(4, '2');
    room.settle();
    expect(room.text).toBe('ONE / one / THREE / three / TWO / two');
    expect(selected()).toBe('one / THREE');
    ben.undo.undo(ben.state);
    room.settle();
    expect(room.text).toBe('ONE / one / TWO / two / THREE / three');
    expect(['one', 'THREE']).toContain(selected());
  });
  it('never takes in an empty line that was somewhere else', () => {
    const { ann, ben, room, text } = selecting();
    ben.goTo(0, 0);
    ben.enter();
    ann.goTo(3, 0);
    room.settle();
    expect(room.text).toBe(' / one / two / three / four');
    ann.goTo(2, 0, 3, 0);
    const cut = ben.cut(0);
    expect(text()).toBe('two/');
    ben.paste(2, cut);
    expect(room.text).toBe('one / two / three / four');
    expect(text()).toBe('two');
    expect(room.text).toBe('one / two /  / three / four');
    ann.backspace();
    room.settle();
    expect(room.text).toBe('one /  /  / three / four');
  });
  it('keeps what a colleague takes out and brings back, and what is written in it', () => {
    const { ann, ben, text } = selecting();
    ann.goTo(0, 1, 3, 2);
    ben.goTo(2, 0, 2, 5);
    ben.backspace();
    expect(text()).toBe('ne/two//fo');
    ben.undo.undo(ben.state);
    ben.goTo(1, 3);
    ben.type(' more');
    ben.enter();
    ben.type('new');
    expect(text()).toBe('ne/two more/new/three/fo');
    const cut = ben.cut(1, 2);
    expect(text()).toBe('ne/three/fo');
    ben.paste(1, cut);
    expect(text()).toBe('ne/two more/new/three/fo');
  });
});

describe('a scene that somebody has cut, and then the script goes back to a version', () => {
  const kitchen = 'INT. KITCHEN / Rain.';
  const street = 'EXT. STREET / A car.';
  const bar = 'INT. BAR / Music.';
  /** Ann has cut the scene in the street. The version is from before she wrote something in it. */
  const cut = (words = ' It stops.') => {
    const room = new Room([L('1', 'INT. KITCHEN', 'sceneHeading'), L('2', 'Rain.'), L('3', 'EXT. STREET', 'sceneHeading'), L('4', 'A car.'), L('5', 'INT. BAR', 'sceneHeading'), L('6', 'Music.')]);
    const [ann, ben] = [room.join('Ann', 5), room.join('Ben', 9)];
    const version = structuredClone(room.script.version());
    ann.goTo(3, 6);
    ann.type(words);
    ann.undo.pause();
    const scene = ann.cut(2, 2);
    room.settle();
    expect(ben.lines.map((l) => l.text).join(' / ')).toBe(`${kitchen} / ${bar}`);
    return { room, ann, scene, goBack: () => room.goBack(version) };
  };

  it('is there with its new words when it is pasted, and the one of the version stays where it is', () => {
    const { room, ann, scene, goBack } = cut();
    goBack();
    room.settle();
    expect(room.text).toBe(`${kitchen} / ${street} / ${bar}`);
    for (const times of [1, 2]) {
      ann.paste(ann.lines.length, scene);
      room.settle();
      expect(room.text).toBe(`${kitchen} / ${street} / ${bar}${` / ${street} It stops.`.repeat(times)}`);
    }
    room.check();
  });

  it('also when nothing had been written in it since', () => {
    const { room, ann, scene, goBack } = cut('');
    goBack();
    room.settle();
    ann.paste(0, scene);
    room.settle();
    expect(room.text).toBe(`${street} / ${kitchen} / ${street} / ${bar}`);
  });

  it('keeps its new words when it is pasted before the page has heard of the version', () => {
    const { room, ann, scene, goBack } = cut();
    ann.paste(0, scene);
    goBack();
    expect(room.text).toBe(`${kitchen} / ${street} / ${bar}`);
    room.settle();
    expect(room.text).toContain('A car. It stops.');
    // The scene of the version is the same one, so it goes along. Nothing of it stays behind without its heading.
    expect(room.text).toBe(`${street} / A car. It stops. / ${kitchen} / ${bar}`);
  });

  it('comes back with its new words when Ann takes back the cut', () => {
    const { room, ann, goBack } = cut();
    goBack();
    room.settle();
    ann.undo.undo(ann.state);
    room.settle();
    expect(room.text).toBe(`${kitchen} / ${street} / A car. It stops. / ${bar}`);
  });

  it('is left alone however often somebody goes back, and nothing is put in anew for that', () => {
    const { room, ann, scene, goBack } = cut();
    goBack();
    const letters = structuredClone(room.script.version());
    goBack();
    expect(room.script.version()).toEqual(letters);
    room.settle();
    ann.paste(ann.lines.length, scene);
    room.settle();
    expect(room.text).toBe(`${kitchen} / ${street} / ${bar} / ${street} It stops.`);
  });

  describe('keeps its new words, also those', () => {
    const [before, after] = ['INT. KITCHEN / Rain.', 'INT. BAR'];
    const start = () => {
      const room = new Room([L('1', 'INT. KITCHEN', 'sceneHeading'), L('2', 'Rain.'), L('3', 'A car.'), L('4', 'It stops.'), L('5', 'INT. BAR', 'sceneHeading')]);
      const ann = room.join('Ann');
      const version = structuredClone(room.script.version());
      const rest = () => {
        room.settle();
        ann.undo.pause();
      };
      return { room, ann, version, rest };
    };

    for (const [half, at, joined] of [['first', 6, 'A car. Slowly.It stops.'], ['second', 15, 'A car.It stops. Slowly.']] as const) {
      it(`in the ${half} half of a line that is two lines in the version`, () => {
        for (const way of ['paste', 'undo'] as const) {
          const { room, ann, version, rest } = start();
          ann.goTo(3, 0);
          ann.backspace();
          rest();
          ann.goTo(2, at);
          ann.type(' Slowly.');
          rest();
          const line = ann.cut(2, 1);
          rest();
          room.goBack(version);
          room.settle();
          expect(room.text).toBe(`${before} / A car. / It stops. / ${after}`);
          if (way === 'paste') ann.paste(0, line);
          else ann.undo.undo(ann.state);
          room.settle();
          const lines = 'A car. / It stops.'; // those of the version stay
          expect(room.text).toBe(way === 'paste' ? `${joined} / ${before} / ${lines} / ${after}` : `${before} / ${lines} / ${joined} / ${after}`);
          room.check();
        }
      });
    }

    it('in the second half of a line that is one line in the version', () => {
      const { room, ann, version, rest } = start();
      ann.goTo(3, 3);
      ann.enter();
      rest();
      ann.type('slowly ');
      rest();
      const both = ann.cut(3, 2);
      rest();
      room.goBack(version);
      room.settle();
      expect(room.text).toBe(`${before} / A car. / It stops. / ${after}`);
      ann.paste(0, both);
      room.settle();
      expect(room.text).toBe(`It  / slowly stops. / ${before} / A car. / It stops. / ${after}`);
      room.check();
    });
  });
});

describe('words that Ann has deleted, and then the script goes back to one version after another', () => {
  const start = () => {
    const room = new Room([L('1', 'INT. KITCHEN', 'sceneHeading'), L('2', 'A car passes.'), L('3', 'It is quiet.')]);
    const ann = room.join('Ann');
    const versions = [structuredClone(room.script.version())];
    const rest = () => {
      room.settle();
      ann.undo.pause();
      ann.clock += 10_000;
    };
    const write = (row: number, words: string) => {
      ann.goTo(row, ann.lines[row]!.text.length);
      ann.type(words);
      rest();
    };
    const erase = (row: number, from: number) => {
      ann.goTo(row, from, row, ann.lines[row]!.text.length);
      ann.view.dispatch(ann.state.tr.deleteSelection());
      rest();
    };
    const goBack = (version: ScriptLine[]) => {
      versions.push(structuredClone(room.script.version()));
      room.goBack(version);
      room.settle();
    };
    const undo = () => {
      ann.undo.undo(ann.state);
      room.settle();
      return room.text;
    };
    return { room, ann, versions, write, erase, goBack, undo, rest };
  };

  it('come back with Undo, also those in the second half of a line that is two lines in the first version', () => {
    const { room, ann, versions, write, erase, goBack, undo, rest } = start();
    ann.goTo(2, 0);
    ann.backspace();
    rest();
    write(1, ' New.');
    erase(1, 0);
    expect(room.text).toBe('INT. KITCHEN / ');
    goBack(versions[0]!);
    goBack(versions[1]!);
    expect(room.text).toBe('INT. KITCHEN / ');
    expect(undo()).toBe('INT. KITCHEN / A car passes. / It is quiet. New.');
    room.check();
  });

  it('all come back with one press, wherever something was written in a line that was joined to another one', () => {
    for (const place of ['front', 'middle', 'end', null]) for (const first of ['join', 'write']) for (let times = 0; times < 4; times++) {
      const { room, ann, versions, write, erase, goBack, undo, rest } = start();
      const join = () => {
        ann.goTo(2, 0);
        ann.backspace();
        rest();
      };
      const isJoined = first === 'join';
      if (isJoined) join();
      if (place === 'end') write(isJoined ? 1 : 2, ' New.');
      else if (place) {
        ann.goTo(1, place === 'front' ? 0 : 'A car passes.'.length);
        ann.type(' New.');
        rest();
      }
      if (!isJoined) join();
      erase(1, 0);
      expect(room.text).toBe('INT. KITCHEN / ');
      for (let i = 0; i < times; i++) goBack(i % 2 ? versions[versions.length - 1]! : versions[0]!);
      const text = undo();
      for (const words of ['A car passes.', 'It is quiet.', ...(place ? ['New.'] : [])]) expect(text.split(words).length, `${words} in ${text}, ${place}, ${first} first, ${times}`).toBe(2);
      room.check();
    }
  });

  it('come back with their line, also when that is two lines in the first version', () => {
    for (const isJoined of [false, true]) for (const times of [2, 4]) for (const ben of ['nothing', 'writes above it'] as const) {
      const { room, ann, versions, write, goBack, undo, rest } = start();
      write(0, ' DAY');
      if (isJoined) {
        ann.goTo(2, 0);
        ann.backspace();
        rest();
      }
      // From the beginning of the line up to the beginning of the next one, or to the end.
      if (isJoined) ann.cut(1);
      else ann.cut(1, 2);
      rest();
      for (let i = 0; i < times; i++) goBack(i % 2 ? versions[versions.length - 1]! : versions[0]!);
      const without = room.text;
      expect(without).not.toMatch('A car passes.');
      if (ben !== 'nothing') {
        const other = room.join('Ben');
        other.goTo(0, 0);
        other.type('EXT/');
        rest();
      }
      const text = undo();
      for (const words of ['DAY', 'A car passes.', 'It is quiet.']) expect(text.split(words).length, `${words} in ${text}, ${isJoined}, ${times}, ${ben}`).toBe(2);
      ann.undo.redo(ann.state);
      room.settle();
      expect(room.text).toBe(ben === 'nothing' ? without : `EXT/${without}`);
      room.check();
    }
  });

  it('come back when the second version is one from before lines had numbers', () => {
    const { room, versions, write, erase, goBack, undo } = start();
    write(1, ' It is red.');
    write(1, ' New.');
    erase(1, 0);
    goBack(versions[0]!);
    goBack([L('1', 'INT. KITCHEN', 'sceneHeading'), L('other', 'A car passes. It is red.'), L('3', 'It is quiet.')]);
    expect(room.text).toBe('INT. KITCHEN / A car passes. It is red. / It is quiet.');
    expect(undo()).toBe('INT. KITCHEN / A car passes. It is red. / A car passes. It is red. New. / It is quiet.');
    room.check();
  });

  it('stay away when they were in a line that the version does not have, and that had other words', () => {
    const { room, ann, versions, write, erase, goBack, undo, rest } = start();
    ann.goTo(2, 12);
    ann.enter();
    rest();
    write(3, 'She waits for hours.');
    erase(3, 9);
    goBack(versions[0]!);
    const draft = 'INT. KITCHEN / A car passes. / It is quiet.';
    for (let i = 0; i < 4; i++) expect(undo()).toBe(draft);
    goBack(versions[1]!);
    expect(room.text).toBe(`${draft} / She waits`);
  });
});

describe('a brand-new script', () => {
  it('gives two people who start at once a line each', () => {
    const { room, ann, ben } = two();
    ann.goTo(0, 0);
    ben.goTo(0, 0);
    ann.type('Ann');
    ben.type('Ben');
    room.settle();
    expect(room.text.split(' / ').sort()).toEqual(['Ann', 'Ben']);
    expect(ann.lines).toEqual(ben.lines);
  });

  it('leaves somebody who starts a moment later on a line of their own', () => {
    const { room, ann, ben } = two();
    ann.goTo(0, 0);
    ben.goTo(0, 0);
    ann.type('A');
    room.settle();
    expect(ben.picture).toBe('A / |');
    expect(room.text).toBe('A');
    ann.type('nn');
    room.settle();
    ben.type('Ben');
    room.settle();
    expect(room.text).toBe('Ann / Ben');
  });

  describe('that Ann has pasted, takes back and brings back', () => {
    const pasted = () => {
      const { room, ann, ben } = two();
      ann.paste(0, ['one', 'two', 'three'].map((text) => schema.nodes.line!.create(null, schema.text(text))));
      room.settle();
      expect(room.text).toBe('one / two / three');
      const goes = () => (ann.undo.undo(ann.state), room.settle());
      const returns = () => (ann.undo.redo(ann.state), room.settle());
      return { room, ann, ben, goes, returns };
    };

    it('leaves the caret of a colleague where it was', () => {
      const { room, ben, goes, returns } = pasted();
      ben.goTo(1, 2);
      goes();
      expect(ben.picture).toBe('|');
      returns();
      expect(ben.picture).toBe('one / tw|o / three');
      ben.type('!');
      room.settle();
      expect(room.text).toBe('one / tw!o / three');
    });

    it('leaves the caret at the end of what a colleague had selected', () => {
      const { ben, goes, returns } = pasted();
      ben.goTo(0, 1, 1, 2);
      goes();
      returns();
      expect(ben.picture).toBe('one / tw|o / three');
    });

    it('leaves the caret in what a colleague has written in the meantime', () => {
      const { room, ben, goes, returns } = pasted();
      ben.goTo(1, 2);
      goes();
      ben.type('Ben');
      returns();
      expect(room.text.split(' / ').sort()).toEqual(['Ben', 'one', 'three', 'two']);
      expect(ben.caret).toMatchObject({ text: 'Ben', offset: 3 });
    });

    it('leaves the caret in the empty line in which a colleague is about to begin, when something else comes', () => {
      const { room, ann, ben, goes } = pasted();
      ben.goTo(1, 2);
      goes();
      ann.type('new');
      room.settle();
      expect(ben.picture).toBe('new / |');
      ben.type('Ben');
      room.settle();
      expect(room.text).toBe('new / Ben');
    });
  });
});
