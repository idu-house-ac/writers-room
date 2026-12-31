// Find and replace, on ProseMirror state without a DOM.
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { DecorationSet } from '@tiptap/pm/view';
import { FEATURE_PROFILE } from '@writers-room/shared';
import { baseExtensions } from './elements';
import { aimSearch, chooseCurrent, replaceAll, replaceCurrent, searchKey, searchPlugin, setSearch, stepSearch } from './search';
import { FROM_SCRIPT } from './sync/ids';

const schema = getSchema(baseExtensions);
const start = (...lines: string[]) =>
  EditorState.create({
    doc: schema.nodes.doc!.create(null, lines.map((text, i) => schema.nodes.line!.create({ element: 'action', id: `l${i}` }, text ? schema.text(text) : null))),
    plugins: [searchPlugin(FEATURE_PROFILE)],
  });
const lines = (state: EditorState) => state.doc.children.map((line) => line.textContent);
const found = (state: EditorState) => searchKey.getState(state)!;
/** The match that is marked as the current one, with a little of what is around it. */
const current = (state: EditorState) => {
  const { matches, current: at } = found(state);
  const m = matches[at];
  return m && `${state.doc.textBetween(Math.max(0, m.from - 4), m.from, '|')}[${state.doc.textBetween(m.from, m.to)}]`;
};
const does = (state: EditorState, tr: Transaction | null) => state.apply(tr!);
const caret = (state: EditorState, from: number, to = from) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
/** What is highlighted, as [from, to, what it looks like]. */
const drawn = (state: EditorState) =>
  found(state)
    .decorations.find()
    .map((d) => [d.from, d.to, (d as unknown as { type: { attrs: { class: string } } }).type.attrs.class])
    .sort();

describe('find', () => {
  it('finds a word however it was typed, in all lines', () => {
    let state = start('Anna waits.', 'ANNA, anna', 'Nobody.');
    state = does(state, setSearch(state.tr, 'anna'));
    expect(found(state).matches.length).toBe(3);
    state = does(state, setSearch(state.tr, ''));
    expect(found(state).matches).toEqual([]);
  });

  it('finds the right letters behind one that is longer when it is small', () => {
    let state = start('İSTANBUL, İzmir: Anna');
    state = does(state, setSearch(state.tr, 'anna'));
    expect(current(state)).toBe('ir: [Anna]');
    state = does(state, setSearch(state.tr, 'istanbul'));
    expect(current(state)).toBe('[İSTANBUL]');
    state = does(state, setSearch(state.tr, 'İzmir'));
    expect(current(state)).toBe('UL, [İzmir]');
  });

  it('goes round and round', () => {
    let state = start('one two one');
    state = does(state, setSearch(state.tr, 'one'));
    expect([found(state).current, current(state)]).toEqual([0, '[one]']);
    state = does(state, stepSearch(state, 1));
    expect([found(state).current, state.selection.from]).toEqual([1, 9]);
    state = does(state, stepSearch(state, 1));
    expect(found(state).current).toBe(0);
    state = does(state, stepSearch(state, -1));
    expect(found(state).current).toBe(1);
  });

  it('stays with its match when a colleague writes another one above it, or takes one away', () => {
    let state = start('Rain.', 'red door', 'blue door');
    state = does(state, setSearch(state.tr, 'door'));
    state = does(state, stepSearch(state, 1));
    expect(current(state)).toBe('lue [door]');
    state = does(state, state.tr.insertText('A door. ', 1));
    expect([found(state).matches.length, current(state)]).toEqual([3, 'lue [door]']);
    state = does(state, state.tr.delete(1, 9));
    expect([found(state).matches.length, current(state)]).toEqual([2, 'lue [door]']);
  });

  it('stays with its match when a colleague gives it a capital', () => {
    for (const change of [(tr: Transaction) => tr.insertText('D', 5).delete(6, 7), (tr: Transaction) => tr.delete(5, 6).insertText('D', 5)]) {
      let state = start('red door', 'blue door');
      state = does(state, setSearch(state.tr, 'door'));
      expect(current(state)).toBe('red [door]');
      state = does(state, change(state.tr));
      expect(current(state)).toBe('red [Door]');
    }
  });
});

