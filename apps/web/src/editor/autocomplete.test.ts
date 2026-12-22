// What is offered while somebody types a name, a place or a time of day; on ProseMirror state without a DOM.
import { describe, expect, it, vi } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { autocompleteKey, autocompletePlugin } from './autocomplete';
import { baseExtensions } from './elements';

const schema = getSchema(baseExtensions);
const SCRIPT: [ElementType, string][] = [
  ['sceneHeading', 'int. kitchen - night'],
  ['character', 'Marta'],
  ['dialogue', 'No.'],
  ['sceneHeading', 'ext. kiosk - day'],
  ['character', 'Marcus'],
  ['dialogue', 'Yes.'],
];

/** The script above with one more line, in which somebody is typing. */
function typing(element: ElementType, text: string) {
  const step = vi.fn();
  const plugin = autocompletePlugin(FEATURE_PROFILE, step);
  const doc = schema.nodes.doc!.create(null, [...SCRIPT, [element, ''] as const].map(([kind, words], i) => schema.nodes.line!.create({ element: kind, id: `l${i}` }, words ? schema.text(words) : null)));
  const view = {
    state: EditorState.create({ doc, plugins: [plugin], selection: TextSelection.atEnd(doc) }),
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
    key: (key: string) => Boolean(plugin.props.handleKeyDown!.call(plugin, view as unknown as EditorView, { key } as KeyboardEvent)),
    offered: () => autocompleteKey.getState(view.state)!.items.map(({ label }) => label),
    picked: () => autocompleteKey.getState(view.state)!.index,
    lines: () => view.state.doc.children.slice(SCRIPT.length).map((line) => [line.attrs.element as string, line.textContent]),
  };
}

describe('what is offered', () => {
  it.each<[ElementType, string, string[]]>([
    ['character', 'mar', ['MARTA', 'MARCUS']],
    ['character', 'Marc', ['MARCUS']],
    ['character', 'marcus', []],
    ['character', '', []],
    ['character', 'Marta (v', ['(V.O.)']],
    ['sceneHeading', 'i', ['INT. ', 'INT./EXT. ', 'I/E ']],
    ['sceneHeading', 'int. ki', ['KITCHEN', 'KIOSK']],
    ['sceneHeading', 'int. kitchen - n', ['NIGHT']],
    ['action', 'mar', []],
  ])('in a line of the kind %s after "%s"', (element, text, labels) => {
    expect(typing(element, text).offered().sort()).toEqual([...labels].sort());
  });

  it('is hidden by Escape until something else is typed', () => {
    const t = typing('character', 'mar');
    expect(t.key('Escape')).toBe(true);
    expect(t.offered()).toEqual([]);
    expect(t.key('Enter')).toBe(false);
    t.type('c');
    expect(t.offered()).toEqual(['MARCUS']);
  });
});

describe('picking', () => {
  it('stays on what was picked when a colleague writes in another line', () => {
    const t = typing('character', 'mar');
    const second = t.offered()[1];
    t.key('ArrowDown');
    expect(t.picked()).toBe(1);
    t.view.dispatch(t.view.state.tr.insertText('x', 1));
    expect([t.offered()[t.picked()], t.picked()]).toEqual([second, 1]);
    t.key('ArrowDown');
    expect(t.picked()).toBe(0);
  });

  it('puts in what was picked, as steps of their own for Undo', () => {
    const t = typing('character', 'marc');
    expect(t.key('Enter')).toBe(true);
    expect(t.lines()).toEqual([['character', 'MARCUS'], ['dialogue', '']]);
    expect(t.step).toHaveBeenCalledTimes(2);
  });

  it('replaces only what belongs to the place or the time of day', () => {
    const t = typing('sceneHeading', 'int. kio');
    t.key('Tab');
    expect(t.lines()[0]).toEqual(['sceneHeading', 'int. KIOSK']);
    const time = typing('sceneHeading', 'int. straße - ni');
    time.key('Enter');
    expect(time.lines()).toEqual([['sceneHeading', 'int. straße - NIGHT'], ['action', '']]);
  });
});
