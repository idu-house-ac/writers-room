import { expect, it } from 'vitest';
import { FEATURE_PROFILE } from '@writers-room/shared';
import { fitInto } from './fit';

const { widthIn, leftIn, rightIn } = FEATURE_PROFILE.page;

it('shows whole sheets where there is room, and never larger than on paper', () => {
  expect(fitInto(1300, FEATURE_PROFILE)).toEqual({ zoom: 1, widthIn, cutLeftIn: 0 });
  expect(fitInto(widthIn * 96 * 0.8, FEATURE_PROFILE)).toEqual({ zoom: 0.8, widthIn, cutLeftIn: 0 });
});

it.each([320, 374, 560])('leaves out white in a window of %i pixels, and no text', (room) => {
  const fit = fitInto(room, FEATURE_PROFILE);
  expect(fit.zoom).toBeGreaterThan(room / (widthIn * 96));
  expect(fit.zoom * fit.widthIn * 96).toBeLessThanOrEqual(room);
  expect(fit.cutLeftIn).toBeLessThan(leftIn);
  expect(fit.cutLeftIn + fit.widthIn).toBeGreaterThan(widthIn - rightIn);
});
