// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { TITLE_PAGE_LIMITS, type TitlePageField } from '@writers-room/shared';
import { ScriptDoc } from '@writers-room/shared/script';
import { TitleField, titleUndo, type Full } from './field';

/** Somebody with the window open: the field, the keys and the script behind it. */
class Desk {
  readonly script = new ScriptDoc(new Y.Doc());
  readonly el: HTMLTextAreaElement;
  readonly field: TitleField;
  full: Full | null = null;
  mayWrite = true;
  readonly asked: string[] = [];
  /** How often something was put into the field, instead of being typed there. */
  drawn = 0;

  constructor(name: TitlePageField = 'contact', begin = '') {
    if (begin) this.script.setTitlePage({ [name]: begin });
    const el = document.createElement('textarea');
    document.body.append(el);
    const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
    Object.defineProperty(el, 'value', { get: () => value.get!.call(el), set: (text) => (this.drawn++, value.set!.call(el, text)) });
    el.focus();
    this.el = el;
    this.field = new TitleField(name, el, this.script, { mayWrite: () => this.mayWrite, full: (full) => (this.full = full), history: (what) => this.asked.push(what) });
    this.drawn = 0;
  }

  /** What the browser does when something is put in where the caret or the selection is. */
  put(text: string, inputType = 'insertText'): void {
    this.el.setRangeText(text, this.el.selectionStart, this.el.selectionEnd, 'end');
    this.el.dispatchEvent(new InputEvent('input', { inputType }));
  }
  type(text: string): void {
    for (const letter of text) this.put(letter);
  }
  rub(): void {
    if (this.el.selectionStart === this.el.selectionEnd) this.el.selectionStart--;
    this.put('', 'deleteContentBackward');
  }
  /** The caret is "|". */
  get sees(): string {
    const { value, selectionStart: at } = this.el;
    return `${value.slice(0, at)}|${value.slice(at)}`;
  }
  at(place: number, to = place): this {
    this.el.setSelectionRange(place, to);
    return this;
  }
}

const meet = (a: Desk, b: Desk) => {
  const [mine, theirs] = [a, b].map(({ script }) => Y.encodeStateAsUpdate(script.doc)) as [Uint8Array, Uint8Array];
  // Both have the keyboard in their field, each in a browser of their own.
  b.el.focus();
  Y.applyUpdate(b.script.doc, mine);
  a.el.focus();
  Y.applyUpdate(a.script.doc, theirs);
};
/** Two people in the same field. */
function pair(begin = ''): [Desk, Desk] {
  const [ann, ben] = [new Desk('contact', begin), new Desk()];
  meet(ann, ben);
  return [ann, ben];
}
const begin = (desk: Desk) => desk.el.dispatchEvent(new CompositionEvent('compositionstart'));
const end = (desk: Desk) => desk.el.dispatchEvent(new CompositionEvent('compositionend'));
/** The browser shows what there is so far, and puts the next step in its place. */
const step = (desk: Desk, text: string, before = '') => {
  desk.el.setSelectionRange(desk.el.selectionStart - before.length, desk.el.selectionEnd);
  desk.put(text, 'insertCompositionText');
};

afterEach(() => document.body.replaceChildren());

describe('a field of the title page', () => {
  it('takes spaces and new lines as they are typed', () => {
    const ann = new Desk();
    ann.type('Long & Co\n2 Road ');
    expect([ann.sees, ann.script.titleField('contact'), ann.drawn]).toEqual(['Long & Co\n2 Road |', 'Long & Co\n2 Road ', 0]);
  });

  it('keeps the letters of two people who type in it at the same time, each in one piece, and each caret beside its letter', () => {
    const [ann, ben] = pair('Agency:\nTel. (day)');
    ann.at(7);
    ben.at(12);
    for (let i = 0; i < 9; i++) {
      ann.type(' Long & C'[i]!);
      ben.type(' 555 1234'[i]!);
      meet(ann, ben);
      expect(ben.sees).toBe(`Agency:${' Long & C'.slice(0, i + 1)}\nTel.${' 555 1234'.slice(0, i + 1)}| (day)`);
    }
    expect(ann.sees).toBe('Agency: Long & C|\nTel. 555 1234 (day)');
  });

  it('does not erase what a colleague writes next to a selection', () => {
    const [ann, ben] = pair('Dana Reed');
    ann.at(5, 9);
    ben.at(9);
    ben.type(' & Ben');
    meet(ann, ben);
    expect([ann.el.selectionStart, ann.el.selectionEnd]).toEqual([5, 9]);
    ann.type('Okoro');
    expect(ann.sees).toBe('Dana Okoro| & Ben');
  });

  it('cleans what comes in from other programs, with the caret behind it', () => {
    const ann = new Desk('contact', 'Tel. ()');
    ann.at(6).put('555\u0000\t12', 'insertFromPaste');
    expect(ann.sees).toBe('Tel. (555 12|)');
  });
});

