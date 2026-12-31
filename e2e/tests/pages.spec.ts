// The pages on the screen are those of the PDF: every line ends where the shared package says, also while somebody types.
import type { Locator, Page } from '@playwright/test';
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

/** Brings something into the middle of the window. The browser may still be on its way to the caret when it begins. */
const toMiddle = (element: Locator) =>
  expect(async () => {
    const y = await element.evaluate((it) => (it.scrollIntoView({ block: 'center' }), it.getBoundingClientRect().y));
    await element.page().waitForTimeout(100);
    expect((await element.boundingBox())?.y).toBe(y);
  }).toPass();

/** In which row of its line the caret stands. */
const rowOfCaret = (page: Page) =>
  page.evaluate(() => {
    const { focusNode, focusOffset } = getSelection()!;
    const line = (focusNode instanceof Element ? focusNode : focusNode!.parentElement!).closest('[data-element]')!;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, (node) => (node.parentElement!.closest('.ProseMirror-widget') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    const range = document.createRange();
    let rows = 0;
    let bottom = -Infinity;
    while (walker.nextNode()) {
      for (let i = 0; i < walker.currentNode.nodeValue!.length; i++) {
        range.setStart(walker.currentNode, i);
        range.collapse(true);
        if (range.comparePoint(focusNode!, focusOffset) < 1) return rows;
        range.setEnd(walker.currentNode, i + 1);
        const rect = range.getClientRects()[0]!;
        if ((rect.top + rect.bottom) / 2 < bottom) continue;
        rows++;
        bottom = rect.bottom;
      }
    }
    return rows;
  });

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
    { element: 'action', runs: [{ text: 'Она ждёт 雨', marks: ['underline'] }] },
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

  // Letters that none of our typefaces has are underlined in print as well.
  const underlined = await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    const signs = [...document.querySelectorAll('.print-sheets .underline .sign')].map((sign) => getComputedStyle(sign).textDecorationLine);
    window.dispatchEvent(new Event('afterprint'));
    return signs;
  });
  expect(underlined).toEqual(['underline']);
  await archive(api, project.id);
  await api.dispose();
});

test('End stays in its row, also in the last ones of a page', async ({ playwright, arrive }) => {
  const api = await connect(playwright, OLIVE);
  const text = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
  const made = await api.post('/api/projects', { data: { title: 'Rows', formatProfile: 'feature', lines: [{ id: 'one', element: 'sceneHeading', runs: [{ text: 'INT. ROOM - DAY' }] }, { id: 'two', element: 'action', runs: [{ text: `${text}. ${text}.` }] }] } });
  expect(made.status(), await made.text()).toBe(201);
  const { project } = (await made.json()) as { project: Project };
  const olive = await arrive(OLIVE);
  const { page } = olive;
  await olive.open(project);
  await page.evaluate(() => document.fonts.ready);
  const pageBreak = page.locator('.paper [data-element="action"] .page-break').first();
  await pageBreak.scrollIntoViewIfNeeded();
  const line = olive.lines.nth(1);
  const [{ x, width }, { y }] = [(await line.boundingBox())!, (await pageBreak.boundingBox())!];
  const height = await line.evaluate((element) => parseFloat(getComputedStyle(element).lineHeight));
  /** The row that ends at the caret, or the words that are chosen. */
  const words = (alter: boolean) =>
    page.evaluate((alter) => {
      const chosen = getSelection()!;
      if (alter) chosen.modify('extend', 'backward', 'lineboundary');
      return chosen.toString().trim();
    }, alter);
  const rows = new Set<string>();
  for (const [row, above] of [3, 2, 1].entries()) {
    const middle = y - (above - 0.5) * height;
    await page.mouse.click(x + width / 2, middle);
    await page.keyboard.press('End');
    await page.keyboard.press('End');
    const caret = () => page.evaluate(() => {
      const { top, bottom } = document.querySelector('.paper')!.contains(getSelection()!.focusNode) ? getSelection()!.getRangeAt(0).getClientRects()[0]! : { top: 0, bottom: 0 };
      return (top + bottom) / 2;
    });
    expect(Math.abs((await caret()) - middle), `${above} above the end of the page`).toBeLessThan(height / 2);
    const whole = await words(true);
    expect(whole.length, whole).toBeGreaterThan(40);
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    expect(await words(false)).toBe(whole);
    expect(rows.add(whole).size).toBe(row + 1);
  }
  await archive(api, project.id);
  await api.dispose();
});

