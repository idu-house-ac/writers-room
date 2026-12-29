import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
/** The colours that a rule in the style sheet names, on top of those that count already. */
const colours = (rule: string, before: Record<string, string> = {}): Record<string, string> => ({
  ...before,
  ...Object.fromEntries([...css.slice(css.indexOf(`${rule} {`)).split('}')[0]!.matchAll(/--([\w-]+): (#[\da-f]{6}|var\(--[\w-]+\));/g)].map(([, name, value]) => [name, value])),
});
const dark = colours(':root');
const light = colours(":root[data-theme='light']", dark);

const parts = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const brightness = (rgb: number[]) => {
  const [r, g, b] = rgb.map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: number[], b: number[]) => {
  const [low, high] = [brightness(a), brightness(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
};

// 4.5 to 1 is what small text needs for people who do not see well (WCAG 2, AA).
it.each(Object.entries({ dark, light }))('links, errors and "Confirmed" can be read in the %s theme', (_, theme) => {
  const colour = (name: string): number[] => {
    const value = theme[name]!;
    return value.startsWith('var') ? colour(value.slice(6, -1)) : parts(value);
  };
  for (const text of ['link', 'danger', 'ok']) {
    for (const ground of ['bg', 'surface', 'surface-2']) expect(contrast(colour(text), colour(ground)), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  }
  // The badge lays a little of its own colour over a card.
  const badge = css.match(/\.badge-live \{ background: rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/)!.slice(1).map(Number);
  const ground = colour('surface').map((under, i) => badge[i]! * badge[3]! + under * (1 - badge[3]!));
  expect(contrast(colour('ok'), ground), 'ok on its badge').toBeGreaterThanOrEqual(4.5);
});