describe('a word that is being composed', () => {
  it('is left alone while a colleague writes, and then goes in where it stands', () => {
    const [ann, ben] = pair('Dana ');
    ann.at(5);
    begin(ann);
    step(ann, 'に');
    ben.at(0).type('By ');
    meet(ann, ben);
    step(ann, 'にほ', 'に');
    expect([ann.sees, ann.drawn, ann.script.titleField('contact')]).toEqual(['Dana にほ|', 0, 'By Dana ']);
    step(ann, '日本', 'にほ');
    end(ann);
    expect([ann.sees, ann.script.titleField('contact')]).toEqual(['By Dana 日本|', 'By Dana 日本']);
    meet(ann, ben);
    expect(ben.sees).toBe('By |Dana 日本');
  });

  it('shows what the colleague wrote when nothing comes of it', () => {
    const [ann, ben] = pair('Dana ');
    begin(ann);
    step(ann, 'e');
    ben.at(0).type('By ');
    meet(ann, ben);
    step(ann, '', 'e');
    end(ann);
    expect(ann.sees).toBe('By Dana |');
  });

  it('is not lost when the window goes away under it', () => {
    const ann = new Desk('contact', 'Dana ');
    begin(ann);
    step(ann, 'José');
    ann.field.destroy();
    expect(ann.script.titleField('contact')).toBe('Dana José');
    ann.script.setTitlePage({ contact: 'x' });
    expect(ann.el.value).toBe('Dana José');
  });

  it('stays out of the script of somebody who may not write in it any more', () => {
    const ann = new Desk('contact', 'Dana ');
    begin(ann);
    step(ann, 'José');
    ann.mayWrite = false;
    end(ann);
    expect([ann.el.value, ann.script.titleField('contact')]).toEqual(['Dana ', 'Dana ']);
  });
});

describe('two people who do anything at all in one field', () => {
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))('read the same in the end, and nobody\'s letters are lost, moved or doubled (%i)', (seed) => {
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const [ann, ben] = pair('one two\nthree');
    // Everybody has letters of their own: whatever is typed can be told apart.
    const desks = [
      { desk: ann, letters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', typed: 0, open: '', last: '' },
      { desk: ben, letters: 'abcdefghijklmnopqrstuvwxyz'.replace(/[onetwhr]/g, ''), typed: 0, open: '', last: '' },
    ];
    for (let i = 0; i < 60; i++) {
      const each = desks[random(2)]!;
      const { desk, letters } = each;
      const letter = letters[each.typed % letters.length]!;
      const what = random(8);
      desk.el.focus();
      if (each.open) {
        // The browser puts the next step in the place of the one before.
        step(desk, what < 6 ? `${each.open}${letter}` : each.open, each.open);
        if (what < 6) ((each.open += letter), each.typed++);
        else end(desk);
        each.last = each.open.at(-1)!;
        if (what >= 6) each.open = '';
      } else if (what < 3) (desk.type(letter), each.typed++, (each.last = letter));
      else if (what === 3) (begin(desk), step(desk, letter), each.typed++, (each.open = each.last = letter));
      else if (what === 4) (desk.at(random(desk.el.value.length + 1)), (each.last = ''));
      else {
        const before = ann.script.titleField('contact').length;
        meet(ann, ben);
        expect(ann.script.titleField('contact').length).toBeGreaterThanOrEqual(before);
      }
      // The caret is behind the letter that was typed last, whatever has come in since.
      if (each.last) expect(desk.el.value[desk.el.selectionStart - 1]).toBe(each.last);
    }
    for (const { desk, open } of desks) if (open) end(desk);
    meet(ann, ben);
    expect(ann.el.value).toBe(ben.el.value);
    expect(ann.el.value).toBe(ann.script.titleField('contact'));
    expect(ann.el.value).toHaveLength('one two\nthree'.length + desks[0]!.typed + desks[1]!.typed);
    expect(ann.el.value.replace(/[^onetwhr \n]/g, '')).toBe('one two\nthree');
  });
});

