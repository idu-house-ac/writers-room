// What is offered while somebody types a name, a place or a time of day; on ProseMirror state without a DOM.
import { describe, expect, it, vi } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, Plugin, TextSelection, type PluginKey, type Transaction } from '@tiptap/pm/state';
import type { DecorationSet, EditorView } from '@tiptap/pm/view';
import { FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { presenceKey } from './presence';
import { autocompleteKey, autocompletePlugin } from './autocomplete';
import { baseExtensions } from './elements';
import { FROM_SCRIPT } from './sync/ids';

const schema = getSchema(baseExtensions);
const SCRIPT: [ElementType, string][] = [
  ['sceneHeading', 'int. kitchen - night'],
  ['character', 'Marta'],
  ['dialogue', 'No.'],
  ['sceneHeading', 'ext. kiosk - day'],
  ['character', 'Marcus'],
  ['dialogue', 'Yes.'],
  ['character', 'Marc'],
  ['sceneHeading', 'int. kitchen - later that night'],
];

/** The script above with one more line, in which somebody is typing. */
function typing(element: ElementType, text: string, below: [ElementType, string][] = []) {
  const step = vi.fn();
  const plugin = autocompletePlugin(FEATURE_PROFILE, { pause: step, last: undefined, undo: () => undefined });
  const doc = schema.nodes.doc!.create(null, [...SCRIPT, [element, ''] as const, ...below].map(([kind, words], i) => schema.nodes.line!.create({ element: kind, id: `l${i}` }, words ? schema.text(words) : null)));
  const view = {
    state: EditorState.create({ doc, plugins: [plugin], selection: TextSelection.create(doc, doc.content.size - 1 - below.reduce((sum, [, words]) => sum + words.length + 2, 0)) }),
    dispatch: (tr: Transaction): void => {
      view.state = view.state.apply(tr);
    },
  };
  const type = (more: string) => view.dispatch(view.state.tr.insertText(more));
  type(text);
  return {
    view,
    step,
    type,
    key: (key: string, more = {}) => Boolean(plugin.props.handleKeyDown!.call(plugin, view as unknown as EditorView, { key, stopPropagation: () => undefined, ...more } as KeyboardEvent)),
    offered: () => autocompleteKey.getState(view.state)!.items.map(({ label }) => label),
    /** What Enter would put in. */
    picked: () => {
      const { items, index } = autocompleteKey.getState(view.state)!;
      return items[index]?.label ?? null;
    },
    ghost: () => {
      const found = (plugin.props.decorations!.call(plugin, view.state) as DecorationSet | null)?.find() ?? [];
      return found.map((each) => (each as unknown as { type: { attrs: Record<string, string> } }).type.attrs['data-rest'])[0] ?? null;
    },
    lines: () => view.state.doc.children.slice(SCRIPT.length).map((line) => [line.attrs.element as string, line.textContent]),
  };
}

describe('what is offered', () => {
  it.each<[ElementType, string, string[], string | null]>([
    // What is known and what is only the beginning of it.
    ['character', 'mar', ['MARC', 'MARCUS', 'MARTA', 'MAR'], 'MARC'],
    ['character', 'mart', ['MARTA', 'MART'], 'MARTA'],
    // A name that is known stays what it is.
    ['character', 'marc', ['MARC', 'MARCUS'], 'MARC'],
    ['character', 'marcus', [], null],
    // Also when somebody has typed a space behind it already.
    ['character', 'marc ', ['MARC', 'MARCUS'], 'MARC'],
    ['sceneHeading', 'int. kitchen - same ', ['SAME', 'SAME TIME'], 'SAME'],
    ['sceneHeading', 'int. kitchen - same t', ['SAME TIME', 'SAME T'], 'SAME TIME'],
    ['character', 'Zoe', [], null],
    ['character', '', [], null],
    ['character', 'Marta (v', ['(V.O.)'], '(V.O.)'],
    ['character', 'Marta (V.O.)', [], null],
    ['sceneHeading', 'i', ['INT. ', 'INT./EXT. ', 'I/E '], 'INT. '],
    ['sceneHeading', 'int. ki', ['KITCHEN', 'KIOSK', 'KI'], 'KITCHEN'],
    // Nothing is picked before something is typed.
    ['sceneHeading', 'int. ', ['KITCHEN', 'KIOSK'], null],
    ['sceneHeading', 'int. kitchen', [], null],
    ['sceneHeading', 'int. kitchen - n', ['NIGHT', 'N'], 'NIGHT'],
    ['sceneHeading', 'int. kitchen - same', ['SAME', 'SAME TIME'], 'SAME'],
    ['sceneHeading', 'int. kitchen - lat', ['LATER THAT NIGHT', 'LATER', 'LAT'], 'LATER THAT NIGHT'],
    ['action', 'mar', [], null],
  ])('in a line of the kind %s after "%s"', (element, text, labels, picked) => {
    const t = typing(element, text);
    expect(t.offered()).toEqual(labels);
    expect(t.picked()).toBe(picked);
  });

  it('all times of day after a dash, with none picked', () => {
    const t = typing('sceneHeading', 'int. kitchen - ');
    expect(t.offered().slice(0, 4)).toEqual(['NIGHT', 'DAY', 'LATER THAT NIGHT', 'CONTINUOUS']);
    expect(t.picked()).toBeNull();
    expect(t.key('Enter')).toBe(false);
    expect(t.key('Tab')).toBe(false);
  });

  it('is hidden by Escape until something else is typed', () => {
    const t = typing('character', 'mar');
    expect(t.key('Escape')).toBe(true);
    expect(t.offered()).toEqual([]);
    expect(t.key('Enter')).toBe(false);
    expect(t.key('Escape')).toBe(false);
    t.type('c');
    expect(t.offered()).toEqual(['MARC', 'MARCUS']);
  });

  it('only while somebody types here: not for a click, not for a colleague, not for Undo', () => {
    const t = typing('character', 'mar');
    const at = (pos: number) => t.view.state.tr.setSelection(TextSelection.create(t.view.state.doc, pos));
    const end = t.view.state.selection.from;
    t.view.dispatch(at(end - 1));
    expect(t.offered()).toEqual([]);
    t.view.dispatch(at(end));
    expect(t.offered()).toEqual([]);
    t.view.dispatch(t.view.state.tr.insertText('c').setMeta(FROM_SCRIPT, true));
    expect(t.offered()).toEqual([]);
  });

  it('not after letters are only taken out, so a corrected name stays what it is', () => {
    const t = typing('character', 'marta');
    const { from } = t.view.state.selection;
    t.view.dispatch(t.view.state.tr.delete(from - 1, from));
    expect(t.offered()).toEqual([]);
    t.type('a');
    t.view.dispatch(t.view.state.tr.insertText('mart', from - 5, from));
    expect(t.offered()).toEqual(['MARTA', 'MART']);
  });

  it('Escape only means "leave it like that" once, also when nothing was offered', () => {
    const t = typing('character', 'Zoe');
    expect(t.offered()).toEqual([]);
    expect(t.key('Escape')).toBe(true);
    expect(t.key('Escape')).toBe(false);
    expect(typing('action', 'Zoe').key('Escape')).toBe(false);
  });

  it('never a name that a colleague has only half written', () => {
    const line = (id: string, text: string) => schema.nodes.line!.create({ element: 'character', id }, text ? schema.text(text) : null);
    const doc = schema.nodes.doc!.create(null, [line('a', 'TOMAS'), line('b', 'TOMA'), line('me', '')]);
    const plugin = autocompletePlugin(FEATURE_PROFILE, { pause: () => undefined, last: undefined, undo: () => undefined });
    const offered = (people: { pos: number }[]) => {
      const presence = new Plugin<unknown>({ key: presenceKey as PluginKey<unknown>, state: { init: () => ({ people }), apply: (_tr, value) => value } });
      const state = EditorState.create({ doc, plugins: [plugin, presence], selection: TextSelection.atEnd(doc) });
      return autocompleteKey.getState(state.apply(state.tr.insertText('to')))!.items.map(({ label }) => label);
    };
    expect(offered([])).toEqual(['TOMA', 'TOMAS', 'TO']);
    expect(offered([{ pos: 7 + 5 }])).toEqual(['TOMAS', 'TO']);
  });

  it('shows the rest of what is picked behind the caret', () => {
    const rest = (t: ReturnType<typeof typing>) => t.ghost();
    const t = typing('character', 'mart');
    expect(rest(t)).toBe('A');
    t.key('ArrowDown');
    expect(rest(t)).toBeNull();
    expect(rest(typing('sceneHeading', 'int. ki'))).toBe('TCHEN');
    expect(rest(typing('sceneHeading', 'int. '))).toBeNull();
  });
});

describe('picking', () => {
  it('stays on what was picked when a colleague writes in another line', () => {
    const t = typing('character', 'mar');
    const all = t.offered();
    t.key('ArrowDown');
    expect(t.picked()).toBe(all[1]);
    // This would put another name first.
    t.view.dispatch(t.view.state.tr.insertText('x', 1).setMeta(FROM_SCRIPT, true));
    expect([t.offered(), t.picked()]).toEqual([all, all[1]]);
    t.key('ArrowUp');
    t.key('ArrowUp');
    expect(t.picked()).toBe('MAR');
    t.key('ArrowDown');
    expect(t.picked()).toBe(all[0]);
  });

  it('puts in what was picked, as steps of their own for Undo', () => {
    const t = typing('character', 'mart');
    expect(t.key('Enter')).toBe(true);
    expect(t.lines()).toEqual([['character', 'MARTA'], ['dialogue', '']]);
    expect(t.step).toHaveBeenCalledTimes(3);
  });

  it('leaves what was typed when it is a name, or when that is what was picked', () => {
    const t = typing('character', 'Marc');
    expect(t.key('Enter')).toBe(false);
    expect(t.lines()).toEqual([['character', 'Marc']]);
    const other = typing('character', 'Mart');
    other.key('ArrowUp');
    expect(other.key('Tab')).toBe(false);
    expect(other.lines()).toEqual([['character', 'Mart']]);
    expect(other.offered()).toEqual([]);
  });

  it('goes on in a scene heading until the time of day is there', () => {
    const t = typing('sceneHeading', 'i');
    t.key('Enter');
    expect(t.lines()).toEqual([['sceneHeading', 'INT. ']]);
    expect([t.offered(), t.picked()]).toEqual([['KITCHEN', 'KIOSK'], null]);
    t.type('kio');
    t.key('Tab');
    expect(t.lines()).toEqual([['sceneHeading', 'INT. KIOSK - ']]);
    expect(t.picked()).toBeNull();
    t.type('ni');
    t.key('Enter');
    expect(t.lines()).toEqual([['sceneHeading', 'INT. KIOSK - NIGHT'], ['action', '']]);
  });

  it('replaces only what belongs to the time of day', () => {
    const time = typing('sceneHeading', 'int. straße - ni');
    time.key('Enter');
    expect(time.lines()).toEqual([['sceneHeading', 'int. straße - NIGHT'], ['action', '']]);
  });

  it('goes on in the line that follows already when an older one is corrected', () => {
    const t = typing('character', 'x', [['dialogue', 'Hello.']]);
    t.view.dispatch(t.view.state.tr.insertText('mart', t.view.state.selection.from - 1, t.view.state.selection.from));
    expect(t.key('Enter')).toBe(true);
    expect(t.lines()).toEqual([['character', 'MARTA'], ['dialogue', 'Hello.']]);
    expect([t.view.state.selection.$from.parent.textContent, t.view.state.selection.$from.parentOffset]).toEqual(['Hello.', 0]);
  });

  it('leaves keys with Shift, Ctrl and the like alone', () => {
    const t = typing('character', 'mart');
    for (const more of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) expect(t.key('Tab', more)).toBe(false);
    expect(t.lines()).toEqual([['character', 'mart']]);
  });
});
