// Find and replace, on ProseMirror state without a DOM.
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { baseExtensions } from './elements';
import { replaceAll, replaceCurrent, searchKey, searchPlugin, setSearch, stepSearch } from './search';

const schema = getSchema(baseExtensions);
const start = (...lines: string[]) =>
  EditorState.create({
    doc: schema.nodes.doc!.create(null, lines.map((text, i) => schema.nodes.line!.create({ element: 'action', id: `l${i}` }, text ? schema.text(text) : null))),
    plugins: [searchPlugin()],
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

describe('replace', () => {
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
