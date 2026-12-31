// What is done with a script as a whole: its title page, the page setup, files to take along, and printing.
import { readFileSync } from 'node:fs';
import type { Download, Locator, Page } from '@playwright/test';
import { BEN, OLIVE } from './people';
import { SCRIPT, expect, giveRole, test, type ScriptPage } from './script';

/** Several pages. */
const LONG = Array.from({ length: 12 }, (_, i) => [...SCRIPT, `action: Number ${i + 1}: a ballerina crosses.`]).flat();

const window_ = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });
const fields = (page: Page) => window_(page, 'Title page');
const titleLine = (page: Page) => page.locator('.title-line');
const toast = (page: Page, words: string | RegExp) => page.locator('.toasts').getByText(words);

async function file(page: Page, item: string): Promise<void> {
  await page.getByRole('button', { name: 'File', exact: true }).first().click();
  await page.getByRole('menuitem', { name: item }).click();
}
async function titlePage({ page }: ScriptPage, label: string): Promise<Locator> {
  if (!(await fields(page).isVisible())) await file(page, 'Title page…');
  const field = fields(page).getByLabel(label, { exact: true });
  await field.click();
  return field;
}
/** What is in a field, with "|" where the caret is. */
const sees = (field: Locator) => field.evaluate((el: HTMLTextAreaElement) => `${el.value.slice(0, el.selectionStart)}|${el.value.slice(el.selectionEnd)}`);
const words = async (download: Download) => readFileSync(await download.path(), 'utf8');

test('two people fill in one field of the title page at the same time, and each caret stays beside its letter', async ({ room }) => {
  const { olive, ben } = await room();
  const mine = await titlePage(olive, 'Contact');
  await olive.type('Agency:\nTel.');
  const theirs = await titlePage(ben, 'Contact');
  await expect(theirs).toHaveValue('Agency:\nTel.');
  await mine.press('ArrowUp');
  await mine.press('End');
  await theirs.press('End');
  await Promise.all([olive.type(' Long & Company, London'), ben.type(' 555 1234, ask for Dana')]);
  const both = 'Agency: Long & Company, London\nTel. 555 1234, ask for Dana';
  await expect(mine).toHaveValue(both);
  await expect(theirs).toHaveValue(both);
  expect(await sees(mine)).toBe(both.replace('\n', '|\n'));
  expect(await sees(theirs)).toBe(`${both}|`);
  // It is on the sheet beside the fields, and stored. Whoever does not trust that presses Ctrl+S.
  await expect(fields(ben.page).locator('.sheet')).toContainText('Tel. 555 1234, ask for Dana');
  await expect(fields(olive.page).getByText('Saved', { exact: true })).toBeVisible();
  await olive.page.keyboard.press('ControlOrMeta+s');
  await expect(fields(olive.page).getByText('Saved. Writers Room saves while you type.')).toBeVisible();
  await olive.reads(SCRIPT);
});

test('a word that is being composed in a field stays whole while a colleague types there', async ({ room }) => {
  const { olive, ben } = await room();
  const mine = await titlePage(olive, 'Names');
  await olive.type('Dana ');
  const theirs = await titlePage(ben, 'Names');
  await expect(theirs).toHaveValue('Dana ');
  await theirs.press('Home');
  await Promise.all([ben.type('By: Ben, Cleo and '), olive.compose(['に', 'にほ', 'にほん', 'にほんご', 'にほんごの', 'にほんごのな'], '日本語の名')]);
  await expect(mine).toHaveValue('By: Ben, Cleo and Dana 日本語の名');
  await expect(theirs).toHaveValue('By: Ben, Cleo and Dana 日本語の名');
  await olive.type('!');
  expect(await sees(mine)).toBe('By: Ben, Cleo and Dana 日本語の名!|');
});

test('Undo in the window takes back only what this person wrote on the title page', async ({ room }) => {
  const { olive, ben } = await room();
  await olive.click('The door chimes');
  await olive.type(' Quickly.');
  await olive.page.waitForTimeout(600);
  const title = await titlePage(olive, 'Title');
  await olive.type('Night');
  const theirs = await titlePage(ben, 'Title');
  await expect(theirs).toHaveValue('Night');
  await theirs.press('End');
  await ben.type(' Shift');
  await expect(title).toHaveValue('Night Shift');
  const draft = await titlePage(olive, 'Draft');
  await olive.type('First');
  await olive.page.keyboard.press('ControlOrMeta+z');
  await expect(draft).toHaveValue('');
  await expect(title).toHaveValue('Night Shift');
  await olive.page.keyboard.press('ControlOrMeta+z');
  await expect(title).toHaveValue(' Shift');
  await expect(title).toBeFocused();
  for (let i = 0; i < 3; i++) await olive.page.keyboard.press('ControlOrMeta+z');
  await expect(fields(olive.page).getByText('Nothing to undo here.')).toBeVisible();
  await expect(title).toHaveValue(' Shift');
  await olive.shows('sock. Quickly.');
  await olive.page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(title).toHaveValue('Night Shift');

  // And the script's own Undo knows nothing of the title page.
  await olive.page.keyboard.press('Escape');
  await olive.click('The door chimes');
  await olive.page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => olive.read()).toEqual(SCRIPT);
  await expect(titleLine(olive.page)).toContainText('Night Shift');
});

