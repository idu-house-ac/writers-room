// @vitest-environment jsdom
// Copying and pasting through the real clipboard formats: HTML for scripts, plain text for the rest.
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { EditorView } from '@tiptap/pm/view';
import { FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { clipboardPlugin, type Pasted } from './clipboard';
import { baseExtensions } from './elements';

const schema = getSchema(baseExtensions);

function open(lines: [ElementType, string, string?][], onPasted?: (pasted: Pasted) => void): EditorView {
  const doc = schema.nodes.doc!.create(
    null,
    lines.map(([element, text, id], i) => schema.nodes.line!.create({ element, id: id ?? `l${i}` }, text ? schema.text(text) : null)),
  );
  return new EditorView(document.createElement('div'), { state: EditorState.create({ doc, plugins: [clipboardPlugin(FEATURE_PROFILE, () => undefined, onPasted)] }) });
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

const paste = (view: EditorView, html: string) => view.pasteHTML(html, { clipboardData: { getData: (type: string) => (type === 'text/html' ? html : '') } } as unknown as ClipboardEvent);

/** What another program has put on the clipboard, and the keys for it. */
function pasteFrom(view: EditorView, data: { text?: string; html?: string }, shiftKey = false): void {
  const key = (type: string) => new KeyboardEvent(type, { key: 'v', keyCode: 86, ctrlKey: true, shiftKey, bubbles: true, cancelable: true });
  view.dom.dispatchEvent(key('keydown'));
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { types: [], files: [], getData: (type: string) => (type === 'text/html' ? data.html : /^text/i.test(type) ? data.text : '') ?? '' } });
  view.dom.dispatchEvent(event);
  view.dom.dispatchEvent(key('keyup'));
}
/** The lines with *bold*, _italics_ and =underlines=. */
const look = (view: EditorView) => {
  const signs: Record<string, string> = { bold: '*', italic: '_', underline: '=' };
  return view.state.doc.content.content.map((line) => {
    const words = line.content.content.map((node) => node.marks.reduce((text, { type }) => `${signs[type.name]}${text}${signs[type.name]}`, node.text ?? ''));
    return `${line.attrs.element}: ${words.join('')}`;
  });
};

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

