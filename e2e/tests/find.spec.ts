// Getting somewhere in a long script: Find and Replace, the lists beside it, and renaming a character.
import type { Locator } from '@playwright/test';
import { OLIVE, cookiesOf } from './people';
import { SCRIPT, ScriptPage, expect, giveRole, test, withLines } from './script';

/** Several pages, so that most of them cannot be seen. Lines that begin with "Number" stand between them. */
const LONG = Array.from({ length: 6 }, (_, i) => [...SCRIPT, `action: Number ${i + 1}: a ballerina crosses.`]).flat();

const count = ({ page }: ScriptPage) => page.getByRole('search').getByRole('status');
const box = ({ page }: ScriptPage) => page.getByRole('textbox', { name: 'Find', exact: true });
const match = ({ page }: ScriptPage) => page.locator('.search-current');
const selected = ({ page }: ScriptPage) => page.evaluate(() => getSelection()!.toString());
const row = ({ page }: ScriptPage, name: string) => page.locator('.list-row', { has: page.locator(`.go[title="${name}"]`) });
const top = ({ page }: ScriptPage) => page.locator('.paper-scroll').evaluate((area) => area.scrollTop);
/** The line that the caret is in. */
const caretLine = ({ page }: ScriptPage) => page.evaluate(() => (getSelection()!.anchorNode as Node | null)?.parentElement?.closest('[data-element]')?.textContent);

/** How far below the upper edge of the window a line is, as a part of its height. */
async function height(script: ScriptPage, line: Locator): Promise<number> {
  const [window, place] = [(await script.page.locator('.paper-scroll').boundingBox())!, (await line.boundingBox())!];
  return (place.y - window.y) / window.height;
}

async function makeReader(olive: ScriptPage, ben: ScriptPage, role: 'reader' | 'commenter'): Promise<void> {
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await giveRole(olive.page, 'Ben', role);
  await olive.page.keyboard.press('Escape');
  await expect(ben.status).toHaveText('Read only');
}

test('Find takes the window to each match, and gives the keyboard back to the script', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  const { page } = ben;
  const { keyboard } = page;
  await ben.click('Twelve machines');
  await keyboard.press('ControlOrMeta+f');
  await ben.type('ballerina');
  await expect(count(ben)).toHaveText('1 of 6');
  await expect(match(ben)).toBeInViewport();
  for (const [press, at] of [['Enter', 2], ['Enter', 3], ['Shift+Enter', 2], ['Shift+Enter', 1], ['Shift+Enter', 6]] as const) {
    await keyboard.press(press);
    await expect(count(ben)).toHaveText(`${at} of 6`);
    await expect(match(ben)).toBeInViewport();
    expect(await match(ben).evaluate((dom) => dom.parentElement!.textContent)).toContain(`Number ${at}`);
    await expect(box(ben)).toBeFocused();
  }
  // The buttons do the same, and leave the keyboard where it is.
  await page.getByRole('button', { name: 'Previous match' }).click();
  await expect(count(ben)).toHaveText('5 of 6');
  await expect(match(ben)).toBeInViewport();
  await expect(box(ben)).toBeFocused();
  await keyboard.press('Escape');
  await expect(page.getByRole('search')).toHaveCount(0);
  expect(await selected(ben)).toBe('ballerina');
  await ben.type('dancer');
  await olive.shows('Number 5: a dancer crosses.');

  // From the caret on, and round at the end.
  await ben.click('Number 3');
  await keyboard.press('ControlOrMeta+f');
  await ben.type('balle');
  await expect(count(ben)).toHaveText('4 of 5');
  await expect(match(ben)).toBeInViewport();
  // Whoever has clicked into the script meanwhile goes on writing there.
  await ben.click('Number 4');
  await keyboard.press('Escape');
  await expect(page.getByRole('search')).toHaveCount(0);
  await ben.type(' Slowly.');
  await olive.shows('Number 4: a ballerina crosses. Slowly.');

  // Those who only read are taken there as well.
  await makeReader(olive, ben, 'reader');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(page.getByLabel('Replace with')).toHaveCount(0);
  await box(ben).fill('ballerina');
  const seen = new Set<string>();
  for (let i = 0; i < 5; i++) {
    await expect(match(ben)).toBeInViewport();
    seen.add((await match(ben).evaluate((dom) => dom.parentElement!.textContent))!);
    await keyboard.press('Enter');
  }
  expect(seen.size).toBe(5);
  await keyboard.press('Escape');
  await expect.poll(() => selected(ben)).toBe('ballerina');
});