test('a field that is full says so, and loses nothing without a word', async ({ room }) => {
  const { olive } = await room();
  const title = await titlePage(olive, 'Title');
  await title.fill('one\ntwo\nthree');
  await title.press('Enter');
  const said = fields(olive.page).getByText('There is no more room for this on the title page.', { exact: true });
  await expect(said).toBeVisible();
  await expect(title).toHaveValue('one\ntwo\nthree');
  await olive.type('!');
  await expect(said).toHaveCount(0);
  const credit = await titlePage(olive, 'Line above the names');
  await credit.fill(`Written ${'w'.repeat(60)}`);
  await expect(fields(olive.page).getByText('The end of it was left out.')).toBeVisible();
  await expect(credit).toHaveValue(`Written ${'w'.repeat(52)}`);
});

test('the title page of somebody whose role changes while the window is open, or whose connection goes', async ({ room }) => {
  const { olive, ben } = await room({ prepare: async (page, person) => void (person === BEN && (await page.cutable())) });
  await ben.disconnect();
  await expect(ben.status).toContainText('Offline');
  const names = await titlePage(ben, 'Names');
  await ben.type('Ben Adams');
  await expect(fields(ben.page).getByText('Offline, changes saved locally')).toBeVisible();
  ben.reconnect();
  await expect(fields(ben.page).getByText('Saved', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(titleLine(olive.page)).toContainText('Ben Adams');

  await olive.page.getByRole('button', { name: 'Share', exact: true }).click();
  await giveRole(olive.page, 'Ben', 'reader');
  await expect(names).toHaveCount(0);
  await expect(fields(ben.page).getByRole('alert')).toHaveText('You can still read the title page, but not change it any more.');
  await expect(fields(ben.page).getByRole('button', { name: 'Done' })).toBeFocused();
  await expect(fields(ben.page).locator('.sheet')).toContainText('Ben Adams');
  await ben.page.keyboard.press('Enter');
  await titleLine(ben.page).getByRole('button', { name: 'Show' }).click();
  await expect(fields(ben.page).locator('.sheet')).toContainText('Ben Adams');
  await expect(fields(ben.page).locator('input, textarea')).toHaveCount(0);
});

test('whoever is writing on the title page hears that a colleague has gone back to a version', async ({ room }) => {
  const { olive, ben } = await room();
  await titlePage(ben, 'Names');
  await ben.type('Ben Adams');
  await ben.page.keyboard.press('Escape');
  ben.page.on('dialog', (dialog) => dialog.accept());
  await ben.page.getByRole('button', { name: 'History' }).click();
  const history = ben.page.getByLabel('Version history');
  await history.getByRole('button', { name: 'Name the current version' }).click();
  await history.getByLabel('Draft name').fill('First draft');
  await history.getByRole('button', { name: 'Save' }).click();
  const version = history.locator('.version', { hasText: 'First draft' });
  await expect(version).toBeVisible();
  const names = await titlePage(olive, 'Names');
  await names.fill('Olive Example');
  await expect(titleLine(ben.page)).toContainText('Olive Example');
  await version.getByRole('button', { name: 'Restore' }).click();
  const said = /^Ben .*went back to First draft.*What was there before is in History, under “Before restore”\./;
  await expect(fields(olive.page).getByText(said)).toBeVisible();
  await expect(names).toHaveValue('Ben Adams');
  // The same in passing lies above the window, and not in the dark behind it.
  const toast = olive.page.locator('.toast', { hasText: said });
  await expect(toast).toBeVisible();
  expect(await toast.evaluate((card) => {
    const { left, top, width, height } = card.getBoundingClientRect();
    return card.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  })).toBe(true);
});

test('the line above page 1 is outside of the script, and moves nothing', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  const places = ({ page }: ScriptPage) => page.locator('.paper').evaluate((paper) => [paper.getBoundingClientRect().top, paper.getBoundingClientRect().height, paper.querySelectorAll('.pb-number').length]);
  const top = (page: Page) => page.evaluate(() => (document.querySelector('.paper-scroll')!.scrollTop = 0));
  await top(ben.page);
  await expect(titleLine(ben.page)).toContainText('No title page yet');
  // The pages are laid out a moment after the script is there.
  await expect(ben.page.locator('.pb-number')).not.toHaveCount(0);
  const before = await places(ben);
  await top(olive.page);
  await titleLine(olive.page).getByRole('button', { name: 'Add one' }).click();
  await olive.type('Rinse Cycle');
  await fields(olive.page).getByRole('button', { name: 'Done' }).click();
  await expect(titleLine(ben.page)).toContainText('Title page: Rinse Cycle');
  expect(await places(ben)).toEqual(before);
  await expect(ben.page.locator('.statusbar')).toContainText(/\d pages and a title page/);
  expect(await ben.page.locator('.paper').innerText()).not.toContain('Rinse Cycle');
  // It is as wide as the page, and gone where there are no pages.
  const [line, paper] = await Promise.all([titleLine(ben.page).boundingBox(), ben.page.locator('.paper').boundingBox()]);
  expect(Math.abs(line!.x - paper!.x) + Math.abs(line!.width - paper!.width)).toBeLessThan(2);
  // What somebody looks at stays where it is when the line comes and goes, with the pages or in focus mode.
  await ben.click('Number 6');
  const at = async () => (await (await ben.line('Number 6')).boundingBox())!.y;
  const was = await at();
  await ben.page.getByRole('button', { name: 'Draft', exact: true }).click();
  await expect(titleLine(ben.page)).toHaveCount(0);
  expect(Math.abs((await at()) - was)).toBeLessThan(2);
  await ben.page.getByRole('button', { name: 'Page', exact: true }).click();
  await expect(titleLine(ben.page)).toHaveCount(1);
  expect(Math.abs((await at()) - was)).toBeLessThan(2);
  await ben.page.getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(titleLine(ben.page).getByRole('button')).toHaveCount(0);
  expect((await titleLine(ben.page).boundingBox())!.height).toBe(line!.height);
});

test('Page setup says how many pages there would be, and colleagues hear who has changed it', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  await olive.click('Number 6');
  const pages = async ({ page }: ScriptPage) => /\d+ pages/.exec(await page.locator('.statusbar').innerText())![0];
  const before = await pages(olive);
  await file(ben.page, 'Page setup…');
  const setup = window_(ben.page, 'Page setup');
  await expect(setup.locator('.choice-card').first()).toContainText(before);
  await expect(setup.getByRole('radio', { name: 'Two' })).toBeChecked();
  const promised = /\d+ pages/.exec(await setup.locator('.choice-card').nth(1).innerText())![0];
  expect(promised).not.toBe(before);
  const place = await (await olive.line('action: Number 6'.slice(8))).boundingBox();
  await ben.page.keyboard.press('ArrowDown');
  await setup.getByRole('button', { name: 'Save' }).click();
  await expect(setup).toHaveCount(0);
  await expect(toast(ben.page, `The script now has ${promised}.`)).toBeVisible();
  await expect(toast(olive.page, `Ben has changed the page setup. The script now has ${promised}.`)).toBeVisible();
  expect([await pages(olive), await pages(ben)]).toEqual([promised, promised]);
  expect(Math.abs((await (await olive.line('Number 6')).boundingBox())!.y - place!.y)).toBeLessThan(2);
  await olive.type(' And bows.');
  await ben.shows('Number 6: a ballerina crosses. And bows.');
});

