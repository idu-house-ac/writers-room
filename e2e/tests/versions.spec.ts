// What an earlier version looks like: as pages, compared with another one, and on paper.
import type { APIRequestContext, Page } from '@playwright/test';
import { OLIVE, archive, connect, post, type Project } from './people';
import { expect, test as base, type ScriptPage } from './script';

type Mark = 'bold' | 'italic' | 'underline';
interface Line {
  id: string;
  element: string;
  runs: { text: string; marks?: Mark[] }[];
}
let ids = 0;
/** "action: The *bell* rings." In the words between the stars is the mark. */
function line(text: string, mark: Mark = 'bold'): Line {
  const [, element, words] = /^(\w+): (.*)$/.exec(text)!;
  return { id: `line${++ids}`, element: element!, runs: words!.split('*').flatMap((part, i) => (!part ? [] : [i % 2 ? { text: part, marks: [mark] } : { text: part }])) };
}

const TITLE_PAGE = { title: 'The Long Night', authors: 'Dana Reed', draft: 'First draft', contact: 'Agency\n2 Road' };
const HEADING = line('sceneHeading: int. laundromat - night');
const CUE = line('character: TOMAS');
const EARLIER = [
  HEADING,
  line('action: Twelve machines, one running.'),
  line('action: The door chimes. Tomas *enters* with a single sock.', 'italic'),
  CUE,
  line('parenthetical: (holding it up)'),
  line('dialogue: One of yours has the other half of my life in it.'),
];
const NOW = [
  HEADING,
  line('action: Twelve machines, *one running.*'),
  line('action: The door chimes. Tomas *enters* with a wet sock.', 'italic'),
  CUE,
  line('dialogue: One of yours has the other half of my life in it.'),
  line('action: Rain.'),
];

/** So many short scenes, each with words that are nowhere else. */
const scenes = (count: number) => Array.from({ length: count }, (_, i) => [line(`sceneHeading: EXT. STREET ${i + 1} - DAY`), line(`action: Somebody waits at the corner number ${i + 1}, and nobody comes.`)]).flat();

interface Fixtures {
  /** A script of Olive's, open in front of her with its history. `earlier` is a version of it with the name "Draft 1". */
  script: (options?: { earlier?: Line[]; now?: Line[]; titlePage?: object | null }) => Promise<{ project: Project; api: APIRequestContext; olive: ScriptPage; page: Page }>;
}

const test = base.extend<Fixtures>({
  script: async ({ playwright, arrive }, use) => {
    const api = await connect(playwright, OLIVE);
    const projects: Project[] = [];
    await use(async ({ earlier = EARLIER, now = NOW, titlePage = TITLE_PAGE } = {}) => {
      const { project } = await post<{ project: Project }>(api, '/projects', { title: 'Working title', formatProfile: 'feature', lines: earlier, titlePage });
      projects.push(project);
      await post(api, `/projects/${project.id}/snapshots`, { name: 'Draft 1' });
      const olive = await arrive(OLIVE);
      await olive.open(project);
      if (now !== earlier) await rewrite(olive, now);
      await olive.page.getByRole('button', { name: 'History' }).click();
      await expect(olive.page.locator('.version', { hasText: 'Draft 1' })).toBeVisible();
      return { project, api, olive, page: olive.page };
    });
    for (const { id } of projects) await archive(api, id);
    await api.dispose();
  },
});

/** The whole script anew, by pasting it over the old one. */
async function rewrite(page: ScriptPage, lines: Line[]): Promise<void> {
  const TAG = { bold: 'strong', italic: 'em', underline: 'u' };
  await page.paper.focus();
  await page.page.keyboard.press('ControlOrMeta+a');
  await page.paste(lines.map(({ element, runs }) => `${element}: ${runs.map(({ text, marks: [mark] = [] }) => (mark ? `<${TAG[mark]}>${text}</${TAG[mark]}>` : text)).join('')}`));
  await expect(page.status).toHaveText('Saved');
}