test('Esc puts everything back when nobody has gone on to a match, and belongs to the window in front', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG, prepare: (page, person) => (person === OLIVE ? page.cutable() : Promise.resolve()) });
  const { page } = olive;
  const { keyboard } = page;
  await page.locator('.paper-scroll').evaluate((area) => area.scrollTo(0, 60));
  await olive.click('Twelve machines');
  const before = await top(olive);
  await keyboard.press('ControlOrMeta+f');
  await olive.type('Number 5');
  await expect(match(olive)).toBeInViewport();
  expect(await top(olive)).toBeGreaterThan(before + 500);
  await keyboard.press('Escape');
  await expect(page.getByRole('search')).toHaveCount(0);
  await expect.poll(() => top(olive)).toBe(before);
  await olive.type(' Night.');
  await ben.shows('folding table. Night.');

  // A window in front has the keys to itself.
  await keyboard.press('ControlOrMeta+f');
  await olive.type('Tomas');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await keyboard.press('ControlOrMeta+f');
  await keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('search')).toBeVisible();
  // Also when something has changed behind it meanwhile.
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await olive.disconnect();
  await expect(olive.status).toHaveText(/Offline/);
  await keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('search')).toBeVisible();
});

test('Find begins with what is selected, and selects it when it is asked for again', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  const { keyboard } = page;
  await olive.select('awning', 'Rain.');
  await keyboard.press('ControlOrMeta+f');
  await expect(box(olive)).toHaveValue('awning');
  await expect(count(olive)).toHaveText('1 of 1');
  await keyboard.press('ArrowRight');
  await keyboard.press('ControlOrMeta+f');
  await olive.type('tom');
  await expect(box(olive)).toHaveValue('tom');
  // Also with words that are selected in the script by then.
  await olive.select('drags', 'Rain.');
  await keyboard.press('ControlOrMeta+f');
  await expect(box(olive)).toHaveValue('drags');
  await expect(box(olive)).toBeFocused();
  await olive.type('chair');
  await expect(box(olive)).toHaveValue('chair');
  // Several lines are nothing to look for.
  await keyboard.press('Escape');
  await olive.click('Rain.', 'start');
  await keyboard.down('Shift');
  await olive.click('Every business');
  await keyboard.up('Shift');
  await keyboard.press('ControlOrMeta+f');
  await expect(box(olive)).toHaveValue('');
});

test('Replace can go by whole words and capitals, says what it has done, and can be taken back at once', async ({ room }) => {
  const script = ['action: TOM, 60s, waits for Tomas.', 'character: TOM', 'dialogue: Tomorrow, Tom. Bring the tomatoes. Tom!'];
  const { olive, ben } = await room({ script });
  const { page } = olive;
  const { keyboard } = page;
  const [whole, capitals] = [page.getByRole('button', { name: 'Whole words', exact: true }), page.getByRole('button', { name: 'Match case', exact: true })];
  await olive.click('TOM, 60s', 'start');
  await keyboard.press('ControlOrMeta+f');
  await olive.type('tom');
  await expect(count(olive)).toHaveText('1 of 7');
  await expect(whole).toHaveAttribute('aria-pressed', 'false');
  await whole.click();
  await expect(whole).toHaveAttribute('aria-pressed', 'true');
  await expect(count(olive)).toHaveText('1 of 4');
  await expect(box(olive)).toBeFocused();

  // One after the other with Enter in the second box.
  const second = page.getByLabel('Replace with');
  await second.fill('Tim');
  await keyboard.press('Enter');
  await expect(count(olive)).toHaveText('Replaced. 1 of 3');
  await ben.reads(['action: TIM, 60s, waits for Tomas.', ...script.slice(1)]);
  await keyboard.press('Enter');
  await ben.reads(['action: TIM, 60s, waits for Tomas.', 'character: TIM', script[2]!]);
  await expect(second).toBeFocused();
  // Undo in the bar takes back what Replace has done, one after the other, and nothing else.
  await keyboard.press('ControlOrMeta+z');
  await ben.reads(['action: TIM, 60s, waits for Tomas.', ...script.slice(1)]);
  await expect(count(olive)).toHaveText('Taken back. 1 of 3');
  await keyboard.press('ControlOrMeta+z');
  await ben.reads(script);
  await keyboard.press('ControlOrMeta+Shift+z');
  await ben.reads(['action: TIM, 60s, waits for Tomas.', ...script.slice(1)]);
  await keyboard.press('ControlOrMeta+z');
  for (let i = 0; i < 3; i++) await keyboard.press('ControlOrMeta+z');
  await expect(count(olive)).toHaveText('Nothing more to take back. 1 of 4');
  await page.waitForTimeout(300);
  await ben.reads(script);
  await expect(box(olive)).toHaveValue('tom');

  await second.fill('Tim');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await expect(count(olive)).toHaveText('Replaced 4. No more matches');
  await ben.reads(['action: TIM, 60s, waits for Tomas.', 'character: TIM', 'dialogue: Tomorrow, Tim. Bring the tomatoes. Tim!']);
  await expect(second).toBeFocused();
  await keyboard.press('ControlOrMeta+z');
  await ben.reads(script);

  // The choices are remembered. When capitals matter, the new words are put in as they were typed.
  await keyboard.press('Escape');
  await olive.click('TOM, 60s', 'start');
  await keyboard.press('ControlOrMeta+f');
  await expect(whole).toHaveAttribute('aria-pressed', 'true');
  await capitals.click();
  await olive.type('TOM');
  await expect(count(olive)).toHaveText('1 of 2');
  await second.fill('Tim');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await ben.reads(['action: Tim, 60s, waits for Tomas.', 'character: Tim', script[2]!]);
});