test('a Page setup window that stands open does not set back what a colleague changes', async ({ room }) => {
  const { olive, ben } = await room({ script: LONG });
  await file(olive.page, 'Page setup…');
  const hers = window_(olive.page, 'Page setup');
  await expect(hers.getByRole('radio', { name: 'Two' })).toBeChecked();
  await file(ben.page, 'Page setup…');
  await window_(ben.page, 'Page setup').getByRole('radio', { name: 'One' }).check();
  await window_(ben.page, 'Page setup').getByRole('button', { name: 'Save' }).click();
  await expect(hers.getByRole('radio', { name: 'One' })).toBeChecked();
  await hers.getByRole('button', { name: 'Save' }).click();
  await expect(hers).toHaveCount(0);
  await expect(toast(ben.page, 'Olive has changed the page setup')).toHaveCount(0);
  await file(ben.page, 'Page setup…');
  await expect(window_(ben.page, 'Page setup').getByRole('radio', { name: 'One' })).toBeChecked();
});

test('a PDF waits for the last words, and is saved under the name of the title page', async ({ room }) => {
  const { olive } = await room();
  await titlePage(olive, 'Title');
  await olive.type('Rinse Cycle');
  await titlePage(olive, 'Draft');
  await olive.type('Second draft');
  await olive.page.keyboard.press('Escape');
  await file(olive.page, 'Download…');
  const win = window_(olive.page, /^Download /);
  await expect(win.getByRole('radio', { name: 'PDF' })).toBeFocused();
  await win.getByLabel('A name across every page').check();
  await win.getByRole('button', { name: 'Download' }).click();
  await expect(win.getByRole('alert')).toHaveText('Write the name that stands across every page, or switch that off.');
  await win.getByLabel('Name', { exact: true }).fill('Dana Reed');
  const [download] = await Promise.all([olive.page.waitForEvent('download'), olive.page.keyboard.press('Enter')]);
  expect(download.suggestedFilename()).toBe('Rinse Cycle - Second draft.pdf');
  expect((await words(download)).slice(0, 5)).toBe('%PDF-');
  await expect(win).toHaveCount(0);
  await expect(toast(olive.page, 'The PDF is in your downloads: Rinse Cycle - Second draft.pdf')).toBeVisible();
});

