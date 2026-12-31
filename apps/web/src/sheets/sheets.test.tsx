// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { cellsOf, getProfile, sheets } from '@writers-room/shared';
import { Sheets } from './Sheets';

const profile = getProfile({ formatProfile: 'feature' });
/** The row that a text stands in, and the pieces of it that get a box of their own: [words, how many letters wide, square]. */
function row(text: string): { text: string; boxes: [string, number, boolean][] } {
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(<Sheets profile={profile} sheets={sheets([{ element: 'action', runs: [{ text }] }], profile, { title: 'Any' }).sheets} />);
  const line = page.querySelector('.row-of-text')!;
  return { text: line.textContent, boxes: [...line.querySelectorAll<HTMLElement>('.sign')].map((sign) => [sign.textContent, Number(/calc\((\d+)/.exec(sign.getAttribute('style')!)![1]), sign.classList.contains('square')]) };
}

describe('letters on a finished page', () => {
  it.each(['Café “Zoë” – naïve…', 'Ọláníyì Ẹ̀bùn ṣe é', 'Ọla\u0301ni\u0301yi\u0300', '₦500 for Мария and Ελένη', 'Nguyễn Thị Ánh'])('are one text when all are as wide as the others: %s', (text) => expect(row(text)).toEqual({ text, boxes: [] }));

  it.each<[string, [string, number, boolean][]]>([
    ['He says שלום, עולם! and goes.', [['שלום, עולם', 10, false]]],
    ['سلام عليكم', [['سلام عليكم', 10, false]]],
    ['She writes 漢字 と 名前.', [['漢字 と 名前', 12, false]]],
    ['She writes 漢字.', [['漢字', 4, true]]],
    ['שלום 12 עולם', [['שלום 12 עולם', 12, false]]],
    ['שלום Tomas עולם', [['שלום', 4, false], ['עולם', 4, false]]],
    ['A 🎬🎬 and a ☎', [['🎬', 2, false], ['🎬', 2, false], ['☎', 1, false]]],
  ])('of other scripts stay together with what is between them: %s', (text, boxes) => expect(row(text)).toEqual({ text, boxes }));

  it('get as much room as was counted for them', () => {
    const signs = ['a', ' ', 'ọ', 'ש', '漢', '🎬', ',', '9', 'и', '한', 'e\u0301', 'ǆ', '☎'];
    for (let seed = 1; seed < 300; seed++) {
      let next = seed;
      const text = `x${Array.from({ length: 25 }, () => signs[(next = (next * 48271) % 2147483647) % signs.length]).join('')}x`;
      const { text: shown, boxes } = row(text);
      expect(shown).toBe(text);
      const rest = boxes.reduce((left, [box]) => left.replace(box, ''), text);
      expect(cellsOf(rest) + boxes.reduce((sum, [, cells]) => sum + cells, 0), text).toBe(cellsOf(text));
    }
  });
});