describe('find', () => {
  it('begins at the caret, and goes on from there when the caret is put somewhere else', () => {
    let state = caret(start('one', 'one', 'one', 'one'), 8);
    state = does(state, setSearch(state.tr, 'one'));
    expect(found(state).current).toBe(2);
    // The caret has stayed where it was, so the next letters are looked for from the same place.
    expect(state.selection.from).toBe(8);
    state = does(state, stepSearch(state, 1));
    expect(found(state).current).toBe(3);
    state = caret(state, 1);
    state = does(state, stepSearch(state, 1));
    expect(found(state).current).toBe(0);
    state = caret(state, 13);
    state = does(state, stepSearch(state, -1));
    expect(found(state).current).toBe(2);
    state = caret(state, 1);
    state = does(state, stepSearch(state, -1));
    expect(found(state).current).toBe(3);
  });

  it('does not go back to the caret because a colleague writes', () => {
    let state = start('one', 'one', 'one');
    state = does(state, setSearch(state.tr, 'one'));
    state = does(state, stepSearch(state, 1));
    const { tr } = state;
    tr.insertText('x', 1);
    state = does(state, tr.setSelection(TextSelection.create(tr.doc, 1)).setMeta(FROM_SCRIPT, true));
    state = does(state, stepSearch(state, 1));
    expect(found(state).current).toBe(2);
  });

  it('has nowhere to go without a match', () => {
    let state = start('one');
    state = does(state, setSearch(state.tr, 'two'));
    expect([does(state, stepSearch(state, 1)), does(state, chooseCurrent(state))].map(({ selection }) => selection.from)).toEqual([1, 1]);
  });

  it('can go by capitals and by whole words, and remembers that', () => {
    let state = start('Tom, TOM, tomorrow, Tomé, tom');
    const count = (query: string, matchCase: boolean, wholeWords: boolean) => {
      state = does(state, setSearch(state.tr, query, { matchCase, wholeWords }));
      return found(state).matches.length;
    };
    expect(count('tom', false, false)).toBe(5);
    expect(count('tom', true, false)).toBe(2);
    expect(count('Tom', true, false)).toBe(2);
    expect(count('tom', false, true)).toBe(3);
    expect(count('Tom', true, true)).toBe(1);
    state = does(state, setSearch(state.tr, ''));
    state = does(state, setSearch(state.tr, 'TOM'));
    expect([found(state).choices, found(state).matches.length]).toEqual([{ matchCase: true, wholeWords: true }, 1]);
  });

  it('goes by the capitals that the page shows', () => {
    let state = start('will', 'Will, straße', 'You will.');
    state = state.apply(state.tr.setNodeAttribute(0, 'element', 'character').setNodeAttribute(state.doc.child(0).nodeSize, 'element', 'sceneHeading'));
    const matches = (query: string) => {
      state = does(state, setSearch(state.tr, query, { matchCase: true, wholeWords: true }));
      return found(state).matches.map(({ from, to }) => `${state.doc.resolve(from).index(0)}:${state.doc.textBetween(from, to)}`);
    };
    expect(matches('WILL')).toEqual(['0:will', '1:Will']);
    expect(matches('will')).toEqual(['2:will']);
    expect(matches('Will')).toEqual([]);
    expect(matches('STRAßE')).toEqual(['1:straße']);
  });

  it('finds words that are half bold', () => {
    let state = start('So Tomas sits');
    state = does(state, state.tr.addMark(4, 6, schema.marks.bold!.create()));
    state = does(state, setSearch(state.tr, 'tomas'));
    expect(current(state)).toBe('So [Tomas]');
  });

  it('stays with its match when a colleague moves its line, or splits it', () => {
    let state = start('a door', 'b door', 'c door');
    state = does(state, setSearch(state.tr, 'door'));
    const line = state.doc.child(0);
    state = does(state, state.tr.delete(0, line.nodeSize).insert(line.nodeSize, line));
    expect([current(state), found(state).current]).toEqual(['|a [door]', 1]);
    state = does(state, state.tr.split(state.doc.child(0).nodeSize + 3));
    expect([current(state), found(state).current]).toEqual(['a |[door]', 1]);
  });

  it('draws the same as if it had begun anew, whatever changes', () => {
    let state = start('one, one', 'none', '', 'two', 'one');
    state = does(state, setSearch(state.tr, 'one'));
    let seed = 7;
    const dice = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 400; i++) {
      const { doc, tr } = state;
      const pos = 1 + dice(doc.content.size - 1);
      if (!doc.resolve(pos).depth) continue;
      const kind = dice(5);
      if (kind === 0 && doc.childCount < 9) tr.split(pos);
      else if (kind === 1) tr.delete(pos, Math.min(pos + dice(6), doc.content.size - 1));
      else if (kind === 2) {
        const line = doc.child(0);
        tr.delete(0, line.nodeSize).insert(tr.doc.content.size, line);
      } else tr.insertText(['one', 'n', 'o', ' '][dice(4)]!, pos);
      state = does(state, tr);
      if (dice(3) === 0) state = does(state, stepSearch(state, 1));
      const { current: at, matches } = found(state);
      const anew = does(state, setSearch(state.tr, 'one'));
      expect(matches).toEqual(found(anew).matches);
      expect(drawn(state)).toEqual([...matches.map((m) => [m.from, m.to, 'search-match']), ...matches.slice(at, at + 1).map((m) => [m.from, m.to, 'search-current'])].sort());
    }
    expect(does(state, setSearch(state.tr, '')).doc).toBe(state.doc);
    expect(found(does(state, setSearch(state.tr, ''))).decorations).toBe(DecorationSet.empty);
  });

  it('costs next to nothing for each letter that is written, in 4,000 lines', () => {
    let state = start(...Array.from({ length: 4000 }, (_, i) => `The door opens for the ${i}th time${i % 3 ? '' : ', and Tomas comes in'}.`));
    for (const [query, matches, highlights] of [['tomas', 1334, 1335], ['the', 8000, 1]] as const) {
      state = does(state, setSearch(state.tr, query));
      expect([found(state).matches.length, drawn(state).length]).toEqual([matches, highlights]);
      const began = performance.now();
      for (let i = 0; i < 20; i++) state = does(state, state.tr.insertText('x', 100_000 + i));
      // It takes 2 or 3 on a computer that has nothing else to do.
      expect((performance.now() - began) / 20).toBeLessThan(30);
    }
  });
});