test('a PDF is not made without the last words, unless somebody wants it so', async ({ room }) => {
  let hold = false;
  const { olive } = await room({
    prepare: (page, person) =>
      person === BEN
        ? Promise.resolve()
        : page.page.routeWebSocket(/\/collab/, (connection) => {
            const server = connection.connectToServer();
            server.onMessage((message) => connection.send(message));
            connection.onMessage((message) => void (hold || server.send(message)));
          }),
  });
  await olive.click('Rain. Tomas');
  hold = true;
  await olive.type(' Wet.');
  await file(olive.page, 'Download…');
  const win = window_(olive.page, /^Download /);
  await win.getByRole('button', { name: 'Download' }).click();
  await expect(win.getByRole('button', { name: 'Storing your last words…' })).toBeVisible();
  await expect(win.getByText('The server does not have your last words yet. The PDF would be without them.')).toBeVisible({ timeout: 10_000 });
  await win.getByRole('button', { name: 'Wait' }).click();
  await expect(win.getByRole('button', { name: 'Wait' })).toHaveCount(0);
  await win.getByRole('button', { name: 'Cancel' }).click();
  await file(olive.page, 'Download…');
  await win.getByRole('button', { name: 'Download' }).click();
  const without = win.getByRole('button', { name: 'Download it without them' });
  await expect(without).toBeVisible({ timeout: 10_000 });
  const [download] = await Promise.all([olive.page.waitForEvent('download'), without.click()]);
  expect((await words(download)).slice(0, 5)).toBe('%PDF-');
});

test('without a connection there is no PDF, but every other kind of file, with the last words in it', async ({ room }) => {
  const { olive } = await room({ prepare: async (page, person) => void (person === OLIVE && (await page.cutable())) });
  await olive.disconnect();
  await expect(olive.status).toContainText('Offline');
  await olive.click('Rain. Tomas');
  await olive.type(' Wet.');
  await file(olive.page, 'Download…');
  const win = window_(olive.page, /^Download /);
  await expect(win.getByText('You are offline, so a PDF cannot be made now. The other kinds work, and so does Print.')).toBeVisible();
  await expect(win.getByRole('button', { name: 'Download' })).toHaveAttribute('aria-disabled', 'true');
  for (const [label, ending] of [['Final Draft (.fdx)', 'fdx'], ['Fountain (.fountain)', 'fountain'], ['Plain text (.txt)', 'txt']] as const) {
    if (!(await win.isVisible())) await file(olive.page, 'Download…');
    await win.getByRole('radio', { name: label }).check();
    const [download] = await Promise.all([olive.page.waitForEvent('download'), win.getByRole('button', { name: 'Download' }).click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\d{4}-\\d\\d-\\d\\d\\.${ending}$`));
    expect(await words(download)).toContain('drags a chair under the awning. Wet.');
  }
});

test('a script goes along from its card in the list, also for a Reader', async ({ room }) => {
  const { project, olive, ben } = await room();
  await olive.page.getByRole('button', { name: 'Share', exact: true }).click();
  await giveRole(olive.page, 'Ben', 'reader');
  await ben.page.goto('/');
  const card = ben.page.locator('.project-card', { hasText: project.title }).first();
  await expect(card.locator('.thumb')).toHaveText(project.title);
  for (const [label, ending] of [['PDF', 'pdf'], ['Plain text (.txt)', 'txt']] as const) {
    await card.getByRole('button', { name: `Actions for ${project.title}` }).click();
    await ben.page.getByRole('menuitem', { name: 'Download…' }).click();
    const win = window_(ben.page, `Download ${project.title}`);
    await win.getByRole('radio', { name: label }).check();
    await expect(win.getByRole('button', { name: 'Print' })).toHaveCount(0);
    const [download] = await Promise.all([ben.page.waitForEvent('download'), win.getByRole('button', { name: 'Download' }).click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${ending}$`));
    if (ending === 'txt') expect(await words(download)).toContain('Tomas drags a chair');
    await expect(ben.page.getByText(`is in your downloads: ${download.suggestedFilename()}`)).toBeVisible();
  }
  // What the server says about it is shown when it is meant for people.
  await card.getByRole('button', { name: `Actions for ${project.title}` }).click();
  await ben.page.getByRole('menuitem', { name: 'Download…' }).click();
  await ben.page.route('**/export?*', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'busy', message: 'Writers Room is busy with other PDFs. Try again in a minute.' } }) }));
  const win = window_(ben.page, `Download ${project.title}`);
  await win.getByRole('button', { name: 'Download' }).click();
  await expect(win.getByRole('alert')).toHaveText('Writers Room is busy with other PDFs. Try again in a minute.');
  await ben.page.unrouteAll();
  await ben.page.route('**/export?*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"Something went wrong."}}' }));
  await win.getByRole('button', { name: 'Download' }).click();
  await expect(win.getByRole('alert')).toHaveText('The PDF could not be made. Your script is not affected. Try again.');
});

