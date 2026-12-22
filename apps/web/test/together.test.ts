import { describe, expect, it } from 'vitest';
import { L, Room } from './room';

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
    expect(pasted.map((l) => l.text)).toEqual(['one', 'two', 'four', 'three']);
    ben.undo.undo(ben.state);
    expect(ben.lines.map((l) => l.text)).toEqual(['one', 'four']);
    ben.undo.redo(ben.state);
    expect(ben.lines).toEqual(pasted);
    room.settle();
    expect(ann.lines).toEqual(ben.lines);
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
    expect(pasted.map((l) => l.text)).toEqual(['one', 'wo', 'threefour', 'five', 't']);
    ann.undo.undo(ann.state);
    expect(ann.lines.map((l) => l.text)).toEqual(['one', 'five']);
    ann.undo.redo(ann.state);
    expect(ann.lines).toEqual(pasted);
    room.settle();
    expect(ben.lines).toEqual(ann.lines);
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
});
