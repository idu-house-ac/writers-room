// Writing with the keyboard: suggestions, headings, Tab, cutting and pasting, Undo, and where the page is meanwhile.
import { SCRIPT, expect, test, withLines, type ScriptPage } from './script';

const LAST = SCRIPT.at(-1)!;
/** So long that only a part of it fits into the window. */
const LONG = Array.from({ length: 6 }, () => SCRIPT).flat();

/** Clicks behind the last word of the script. */
async function toTheEnd({ lines, page }: ScriptPage): Promise<void> {
  const { width, height } = (await lines.last().boundingBox())!;
  await lines.last().click({ position: { x: width - 2, y: height - 4 } });
  await page.waitForTimeout(100);
}

/** An empty line at the end of the script, in which somebody is about to speak. */
async function newCue(page: ScriptPage): Promise<void> {
  await toTheEnd(page);
  await page.page.keyboard.press('Enter');
  await page.page.keyboard.press('Tab');
}

const list = (page: ScriptPage) => page.page.getByRole('listbox', { name: 'Suggestions' });
const picked = (page: ScriptPage) => list(page).getByRole('option', { selected: true });

test('a short name is never exchanged for a longer one', async ({ room }) => {
  const { olive, ben } = await room({ script: withLines(SCRIPT, 'dialogue: One of', 'character: TOM', 'dialogue: Which one?') });
  const { keyboard } = olive.page;
  await newCue(olive);
  await olive.type('tom');
  await expect(list(olive).getByRole('option')).toHaveCount(2);
  await expect(picked(olive)).toHaveText('TOM');
  await keyboard.press('Enter');
  await olive.type('Mine.');
  await expect.poll(async () => (await ben.read()).slice(-2).map((line) => line.toLowerCase())).toEqual(['character: tom', 'dialogue: mine.']);

  // Somebody new, whose name is the beginning of another one: the way to keep it is in the list, and Esc.
  await keyboard.press('Enter');
  await keyboard.press('Tab');
  await olive.type('wil');
  await expect(picked(olive)).toHaveText('WILL');
  await expect(list(olive).getByRole('option').last()).toHaveText(/^WIL.*new name/);
  await keyboard.press('ArrowUp');
  await keyboard.press('Enter');
  await olive.type('Hers.');
  await expect.poll(async () => (await ben.read()).slice(-2).map((line) => line.toLowerCase())).toEqual(['character: wil', 'dialogue: hers.']);
});

test('a heading is written to its end with suggestions, also without the dots', async ({ room }) => {
  const { olive, ben } = await room();
  const { keyboard } = olive.page;
  await olive.click(LAST.replace('dialogue: ', ''));
  await keyboard.press('Enter');
  await olive.type('int laund');
  await expect(picked(olive)).toHaveText('LAUNDROMAT');
  await keyboard.press('Enter');
  await expect(list(olive)).toBeVisible();
  await expect(picked(olive)).toHaveCount(0);
  await olive.type('n');
  await expect(picked(olive)).toHaveText('NIGHT');
  await keyboard.press('Enter');
  await olive.type('Steam.');
  await ben.reads([...SCRIPT, 'sceneHeading: int. LAUNDROMAT - NIGHT', 'action: Steam.']);
});

test('a scene and an answer that are written between older lines leave those as they are', async ({ room }) => {
  const { olive, ben } = await room();
  const { keyboard } = olive.page;
  await olive.click('Twelve machines');
  await keyboard.press('Enter');
  await olive.type('int. laundromat - n');
  await expect(picked(olive)).toHaveText('NIGHT');
  await keyboard.press('Enter');
  await olive.type('Later.');
  await keyboard.press('Enter');
  await keyboard.press('Tab');
  await olive.type('wil');
  await expect(picked(olive)).toHaveText('WILL');
  await keyboard.press('Enter');
  await olive.type('Hello?');
  const scene = ['sceneHeading: int. laundromat - NIGHT', 'action: Later.', 'character: WILL', 'dialogue: Hello?'];
  const longer = withLines(SCRIPT, 'action: Twelve', ...scene);
  await ben.reads(longer);

  // An older name that is changed: Enter goes to what that person says.
  await olive.click('TOMAS (V.O.)');
  for (let i = 0; i < 'TOMAS (V.O.)'.length; i++) await keyboard.press('Backspace');
  await olive.type('nadia');
  await keyboard.press('Enter');
  await olive.type('So. ');
  const changed: Record<string, string> = { 'character: TOMAS (V.O.)': 'character: nadia', 'dialogue: Every business has a moment when it becomes a family.': 'dialogue: So. Every business has a moment when it becomes a family.' };
  await ben.reads(longer.map((line) => changed[line] ?? line));
});