describe('text from another program', () => {
  const TEXT = 'INT. SHED - DAY\n\nMartha never sits.\n\nMARTHA\nNot tonight.\n';
  const page = (data: { text?: string; html?: string }, shiftKey = false) => {
    const told: Pasted[] = [];
    const view = open([['action', '']], (pasted) => told.push(pasted));
    pasteFrom(view, data, shiftKey);
    return { view, told, look: look(view) };
  };
  const RECOGNISED = ['sceneHeading: INT. SHED - DAY', 'action: Martha *never* sits.', 'character: _MARTHA_', 'dialogue: Not =tonight=.'];

  it('gets its elements when it is a script', () => {
    const { look, told } = page({ text: TEXT });
    expect(look).toEqual(RECOGNISED.map((line) => line.replace(/[*_=]/g, '')));
    expect(told).toMatchObject([{ isScript: true }]);
  });
  it('keeps bold, italics and underlines of a word processor', () => {
    const html = `<html><body><!--StartFragment--><p class=MsoNormal>INT.&nbsp;SHED - DAY<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p>
      <p class=MsoNormal>Martha <b>never</b> sits.</p><p class=MsoNormal style='margin-left:2.2in'><span style='font-style:italic'>MARTHA</span></p><p>Not <u>tonight</u>.</p><!--EndFragment--></body></html>`;
    expect(page({ html, text: TEXT.replaceAll('\n', '\r\n') }).look).toEqual(RECOGNISED);
  });
  it('is not bold only because its copy says that it is one piece', () => {
    const html = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:400">INT. SHED - DAY</span></p><br><p dir="ltr"><span style="font-weight:400">Martha </span><span style="font-weight:700">never</span><span> sits.</span></p><p><span style="font-style:italic">MARTHA</span></p><p>Not <span style="text-decoration:underline">tonight</span>.</p></b>`;
    expect(page({ html, text: TEXT }).look).toEqual(RECOGNISED);
  });
  it('has its lines where one paragraph of a web page has line breaks', () => {
    const html = '<p>INT. SHED - DAY<br>Martha <b>never</b> sits.</p><p><i>MARTHA</i><br class="x" />Not <u>tonight</u>.</p>';
    expect(page({ html, text: TEXT }).look).toEqual(RECOGNISED);
    // Some programs give no plain text along with it.
    expect(page({ html }).look).toEqual(RECOGNISED);
  });
  describe('that is only shown in capitals', () => {
    const wanted = RECOGNISED.map((line) => line.replace(/[*_=]/g, ''));
    const small = TEXT.replace('INT. SHED - DAY', 'Int. shed - day').replace('MARTHA', 'Martha');
    const up = 'style="font-weight:400; text-transform: uppercase"';
    it.each([
      ['by the lines themselves', `<p ${up}>Int. shed - day</p><p>Martha never sits.</p><p><span ${up}>Mar<i style="font-style:normal">tha</i></span></p><p>Not tonight.</p>`],
      ['by the block around them, but for one line', `<div ${up}><p>Int. shed - day</p><p style="text-transform:none">Martha never sits.</p><p>Martha</p><p style="Text-Transform:none">Not tonight.</p></div>`],
      ['by a style with a name', `<html><head><style><!-- /* Definitions } */ @font-face {font-family:Courier;} p.Scene, p.Name:odd(, p.x {text-transform:uppercase;} p.Name {margin:0; text-transform:uppercase;} p.Scene {color:red; text-transform:uppercase} --></style></head><body><p class=Scene>Int. shed - day</p><p class=MsoNormal>Martha never sits.</p><p class=Name>Martha</p><p class=MsoNormal>Not tonight.</p></body></html>`],
    ])('is in capitals: %s', (_, html) => {
      // Word gives the letters as they were typed, a browser gives them as they were shown, and some programs give nothing.
      for (const text of [small, TEXT, undefined]) expect(page({ html, text }).look, text).toEqual(wanted);
    });
    it('but not small capitals, and not what Ctrl+Shift+V brings', () => {
      expect(page({ html: '<p style="font-variant:small-caps">Martha</p><p>waits</p>', text: 'Martha\nwaits' }).look).toEqual(['action: Martha', 'action: waits']);
      expect(page({ html: `<p ${up}>Martha</p><p>waits</p>`, text: 'Martha\nwaits' }, true).look).toEqual(['action: Martha', 'action: waits']);
    });
  });
  it('has a line for each paragraph of a word processor, however short they are', () => {
    const rows = ['INT. DINER - NIGHT', 'Through the window, we see Sarah and James still at the table.', 'A black SUV idles at the curb. The driver watches them.', 'SARAH', 'Do you see that?', 'JAMES', 'See what?'];
    const { look } = page({ html: rows.map((row) => `<p class=MsoNormal>${row}<o:p></o:p></p>`).join('\r\n'), text: rows.join('\r\n') });
    expect(look.map((line) => line.replace(/^\w+: /, ''))).toEqual(rows);
    // Without the paragraphs these can be the lines of a printed page.
    expect(page({ text: rows.join('\n') }).look[1]).toBe(`action: ${rows[1]} ${rows[2]}`);
  });
  it('keeps the words of a table apart', () => {
    const html = '<table><tr><td>milk</td><td>two</td></tr><tr><th>bread</th><td><b>one</b></td></tr></table>';
    expect(page({ html, text: 'milk\ttwo\nbread\tone' }).look).toEqual(['action: milk two', 'action: bread *one*']);
    expect(page({ html }).look).toEqual(['action: milk two', 'action: bread *one*']);
  });
  it('has one line for each entry of a list, without the signs in front', () => {
    expect(page({ html: '<ul><li>milk</li><li>bread<ul><li>white</li></ul></li></ul>', text: 'milk\nbread\nwhite' }).look).toEqual(['action: milk', 'action: bread', 'action: white']);
  });
  it('is cleaned in a single line, too', () => {
    expect(page({ text: 'She\u00a0waits\there\u200b.' }).look).toEqual(['action: She waits here.']);
    expect(page({ html: 'light<b>&shy;house</b>&nbsp;keeper', text: 'light\u00adhouse\u00a0keeper' }).look).toEqual(['action: light*house* keeper']);
  });
  it('is only its lines with Ctrl+Shift+V', () => {
    const { look, told } = page({ text: TEXT, html: '<p>INT. SHED - DAY</p><p>Martha <b>never</b> sits.</p><p>MARTHA</p><p>Not tonight.</p>' }, true);
    expect(look).toEqual(['action: INT. SHED - DAY', 'action: Martha never sits.', 'action: MARTHA', 'action: Not tonight.', 'action: ']);
    expect(told).toEqual([]);
  });
  it('is recognised again the next time', () => {
    const view = open([['action', '']]);
    pasteFrom(view, { text: TEXT }, true);
    view.dispatch(view.state.tr.delete(0, view.state.doc.content.size));
    pasteFrom(view, { text: TEXT });
    expect(look(view)[2]).toBe('character: MARTHA');
  });
  it('knows who speaks in this script', () => {
    const view = open([['character', 'Tomas (V.O.)'], ['dialogue', 'Yes.'], ['action', '']]);
    select(view, 2, 0);
    pasteFrom(view, { text: 'TOMAS\nNo.' });
    expect(look(view).slice(2)).toEqual(['character: TOMAS', 'dialogue: No.']);
  });
  it('is not taken for a piece of a script from here, whatever its ids are', () => {
    const { look } = page({ html: '<p data-id="7">INT. SHED - DAY</p><p data-id="8">Martha <b>never</b> sits.</p><p data-id="9"><i>MARTHA</i></p><p data-id="10">Not <u>tonight</u>.</p>', text: TEXT });
    expect(look).toEqual(RECOGNISED);
  });
});

it('a script from here is pasted as it is, also when it does not look like one', () => {
  const told: Pasted[] = [];
  const view = open([['action', 'INT. SHED\u00a0- DAY'], ['dialogue', 'NINA'], ['dialogue', 'NINA'], ['transition', 'Not tonight.'], ['action', '']], (pasted) => told.push(pasted));
  select(view, 0, 0, 3, 12);
  const { html, text } = copy(view);
  select(view, 4, 0);
  pasteFrom(view, { html, text });
  expect(lines(view).slice(4)).toEqual(lines(view).slice(0, 4));
  expect(told).toEqual([]);
});
