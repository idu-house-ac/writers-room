import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { baseExtensions } from './elements';
import { inCapitals, placesIn, plain, putInstead } from './words';

const schema = getSchema(baseExtensions);
const [b, i] = [schema.marks.bold!.create(), schema.marks.italic!.create()];
const text = (words: string, ...marks: (typeof b)[]) => schema.text(words, marks);
/** <b> and <i> around what is bold and in italics. */
const read = (doc: PmNode) => doc.child(0).children.map((node) => node.marks.reduce((all, { type }) => `<${type.name[0]}>${all}</>`, node.text!)).join('');
const put = (words: string, from: number, to: number, ...pieces: PmNode[]) => {
  const { tr } = EditorState.create({ doc: schema.nodes.doc!.create(null, schema.nodes.line!.create({ id: 'l' }, pieces)) });
  return read(putInstead(tr, from + 1, to + 1, words).doc);
};

describe('words', () => {
  it('end where no letter of any language follows', () => {
    expect(placesIn('ren, rené, ren’s', 'ren', false)).toEqual([0, 5, 11]);
    expect(placesIn('ren, rené, ren’s', 'ren', true)).toEqual([0, 11]);
    expect(placesIn('élodie mélodie élodie2', 'élodie', true)).toEqual([0]);
    // An accent that is a character of its own.
    expect(placesIn('rene\u0301 rene', 'rene', true)).toEqual([6]);
    expect(placesIn('aaa aa', 'aa', true)).toEqual([4]);
  });
  it('can begin or end with something else than a letter', () => {
    expect(placesIn('(beat) (beat)s', '(beat)', true)).toEqual([0, 7]);
    expect(placesIn('john jr.x', 'john jr.', true)).toEqual([0]);
  });
  it('read the same with every kind of apostrophe and quotation mark, each letter in its old place', () => {
    expect(['Don’t', "DON'T", '“Hi,” ‘he’ İs', '"HI," \'HE\' is'].map(plain)).toEqual(["don't", "don't", '"hi," \'he\' is', '"hi," \'he\' is']);
  });
  it('are in capitals from two letters on', () => {
    expect(['TOMAS', 'O’BRIEN 2', 'ÉL', 'A', 'I 2', 'Tom', 'שלום', '12', ''].map(inCapitals)).toEqual([true, true, true, false, false, false, false, false, false]);
  });
});

describe('words in the place of others', () => {
  it('look like those', () => {
    expect(put('BILL', 0, 3, text('TOM', b), text(' sits.'))).toBe('<b>BILL</> sits.');
    expect(put('BILL', 5, 8, text('Then '), text('TOM', b, i), text(' sits.'))).toBe('Then <i><b>BILL</></> sits.');
    expect(put('BILL', 4, 7, text('Then', b), text('TOM sits.'))).toBe('<b>Then</>BILL sits.');
  });
  it('look like those word by word, or else like the first one', () => {
    const pieces = [text('TOM ', b), text('BLOOM', i), text(' sits.')];
    expect(put('ANN SMITH', 0, 9, ...pieces)).toBe('<b>ANN </><i>SMITH</> sits.');
    expect(put('ANN', 0, 9, ...pieces)).toBe('<b>ANN</> sits.');
    expect(put('BILL', 0, 3, text('T', b), text('OM sits.'))).toBe('<b>BILL</> sits.');
  });
  it('can be none', () => {
    expect(put('', 0, 4, text('TOM ', b), text('sits.'))).toBe('sits.');
  });
});