test('Backspace brings back what was typed in place of a suggestion, also while a colleague writes', async ({ room }) => {
  const { olive, ben } = await room();
  const { keyboard } = olive.page;
  await newCue(olive);
  await olive.type('tom');
  await expect(picked(olive)).toHaveText('TOMAS');
  await keyboard.press('Enter');
  await ben.click('Rain. Tomas drags');
  await ben.type(' And another.');
  await olive.shows('And another.');
  expect((await olive.read()).slice(-2)).toEqual(['character: TOMAS', 'dialogue: ']);
  await keyboard.press('Backspace');
  await expect.poll(async () => (await ben.read()).slice(-1)).toEqual(['character: tom']);
  await olive.type('my');
  await keyboard.press('Enter');
  await olive.type('Me.');
  await expect.poll(async () => (await ben.read()).slice(-2)).toEqual(['character: tommy', 'dialogue: Me.']);
});

test('the whole list of suggestions can be seen at the end of a long script, and a colleague does not change the choice', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  await newCue(olive);
  await olive.type('t');
  await olive.page.keyboard.press('Backspace');
  await olive.type('t');
  await expect(list(olive)).toBeVisible();
  const box = (await list(olive).boundingBox())!;
  const line = (await olive.lines.last().boundingBox())!;
  const { height } = olive.page.viewportSize()!;
  expect(box.y).toBeGreaterThan(0);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
  expect(box.y + box.height <= line.y + 1 || box.y >= line.y + line.height - 1, 'the list covers the line').toBe(true);
  // As much of the script is left below the line that somebody writes in.
  expect(height - (line.y + line.height)).toBeGreaterThan(90);

  await olive.page.keyboard.press('Escape');
  await expect(list(olive)).toHaveCount(0);
  await olive.page.keyboard.press('Backspace');
  await olive.page.waitForTimeout(100);
  await olive.type('w');
  await olive.page.keyboard.press('ArrowDown');
  const choice = (await picked(olive).textContent())!;
  await ben.click('INT. LAUNDROMAT');
  await ben.type(' LATER');
  await olive.shows('NIGHT LATER');
  await expect(picked(olive)).toHaveText(choice);
});

test('after a click on a button one goes on writing', async ({ room }) => {
  const { olive, ben } = await room();
  const { page } = olive;
  await olive.click('Unpacked boxes');
  let written = 'action: Unpacked boxes. A will on the kitchen counter under a mug.';
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  for (const [i, name] of ['Draft', 'Page', 'Zoom in', 'Zoom out', 'Light', 'Dark', 'Bold', 'Bold', /^Comments/, 'History', 'Italic', 'Italic'].entries()) {
    await button(name).first().click();
    await olive.type(` ${i}`);
    written += ` ${i}`;
    await ben.reads(SCRIPT.map((line) => (line.startsWith('action: Unpacked') ? written : line)));
  }
  // The list of elements, too, and the keys that take things back.
  await page.getByRole('button', { name: /^Element: / }).click();
  await page.getByRole('menuitemradio', { name: 'Shot' }).click();
  await ben.reads(SCRIPT.map((line) => (line.startsWith('action: Unpacked') ? written.replace('action', 'shot') : line)));
  await page.keyboard.press('ControlOrMeta+z');
  await ben.reads(SCRIPT.map((line) => (line.startsWith('action: Unpacked') ? written : line)));
  // Esc closes the open list and nothing else.
  await button('Focus').click();
  await expect(button('Share')).toBeHidden();
  await olive.type('!');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await olive.type('w');
  await expect(list(olive)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list(olive)).toHaveCount(0);
  await expect(button('Share')).toBeHidden();
  await button('Leave focus mode').click();
  await expect(button('Share')).toBeVisible();
  await olive.type('ENDY');
  await ben.shows('wENDY');
});

test('buttons that are on look on', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  await olive.select('Unpacked');
  for (const name of ['Bold', 'Italic', 'Underline']) {
    const button = page.getByRole('button', { name, exact: true });
    const look = () => button.evaluate((dom) => getComputedStyle(dom).backgroundColor + getComputedStyle(dom).borderColor);
    await page.mouse.move(0, 0);
    const off = await look();
    await button.click();
    await page.mouse.move(0, 0);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(await look()).not.toBe(off);
  }
});

