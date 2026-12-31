// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { ELEMENT_TYPES, FEATURE_PROFILE } from '@writers-room/shared';
import { profileCss } from './pageStyles';

afterEach(() => document.head.replaceChildren());

it('every element stands where the format profile puts it, in capitals if it says so', () => {
  document.head.appendChild(document.createElement('style')).textContent = profileCss(FEATURE_PROFILE);
  document.body.innerHTML = `<div class="paper"><p class="el"></p>${ELEMENT_TYPES.map((type) => `<p class="el el-${type}"></p>`).join('')}</div>`;
  const px = (inches: number) => expect.closeTo(inches * 96, 3);
  for (const type of ELEMENT_TYPES) {
    const { marginLeft, width, textAlign, textTransform } = getComputedStyle(document.querySelector(`.el-${type}`)!);
    const { leftIn, widthIn, align, textCase } = FEATURE_PROFILE.elements[type];
    // Every column is a quarter of a letter wider than its letters. The letters stay where they belong.
    const room = 0.25 / FEATURE_PROFILE.page.charsPerInch;
    const shift = align === 'right' ? room : align === 'center' ? room / 2 : 0;
    expect([type, parseFloat(marginLeft), parseFloat(width), textAlign, textTransform === 'uppercase']).toEqual([type, px(leftIn - shift), px(widthIn + room), align, textCase === 'upper']);
  }
});