const draft = (page: Page) => page.getByRole('group', { name: /^Draft 1 \(/ });
/** The pages in the window. */
const body = (page: Page) => page.getByRole('dialog').locator('.version-body');
/** What the browser would put on paper now. */
async function onPaper<T>(page: Page, look: () => Promise<T>): Promise<T> {
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  const seen = await look();
  await page.emulateMedia({ media: null });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  return seen;
}

test('a version is shown as its pages, with its title page, bold and italics', async ({ script }) => {
  const { page } = await script();
  await draft(page).getByRole('button', { name: 'Preview' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Read-only copy. 1 page and a title page.');
  await expect(dialog.getByRole('region', { name: 'Title page' })).toContainText('Dana Reed');
  const first = dialog.getByRole('region', { name: 'Page 1' });
  await expect(first.getByRole('heading')).toHaveText('INT. LAUNDROMAT - NIGHT');
  await expect(first.locator('.italic')).toHaveText('enters');
  await expect(first).toContainText('single sock');

  // The same window as in the File menu, but for this version.
  await dialog.getByRole('button', { name: 'Download…' }).click();
  const files = page.getByRole('dialog', { name: 'Download Working title, Draft 1' });
  const [download] = await Promise.all([page.waitForEvent('download'), files.getByRole('button', { name: 'Download', exact: true }).click()]);
  expect(download.suggestedFilename()).toBe('The Long Night - Draft 1.pdf');
  await expect(files).toHaveCount(0);
  await expect(dialog.getByRole('status')).toContainText('The Long Night - Draft 1.pdf');
  await expect(dialog.getByRole('button', { name: 'Download…' })).toBeFocused();
});

test('a long version can be scrolled with the keyboard, searched and printed as a whole', async ({ script }) => {
  const earlier = scenes(300);
  const { page } = await script({ earlier, now: scenes(1) });
  await draft(page).getByRole('button', { name: 'Preview' }).click();
  const pages = body(page).locator('.sheet');
  // All of it is there, and not only what can be seen.
  await expect(pages.last()).toContainText('corner number 300,');
  const count = await pages.count();
  expect(count).toBeGreaterThan(25);
  await expect(page.getByRole('dialog')).toContainText(`${count - 1} pages and a title page`);

  await expect(body(page)).toBeFocused();
  await page.keyboard.press('PageDown');
  await expect.poll(() => body(page).evaluate((dom) => dom.scrollTop)).toBeGreaterThan(200);
  // The browser's own search is not kept away from it, and finds words on pages that are not drawn yet.
  const [isKeptAway, isFound] = await page.evaluate(() => {
    const press = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(press);
    return [press.defaultPrevented, (window as unknown as { find: (words: string) => boolean }).find('corner number 299,')];
  });
  expect([isKeptAway, isFound]).toEqual([false, true]);

  await onPaper(page, async () => {
    const paper = page.locator('.print-sheets .sheet');
    await expect(paper).toHaveCount(count);
    await expect(paper.last()).toContainText('corner number 300,');
    await expect(page.getByRole('dialog')).toBeHidden();
  });
  await expect(page.locator('.print-sheets')).toHaveCount(0);
});

test('Compare says which words have only become bold, and what is different on the title page', async ({ script }) => {
  const { page, project, api } = await script();
  await draft(page).getByRole('button', { name: 'Compare with now' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('2 changed (1 of them only bold, italics or underline), 1 added, 1 removed lines');
  await expect(dialog.locator('.diff-tag')).toHaveText(['formatting: now bold']);
  const lines = body(page).locator('.el');
  await expect(lines.nth(1).locator('.diff-marks')).toHaveText('one running.');
  await expect(lines.nth(1).locator('.diff-marks .mark-bold')).toHaveCount(1);
  await expect(lines.nth(2).locator('del')).toHaveText('single');
  await expect(lines.nth(2).locator('ins')).toHaveText('wet');
  await expect(lines.nth(2).locator('.mark-italic')).toHaveText('enters');
  // An underline is a mark of the script.
  await expect(lines.nth(2).locator('ins')).toHaveCSS('text-decoration-line', 'none');
  await expect(body(page).getByRole('region', { name: 'Title page' })).toHaveCount(0);
  const count = await lines.count();
  await onPaper(page, async () => {
    const paper = page.locator('.print-sheets');
    await expect(paper).toContainText('Compared: Draft 1');
    await expect(paper).toContainText('added removed formatting');
    await expect(paper.locator('.el')).toHaveCount(count);
    await expect(paper.locator('.diff-tag')).toHaveText(['formatting: now bold']);
  });

  // Side by side, the two of a line stand at the same height, also below a line that is longer on one side.
  await dialog.getByRole('button', { name: 'Side by side' }).click();
  const speech = lines.filter({ hasText: 'One of yours' });
  await expect(speech).toHaveCount(2);
  const [left, right] = await speech.evaluateAll((both) => both.map((dom) => dom.getBoundingClientRect()));
  expect(left!.top).toBe(right!.top);
  expect(left!.right).toBeLessThan(right!.left);
  await page.keyboard.press('Escape');

  // Somebody's own copy, with another title page.
  await post(api, `/projects/${project.id}/snapshots/own`, { lines: NOW, titlePage: { ...TITLE_PAGE, draft: 'Second draft' } });
  await page.getByRole('button', { name: 'Close history' }).click();
  await page.getByRole('button', { name: 'History' }).click();
  await page.locator('.version', { hasText: 'Own copy of' }).getByRole('button', { name: 'Compare with now' }).click();
  await expect(dialog).toContainText('All lines are the same');
  await expect(body(page).getByRole('region', { name: 'Title page' })).toHaveText('Title pageDraftSecond draft → First draft');
});

test('two versions are compared with each other, also when one is from before there was a title page', async ({ script }) => {
  const { page, project, api } = await script({ now: EARLIER, titlePage: null });
  await post(api, `/projects/${project.id}/snapshots/own`, { lines: NOW, titlePage: TITLE_PAGE });
  await page.getByRole('button', { name: 'Close history' }).click();
  await page.getByRole('button', { name: 'History' }).click();
  await draft(page).getByRole('button', { name: 'Compare with another…' }).click();
  await page.locator('.version', { hasText: 'Own copy of' }).getByRole('button', { name: 'Compare with selected' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText(/^Compare: Draft 1 .* → Own copy of /);
  // With two of them, the button says which one comes back.
  await expect(dialog.getByRole('button', { name: /^Restore Draft 1 \(/ })).toBeVisible();
  await expect(dialog).toContainText('2 changed (1 of them only bold, italics or underline), 1 added, 1 removed lines');
  await expect(body(page).getByRole('region', { name: 'Title page' })).toHaveText(/^Title pageWhen Draft 1 \(.*\) was made, nobody had written a title page yet\.$/);
});

test('what is being read stays in the window when it gets another width, and when Compare is shown side by side', async ({ script }) => {
  const { page } = await script({ earlier: scenes(200), now: scenes(1) });
  await draft(page).getByRole('button', { name: 'Preview' }).click();
  const sheet = body(page).getByRole('region', { name: 'Page 12' });
  await sheet.scrollIntoViewIfNeeded();
  for (const width of [390, 1360]) {
    await page.setViewportSize({ width, height: 860 });
    await page.waitForTimeout(200);
    await expect(sheet, `${width} pixels`).toBeInViewport();
  }
  await page.keyboard.press('Escape');
  await draft(page).getByRole('button', { name: 'Compare with now' }).click();
  const words = body(page).locator('.el', { hasText: 'corner number 100,' }).first();
  // At the top of what can be seen.
  await words.evaluate((dom) => dom.scrollIntoView());
  const { y } = (await words.boundingBox())!;
  for (const layout of ['Side by side', 'Inline']) {
    await page.getByRole('button', { name: layout }).click();
    await expect(page.locator('.side-by-side')).toHaveCount(layout === 'Inline' ? 0 : 1);
    expect((await words.boundingBox())!.y, layout).toBeCloseTo(y, -1);
  }
});

test('the question before going back says that the title page comes back as well', async ({ script }) => {
  const { page, olive } = await script();
  const asked = page.waitForEvent('dialog');
  const pressed = draft(page).getByRole('button', { name: 'Restore' }).click();
  const dialog = await asked;
  expect(dialog.message()).toContain('Everybody in the project gets this version. Its title page comes back as well. What is in the script now stays in History');
  await dialog.accept();
  await pressed;
  await olive.shows('with a single sock.');
});

test('going back from the window of a version works with the keyboard alone, and saying no changes nothing', async ({ script }) => {
  const { page, olive } = await script();
  const answers = [false, false, true];
  page.on('dialog', (dialog) => void (answers.shift() ? dialog.accept() : dialog.dismiss()));
  const restore = draft(page).getByRole('button', { name: 'Restore' });
  await restore.press('Enter');
  await expect.poll(() => answers.length).toBe(2);
  await expect(restore).toBeFocused();
  await expect(restore).toHaveAttribute('aria-disabled', 'false');

  await draft(page).getByRole('button', { name: 'Preview' }).press('Enter');
  const inWindow = page.getByRole('dialog').getByRole('button', { name: 'Restore this version' });
  await inWindow.press('Enter');
  await expect.poll(() => answers.length).toBe(1);
  await expect(inWindow).toBeFocused();
  await olive.shows('with a wet sock.');

  // When it does not work, the keyboard is back where the window was opened.
  await page.route('**/restore?*', (route) => route.fulfill({ status: 500, json: { error: 'Something went wrong.' } }), { times: 1 });
  await inWindow.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.history-panel .error')).toBeVisible();
  await expect(draft(page).getByRole('button', { name: 'Preview' })).toBeFocused();

  answers.push(true);
  await page.keyboard.press('Enter');
  await inWindow.press('Enter');
  await olive.shows('with a single sock.');
  await expect(page.locator('.toast')).toBeFocused();
});

test('on a phone, a version can be read without moving it sideways', async ({ script }) => {
  const { page } = await script();
  await page.setViewportSize({ width: 390, height: 780 });
  await draft(page).getByRole('button', { name: 'Preview' }).click();
  const area = body(page);
  await expect(area.locator('.sheet')).toHaveCount(2);
  expect(await area.evaluate((dom) => dom.scrollWidth - dom.clientWidth)).toBe(0);
  const row = area.getByText('Twelve machines, one running.');
  await row.scrollIntoViewIfNeeded();
  const [letters, window] = [(await row.boundingBox())!, (await area.boundingBox())!];
  // The whole sheet would have letters of 4.5 pixels.
  expect(letters.width / 'Twelve machines, one running.'.length).toBeGreaterThan(5.5);
  expect(letters.x).toBeGreaterThan(window.x);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await draft(page).getByRole('button', { name: 'Compare with now' }).click();
  await expect(area.locator('.el').first()).toBeVisible();
  expect(await area.evaluate((dom) => dom.scrollWidth - dom.clientWidth)).toBe(0);
  await expect(page.getByRole('button', { name: 'Side by side' })).toHaveCount(0);
});

test('an open list of versions gets new numbers of pages, and nothing in it moves', async ({ script }) => {
  const { page, project, api } = await script({ earlier: scenes(150), now: scenes(1) });
  for (let i = 2; i < 12; i++) await post(api, `/projects/${project.id}/snapshots`, { name: `Draft ${i}` });
  await page.getByRole('button', { name: 'Close history' }).click();
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.locator('.version')).toHaveCount(11);
  const before = await draft(page).innerText();
  // At the top of the list, no browser keeps the place by itself.
  const preview = page.getByRole('group', { name: /^Draft 11 \(/ }).getByRole('button', { name: 'Preview' });
  await preview.focus();
  const top = (await preview.boundingBox())!.y;
  // This one is not in the list yet, and would push everything down.
  await post(api, `/projects/${project.id}/snapshots`, { name: 'Draft 12' });
  const response = await api.patch(`/api/projects/${project.id}`, { data: { headingSpace: 1 } });
  expect(response.ok()).toBe(true);
  await expect.poll(() => draft(page).innerText()).not.toBe(before);
  await expect(page.locator('.version')).toHaveCount(12);
  expect((await preview.boundingBox())!.y).toBeCloseTo(top, 0);
  await expect(preview).toBeFocused();
});