test('Tab changes all lines that are selected, and Shift+Enter keeps the element', async ({ room }) => {
  const { olive, ben } = await room();
  const { keyboard } = olive.page;
  await olive.click('Twelve machines', 'start');
  await keyboard.down('Shift');
  await olive.click('The door chimes');
  await keyboard.up('Shift');
  await keyboard.press('Tab');
  await ben.reads(SCRIPT.map((line) => (/^action: (Twelve|The door)/.test(line) ? line.replace('action', 'character') : line)));
  await keyboard.press('Shift+Tab');
  await ben.reads(SCRIPT);

  await olive.click('Twelve machines', 'start');
  await keyboard.down('Shift');
  await olive.click('One of yours');
  await keyboard.up('Shift');
  await keyboard.press('Tab');
  await expect(olive.page.getByText('The selected lines are different elements.')).toBeVisible();
  await expect(olive.paper).toBeFocused();
  await ben.reads(SCRIPT);

  await olive.click('One of yours');
  await keyboard.press('Shift+Enter');
  await olive.type('Two.');
  await ben.reads(withLines(SCRIPT, 'dialogue: One of', 'dialogue: Two.'));
  // In front of a finished speech, a bracket makes a line of its own.
  await olive.click('Two.', 'start');
  await olive.type('(beat');
  await ben.reads(withLines(SCRIPT, 'dialogue: One of', 'parenthetical: (beat)', 'dialogue: Two.'));
});

test('a scene that is cut and pasted keeps its heading, and leaves nothing behind', async ({ room }) => {
  const { olive, ben } = await room();
  const { page } = olive;
  const { keyboard } = page;
  const scene = SCRIPT.slice(6, 10);
  await olive.click('EXT. LAUNDROMAT', 'start');
  await keyboard.down('Shift');
  await olive.click('Every business');
  await keyboard.up('Shift');
  await keyboard.press('ControlOrMeta+x');
  await ben.reads([...SCRIPT.slice(0, 6), ...SCRIPT.slice(10)]);
  await expect(olive.scenes).toHaveCount(2);

  // Behind the last line.
  await olive.click(LAST.replace('dialogue: ', ''));
  await keyboard.press('ControlOrMeta+v');
  const moved = [...SCRIPT.slice(0, 6), ...SCRIPT.slice(10), ...scene];
  await ben.reads(moved);
  await expect(olive.scenes).toHaveCount(3);
  await keyboard.press('ControlOrMeta+z');
  await ben.reads([...SCRIPT.slice(0, 6), ...SCRIPT.slice(10)]);
  // In front of the first one.
  await olive.click('INT. LAUNDROMAT', 'start');
  await keyboard.press('ControlOrMeta+v');
  await ben.reads([...scene, ...SCRIPT.slice(0, 6), ...SCRIPT.slice(10)]);
  await keyboard.press('ControlOrMeta+z');
  await keyboard.press('ControlOrMeta+z');
  await ben.reads(SCRIPT);

  // Enter in front of a heading does not make another scene.
  await olive.click('EXT. LAUNDROMAT', 'start');
  await keyboard.press('Enter');
  await ben.reads(withLines(SCRIPT, 'dialogue: One of', 'action: '));
  await expect(olive.scenes).toHaveCount(3);
  await expect(page.locator('.statusbar')).toContainText('3 scenes');
});

test('Undo goes back sentence by sentence, and shows what it changes', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  const { page } = olive;
  await page.locator('.paper-scroll').evaluate((area) => area.scrollTo(0, 0));
  const first = LONG.map((line, i) => (i === 1 ? `${line} She waits. She hums` : line));
  await olive.lines.nth(1).click({ position: { x: 1, y: 4 } });
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await olive.click('Twelve machines');
  await page.keyboard.type(' She waits. She hums', { delay: 5 });
  await ben.reads(first);
  await page.locator('.paper-scroll').evaluate((area) => area.scrollTo(0, area.scrollHeight));
  await expect(olive.lines.nth(1)).not.toBeInViewport();
  await page.keyboard.press('ControlOrMeta+z');
  await ben.reads(LONG.map((line, i) => (i === 1 ? `${line} She waits.` : line)));
  await expect(olive.lines.nth(1)).toBeInViewport();
  await page.keyboard.press('ControlOrMeta+z');
  await ben.reads(LONG);
  await page.locator('.paper-scroll').evaluate((area) => area.scrollTo(0, area.scrollHeight));
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await ben.reads(LONG.map((line, i) => (i === 1 ? `${line} She waits.` : line)));
  await expect(olive.lines.nth(1)).toBeInViewport();
});

