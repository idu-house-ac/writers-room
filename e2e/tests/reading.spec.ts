// Reading links: made in the Share window, opened by somebody without an account, and ended.
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { address, connect, invite, join, keep, newAddress, newProject, PASSWORD, post, type Project } from './people';
import { expect, test as base } from './script';

/** Invented, and long enough for more than ten pages. */
const LONG = Array.from({ length: 40 }, (_, i) => [
  { id: `h${i}`, element: 'sceneHeading', runs: [{ text: `INT. LIGHTHOUSE ROOM ${i + 1} - NIGHT` }] },
  { id: `a${i}`, element: 'action', runs: [{ text: 'Rain on the glass. MARA, 40s, counts the stairs under her breath and stops at the one that is ' }, { text: 'missing', marks: ['bold'] }, { text: '.' }] },
  { id: `c${i}`, element: 'character', runs: [{ text: 'MARA' }] },
  { id: `d${i}`, element: 'dialogue', runs: [{ text: 'There were forty of them when I went up. Nobody takes a stair away in the middle of the night.' }] },
]).flat();
const TITLE_PAGE = { title: 'The Long Night', credit: 'Written by', authors: 'Ada Obi', basedOn: '', draft: 'Second draft', date: '', contact: 'ada@example.com' };

interface Maker {
  api: APIRequestContext;
  page: Page;
  project: Project;
  /** The address of a new link. */
  link: (choices?: object) => Promise<string>;
  /** Opens the Share window at the reading links. */
  share: () => Promise<Locator>;
}
const test = base.extend<{ ada: Maker }>({
  // On the team, with a name that readers see.
  ada: async ({ colleague, playwright }, use) => {
    const { page } = await colleague('Ada Obi');
    const api = await connect(playwright, 'Ada Obi');
    const { project } = await post<{ project: Project }>(api, '/projects', { title: `Internal ${Date.now()}`, formatProfile: 'feature', headingSpace: 2, lines: LONG, titlePage: TITLE_PAGE });
    await use({
      api,
      page: page.page,
      project,
      link: async (choices) => (await post<{ link: { address: string } }>(api, `/projects/${project.id}/links`, { reader: 'Dana Reed', reads: 'now', titlePage: true, watermark: null, buttons: true, lasts: 'month', ...choices })).link.address,
      share: async () => {
        await page.page.goto(`/projects/${project.id}`);
        await page.page.getByRole('button', { name: 'Share' }).click();
        const box = page.page.getByRole('dialog', { name: `Share ${project.title}` });
        await box.getByRole('button', { name: 'Reading links' }).click();
        return box;
      },
    });
    await api.dispose();
  },
});

