// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { TextSelection } from '@tiptap/pm/state';
import { getProfile, type ElementType } from '@writers-room/shared';
import { page } from '../../test/editor';
import { paginationKey, setProfile, setViewMode } from './pagination';

const one = getProfile({ formatProfile: 'feature', headingSpace: 1 });
const two = getProfile({ formatProfile: 'feature', headingSpace: 2 });

it('lays the pages out anew when the project gets another page setup, and leaves everything else as it is', async () => {
  const { view } = await page(...Array.from({ length: 50 }, (_, i): [ElementType, string][] => [['sceneHeading', `int. room ${i} - day`], ['action', 'Nothing happens.']]).flat());
  const pages = () => paginationKey.getState(view.state)!.result!.pages.length;
  view.dispatch(setViewMode(view.state.tr, 'page'));
  view.dispatch(setProfile(view.state.tr, one));
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 30, 40)));
  const before = view.state;
  expect(pages()).toBe(4);
  view.dispatch(setProfile(view.state.tr, two));
  expect(pages()).toBe(5);
  expect(paginationKey.getState(view.state)!.mode).toBe('page');
  expect(view.state.doc).toBe(before.doc);
  expect(view.state.selection.eq(before.selection)).toBe(true);
  // What is copied as plain text has the same blank lines.
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, view.state.doc.content.size - 1)));
  expect(view.serializeForClipboard(view.state.selection.content()).text).toMatch(/^INT. ROOM 0 - DAY\n\nNothing happens.\n\n\nINT. ROOM 1 - DAY\n/);
});