test('Undo leaves the window alone when what it changes can be seen already', async ({ room }) => {
  const script = LONG.map((line, i) => (i === LONG.length - 5 ? line.replace(/\.$/, ' and a granite slab.') : line));
  const row = script.findIndex((line) => line.includes('granite slab'));
  const { olive, ben } = await room({ script });
  const { page } = olive;
  const area = page.locator('.paper-scroll');
  await area.evaluate((el) => el.scrollTo(0, 0));
  await olive.click('Twelve machines');
  await page.keyboard.press('ControlOrMeta+f');
  await page.getByPlaceholder('Find', { exact: true }).fill('slab');
  await page.getByPlaceholder('Replace with').fill('table');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await ben.shows('granite table');
  await page.getByPlaceholder('Replace with').press('Escape');
  const line = olive.lines.nth(row);
  await line.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const { y } = (await line.boundingBox())!;
  for (const [key, words] of [['ControlOrMeta+z', 'granite slab'], ['ControlOrMeta+Shift+z', 'granite table']] as const) {
    await page.keyboard.press(key);
    await ben.shows(words);
    await page.waitForTimeout(300);
    expect(Math.abs((await line.boundingBox())!.y - y), key).toBeLessThan(2);
  }
});

test('the line that somebody writes in is never at the edge of the window', async ({ room }) => {
  const { olive } = await room({ script: LONG });
  const { page } = olive;
  await toTheEnd(olive);
  const below = () =>
    page.evaluate(() => {
      const caret = getSelection()!.getRangeAt(0).getBoundingClientRect();
      const { bottom } = caret.height ? caret : (getSelection()!.anchorNode as Element).getBoundingClientRect();
      return document.querySelector('.paper-scroll')!.getBoundingClientRect().bottom - bottom;
    });
  const pages = await page.locator('.page-break').count();
  // Over the end of a page, and on.
  for (let i = 0; i < 40 && (await page.locator('.page-break').count()) < pages + 1; i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(170);
    expect(await below(), `after ${i} lines`).toBeGreaterThan(80);
    await page.keyboard.type('x');
    expect(await below(), `after ${i} lines and a letter`).toBeGreaterThan(80);
  }
  expect(await page.locator('.page-break').count()).toBe(pages + 1);
});

test('the script can be left and passed through without a mouse', async ({ room }) => {
  const { olive, ben } = await room();
  const { page } = olive;
  const { keyboard } = page;
  await olive.click('Unpacked boxes');
  await expect(page.getByText('Esc, then Tab leaves the script')).toBeVisible();
  await keyboard.press('Escape');
  await expect(page.getByText('Tab now leaves the script')).toBeVisible();
  await keyboard.press('Shift+Tab');
  await expect(olive.paper).not.toBeFocused();
  // In again, and through.
  await keyboard.press('Tab');
  await expect(olive.paper).toBeFocused();
  await keyboard.press('Tab');
  await expect(olive.paper).not.toBeFocused();
  await keyboard.press('Shift+Tab');
  await expect(olive.paper).toBeFocused();
  await keyboard.press('Shift+Tab');
  await expect(olive.paper).not.toBeFocused();
  await page.waitForTimeout(300);
  await ben.reads(SCRIPT);
  // Whoever does something there is writing.
  await keyboard.press('Tab');
  await keyboard.press('ArrowRight');
  await keyboard.press('ArrowLeft');
  await keyboard.press('Tab');
  await expect(olive.paper).toBeFocused();

  // Also behind a name, where Esc has no list to close.
  await olive.click('WILL');
  await olive.type(' SMITH');
  await expect(list(olive)).toHaveCount(0);
  await keyboard.press('Escape');
  await keyboard.press('Tab');
  await expect(olive.paper).not.toBeFocused();
});

test('Save, and the comment key of a Mac', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  await olive.select('Unpacked');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByText('Saved. Writers Room saves while you type.')).toBeVisible();
  // There Option makes another letter of it.
  await olive.paper.evaluate((paper) => paper.dispatchEvent(new KeyboardEvent('keydown', { key: 'µ', code: 'KeyM', metaKey: true, altKey: true, bubbles: true, cancelable: true })));
  await expect(page.getByPlaceholder('Comment on this selection.')).toBeVisible();
});

test('windows that open have the keyboard, and what is typed there never reaches the script', async ({ room }) => {
  const { olive, ben } = await room();
  const { page } = olive;
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await page.getByRole('button', { name: 'Name the current version' }).click();
  await page.getByLabel('Draft name').fill('One');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Preview' })).not.toHaveCount(0);
  await olive.click('Unpacked boxes');
  for (const name of ['Share', 'Compare with the script as it is now', 'Preview']) {
    await page.getByRole('button', { name, exact: true }).or(page.getByTitle(name, { exact: true })).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect.poll(() => dialog.evaluate((box) => box.contains(document.activeElement)), name).toBe(true);
    await page.keyboard.type('xyz');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(olive.paper, `after ${name}`).toBeFocused();
  }
  await page.waitForTimeout(300);
  await ben.reads(SCRIPT);
});