/** How many sheets of paper a printed PDF has. */
const sheetsOf = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)!.length;

test('printing gives the pages of the page view with the title page, without the tools, wherever it is asked for', async ({ room }) => {
  const { olive } = await room({ script: LONG });
  const { page } = olive;
  await titlePage(olive, 'Title');
  await olive.type('Rinse Cycle');
  await page.keyboard.press('Escape');
  const pages = Number(/(\d+) pages and a title page/.exec(await page.locator('.statusbar').innerText())![1]);
  expect(pages).toBeGreaterThan(5);
  expect(sheetsOf(await page.pdf({ preferCSSPageSize: true }))).toBe(pages + 1);

  // The draft view, focus mode and a window lie over the pages. They are printed all the same.
  await page.getByRole('button', { name: 'Draft', exact: true }).click();
  expect(sheetsOf(await page.pdf({ preferCSSPageSize: true }))).toBe(pages + 1);
  await file(page, 'Download…');
  await window_(page, /^Download /).getByLabel('With the title page').uncheck();
  expect(sheetsOf(await page.pdf({ preferCSSPageSize: true }))).toBe(pages);
  await page.keyboard.press('Escape');

  // What is on the sheets while the browser prints, compared with the page view.
  await page.getByRole('button', { name: 'Page', exact: true }).click();
  const printed = await page.evaluate(() => {
    const letters = (text: string) => text.replace(/\s+/g, '').toLowerCase();
    window.dispatchEvent(new Event('beforeprint'));
    const all = [...document.querySelectorAll<HTMLElement>('.print-sheets .sheet')].map((sheet) => letters(sheet.textContent!));
    window.dispatchEvent(new Event('afterprint'));
    return { all, left: document.querySelectorAll('.print-sheets').length };
  });
  expect(printed.left).toBe(0);
  expect(printed.all).toHaveLength(pages + 1);
  expect(printed.all[0]).toContain('rinsecycle');
  for (const [line] of [['tools'], ['file▾'], ['titlepage:']]) expect(printed.all.join('')).not.toContain(line);

  // The menu asks the browser for the same.
  await page.evaluate(() => void (window.print = () => document.body.setAttribute('data-printed', 'yes')));
  await file(page, 'Print…');
  await expect(page.locator('body')).toHaveAttribute('data-printed', 'yes');
});

test('the File menu can be reached in a narrow window and in focus mode', async ({ room }) => {
  const { olive } = await room({ script: LONG });
  const { page } = olive;
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    await file(page, 'Title page…');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Focus', exact: true }).click();
    // With the keyboard, which goes back to where it was.
    await page.locator('.focus-file').getByRole('button', { name: 'File' }).press('Enter');
    const entry = page.locator('.focus-file').getByRole('menuitem', { name: 'Download…' });
    await entry.press('Enter');
    await expect(window_(page, /^Download /)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(window_(page, /^Download /)).toHaveCount(0);
    await expect(page.locator('.focus-file').getByRole('button', { name: 'File' })).toBeFocused();
    await expect(page.locator('.focus-mode')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.focus-mode')).toHaveCount(0);
  }
});