test('Find stays with its match while a colleague writes, and the window stays where it is', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  await olive.click('Twelve machines', 'start');
  await olive.page.keyboard.press('ControlOrMeta+f');
  await olive.type('ballerina');
  await olive.page.keyboard.press('Enter');
  await olive.page.keyboard.press('Enter');
  await expect(count(olive)).toHaveText('3 of 6');
  const before = await height(olive, match(olive));
  await ben.click('Number 1');
  await ben.type(' Another ballerina.');
  await ben.page.keyboard.press('Enter');
  await ben.type('And a ballerina.');
  await expect(count(olive)).toHaveText('5 of 8');
  expect(await match(olive).evaluate((dom) => dom.parentElement!.textContent)).toContain('Number 3');
  // The page breaks are worked out a moment later.
  await olive.page.waitForTimeout(400);
  expect(Math.abs((await height(olive, match(olive))) - before)).toBeLessThan(0.02);
  await expect(box(olive)).toBeFocused();
  // The colleague takes the match itself away.
  await ben.select('ballerina', 'Number 3');
  await ben.type('dancer');
  await expect(count(olive)).toHaveText('5 of 7');
  expect(await match(olive).evaluate((dom) => dom.parentElement!.textContent)).toContain('Number 4');
});

test('a click in the list of scenes puts the heading near the top of the window, for everybody', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  const heading = async (script: ScriptPage, i: number) => script.paper.locator(`[data-id="${await script.paper.locator('[data-element=sceneHeading]').nth(i).getAttribute('data-id')}"]`);
  const goes = async (i: number) => {
    const line = await heading(ben, i);
    // It stands out for a moment, because readers have no caret that shows which line is meant.
    const colour = line.evaluate(
      (dom) =>
        new Promise<string>((resolve) => {
          const look = () => (dom.getAnimations().length ? resolve(getComputedStyle(dom).backgroundColor) : requestAnimationFrame(look));
          look();
        }),
    );
    await ben.scenes.nth(i).click();
    await expect.poll(() => height(ben, line)).toBeGreaterThan(0);
    expect(await height(ben, line)).toBeLessThan(0.5);
    expect(await colour).not.toBe('rgba(0, 0, 0, 0)');
    await expect(ben.scenes.nth(i)).toHaveAttribute('aria-current', 'true');
  };
  for (const i of [9, 3, 12]) await goes(i);
  await expect(ben.paper).toBeFocused();
  await ben.type('x');
  await olive.shows('xINT. LAUNDROMAT - NIGHT');
  await ben.page.keyboard.press('Backspace');

  // Also while the keyboard is in the field of Find.
  await ben.page.keyboard.press('ControlOrMeta+f');
  await ben.type('sock');
  await goes(9);
  await expect(ben.paper).toBeFocused();
  await ben.page.keyboard.press('Escape');

  // With the keyboard: Tab goes to one row, the arrow keys to the others.
  await ben.page.getByRole('tab', { name: 'Locations' }).focus();
  await ben.page.keyboard.press('Tab');
  await expect(ben.scenes.nth(9)).toBeFocused();
  for (const key of ['ArrowUp', 'ArrowUp', 'ArrowDown', 'Enter']) await ben.page.keyboard.press(key);
  await expect(ben.scenes.nth(8)).toBeFocused();
  await expect.poll(async () => height(ben, await heading(ben, 8))).toBeLessThan(0.5);
  await ben.page.keyboard.press('End');
  await expect(ben.scenes.last()).toBeFocused();
  await ben.page.keyboard.press('Tab');
  expect(await ben.page.evaluate(() => Boolean(document.activeElement?.closest('.sidebar')))).toBe(false);

  for (const role of ['commenter', 'reader'] as const) {
    await makeReader(olive, ben, role);
    for (const i of [2, 13, 5]) await goes(i);
  }
});