describe('find', () => {
  it('takes straight and curly apostrophes and quotation marks for the same', () => {
    const typed = ['Don’t stop. Don\'t go.', '“Hello,” she says. "Hello" again. ‘Hello’'];
    let state = start(...typed);
    for (const matchCase of [false, true]) {
      const count = (query: string) => {
        state = does(state, setSearch(state.tr, query, { matchCase, wholeWords: false }));
        return found(state).matches.length;
      };
      expect(["Don't", 'Don’t', '"Hello', '“Hello', 'Hello”', "'Hello'"].map(count)).toEqual([2, 2, 2, 2, 1, 1]);
    }
    expect(lines(state)).toEqual(typed);
    // Spaces at which no line may end, as they come with a file.
    const kept = start('Tomas waits\u00a0here.', 'He waits here.');
    expect(['waits here', 'waits\u00a0here'].map((query) => found(does(kept, setSearch(kept.tr, query))).matches.length)).toEqual([2, 2]);
    state = does(state, setSearch(state.tr, "don't", { matchCase: false, wholeWords: true }));
    expect(lines(does(state, replaceAll(state, 'Never')))[0]).toBe('Never stop. Never go.');
  });
});

describe('replace', () => {
  it('takes capitals off when that is all that is asked for', () => {
    const typed = ['TOMAS enters. Tomas sits. O’BRIEN waits.', 'NADIA, nadia, Nadia'];
    let state = start(...typed);
    const all = (query: string, replacement: string, matchCase = false) => {
      state = does(state, setSearch(state.tr, query, { matchCase, wholeWords: false }));
      return lines(does(state, replaceAll(state, replacement)));
    };
    expect(all('TOMAS', 'Tomas')).toEqual(['Tomas enters. Tomas sits. O’BRIEN waits.', typed[1]]);
    expect(all("O'BRIEN", 'O’Brien')).toEqual(['TOMAS enters. Tomas sits. O’Brien waits.', typed[1]]);
    // Otherwise the names in capitals would go too, where somebody only wants a capital letter at the beginning.
    expect(all('nadia', 'Nadia')).toEqual([typed[0], 'NADIA, Nadia, Nadia']);
    expect(all('nadia', 'Nadia', true)).toEqual([typed[0], 'NADIA, Nadia, Nadia']);
    expect(all('TOMAS', 'Thomas')).toEqual(['THOMAS enters. Thomas sits. O’BRIEN waits.', typed[1]]);
    state = does(state, setSearch(state.tr, 'TOMAS', { matchCase: false, wholeWords: false }));
    expect(lines(does(state, replaceCurrent(state, 'Tomas')))).toEqual([typed[0]!.replace('TOMAS', 'Tomas'), typed[1]]);
  });

  it('leaves alone what reads like that already, and counts only what changes', () => {
    let state = start('Nadia sits.', 'nadia, NADIA');
    const bold = schema.marks.bold!.create();
    state = does(state, state.tr.addMark(2, 4, bold));
    state = does(state, setSearch(state.tr, 'nadia'));
    const all = replaceAll(state, 'Nadia')!;
    expect([all.steps.length, lines(does(state, all))]).toEqual([1, ['Nadia sits.', 'Nadia, NADIA']]);
    // Not even what is bold in it.
    expect(all.doc.child(0)).toBe(state.doc.child(0));
    expect(replaceAll(state, 'NADIA')!.steps.length).toBe(2);
    // One after the other it goes on all the same.
    const changed: number[] = [];
    for (let i = 0; i < 4; i++) {
      const tr = replaceCurrent(state, 'Nadia')!;
      changed.push(tr.steps.length);
      state = does(state, tr);
    }
    expect([changed, found(state).current]).toEqual([[0, 1, 0, 0], 1]);
  });

  it('leaves capitals in capitals, unless capitals matter', () => {
    let state = start('TOMAS, 60s, waits for Tomas.');
    state = does(state, setSearch(state.tr, 'tomas'));
    expect(lines(does(state, replaceAll(state, 'Thomas')))).toEqual(['THOMAS, 60s, waits for Thomas.']);
    expect(lines(does(state, replaceCurrent(state, 'Thomas')))).toEqual(['THOMAS, 60s, waits for Tomas.']);
    state = does(state, setSearch(state.tr, 'TOMAS', { matchCase: true, wholeWords: false }));
    expect(lines(does(state, replaceAll(state, 'Thomas')))).toEqual(['Thomas, 60s, waits for Tomas.']);
  });

  it('leaves one capital letter alone', () => {
    let state = start('A door, a door');
    state = does(state, setSearch(state.tr, 'a '));
    expect(lines(does(state, replaceAll(state, 'the ')))).toEqual(['the door, the door']);
  });

  it('is aimed at the match again that Undo has brought back', () => {
    let state = start('Ann', 'Ann', 'Ann');
    state = does(state, setSearch(state.tr, 'ann'));
    state = does(state, stepSearch(state, 1));
    const { selection } = state;
    state = does(state, replaceCurrent(state, 'Ben'));
    state = does(state, chooseCurrent(state));
    expect([found(state).current, state.selection.from]).toEqual([1, 11]);
    state = does(state, state.tr.insertText('Ann', 6, 9).setMeta(FROM_SCRIPT, true));
    expect(found(state).current).toBe(2);
    state = does(caret(state, selection.from, selection.to), aimSearch(caret(state, selection.from, selection.to)));
    expect(found(state).current).toBe(1);
  });

  it('is about the match that the caret has been put into', () => {
    let state = start('Ann', 'Ann', 'Ann');
    state = does(state, setSearch(state.tr, 'ann'));
    const aimed = [6, 7, 9].map((pos) => found(does(caret(state, pos), aimSearch(caret(state, pos)))).current);
    expect(aimed).toEqual([1, 1, 2]);
  });

  it('replaces one after the other', () => {
    let state = start('Ann and Ann', 'Ann');
    state = does(state, setSearch(state.tr, 'ann'));
    state = does(state, replaceCurrent(state, 'Ben'));
    expect([lines(state), found(state).current]).toEqual([['Ben and Ann', 'Ann'], 0]);
    state = does(state, replaceCurrent(state, 'Ben'));
    state = does(state, replaceCurrent(state, 'Ben'));
    expect(lines(state)).toEqual(['Ben and Ben', 'Ben']);
    expect(replaceCurrent(state, 'Ben')).toBeNull();
  });

  it('does not replace again what it has put in', () => {
    let state = start('Ann and Ann');
    state = does(state, setSearch(state.tr, 'ann'));
    state = does(state, replaceCurrent(state, 'Joann'));
    expect(current(state)).toBe('and [Ann]');
    state = does(state, replaceCurrent(state, 'Joann'));
    expect(lines(state)).toEqual(['Joann and Joann']);
  });

  it('replaces all of them, also with nothing', () => {
    let state = start('Ann and Ann', 'Ann');
    state = does(state, setSearch(state.tr, 'ann'));
    expect(lines(does(state, replaceAll(state, 'Joann')))).toEqual(['Joann and Joann', 'Joann']);
    expect(lines(does(state, replaceAll(state, '')))).toEqual([' and ', '']);
  });
});
