// @vitest-environment jsdom
import { TextSelection } from '@tiptap/pm/state';
import { expect, it } from 'vitest';
import { page } from '../../../test/editor';

it('the look of the next letter stays when a line gets another id', async () => {
  const p = await page(['action', ''], ['action', 'Bells ring']);
  const { view } = p;
  view.dispatch(view.state.tr.addMark(3, 13, view.state.schema.marks.bold!.create()));
  // As for a letter that is composed over the empty line and the beginning of the next one. It is to look like the empty line.
  const { tr } = view.state;
  tr.delete(1, 5);
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, 1)).ensureMarks([]));
  p.type('s');
  expect(view.state.doc.toJSON().content).toMatchObject([{ content: [{ text: 's' }, { text: 'lls ring', marks: [{ type: 'bold' }] }] }]);
});

it('the look of the first letter in an empty script stays, also when that letter is composed', async () => {
  const { view } = await page();
  view.dispatch(view.state.tr.addStoredMark(view.state.schema.marks.bold!.create()));
  expect(view.state.doc.firstChild!.attrs.id, 'only this page has the line').toBeNull();
  view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  expect(view.state.doc.firstChild!.attrs.id).not.toBeNull();
  expect(view.state.storedMarks?.map(({ type }) => type.name)).toEqual(['bold']);
});
