import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { ScriptDoc } from '../src/script/index';
import { EMPTY_TITLE_PAGE, getProfile, isEmptyTitlePage, linesPerPage, sheets, TITLE_PAGE_FIELDS, TITLE_PAGE_LIMITS, titlePageLines, titlePageOf, titlePageRoom, titlePageText, type TitlePage } from '../src/index';

const profile = getProfile({ formatProfile: 'feature' });
const page = (fields: Partial<TitlePage>): TitlePage => ({ ...EMPTY_TITLE_PAGE, ...fields });
const lines = (fields: Partial<TitlePage>, title = 'The Long Way') => titlePageLines(page(fields), title, profile);

describe('title page', () => {
  it('puts everything where it stands on a title page', () => {
    const found = lines({ title: 'THE LONG WAY', authors: 'Ada Example', basedOn: 'Based on the novel by Ben Example', draft: 'Second draft', date: 'May 4, 2027', contact: 'Ada Example\nada@example.com' });
    expect(found.map(({ row, text }) => [row, text])).toEqual([
      [17, 'THE LONG WAY'],
      [21, 'Written by'],
      [23, 'Ada Example'],
      [27, 'Based on the novel by Ben Example'],
      [52, 'Ada Example'],
      [53, 'ada@example.com'],
      [52, 'Second draft'],
      [53, 'May 4, 2027'],
    ]);
    const at = Object.fromEntries(found.map(({ text, xIn }) => [text, xIn]));
    // Centred on the paper; at the left margin; ending at the right margin.
    expect(at['THE LONG WAY']! + 0.6).toBeCloseTo(4.25);
    expect(at['ada@example.com']).toBe(1.5);
    expect(at['May 4, 2027']! + 1.1).toBeCloseTo(7.5);
  });

  it('takes the name of the project when no title was written, and "Written by" when nothing else was', () => {
    expect(lines({}).map(({ text }) => text)).toEqual(['The Long Way']);
    expect(lines({ authors: 'Ada' }).map(({ text }) => text)).toEqual(['The Long Way', 'Written by', 'Ada']);
    expect(lines({ credit: 'Teleplay by', authors: 'Ada' })[1]!.text).toBe('Teleplay by');
    // A credit for nobody says nothing.
    expect(lines({ credit: 'Teleplay by' }).map(({ text }) => text)).toEqual(['The Long Way']);
  });

  it('stands alone as long as nothing else is written', () => {
    const numbers = (text: string, titlePage: TitlePage | null) => sheets([{ element: 'action', runs: [{ text }] }], profile, { title: 'x', titlePage }).sheets.map(({ number }) => number);
    expect(numbers(' ', page({ authors: 'Ada' }))).toEqual([null]);
    expect(numbers('Rain.', page({ authors: 'Ada' }))).toEqual([null, 1]);
    expect(numbers('', EMPTY_TITLE_PAGE)).toEqual([1]);
  });

  it('keeps empty lines between others', () => {
    expect(lines({ contact: 'Ada\n\nLondon' }).slice(1).map(({ row, text }) => [row, text])).toEqual([[51, 'Ada'], [53, 'London']]);
  });

  it('has room for everything that its fields can hold, and nothing lies over anything else', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 80; i++) {
      const word = () => 'w'.repeat(1 + random(i % 3 ? 12 : 34));
      const text = (field: keyof TitlePage) => titlePageText(field, Array.from({ length: 60 }, () => word() + (random(4) ? ' ' : '\n')).join(''));
      const full = Object.fromEntries(TITLE_PAGE_FIELDS.map((field) => [field, text(field)])) as TitlePage;
      const taken = new Set<string>();
      for (const { row, xIn, text } of titlePageLines(full, '', profile)) {
        expect(row).toBeGreaterThanOrEqual(0);
        expect(row).toBeLessThan(linesPerPage(profile));
        expect(xIn).toBeGreaterThanOrEqual(1);
        expect(xIn + text.length / 10).toBeLessThanOrEqual(7.501);
        for (let k = 0; k < text.length; k++) {
          const cell = `${row} ${Math.floor(xIn * 10 + 0.01) + k}`;
          expect(taken.has(cell)).toBe(false);
          taken.add(cell);
        }
      }
    }
  });

  it('has room in a field for as much as fits beside what is there already', () => {
    expect(titlePageRoom('title', 'x'.repeat(198), 'abc')).toBe('ab');
    expect(titlePageRoom('title', 'x'.repeat(200), 'abc')).toBe('');
    expect(titlePageRoom('title', 'x'.repeat(199), '😀')).toBe('');
    expect(titlePageRoom('title', 'one\ntwo', 'a\nb\nc')).toBe('a\nb');
    expect(titlePageRoom('title', 'one\ntwo\nthree', '\n')).toBe('');
    // More lines than there may be can only come from two people at the same time. Letters still go in.
    expect(titlePageRoom('credit', 'one\ntwo', 'a')).toBe('a');
  });

  it('cleans what it is given', () => {
    expect(titlePageText('title', 'A\u0000B\tC  ')).toBe('AB C');
    expect(titlePageText('title', 42)).toBe('');
    expect(titlePageText('contact', 'a\r\nb\rc')).toBe('a\nb\nc');
    expect(titlePageText('credit', 'one\ntwo')).toBe('one two');
    expect(titlePageText('title', 'x'.repeat(500))).toHaveLength(TITLE_PAGE_LIMITS.title.chars);
    expect(titlePageText('title', '😀'.repeat(150))).toBe('😀'.repeat(100));
    expect(isEmptyTitlePage(titlePageOf({ title: ' ', other: 'x' } as never))).toBe(true);
    expect(isEmptyTitlePage(titlePageOf(null))).toBe(true);
  });
});