test('an Owner makes a link in the Share window, and somebody without an account reads the script', async ({ ada, arrive }) => {
  const box = await ada.share();
  await expect(box).toContainText('No reading links yet.');
  // With the keyboard alone, from the button that shows this view.
  const keyboard = ada.page.keyboard;
  await keyboard.press('Tab');
  await expect(box.getByLabel('For whom')).toBeFocused();
  await keyboard.type('Dana Reed');
  await expect(box.getByText('History keeps it as the draft “Sent to Dana Reed”.')).toBeVisible();
  await keyboard.press('Tab');
  await expect(box.getByRole('radio', { name: 'The script as it is right now' })).toBeFocused();
  await keyboard.press('Tab');
  await keyboard.press('Tab');
  await keyboard.press('Space');
  await keyboard.press('Tab');
  await expect(box.getByRole('textbox', { name: 'Name across every page' })).toHaveValue('Dana Reed');
  await keyboard.press('Enter');
  await expect(box.getByText('Send this link to Dana Reed yourself. Writers Room does not send it.')).toBeVisible();
  const link = await box.getByLabel('Reading link for Dana Reed', { exact: true }).inputValue();
  expect(link).toMatch(new RegExp(`^${address}/read/[0-9a-z]{58}$`));
  await expect(box.getByLabel('Reading links').locator('.member')).toContainText('works until');
  await expect(box.getByLabel('Reading links').locator('.member')).toContainText('not opened yet');

  const { page } = await arrive();
  const asked: string[] = [];
  page.on('request', (request) => request.url().includes('/api/') && asked.push(`${request.method()} ${new URL(request.url()).pathname.replace(/[0-9a-z]{58}/, 'KEY')}`));
  // A full stop from the end of the sentence.
  await page.goto(`${link}.`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Long Night');
  await expect(page).toHaveTitle('The Long Night · Writers Room');
  await expect(page.getByText('Ada Obi has sent you this to read.')).toBeVisible();
  await expect(page.getByText(/^Second draft · .+ · \d+ pages$/)).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: 'INT. LIGHTHOUSE ROOM 1 - NIGHT', exact: true }).getByText('ROOM 1')).toBeVisible();
  await expect(page.locator('.sheet-mark').first()).toHaveText('Dana Reed');
  await expect(page.getByText('Sent to Dana Reed')).toHaveCount(0);
  // It counts once somebody has looked at it for a while, and nothing else is asked for.
  await expect.poll(() => asked, { timeout: 15_000 }).toEqual(['GET /api/read/KEY', 'POST /api/read/KEY/opened']);
  expect(await page.context().cookies()).toEqual([]);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(6000);
  expect(asked.filter((what) => what.startsWith('POST'))).toHaveLength(1);

  // Ada looks as well, and does not count.
  const [seen] = await Promise.all([ada.page.waitForEvent('popup'), box.getByRole('link', { name: 'See what they see' }).click()]);
  await Promise.all([seen.waitForResponse((response) => response.url().endsWith('/opened') && response.status() === 204, { timeout: 15_000 }), expect(seen.getByRole('heading', { level: 1 })).toHaveText('The Long Night')]);
  await seen.close();
  await expect((await ada.share()).getByLabel('Reading links').locator('.member')).toContainText('opened once, just now');
});

test('the form for a new link can be read in a narrow window', async ({ ada }) => {
  await ada.page.setViewportSize({ width: 390, height: 844 });
  const box = await ada.share();
  // Beside each box and circle, what it is for stands in one line or two, with more about it below.
  const choices = await box.locator('.choice').evaluateAll((all) =>
    all.map((choice) => {
      const [label, about] = [choice.querySelector('label')!, choice.querySelector('div')].map((each) => each?.getBoundingClientRect());
      return { short: label!.height < 45, below: !about || about.top >= label!.bottom - 1, what: choice.querySelector('label')!.textContent };
    }),
  );
  expect(choices.length).toBeGreaterThan(4);
  for (const choice of choices) expect(choice).toEqual({ short: true, below: true, what: choice.what });
});

test('on a phone the letters can be read, and the page remembers how far somebody was', async ({ ada, browser }) => {
  const link = await ada.link();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto(link);
  await page.locator('.sheet').first().waitFor();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // Nobody has to push the page from side to side, and may still enlarge it with two fingers.
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])).toEqual([390, 390]);
  expect(await page.locator('meta[name=viewport]').getAttribute('content')).not.toMatch(/maximum-scale|user-scalable/);
  const cell = async () => {
    const box = (await page.locator('.sheet[data-page="1"] h3 .row-of-text').first().boundingBox())!;
    return { left: box.x, perLetter: box.width / 'INT. LIGHTHOUSE ROOM 1 - NIGHT'.length };
  };
  await page.getByLabel('Go to page').fill('1');
  await page.getByLabel('Go to page').press('Enter');
  // 10.3 px high letters are 0.6 times as wide.
  expect((await cell()).perLetter).toBeGreaterThan(6);
  expect((await cell()).left).toBeGreaterThan(4);

  await page.getByLabel('Go to page').fill('7');
  await page.getByLabel('Go to page').press('Enter');
  const seventh = page.getByRole('region', { name: 'Page 7', exact: true });
  await expect(seventh).toBeInViewport();
  await expect(seventh).toBeFocused();
  await page.mouse.wheel(0, 150);
  const where = async () => Math.round((await seventh.boundingBox())!.y);
  await expect.poll(where).toBeLessThan(0);
  await page.waitForTimeout(500);
  const before = await where();
  await page.reload();
  await expect.poll(async () => Math.abs((await where()) - before)).toBeLessThan(3);
  await expect(page.getByLabel('Go to page')).toHaveValue('7');
  // Larger letters, and still the same place.
  await page.getByRole('button', { name: 'Larger' }).click();
  await expect(seventh).toBeInViewport();
  await expect.poll(async () => (await cell()).perLetter).toBeGreaterThan(7);
  await page.reload();
  await expect.poll(async () => (await cell()).perLetter).toBeGreaterThan(7);
  // Turned round, everything fits as it is.
  await page.getByRole('button', { name: 'Smaller' }).click();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(seventh).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(844);
  // The smallest phones, and a laptop on which everything is four times as large.
  await page.setViewportSize({ width: 320, height: 640 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await context.close();
});