describe('a field that is full', () => {
  it('says so and stays as it is, for letters and for lines', () => {
    const title = new Desk('title', 'x'.repeat(TITLE_PAGE_LIMITS.title.chars));
    title.at(3).type('y');
    expect([title.sees, title.full]).toEqual([`xxx|${'x'.repeat(197)}`, 'none']);
    title.rub();
    expect(title.full).toBeNull();
    title.type('y');
    expect([title.sees.slice(0, 5), title.full]).toEqual(['xxy|x', null]);

    // What is selected makes room for what takes its place.
    title.at(10, 13).put('abcde', 'insertFromPaste');
    expect([title.el.value.slice(9, 14), title.el.value.length, title.full]).toEqual(['xabcx', 200, 'some']);

    const lines = new Desk('title', 'one\ntwo\nthree');
    lines.type('\n');
    expect([lines.sees, lines.full]).toEqual(['one\ntwo\nthree|', 'none']);
    lines.type('s');
    expect([lines.sees, lines.full]).toEqual(['one\ntwo\nthrees|', null]);
  });

  it('takes as much of what is pasted as there is room for, and says that it is not all of it', () => {
    const ann = new Desk('title', 'A film');
    ann.at(0, 1).put('one\ntwo\nthree\nfour', 'insertFromPaste');
    expect([ann.sees, ann.full]).toEqual(['one\ntwo\nthree| film', 'some']);
    // An empty line at the end is nothing that anybody would miss.
    const ben = new Desk('title');
    ben.put('one\ntwo\nthree\n', 'insertFromPaste');
    expect([ben.sees, ben.full]).toEqual(['one\ntwo\nthree|', null]);
    const long = new Desk('credit');
    long.put('w'.repeat(20_000), 'insertFromPaste');
    expect([long.el.value.length, long.full]).toEqual([TITLE_PAGE_LIMITS.credit.chars, 'some']);
  });

  it('does not lose the end without a word when two people have filled it at the same time', () => {
    const [ann, ben] = pair('x'.repeat(395));
    ann.type('aaaaa');
    ben.type('bbbbb');
    meet(ann, ben);
    expect(ann.el.value).toHaveLength(405);
    ann.at(1).rub();
    expect([ann.el.value.length, ann.full]).toEqual([400, 'some']);
  });
});

describe('Undo', () => {
  it('takes back what this person wrote, step by step, and nothing of a colleague', async () => {
    const [ann, ben] = pair();
    const undo = titleUndo(ann.script);
    ann.el.focus();
    ann.type('Agency');
    await new Promise((done) => setTimeout(done, 600));
    ann.type(' Long');
    ann.put(', London', 'insertFromPaste');
    ben.type('Tel. ');
    meet(ann, ben);
    const seen = ann.el.value.replace('Tel. ', '#');
    undo.undo();
    expect(ann.el.value.replace('Tel. ', '#')).toBe(seen.replace(', London', ''));
    undo.undo();
    expect(ann.el.value.replace('Tel. ', '#')).toBe(seen.replace(' Long, London', ''));
    undo.redo();
    expect(ann.sees.replace('Tel. ', '#')).toBe(seen.replace(' Long, London', ' Long|'));
    undo.undo();
    undo.undo();
    expect([ann.el.value, undo.undo()]).toEqual(['Tel. ', null]);
  });

  it('goes to the field where that was', () => {
    const script = new ScriptDoc(new Y.Doc());
    const [title, draft] = (['title', 'draft'] as const).map((name) => {
      const el = document.createElement('textarea');
      document.body.append(el);
      new TitleField(name, el, script, { mayWrite: () => true, full: () => undefined, history: () => undefined });
      return el;
    }) as [HTMLTextAreaElement, HTMLTextAreaElement];
    title.focus();
    title.setRangeText('Night', 0, 0, 'end');
    title.dispatchEvent(new InputEvent('input', { inputType: 'insertText' }));
    draft.focus();
    draft.setRangeText('First', 0, 0, 'end');
    draft.dispatchEvent(new InputEvent('input', { inputType: 'insertText' }));
    titleUndo(script).undo();
    expect([title.value, draft.value, document.activeElement]).toEqual(['Night', '', draft]);
    titleUndo(script).undo();
    expect([title.value, document.activeElement]).toEqual(['', title]);
  });

  it('is never that of the browser, which would take back the words of colleagues', () => {
    const ann = new Desk();
    for (const inputType of ['historyUndo', 'historyRedo', 'insertText']) {
      const event = new InputEvent('beforeinput', { inputType, cancelable: true });
      ann.el.dispatchEvent(event);
      expect(event.defaultPrevented, inputType).toBe(inputType !== 'insertText');
    }
    expect(ann.asked).toEqual(['undo', 'redo']);
  });
});