describe('the title page in the shared script', () => {
  const open = () => new ScriptDoc(new Y.Doc());
  const meet = (a: ScriptDoc, b: ScriptDoc) => {
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
  };

  it('is there as soon as somebody has written in one, and not before', () => {
    const script = open();
    expect(script.titlePage()).toBeNull();
    script.setTitlePage({ title: '' });
    expect(script.titlePage()).toBeNull();
    script.setTitlePage({ title: 'A' });
    expect(script.titlePage()).toEqual(page({ title: 'A' }));
    script.setTitlePage({ title: '' });
    // Somebody has emptied it. That is something else than never having had one, also for whoever opens the script later.
    const later = open();
    Y.applyUpdate(later.doc, Y.encodeStateAsUpdate(script.doc));
    expect([script.titlePage(), later.titlePage()]).toEqual([EMPTY_TITLE_PAGE, EMPTY_TITLE_PAGE]);
  });

  it('keeps the space and the new line that somebody has just typed, but not on paper', () => {
    const script = open();
    let typed = '';
    for (const letter of 'The Long ') script.setTitlePage({ title: (typed += letter) });
    expect([script.titleField('title'), script.titlePage()!.title]).toEqual(['The Long ', 'The Long']);
    script.setTitlePage({ contact: 'Agency\n' });
    expect([script.titleField('contact'), script.titlePage()!.contact]).toEqual(['Agency\n', 'Agency']);
  });

  it('keeps the words of two people who write in the same field, in whichever order they arrive', () => {
    for (let round = 0; round < 20; round++) {
      const [ann, ben] = [open(), open()];
      ann.setTitlePage({ contact: 'Agency:\nTel.' });
      meet(ann, ben);
      for (const letter of ' Long & Co') ann.setTitlePage({ contact: ann.titleField('contact').replace('\n', `${letter}\n`) });
      for (const letter of ' 555 1234') ben.setTitlePage({ contact: ben.titleField('contact') + letter });
      meet(ann, ben);
      expect([ann, ben].map((script) => script.titlePage()!.contact)).toEqual(Array(2).fill('Agency: Long & Co\nTel. 555 1234'));
    }
  });

  it('knows whose letters they are, and tells of every change', () => {
    const [ann, ben] = [open(), open()];
    ann.setTitlePage({ draft: 'Second' });
    meet(ann, ben);
    let heard = 0;
    const stop = ann.onTitlePage(() => heard++);
    ben.setTitlePage({ draft: 'Second draft 😀' });
    meet(ann, ben);
    expect(heard).toBe(1);
    expect(ann.titlePieces('draft').map(({ client, text }) => [ann.isOwn(client), text])).toEqual([
      [true, 'Second'],
      [false, ' draft 😀'],
    ]);
    stop();
    ann.setTitlePage({ draft: 'Third draft 😁' });
    expect([heard, ann.titleField('draft')]).toEqual([1, 'Third draft 😁']);
  });
});