test('after a scene has been dragged, the keyboard is in the script', async ({ room }) => {
  const { olive, ben } = await room();
  await olive.click('Rain. Tomas drags');
  await olive.moveScene('NADIA', 'EXT. LAUNDROMAT');
  const moved = [...SCRIPT.slice(0, 6), ...SCRIPT.slice(10), ...SCRIPT.slice(6, 10)];
  await ben.reads(moved);
  await expect(olive.paper).toBeFocused();
  await olive.page.keyboard.press('ControlOrMeta+z');
  await ben.reads(SCRIPT);
});

test('a character or a place in the list leads to its next line, and says which one it is', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  const { page } = ben;
  const will = row(ben, 'WILL');
  await ben.click('Number 2');
  await page.getByRole('tab', { name: 'Characters' }).click();
  await expect(will).toContainText('6 cues');
  for (const at of [3, 4, 5, 6, 1, 2]) {
    await will.getByRole('button', { name: /^WILL/ }).click();
    await expect(will).toContainText(`${at} of 6`);
    const cue = ben.paper.locator('[data-element=character]', { hasText: /^WILL$/ }).nth(at - 1);
    await expect(cue).toBeInViewport();
    await expect(ben.paper).toBeFocused();
    expect(await caretLine(ben)).toBe('WILL');
  }
  // From the caret, once that is somewhere else.
  await ben.click('Number 4');
  await expect(will).toContainText('6 cues');
  await will.getByRole('button', { name: /^WILL/ }).click();
  await expect(will).toContainText('5 of 6');
  // A colleague puts another one in above.
  await olive.click('Number 1');
  await olive.page.keyboard.press('Enter');
  await olive.setElement('character');
  await olive.type('will');
  await expect(will).toContainText('6 of 7');
  await olive.click('Number 1');

  // With the keyboard, which stays in the list.
  await page.getByRole('tab', { name: 'Locations' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  const place = row(ben, 'LAUNDROMAT');
  await expect(place.getByRole('button')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const flat = row(ben, "NADIA'S APARTMENT");
  await expect(flat.getByRole('button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(flat).toContainText('6 of 6');
  await page.keyboard.press('Enter');
  await expect(flat).toContainText('1 of 6');
  await expect(flat.getByRole('button')).toBeFocused();
  await expect(page.locator('.sidebar').getByRole('status')).toHaveText("NADIA'S APARTMENT, 1 of 6");

  // Readers have no caret, but it goes on for them as well.
  await makeReader(olive, ben, 'reader');
  await page.getByRole('tab', { name: 'Characters' }).click();
  await expect(page.getByRole('button', { name: /^Rename/ })).toHaveCount(0);
  const seen = new Set<string>();
  for (let i = 0; i < 7; i++) {
    await will.getByRole('button').click();
    await expect(will).toContainText('of 7');
    const at = Number(/(\d) of 7/.exec(await will.innerText())![1]);
    await expect(ben.paper.locator('[data-element=character]', { hasText: /^will$/i }).nth(at - 1)).toBeInViewport();
    seen.add(`${at} ${await top(ben)}`);
  }
  expect(new Set([...seen].map((each) => each.split(' ')[0])).size).toBe(7);
  expect(new Set([...seen].map((each) => each.split(' ')[1])).size).toBeGreaterThan(3);
});

test('renaming a character shows what changes, leaves ordinary words alone, and is one step for Undo', async ({ room }) => {
  const script = withLines(SCRIPT, 'dialogue: You will', 'action: Will waits. She looks at Will.', 'character: YOUNG WILL', 'dialogue: Will you?', 'character: WILL & TOMAS (O.S.)', 'dialogue: WILL’s car!');
  const { olive, ben } = await room({ script });
  const { page } = olive;
  await olive.click('Rain. Tomas drags');
  await page.getByRole('tab', { name: 'Characters' }).click();
  const rename = row(olive, 'WILL').getByRole('button', { name: 'Rename WILL' });
  // It can be reached with the keyboard, and be seen then.
  await row(olive, 'WILL').getByRole('button', { name: /^WILL/ }).focus();
  await page.keyboard.press('Tab');
  await expect(rename).toBeFocused();
  await expect(rename).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Rename WILL' });
  await expect(dialog.getByLabel('New name')).toBeFocused();
  await expect(dialog).toContainText('The one cue changes.');
  const ticks = () => dialog.getByRole('checkbox').evaluateAll((all) => all.map((box) => `${(box as HTMLInputElement).checked ? '+' : '-'} ${box.closest('li')!.querySelector('.words-around')!.textContent}`));
  const asked = [
    '- YOUNG WILL',
    '+ WILL & TOMAS (O.S.)',
    '- Unpacked boxes. A will on the kitchen counter under a mug.',
    '- You will have to read it eventually.',
    '- Will waits. She looks at Will.',
    '+ Will waits. She looks at Will.',
    '- Will you?',
    '+ WILL’s car!',
  ];
  expect(await ticks()).toEqual(asked);
  const go = dialog.getByRole('button', { name: /^Rename in/ });
  await expect(go).toBeDisabled();
  await olive.type('will');
  await expect(dialog.getByText('That is the name already.')).toBeVisible();
  await expect(go).toBeDisabled();
  await dialog.getByLabel('New name').fill('tomas');
  await expect(dialog.getByText('There already is a TOMAS, with 2 cues.')).toBeVisible();
  await dialog.getByLabel('New name').fill('bill');
  await expect(dialog).toContainText('WILL becomes BILL, and Will becomes Bill.');
  await expect(go).toHaveText('Rename in 4 places');
  await dialog.getByRole('button', { name: 'None' }).click();
  await expect(go).toHaveText('Rename in 1 place');
  await dialog.getByRole('button', { name: 'All' }).click();
  await expect(go).toHaveText('Rename in 9 places');
  // Esc changes nothing, and the keyboard goes back to the button.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(rename).toBeFocused();
  await ben.reads(script);

  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel('New name')).toBeFocused();
  expect(await ticks()).toEqual(asked);
  await olive.type('bill');
  // "Will waits."
  await dialog.getByRole('checkbox').nth(4).check();
  // Meanwhile a colleague writes above that, in another line and in this one.
  await ben.click('Twelve machines');
  await ben.type(' Then Will comes in.');
  await expect.poll(async () => (await ticks())[2]).toBe('+ …OKORO, 34, sits on a folding table. Then Will comes in.');
  expect((await ticks())[5]).toBe('+ Will waits. She looks at Will.');
  await expect(go).toHaveText('Rename in 6 places');
  await dialog.getByLabel('New name').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText('WILL is now BILL. 6 places changed.');
  const changed = { 'character: WILL': 'character: BILL', 'action: Will waits.': 'action: Bill waits. She looks at Bill.', 'character: WILL & TOMAS (O.S.)': 'character: BILL & TOMAS (O.S.)', 'dialogue: WILL’s car!': 'dialogue: BILL’s car!' };
  const written = script.map((line) => (line.startsWith('action: Twelve') ? `${line} Then Will comes in.` : line));
  await ben.reads(
    written.map((line) => changed[line as 'character: WILL'] ?? (line.startsWith('action: Will') ? changed['action: Will waits.'] : line.replace('Then Will', 'Then Bill'))),
  );
  // The keyboard is in the script, so Undo works at once.
  await expect(olive.paper).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await ben.reads(written);
});

test('the window for renaming follows what colleagues do, and holds hundreds of places', async ({ room }) => {
  const lines = Array.from({ length: 320 }, (_, i) => `action: Then Nora counts to ${i}.`);
  const { olive, ben } = await room({ script: ['character: NORA', 'dialogue: One.', ...lines] });
  const { page } = olive;
  await page.getByRole('tab', { name: 'Characters' }).click();
  await row(olive, 'NORA').hover();
  await page.getByRole('button', { name: 'Rename NORA' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox')).toHaveCount(320);
  await olive.type('Ida');
  // The list scrolls, and the buttons below it stay in sight.
  const go = dialog.getByRole('button', { name: /^Rename in/ });
  await expect(go).toBeInViewport({ ratio: 1 });
  await expect(go).toHaveText('Rename in 321 places');
  await dialog.getByRole('checkbox').last().uncheck();
  await expect(go).toBeInViewport({ ratio: 1 });
  // A colleague gives the only cue to somebody else.
  await ben.select('NORA');
  await ben.type('Mia');
  await expect(dialog).toContainText('Nobody in the script is called NORA any more.');
  await expect(go).toBeDisabled();
  await ben.page.keyboard.press('ControlOrMeta+z');
  await ben.shows('NORA');
  await expect(go).toBeEnabled();
  await go.click();
  await olive.shows('Then Ida counts to 318.');
  await ben.reads(['character: IDA', 'dialogue: One.', ...lines.slice(0, -1).map((line) => line.replace('Nora', 'Ida')), lines.at(-1)!]);

  // Whoever may not write any more has no window for it.
  await ben.page.getByRole('tab', { name: 'Characters' }).click();
  await row(ben, 'IDA').hover();
  await ben.page.getByRole('button', { name: 'Rename IDA' }).click();
  await expect(ben.page.getByRole('dialog')).toBeVisible();
  await makeReader(olive, ben, 'reader');
  await expect(ben.page.getByRole('dialog')).toHaveCount(0);
});

test('on a touch screen everything in the lists can be seen', async ({ room, browser }) => {
  const { project } = await room();
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 1180, height: 820 } });
  await context.addCookies(cookiesOf(OLIVE));
  const tablet = new ScriptPage(await context.newPage());
  await tablet.open(project);
  await tablet.page.getByRole('tab', { name: 'Characters' }).tap();
  await expect(tablet.page.getByRole('button', { name: 'Rename WILL' })).toHaveCSS('opacity', '1');
  await expect(tablet.page.getByRole('button', { name: 'Rename WILL' })).toBeInViewport({ ratio: 1 });
  await context.close();
});

test('an empty script, and names that are far too long', async ({ room }) => {
  const { olive } = await room({ script: [] });
  const { page } = olive;
  await page.keyboard.press('ControlOrMeta+f');
  await olive.type('tom');
  await expect(count(olive)).toHaveText('No matches');
  await page.keyboard.press('Enter');
  await page.getByLabel('Replace with').fill('tim');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Replace all' }).click({ force: true });
  await expect(count(olive)).toHaveText('No matches');
  await page.keyboard.press('Escape');
  await expect(olive.paper).toBeFocused();
  for (const tab of ['Characters', 'Locations']) {
    await page.getByRole('tab', { name: tab }).click();
    await expect(page.locator('.sidebar .hint')).toBeVisible();
  }

  const name = 'THE EXTRAORDINARILY LONG-WINDED '.repeat(5) + 'GENTLEMANWITHOUTASINGLESPACE'.repeat(5);
  const place = 'A HALL OF MIRRORS '.repeat(12).trim();
  await olive.paste([`sceneHeading: INT. ${place} - DAY`, `action: Here comes ${name}.`, `character: ${name}`, 'dialogue: Hello.']);
  const fits = () => page.locator('.sidebar').evaluate((list) => [...list.querySelectorAll('*')].every((each) => each.getBoundingClientRect().right <= list.getBoundingClientRect().right));
  for (const tab of ['Scenes', 'Locations', 'Characters']) {
    await page.getByRole('tab', { name: tab }).click();
    await expect(page.locator('.sidebar :is(.scene-item, .list-row)')).toHaveCount(1);
    expect(await fits()).toBe(true);
  }
  await page.locator('.list-row').hover();
  await page.getByRole('button', { name: /^Rename/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  expect(await dialog.evaluate((window) => window.scrollWidth <= window.clientWidth)).toBe(true);
  expect((await dialog.boundingBox())!.width).toBeLessThan(1000);
  await dialog.getByLabel('New name').fill('Al');
  await dialog.getByRole('button', { name: 'Rename in 2 places' }).click();
  await olive.reads([`sceneHeading: INT. ${place} - DAY`, 'action: Here comes AL.', 'character: AL', 'dialogue: Hello.']);
});
