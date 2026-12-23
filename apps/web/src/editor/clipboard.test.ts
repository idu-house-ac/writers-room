// @vitest-environment jsdom
// Copying and pasting through the real clipboard formats: HTML for scripts, plain text for the rest.
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { EditorView } from '@tiptap/pm/view';
import { FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { clipboardPlugin } from './clipboard';
import { baseExtensions } from './elements';

const schema = getSchema(baseExtensions);

function open(lines: [ElementType, string, string?][]): EditorView {
  const doc = schema.nodes.doc!.create(
    null,
    lines.map(([element, text, id], i) => schema.nodes.line!.create({ element, id: id ?? `l${i}` }, text ? schema.text(text) : null)),
  );
  return new EditorView(document.createElement('div'), { state: EditorState.create({ doc, plugins: [clipboardPlugin(FEATURE_PROFILE, () => undefined)] }) });
}

function select(view: EditorView, row: number, offset: number, toRow = row, toOffset = offset): void {
  const at = (r: number, o: number) => {
    let pos = 1 + o;
    for (let i = 0; i < r; i++) pos += view.state.doc.child(i).nodeSize;
    return pos;
  };
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at(row, offset), at(toRow, toOffset))));
}

const lines = (view: EditorView) => {
  const out: [string, string][] = [];
  view.state.doc.forEach((node) => out.push([node.attrs.element as string, node.textContent]));
  return out;
};

const copy = (view: EditorView) => {
  const { dom, text } = view.serializeForClipboard(view.state.selection.content());
  return { html: dom.innerHTML, text };
};

const paste = (view: EditorView, html: string) => view.pasteHTML(html, { clipboardData: { getData: () => html } } as unknown as ClipboardEvent);

const script: [ElementType, string][] = [
  ['sceneHeading', 'int. kitchen - day'],
  ['action', 'Anna waits.'],
  ['character', 'Anna'],
  ['dialogue', 'Hello?'],
];

describe('copied text', () => {
  it('is the text as the page shows it, with its blank lines', () => {
    const view = open(script);
    select(view, 0, 0, 3, 6);
    const { text, html } = copy(view);
    expect(text).toBe('INT. KITCHEN - DAY\n\nAnna waits.\n\nANNA\nHello?');
    const page = document.createElement('div');
    page.innerHTML = html;
    expect([...page.children].map((p) => p.textContent)).toEqual(['INT. KITCHEN - DAY', 'Anna waits.', 'ANNA', 'Hello?']);
  });
  it('comes back as it was typed, with bold and italics', () => {
    const view = open([['character', 'Strauß'], ['action', '']]);
    select(view, 0, 0, 0, 3);
    view.dispatch(view.state.tr.addMark(1, 4, schema.marks.bold!.create()));
    select(view, 0, 0, 0, 6);
    const { html, text } = copy(view);
    expect(text).toBe('STRAUSS');
    const before = view.state.doc.firstChild!.content;
    select(view, 1, 0);
    paste(view, html);
    expect(lines(view)).toEqual([['character', 'Strauß'], ['character', 'Strauß']]);
    expect(view.state.doc.child(1).content.eq(before)).toBe(true);
  });
});

describe('pasted text', () => {
  it('keeps the element of every line that arrives as a whole', () => {
    const view = open([...script, ['action', '']]);
    select(view, 0, 0, 3, 6);
    const { html } = copy(view);
    select(view, 4, 0);
    paste(view, html);
    expect(lines(view)).toEqual([...script, ...script]);
    expect(view.state.selection.$from.parentOffset).toBe(6);
  });
  it('goes in front of the line at the caret when the copy ends with a line break', () => {
    const view = open([...script, ['transition', 'cut to:']]);
    select(view, 0, 0, 2, 0);
    const { html } = copy(view);
    select(view, 4, 0);
    paste(view, html);
    expect(lines(view)).toEqual([...script, script[0], script[1], ['transition', 'cut to:']]);
    expect(view.state.doc.child(6).attrs.id).toBe('l4');
    expect([view.state.selection.$from.index(0), view.state.selection.$from.parentOffset]).toEqual([6, 0]);
  });
  it('begins in the line at the caret, whose rest goes on behind the last pasted line', () => {
    const view = open([...script, ['action', 'She nods. He leaves.']]);
    select(view, 2, 0, 3, 6);
    const { html } = copy(view);
    select(view, 4, 9);
    paste(view, html);
    expect(lines(view).slice(4)).toEqual([['action', 'She nods.ANNA'], ['dialogue', 'Hello? He leaves.']]);
  });
  it('leaves the rest of the line what it is when it was copied up to the beginning of the next line', () => {
    const view = open([...script, ['action', 'She nods. He leaves.']]);
    select(view, 1, 0, 2, 0);
    const { html } = copy(view);
    select(view, 4, 9);
    paste(view, html);
    expect(lines(view).slice(4)).toEqual([['action', 'She nods.Anna waits.'], ['action', ' He leaves.']]);
  });
  it('is in capitals where it was shown in capitals', () => {
    const view = open([...script, ['action', 'Enter .'], ['action', '']]);
    select(view, 2, 0, 2, 4);
    const { html } = copy(view);
    select(view, 4, 6);
    paste(view, html);
    expect(lines(view)[4]).toEqual(['action', 'Enter ANNA.']);
  });
  it('makes an empty line a heading only when the whole heading was copied', () => {
    const view = open([...script, ['action', '']]);
    select(view, 0, 5, 0, 12);
    const word = copy(view).html;
    select(view, 4, 0);
    paste(view, word);
    expect(lines(view)[4]).toEqual(['action', 'KITCHEN']);
  });
  it('from another program takes the element of the line it arrives in', () => {
    const view = open([['action', 'x'], ['character', '']]);
    select(view, 1, 0);
    paste(view, '<p>Bob</p>');
    expect(lines(view)).toEqual([['action', 'x'], ['character', 'Bob']]);
    select(view, 0, 0);
    paste(view, '<p>one</p><p>two</p><p></p>');
    expect(lines(view)).toEqual([['action', 'one'], ['action', 'two'], ['action', 'x'], ['character', 'Bob']]);
  });
  it('from a doctored page cannot bring in anything but script text', () => {
    const view = open([['action', '']]);
    for (const typed of ['{', '[{"type":"image"}]', '[{"type":"text","text":"a","marks":[{"type":"link"}]}]', '[{"type":"line"}]', '"x"']) {
      select(view, 0, 0, 0, view.state.doc.firstChild!.content.size);
      paste(view, `<p data-element="character" data-id="q" data-typed='${typed}'>SAFE</p>`);
      expect(view.state.doc.textContent).toBe('SAFE');
      view.state.doc.check();
    }
  });
});

describe('text that is cut and put back at once', () => {
  it('leaves everything as it was, wherever it begins and ends', () => {
    const start: [ElementType, string][] = [...script, ['transition', ''], ['sceneHeading', 'ext. bar - day'], ['action', ''], ['shot', 'the bell']];
    const stops = start.flatMap(([, text], row) => [...new Set([0, Math.floor(text.length / 2), text.length])].map((offset) => [row, offset] as const));
    const wrong: string[] = [];
    for (const [i, from] of stops.entries()) {
      for (const to of stops.slice(i + 1)) {
        const view = open(start);
        select(view, ...from, ...to);
        const { html } = copy(view);
        view.dispatch(view.state.tr.deleteSelection().setMeta('uiEvent', 'cut'));
        paste(view, html);
        if (JSON.stringify(lines(view)) !== JSON.stringify(start)) wrong.push(`${from} to ${to}: ${JSON.stringify(lines(view))}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
