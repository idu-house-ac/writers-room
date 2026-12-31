// The pages on the screen are those of the PDF: every line ends where the shared package says, also while somebody types.
import type { Page } from '@playwright/test';
import { ELEMENT_TYPES, getProfile, paginate, sheets, shownText, type ElementType, type ScriptBlock, type SheetLine } from '../../packages/shared/src/index';
import { OLIVE, archive, connect, type Project } from './people';
import { expect, test } from './script';

/** Things that browsers and writers do not agree about, and usual words. */
const WORDS = 'I a we you no stop door light river morning somewhere whisper grandmother twenty-one half-open mother-in-law o’clock don’t café Adéọlá Łódź extraordinarily 1987 10,000 7:45 24/7 50% $20 €5 £3.50 No.5 INT./EXT. (beat) [sic] and/or 555-0123 10-12 A-1 U.S.A. www.example.net'.split(' ');
const JOINTS = ['—', '--', '…', '...', '-', '–', '/', '?', '!', ' -- ', ' — ', '... ', ' …', '?!', '?--', '—"', '--"', '”--', '.” ', '?” “', '"--', '“—', ' “', '” ', ' (', ') ', ')--', '--(', ', ', '; ', '.  ', '   '];

function invented(count: number): ScriptBlock[] {
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const text = (words: number) => Array.from({ length: words }, () => WORDS[random(WORDS.length)]! + (random(10) < 7 ? ' ' : JOINTS[random(JOINTS.length)]!)).join('').trim();
  return Array.from({ length: count }, () => {
    const type: ElementType = ELEMENT_TYPES[random(ELEMENT_TYPES.length)]!;
    return { type, text: text(2 + random(type === 'action' || type === 'dialogue' ? 60 : 12)) };
  });
}

