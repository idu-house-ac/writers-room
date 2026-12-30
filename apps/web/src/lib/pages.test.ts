import { expect, it } from 'vitest';
import { pagesText } from './pages';

it('counts pages the way people say it', () => {
  expect([0, 1, 2, 120].map((count) => pagesText(count, 'Nothing written yet'))).toEqual(['Nothing written yet', '1 page', '2 pages', '120 pages']);
});