test('the caret stays on its page when the last row is short', async ({ playwright, arrive }) => {
  const api = await connect(playwright, OLIVE);
  const text = Array.from({ length: 260 }, (_, i) => `Boat number ${i} comes in and ${'nobody '.repeat(i % 5)}waves.`).join(' ');
  const made = await api.post('/api/projects', { data: { title: 'Short row', formatProfile: 'feature', lines: [{ id: 'one', element: 'sceneHeading', runs: [{ text: 'INT. ROOM - DAY' }] }, { id: 'two', element: 'action', runs: [{ text }] }] } });
  expect(made.status(), await made.text()).toBe(201);
  const { project } = (await made.json()) as { project: Project };
  const olive = await arrive(OLIVE);
  const { page } = olive;
  await olive.open(project);
  await page.evaluate(() => document.fonts.ready);
  const pageBreak = page.locator('.paper [data-element="action"] .page-break').first();
  await pageBreak.scrollIntoViewIfNeeded();
  /** The end of the page: where its last word ends, where the first one of the next page begins, and what is written until then. */
  const end = await pageBreak.evaluate((element) => {
    const line = element.closest('[data-element]')!;
    const all = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, (node) => (node.parentElement!.closest('.ProseMirror-widget') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    const letters: { letter: string; rect: DOMRect; isBefore: boolean }[] = [];
    while (all.nextNode()) {
      const node = all.currentNode as Text;
      for (let i = 0; i < node.length; i++) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        letters.push({ letter: node.data[i]!, rect: [...range.getClientRects()].at(-1)!, isBefore: Boolean(element.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING) });
      }
    }
    const before = letters.filter(({ isBefore }) => isBefore);
    const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
    return { words: before.map(({ letter }) => letter).join(''), right: before.at(-2)!.rect.right, last: middle(before.at(-2)!.rect), next: middle(letters[before.length]!.rect), left: line.getBoundingClientRect().left, edge: line.getBoundingClientRect().right, height: parseFloat(getComputedStyle(line).lineHeight) };
  });
  expect(end.words).toMatch(/waves\. $/);
  const column = end.right + 60;
  expect(end.edge).toBeGreaterThan(column);
  const top = (await pageBreak.boundingBox())!.y;
  /** What stands in front of the caret, by writing something there. */
  const written = async () => {
    await page.keyboard.type('#');
    const line = (await olive.read())[1]!.replace('action: ', '');
    await page.keyboard.press('Backspace');
    // The page may have ended one sentence earlier with that letter in the last one.
    await expect.poll(async () => (await pageBreak.boundingBox())?.y).toBe(top);
    return line.slice(0, line.indexOf('#'));
  };
  const atTheEnd = end.words.trimEnd();
  await page.mouse.click(column, end.last);
  expect(await written(), 'a click behind the last word').toBe(atTheEnd);
  await page.mouse.click(column, end.next);
  await page.keyboard.press('ArrowUp');
  expect(await written(), 'up from the next page').toBe(atTheEnd);
  await page.mouse.click(column, end.last - end.height);
  await page.keyboard.press('ArrowDown');
  expect(await written(), 'down from the row above').toBe(atTheEnd);
  await page.mouse.click(end.edge - 1, end.last - 2 * end.height);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  expect(await written(), 'down along the ends of the rows').toBe(atTheEnd);
  await page.mouse.click(end.left + 1, end.next + end.height);
  await page.keyboard.press('ArrowUp');
  expect(await written(), 'up along the beginnings of the rows').toBe(end.words);

  // With words chosen, the walk goes on from their end, or from their beginning.
  await page.mouse.click(column, end.last - end.height);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('ArrowDown');
  expect(await written(), 'down from chosen words').toBe(atTheEnd);
  await page.mouse.click(column, end.next);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowUp');
  expect(await written(), 'up from chosen words').toBe(atTheEnd);

  // Behind the short row the walk goes on where it was before.
  for (const [way, from, to] of [['ArrowDown', end.last - end.height, end.next], ['ArrowUp', end.next, end.last - end.height]] as const) {
    await page.mouse.click(column, to);
    const there = await written();
    await page.mouse.click(column, from);
    await page.keyboard.press(way);
    await page.keyboard.press(way);
    expect(await written(), `${way} over the short row`).toBe(there);
  }

  // Also when the walk has chosen words on the way: it goes on from where the caret is, and not from where it began.
  await page.mouse.click(column, end.next);
  const next = await written();
  await page.mouse.click(column, end.last - end.height);
  for (const key of ['ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown', 'ArrowUp']) await page.keyboard.press(key);
  expect(await written(), 'up after choosing on from the short row').toBe(next);
  await page.mouse.click(column, end.last - end.height);
  for (const key of ['Shift+ArrowDown', 'Shift+ArrowDown', 'ArrowUp']) await page.keyboard.press(key);
  expect(await written(), 'up after choosing over the short row').toBe(atTheEnd);

  // There and back leaves nothing chosen, also from behind the last word of a row, where the same place begins the next one.
  for (const [there, back, row] of [['ArrowDown', 'ArrowUp', end.last - end.height], ['ArrowUp', 'ArrowDown', end.next]] as const) {
    await page.mouse.click(end.edge - 1, row);
    const from = await written();
    await page.mouse.click(end.edge - 1, row);
    for (const key of [there, back]) await page.keyboard.press(`Shift+${key}`);
    expect(await written(), `Shift, ${there}, ${back}`).toBe(from);
    expect((await olive.read())[1], 'nothing was replaced').toBe(`action: ${text}`);
  }

  // Once something else is chosen, a new walk begins where the caret is.
  await page.mouse.click(end.right, end.next);
  const below = await written();
  await page.mouse.click(column, end.last - end.height);
  for (const key of ['Shift+ArrowDown', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(key);
  expect(await written(), 'down after the choice was given up').toBe(below);

  // Between two pages there is nothing to write in, so a click there changes nothing.
  const later = page.locator('.paper [data-element="action"] .page-break').nth(1);
  await toMiddle(later);
  const { x, y, height } = (await later.boundingBox())!;
  await page.mouse.click(x + 200, y + height + end.height / 2);
  await page.keyboard.press('Home');
  await toMiddle(pageBreak);
  const gap = (await pageBreak.boundingBox())!;
  await page.mouse.click(gap.x + 200, gap.y + gap.height / 2);
  await page.waitForTimeout(200);
  expect((await pageBreak.boundingBox())!.y, 'the window after a click between two pages').toBe(gap.y);

  // A colleague can break the rows anew in the middle of a walk. Then the next step is one row, too.
  const colleague = await arrive(OLIVE);
  await colleague.open(project);
  /** Behind how many letters of the line the page ends. */
  const pageEnd = () =>
    page.locator('.paper [data-element="action"]').evaluate((line) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      range.setEndBefore(line.querySelector('.page-break')!);
      return range.toString().length;
    });
  const words = 'and there again ';
  for (const [key, rows] of [['ArrowDown', 1], ['ArrowUp', -1]] as const) {
    await toMiddle(pageBreak);
    await page.mouse.click(column, end.last - end.height + (await pageBreak.boundingBox())!.y - top);
    await page.keyboard.press('ArrowDown');
    const before = await pageEnd();
    await colleague.page.locator('.paper [data-element="sceneHeading"]').click();
    await colleague.page.keyboard.press('End');
    await colleague.page.keyboard.press('ArrowRight');
    await colleague.type(words);
    await expect.poll(pageEnd).toBe(before + words.length);
    const row = await rowOfCaret(page);
    await page.keyboard.press(key);
    expect(await rowOfCaret(page), `${key} after a colleague wrote further up`).toBe(row + rows);
    for (let i = 0; i < words.length; i++) await colleague.page.keyboard.press('Backspace');
    await expect.poll(pageEnd).toBe(before);
  }
  await colleague.page.context().close();
  await archive(api, project.id);
  await api.dispose();
});