/** Where the rows of each line begin: behind how many characters. Spaces that hang over the edge do not count. */
const rowsOnScreen = (page: Page) =>
  page.locator('.paper [data-element]').evaluateAll((lines) =>
    lines.map((line) => {
      const begins: number[] = [];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, (node) => (node.parentElement!.closest('.ProseMirror-widget') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      let at = 0;
      let bottom = -Infinity;
      const range = document.createRange();
      while (walker.nextNode()) {
        const text = walker.currentNode.nodeValue!;
        for (let i = 0; i < text.length; i++, at++) {
          if (text[i] === ' ') continue;
          range.setStart(walker.currentNode, i);
          range.setEnd(walker.currentNode, i + 1);
          const rect = range.getClientRects()[0]!;
          const middle = (rect.top + rect.bottom) / 2;
          if (middle > bottom) begins.push(at);
          if (middle > bottom) bottom = rect.bottom;
        }
      }
      return begins;
    }),
  );

/** What stands where on the page, and what should. */
async function differences(page: Page, written: ScriptBlock[]) {
  const profile = getProfile({ formatProfile: 'feature', headingSpace: 2 });
  const { pages } = paginate(written, profile);
  const begins = written.map((): number[] => []);
  for (const { entries } of pages) {
    for (const { block, lines } of entries) {
      const { type, text } = written[block]!;
      // Spaces at the beginning of a line take room, but it is the first letter that can be measured.
      for (const { start, end } of lines) begins[block]!.push(start + /^ */.exec(shownText(profile, type, text).slice(start, end))![0].length);
    }
  }
  const seen = await rowsOnScreen(page);
  return {
    pages: (await page.locator('.page-break').count()) + 1 - pages.length,
    lines: written.flatMap(({ type, text }, i) => (String(seen[i]) === String(begins[i]) ? [] : [{ type, text, screen: seen[i], paper: begins[i] }])),
  };
}

test('every line on the page ends where the PDF and the number of pages have it, also while somebody types', async ({ playwright, arrive }) => {
  const api = await connect(playwright, OLIVE);
  const blocks = invented(260);
  const lines = blocks.map(({ type, text }, i) => ({ id: `line${i}`, element: type, runs: [{ text }] }));
  const made = await api.post('/api/projects', { data: { title: 'Lines', formatProfile: 'feature', lines } });
  expect(made.status(), await made.text()).toBe(201);
  const { project } = (await made.json()) as { project: Project };
  const olive = await arrive(OLIVE);
  const { page } = olive;
  await olive.open(project);
  await page.evaluate(() => document.fonts.ready);
  const same = { pages: 0, lines: [] };
  await expect.poll(() => differences(page, blocks)).toEqual(same);

  // In the middle of a long line, where every letter can move everything behind it.
  const long = blocks.findIndex(({ type, text }) => type === 'action' && text.length > 350);
  await olive.lines.nth(long).evaluate((line) => {
    (line.closest('[contenteditable]') as HTMLElement).focus();
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (walker.currentNode.nodeValue!.length > 20) break;
    getSelection()!.collapse(walker.currentNode, 10);
  });
  for (const part of ['they', ' went—there', ' was--"', 'no', '" at 10-12…', ' half-open']) {
    await page.keyboard.type(part);
    const now = await olive.read();
    await expect.poll(() => differences(page, now.map((line) => ({ type: line.slice(0, line.indexOf(':')) as ElementType, text: line.slice(line.indexOf(':') + 2) }))), part).toEqual(same);
  }
  await archive(api, project.id);
  await api.dispose();
});

test('what is easily pushed aside stands on the page where it stands on paper', async ({ playwright, arrive }) => {
  const api = await connect(playwright, OLIVE);
  const speech = Array.from({ length: 60 }, () => 'Every word of it has to be heard, down to the last.').join(' ');
  const lines: SheetLine[] = [
    { element: 'action', runs: [{ text: '\tShe\tcounts\t\tto\tthree and turns around.' }] },
    { element: 'transition', runs: [{ text: 'cut to:' }] },
    { element: 'transition', runs: [{ text: 'dissolve to:   ' }] },
    { element: 'centered', runs: [{ text: 'the end  ' }] },
    { element: 'sceneHeading', runs: [{ text: 'int. große straße am fluss hinter dem alten bahnhof von köln, zweiter hof - nacht' }] },
    { element: 'action', runs: [{ text: 'Она ждёт', marks: ['underline'] }] },
    { element: 'character', runs: [{ text: 'dana' }] },
    { element: 'dialogue', runs: [{ text: speech, marks: ['bold', 'italic', 'underline'] }] },
  ];
  const made = await api.post('/api/projects', { data: { title: 'Aside', formatProfile: 'feature', lines: lines.map((line, i) => ({ id: `line${i}`, ...line })) } });
  expect(made.status(), await made.text()).toBe(201);
  const { project } = (await made.json()) as { project: Project };
  const olive = await arrive(OLIVE);
  const { page } = olive;
  await olive.open(project);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.pb-contd')).not.toHaveCount(0);

  // Places in inches from the left edge of the paper, and rows from the first one.
  const profile = getProfile({ formatProfile: 'feature', headingSpace: 2 });
  const [first] = sheets(lines, profile, { title: 'Aside', titlePage: null, sceneNumbers: false }).sheets;
  const paper = first!.rows.filter(({ kind }) => kind === 'text').map(({ xIn, row }) => [xIn, row]);
  const screen = await olive.lines.evaluateAll((all) => {
    const sheet = all[0]!.closest('.paper')!;
    const { left, width } = sheet.getBoundingClientRect();
    const inch = width / parseFloat(getComputedStyle(sheet).getPropertyValue('--page-width'));
    const line = parseFloat(getComputedStyle(sheet).lineHeight) * (width / (sheet as HTMLElement).offsetWidth);
    let top: number | undefined;
    const end = sheet.querySelector('.page-break')!.getBoundingClientRect().top;
    return all.flatMap((element) => {
      const rows = new Map<number, number>();
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, (node) => (node.parentElement!.closest('.ProseMirror-widget') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      while (walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        for (const rect of range.getClientRects()) {
          const middle = (rect.top + rect.bottom) / 2;
          top ??= middle;
          if (middle > end || !rect.width) continue;
          const row = Math.round((middle - top) / line);
          rows.set(row, Math.min(rows.get(row) ?? Infinity, (rect.left - left) / inch));
        }
      }
      return [...rows].map(([row, x]) => [x, row]);
    });
  });
  expect(screen.map(([, row]) => row)).toEqual(paper.map(([, row]) => row));
  // Half a letter would be 0.05.
  screen.forEach(([x], i) => expect(Math.abs(x! - paper[i]![0]!), `row ${paper[i]![1]}: ${x} on the screen, ${paper[i]![0]} on paper`).toBeLessThan(0.03));

  // What says who is speaking belongs to the page and not to the speech.
  for (const sign of ['.pb-more', '.pb-contd', '.pb-number']) {
    const style = await page.locator(sign).first().evaluate((element) => {
      const { fontWeight, fontStyle } = getComputedStyle(element);
      return [fontWeight, fontStyle, Boolean(element.closest('strong, em, u'))];
    });
    expect(style, sign).toEqual(['400', 'normal', false]);
  }

  // Letters that Courier Prime does not have are underlined in print as well.
  const underlined = await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    const signs = [...document.querySelectorAll('.print-sheets .underline .sign')].map((sign) => getComputedStyle(sign).textDecorationLine);
    window.dispatchEvent(new Event('afterprint'));
    return signs;
  });
  expect(underlined).toEqual(Array(7).fill('underline'));
  await archive(api, project.id);
  await api.dispose();
});
