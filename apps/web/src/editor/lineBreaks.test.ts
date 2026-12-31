// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { TextSelection } from '@tiptap/pm/state';
import { getProfile, type ElementType } from '@writers-room/shared';
import { page } from '../../test/editor';
import { lineBreaksKey, lineBreaksPlugin } from './lineBreaks';
import { setProfile, setViewMode } from './pagination';

type Page = Awaited<ReturnType<typeof page>>;

/** What the browser is told, as "class in front of the text that carries it | that text". */
const hints = ({ view: { state } }: Page) =>
  lineBreaksKey.getState(state)!.find().sort((a, b) => a.from - b.from).map(({ from, to, ...rest }) => {
    const { class: name } = (rest as unknown as { type: { attrs: { class: string } } }).type.attrs;
    return `${name} ${state.doc.textBetween(Math.max(0, from - 6), from, '/')}|${state.doc.textBetween(from, to)}`;
  });
/** The same, worked out from nothing for the script as it is now. */
const anew = ({ view: { state } }: Page) => {
  const fresh = state.reconfigure({ plugins: state.plugins.filter((plugin) => plugin.spec.key !== lineBreaksKey) });
  const again = fresh.reconfigure({ plugins: [...fresh.plugins, lineBreaksPlugin()] });
  return again.plugins.at(-1)!.getState(again) as ReturnType<typeof lineBreaksKey.getState>;
};
const same = (it: Page) => {
  const places = (set: ReturnType<typeof lineBreaksKey.getState>) => set!.find().map(({ from, to }) => `${from}-${to}`).sort();
  expect(places(lineBreaksKey.getState(it.view.state))).toEqual(places(anew(it)));
};

// 60 letters fit in a line of action, and 35 in one of a speech.
const FILL = 'Somebody counts from the first doors of the corridors to ';

it('tells the browser only where a line would end somewhere else, and keeps up with what is written', async () => {
  const it = await page(['action', `${FILL}10-12 and back.`], ['action', 'Nothing to say about this one.'], ['action', `${FILL}10-12 again.`]);
  const { view } = it;
  // Every browser would leave "10-" on the first line.
  expect(hints(it)).toEqual(['no-break to 10-|1', 'no-break to 10-|1']);
  // Something in front of the first one: it fits as a whole on the next line now, and the last one has only moved along.
  view.dispatch(view.state.tr.insertText('Ann. ', 1));
  expect(hints(it)).toEqual(['no-break to 10-|1']);
  same(it);
  view.dispatch(view.state.tr.delete(1, 6));
  expect(hints(it)).toHaveLength(2);
  same(it);
  // Lines come and go, and are split and joined.
  const { doc } = view.state;
  view.dispatch(view.state.tr.delete(doc.child(0).nodeSize, doc.child(0).nodeSize + doc.child(1).nodeSize));
  expect(hints(it)).toHaveLength(2);
  same(it);
  view.dispatch(view.state.tr.split(20));
  expect(hints(it)).toEqual(['no-break to 10-|1']);
  same(it);
  view.dispatch(view.state.tr.join(21));
  expect(hints(it)).toHaveLength(2);
  same(it);
});

it('counts anew when a line becomes something else', async () => {
  const it = await page(['action', `${FILL}10-12 and back.`]);
  const { view } = it;
  view.dispatch(view.state.tr.setNodeMarkup(0, undefined, { ...view.state.doc.child(0).attrs, element: 'dialogue' }));
  expect(hints(it)).toEqual([]);
  same(it);
});

it('goes by the capitals that the page shows, also when one letter becomes two', async () => {
  // "ß" is shown as "SS", so what stands behind it is one letter further on.
  const it = await page(['sceneHeading', 'int. straße of the first door of the corridor at the en 10-12']);
  expect(hints(it)).toEqual(['grows . stra|ß', 'no-break en 10-|1']);
});

it('takes the room from spaces at the end that nobody sees on paper', async () => {
  const it = await page(['transition', 'cut to:  '], ['transition', 'cut to:'], ['centered', 'the end '], ['action', 'She leaves.  ']);
  expect(hints(it)).toEqual(['hangs ut to:|  ', 'hangs he end| ']);
  it.view.dispatch(it.view.state.tr.insertText('b', 10));
  expect(hints(it)).toEqual(['hangs he end| ']);
  same(it);
});

it('counts anew from where a page begins', async () => {
  const sentences = ['From 10-12 nobody in the house has seen him go. ', 'Room 1987—and 24/7 at that. ', 'Call 555-0123, or 555-0199. '];
  const lines = Array.from({ length: 7 }, (_, i): [ElementType, string] => ['action', Array.from({ length: 18 }, (_, k) => sentences[(i + k * k) % 3]).join('').trim()]);
  const it = await page(...lines);
  const { view } = it;
  view.dispatch(setProfile(view.state.tr, getProfile({ formatProfile: 'feature', headingSpace: 1 })));
  view.dispatch(setViewMode(view.state.tr, 'page'));
  same(it);
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)).insertText(i % 3 ? 'And so on. ' : 'No. '));
    same(it);
    seen.add(hints(it).join());
  }
  expect(seen.size).toBeGreaterThan(2);
});