test('a title that turns the writing round or has no end does no harm to the rest', async ({ ada, arrive }) => {
  const { project } = await post<{ project: Project }>(ada.api, '/projects', { title: `\u202e${'W'.repeat(80)}`, formatProfile: 'feature', lines: LONG.slice(0, 2) });
  const { link } = await post<{ link: { address: string } }>(ada.api, `/projects/${project.id}/links`, { reader: 'Dana Reed', reads: 'newest', titlePage: true, watermark: null, buttons: true, lasts: 'month' });
  const { page } = await arrive();
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(link.address);
  const words = page.getByText('has sent you this to read.');
  await expect(words).toBeVisible();
  // The name stands before the words, not behind them.
  const [name, line] = [(await words.locator('bdi').boundingBox())!, (await words.boundingBox())!];
  expect(name.x).toBeCloseTo(line.x, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('the PDF opens, printing gives the sheets, and without the buttons only a sentence', async ({ ada, arrive }) => {
  const [full, bare] = [await ada.link(), await ada.link({ reader: 'Kite Films', buttons: false, titlePage: false })];
  const { page } = await arrive();
  const printed = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    const sheets = await page.locator('.print-sheets .sheet').allTextContents();
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    return sheets;
  };
  await page.goto(full);
  const href = await page.getByRole('link', { name: 'Download PDF' }).getAttribute('href');
  const pdf = await page.request.get(href!);
  expect([pdf.status(), pdf.headers()['content-type'], pdf.headers()['content-disposition']]).toEqual([200, 'application/pdf', expect.stringContaining('inline; filename="The Long Night')]);
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
  const sheets = await page.locator('.reading-paper .sheet').count();
  expect(await printed()).toHaveLength(sheets);

  await page.goto(bare);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Long Night');
  await expect(page.getByText('ada@example.com')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Print' })).toHaveCount(0);
  const [only, ...more] = await printed();
  expect([only!.replace(/\s+/g, ' '), more]).toEqual(['This script is only for reading on the screen. Ask Ada Obi for a copy that can be printed.', []]);
  await page.goto(`${bare.replace('/read/', '/api/read/')}/pdf`);
  await expect(page.getByText('Whoever sent you the script has not added a PDF to it. Ask them for one.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to the script' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Long Night');
});

test('a link that opens nothing says why, and one that cannot be reached can be tried again', async ({ ada, arrive }) => {
  const box = await ada.share();
  const link = await ada.link({ reads: 'newest' });
  const { page } = await arrive();
  for (const wrong of ['/read', '/read/', '/read/abc/def', `${link.slice(0, -1)}`]) {
    await page.goto(wrong);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This link leads to no script');
    await expect(page.getByRole('alert')).toContainText('Perhaps a part of it got lost on the way.');
  }
  await page.route('**/api/read/*', (route) => route.abort('internetdisconnected'));
  await page.goto(link);
  await expect(page.getByRole('alert')).toHaveText('Look whether you are online, or try again in a moment.');
  const again = page.getByRole('button', { name: 'Try again' });
  const answers = async (status: number, body: string) => {
    await page.unroute('**/api/read/*');
    await page.route('**/api/read/*', (route) => route.fulfill({ status, contentType: 'application/json', body }));
    await again.click();
  };
  // The server is away for a moment, and an answer that breaks off in the middle.
  await answers(503, JSON.stringify({ error: { code: 'away', message: 'Writers Room is restarting. Please try again in a moment.' } }));
  await expect(page.getByRole('alert')).toHaveText('Writers Room is restarting. Please try again in a moment.');
  await answers(200, '{"title":"The Lo');
  await expect(page.getByRole('alert')).toHaveText('Look whether you are online, or try again in a moment.');
  await page.unroute('**/api/read/*');
  await again.click();
  await expect(page.getByText('Last changed just now. Load the page again to see the newest.')).toBeVisible();

  // Made somewhere else, so the window has to look first.
  await ada.page.keyboard.press('Escape');
  await ada.share();
  await box.getByRole('button', { name: 'Stop the link for Dana Reed' }).click();
  const question = box.getByRole('group', { name: 'Question' });
  await expect(question).toContainText('Stop the link for Dana Reed? It opens nothing any more. A PDF that they have downloaded stays with them.');
  await ada.page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Stop the link for Dana Reed' })).toBeFocused();
  await ada.page.keyboard.press('Enter');
  await question.getByRole('button', { name: 'Stop it' }).click();
  await expect(box.getByLabel('Ended')).toContainText('stopped by Ada Obi');
  await expect(box.getByRole('heading', { name: 'Reading links' })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This link has ended');
  await expect(page.getByRole('alert')).toHaveText('Whoever sent it to you has stopped it, or its time is over. Ask them for a new one.');
});

test('a script in which nothing is written yet says so', async ({ ada, arrive }) => {
  const project = await newProject(ada.api, 'Nothing yet');
  const { link } = await post<{ link: { address: string } }>(ada.api, `/projects/${project.id}/links`, { reader: 'Dana', reads: 'newest', titlePage: true, watermark: null, buttons: true, lasts: 'week' });
  const { page } = await arrive();
  await page.goto(link.address);
  await expect(page.getByText('Nothing is written in it yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0);
});

test('names stand as written on the finished pages, and can be found, in whatever letters', async ({ ada, arrive, browserName }) => {
  const names = ['Ọláníyì', 'Мария', 'Ελένη', 'Nguyễn', '₦500'];
  const lines = [...names, 'שלום, עולם', '漢字'].map((name, i) => ({ id: `n${i}`, element: 'action', runs: [{ text: `He says ${name} softly.` }] }));
  const { project } = await post<{ project: Project }>(ada.api, '/projects', { title: 'Letters', formatProfile: 'feature', lines });
  const { link } = await post<{ link: { address: string } }>(ada.api, `/projects/${project.id}/links`, { reader: 'Dana Reed', reads: 'newest', titlePage: true, watermark: null, buttons: true, lasts: 'month' });
  const { page } = await arrive();
  await page.goto(link.address);
  await expect(page.getByText('softly').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const rows = await page.locator('.sheet .row-of-text').evaluateAll((all) =>
    all.map((row) => {
      const text = row.textContent!;
      /** Where the letter at this place stands, counted in letters from the left. */
      const at = (place: number) => {
        const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode(); node; place -= node.textContent!.length, node = walk.nextNode())
          if (place < node.textContent!.length) {
            const range = document.createRange();
            range.setStart(node, place);
            range.setEnd(node, place + 1);
            const cell = parseFloat(getComputedStyle(row).fontSize) * 0.6;
            return (range.getBoundingClientRect().left - row.getBoundingClientRect().left) / (cell * (row.getBoundingClientRect().height / parseFloat(getComputedStyle(row).lineHeight)));
          }
        return NaN;
      };
      return { text, first: at(8), last: at(text.indexOf(' softly') - 1), softly: at(text.indexOf('softly')) };
    }),
  );
  for (const { text, first, last, softly } of rows) {
    // Chinese signs have the room of two letters.
    const wanted = text.indexOf('softly') + (text.includes('漢') ? 2 : 0);
    expect(Math.abs(softly - wanted), `${text}: ${softly}`).toBeLessThan(0.1);
    if (text.includes('ש')) expect(first, text).toBeGreaterThan(last);
    else expect(Math.abs(first - 8), text).toBeLessThan(0.3);
  }
  expect(await page.locator('.sheet .sign').allTextContents()).toEqual(['שלום, עולם', '漢字']);
  // What Ctrl+F does. Playwright cannot open the field of the browser itself.
  const finds = (words: string) => page.evaluate((text) => (getSelection()?.removeAllRanges(), (window as unknown as { find: (text: string) => boolean }).find(text)), words);
  for (const name of [...names.map((each) => `says ${each} softly`), 'שלום', '漢字']) expect(await finds(name), `${name} in ${browserName}`).toBe(true);
});

test('a link that the browser does not copy is said to be not copied', async ({ ada }) => {
  await ada.link();
  await ada.page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('no'));
    document.execCommand = () => false;
  });
  const box = await ada.share();
  await box.getByRole('button', { name: 'Copy reading link for Dana Reed' }).click();
  await expect(box.getByText('Your browser did not copy it. Select the link and copy it yourself.')).toBeVisible();
});

test('links end with the Owner who has made them, who is named before, and the other Owners hear of it', async ({ ada, arrive, playwright }) => {
  const join1 = async (name: string) => {
    const api = await connect(playwright);
    const { user } = await join(api, await invite(ada.api, ada.project.id, newAddress(name), 'writer'), { name, password: PASSWORD });
    await keep(api, name);
    return { api, id: user.id };
  };
  const [ben, cleo] = [await join1('Ben Ito'), await join1('Cleo')];
  const olive = await connect(playwright, 'olive');
  for (const { id } of [ben, cleo]) {
    expect(await olive.patch(`/api/people/${id}`, { data: { standing: 'team' } })).toBeOK();
    expect(await ada.api.patch(`/api/projects/${ada.project.id}/members/${id}`, { data: { role: 'owner' } })).toBeOK();
  }
  // The keyboard stays in the window when another Owner stops the link that it is on.
  await ada.link();
  const open = await ada.share();
  await open.getByRole('button', { name: 'Stop the link for Dana Reed' }).focus();
  const { project } = (await (await ben.api.get(`/api/projects/${ada.project.id}`)).json()) as { project: { links: { id: string }[] } };
  expect(await ben.api.delete(`/api/projects/${ada.project.id}/links/${project.links[0]!.id}`)).toBeOK();
  await expect(open.getByLabel('Ended')).toContainText('stopped by Ben Ito');
  await expect(open.getByRole('heading', { name: 'Reading links' })).toBeFocused();

  const { link } = await post<{ link: { address: string } }>(ben.api, `/projects/${ada.project.id}/links`, { reader: 'Kite Films', reads: 'newest', titlePage: true, watermark: null, buttons: true, lasts: 'always' });

  const box = await ada.share();
  const theirs = box.getByLabel('Reading links').locator('.member', { hasText: 'Kite Films' });
  await expect(theirs).toContainText('made by Ben Ito');
  await expect(theirs.getByRole('button')).toHaveText(['Stop']);
  await box.getByRole('button', { name: 'People' }).click();
  await box.getByRole('button', { name: 'Remove Ben Ito' }).click();
  await expect(box.getByRole('group', { name: 'Question' })).toContainText('Their reading link for Kite Films stops too.');
  await box.getByRole('group', { name: 'Question' }).getByRole('button', { name: 'Remove Ben Ito' }).click();
  await expect(box.getByRole('button', { name: 'Remove Ben Ito' })).toHaveCount(0);
  await box.getByRole('button', { name: 'Reading links' }).click();
  await expect(box.getByLabel('Ended')).toContainText('because Ben Ito was no longer an Owner');

  const { page } = await arrive('Cleo');
  await page.goto('/');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByRole('dialog', { name: 'Notifications' })).toContainText(`The reading link for Kite Films has ended, because Ben Ito is no longer an Owner of ${ada.project.title}. You can make a new one`);
  const reader = await arrive();
  await reader.page.goto(link.address);
  await expect(reader.page.getByRole('heading', { level: 1 })).toHaveText('This link has ended');

  // Writers learn whom they can ask, and nothing about the links that there are.
  expect(await ada.api.patch(`/api/projects/${ada.project.id}/members/${cleo.id}`, { data: { role: 'writer' } })).toBeOK();
  await page.goto(`/projects/${ada.project.id}`);
  await page.getByRole('button', { name: 'Share' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reading links' }).click();
  await expect(page.getByRole('dialog')).toContainText('Only Owners can make reading links: Ada Obi. You can also download a PDF and send that yourself: File, then Download.');
  await Promise.all([ben.api.dispose(), cleo.api.dispose(), olive.dispose()]);
});
