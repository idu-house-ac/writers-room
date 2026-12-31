// Scripts from other programs, and back to them. All of it is invented.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { OLIVE, archive, connect } from './people';
import { SCRIPT, expect, test as base, type ScriptPage } from './script';

const FOUNTAIN = `Title: The Long Way Home
Credit: Screenplay by
Author: Ann Other
Source: Based on a story by her aunt
Draft: Second draft
Draft date: 3 May 2026
Contact:
    Ann Other
    ann@example.org

FADE IN:


INT. LIGHTHOUSE - NIGHT

Rain on the glass. MARTHA (60s) turns the **big** lamp.

MARTHA
(to the lamp)
One *more* night.

TOMAS (O.S.)
Open the door!

CUT TO:


.THE SEA

TOMAS, soaked, a lantern in his hand.

> THE END <
`;
const LINES = [
  'action: FADE IN:',
  'sceneHeading: INT. LIGHTHOUSE - NIGHT',
  'action: Rain on the glass. MARTHA (60s) turns the big lamp.',
  'character: MARTHA',
  'parenthetical: (to the lamp)',
  'dialogue: One more night.',
  'character: TOMAS (O.S.)',
  'dialogue: Open the door!',
  'transition: CUT TO:',
  'sceneHeading: THE SEA',
  'action: TOMAS, soaked, a lantern in his hand.',
  'centered: THE END',
];

/** `made`: a project that this test has made. It goes to the archive afterwards. */
const test = base.extend<{ made: (address: string | null) => void }>({
  made: async ({ playwright }, use) => {
    const ids: string[] = [];
    await use((address) => void ids.push(/[0-9a-f-]{36}/.exec(address ?? '')![0]));
    const owner = await connect(playwright, OLIVE);
    for (const id of ids) await archive(owner, id);
    await owner.dispose();
  },
});

const start = (page: Page) => page.getByRole('dialog', { name: 'New project' });
const heading = (page: Page) => start(page).getByRole('heading', { name: 'What is in the file' });
const missing = (page: Page) => start(page).getByRole('region', { name: 'What was not taken over' });
const file = (name: string, content: string | Buffer) => ({ name, mimeType: '', buffer: Buffer.from(content) });

async function choose({ page }: ScriptPage, ...files: ReturnType<typeof file>[]): Promise<void> {
  if (!(await start(page).isVisible())) {
    await page.goto('/');
    await page.getByRole('button', { name: 'Import a script' }).click();
  }
  await start(page).getByLabel('Choose a file').setInputFiles(files[0]!);
}

/** The script that is open, as a file. */
async function download({ page }: ScriptPage, kind: string): Promise<string> {
  await page.getByRole('button', { name: 'File', exact: true }).first().click();
  await page.getByRole('menuitem', { name: 'Download…' }).click();
  const win = page.getByRole('dialog', { name: /^Download / });
  await win.getByRole('radio', { name: kind }).check();
  const [download] = await Promise.all([page.waitForEvent('download'), win.getByRole('button', { name: 'Download' }).click()]);
  return readFileSync(await download.path(), 'utf8');
}

/** Files that come from outside of the browser. Says whether the page has kept the browser from opening them itself. */
const drop = (page: Page, where: string, ...files: { name: string; text: string }[]) =>
  page.locator(where).evaluate((target, files) => {
    const dataTransfer = new DataTransfer();
    for (const { name, text } of files) dataTransfer.items.add(new File([text], name));
    return ['dragover', 'drop'].map((type) => !target.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true })));
  }, files);

test('a text file keeps names with numbers, and says which lines it took for page numbers', async ({ arrive }) => {
  const olive = await arrive(OLIVE);
  const { page } = olive;
  const text = ['INT. BANK - DAY', '', 'COP 1', 'How many?', '', 'COP 2', '42.', '', 'COP 1', 'And you said', '(MORE)', '', '\fTHE KEEPER 3/4/26     2.', '', "COP 1 (CONT'D)", 'nothing?'].join('\n');
  await choose(olive, file('bank.txt', text));
  await expect(start(page).getByText('1 page · 1 scene · 2 characters')).toBeVisible();
  await expect(start(page).locator('.sheet').first()).toContainText('And you said nothing?');
  await expect(start(page).locator('.sheet').first()).toContainText('42.');
  await expect(missing(page)).toContainText('3 lines that look like page numbers, headers of pages or (MORE) were left out: THE KEEPER 3/4/26');
  await expect(missing(page)).not.toContainText('Everything in the file was taken over.');
});

test('a Fountain file becomes a project, and goes out again as Fountain and Final Draft without a change', async ({ arrive, made }) => {
  const olive = await arrive(OLIVE);
  const { page } = olive;
  await choose(olive, file('home v2.fountain', FOUNTAIN));
  await expect(heading(page)).toBeFocused();
  await expect(start(page).getByText('1 page · 2 scenes · 2 characters')).toBeVisible();
  await expect(missing(page)).toContainText('Everything in the file was taken over.');
  await expect(start(page).locator('.sheet')).toHaveCount(2);
  await expect(start(page).locator('.sheet').first()).toContainText('Rain on the glass. MARTHA (60s) turns the big lamp.');
  await expect(start(page).locator('.sheet .bold')).toHaveText('big');
  await expect(start(page).locator('.sheet').last()).toContainText('Based on a story by her aunt');
  await expect(start(page).getByRole('textbox', { name: 'Title' })).toHaveValue('The Long Way Home');
  await start(page).getByRole('button', { name: 'Create project' }).click();

  // The script opens at once.
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await expect(olive.status).toHaveText('Saved');
  made(page.url());
  await olive.reads(LINES);
  expect(await download(olive, 'Fountain (.fountain)')).toBe(FOUNTAIN);
  const fdx = await download(olive, 'Final Draft (.fdx)');

  // The other file has the same script and the same title page.
  await page.goto('/');
  await choose(olive, file('home.fdx', fdx));
  await expect(missing(page)).toContainText('Everything in the file was taken over.');
  await start(page).getByRole('textbox', { name: 'Title' }).fill('The same as Final Draft has it');
  await start(page).getByLabel('Format').selectOption('tv_single');
  await start(page).getByRole('button', { name: 'Create project' }).click();
  await expect(olive.status).toHaveText('Saved');
  made(page.url());
  await olive.reads(LINES);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('The same as Final Draft has it');
  expect(await download(olive, 'Fountain (.fountain)')).toBe(FOUNTAIN);
  expect(await download(olive, 'Final Draft (.fdx)')).toBe(fdx);
});

test('what has no place here is said before anything is created, and can be copied', async ({ arrive }) => {
  const olive = await arrive(OLIVE);
  const { page } = olive;
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const posted: string[] = [];
  page.on('request', (request) => request.method() === 'POST' && posted.push(request.url()));
  await choose(olive, file('storm.fountain', '# The storm\n\nINT. LIGHTHOUSE - NIGHT\n\nRain. [[Too dark?]]\n\nMARTHA\nNo.\n\nTOMAS ^\nYes.\n\nHe goes. [[Or\ndoes he?]]\n'));
  await expect(start(page).getByRole('textbox', { name: 'Title' })).toHaveValue('storm');
  const notes = missing(page).getByRole('listitem').filter({ hasText: '2 notes were left out. Copy them from here if you still need them.' });
  await expect(missing(page).getByText('Too dark?')).toHaveCount(0);
  await notes.getByRole('button', { name: 'Show' }).click();
  await expect(notes.getByRole('listitem').first()).toHaveText('Too dark?INT. LIGHTHOUSE - NIGHT, page 1');
  await missing(page).getByRole('button', { name: 'Copy all of this' }).click();
  await expect(missing(page).getByRole('status')).toHaveText('Copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    [
      'storm.fountain: what was not taken over',
      'Once, two people speak at the same moment, side by side. Here their speeches stand one below the other.\n- MARTHA and TOMAS (INT. LIGHTHOUSE - NIGHT, page 1)',
      '2 notes were left out. Copy them from here if you still need them.\n- Too dark? (INT. LIGHTHOUSE - NIGHT, page 1)\n- Or\n  does he? (INT. LIGHTHOUSE - NIGHT, page 1)',
      '1 heading of an act or a part was left out, because it is not printed: The storm\n- The storm (At the beginning)',
    ].join('\n\n'),
  );
  // A click beside the window would throw all of this away.
  await page.mouse.click(8, 400);
  await expect(heading(page)).toBeVisible();
  expect(posted.filter((url) => url.endsWith('/projects'))).toEqual([]);
  await start(page).getByRole('button', { name: 'Back' }).click();
  await expect(start(page).getByLabel('Choose a file')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(start(page)).toHaveCount(0);
});

test('in a long list of what was left out, what has the keyboard is never behind the bar at the end', async ({ arrive }) => {
  const olive = await arrive(OLIVE);
  const script = 'Title: x\nCopyright: me\n\n# Act\n\n= Sum\n\nINT. A - DAY #7A#\n\nANNA\nYes.\n\nBEN ^\nNo.\n\n/* old */\n\nx [[note]]\n\n~Song\n\n===\n\nINT. B - DAY\n\nOne.\nTwo.\n';
  for (const height of [664, 844]) {
    await olive.page.setViewportSize({ width: 390, height });
    await olive.page.goto('/');
    await choose(olive, file('long.fountain', script));
    await expect(heading(olive.page)).toBeVisible();
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      await olive.page.keyboard.press('Tab');
      const on = await olive.page.evaluate(() => {
        const at = document.activeElement!;
        if (at.closest('.file-end') || !at.closest('.dialog')) return null;
        const { top, bottom } = at.getBoundingClientRect();
        return { name: at.textContent!.slice(0, 40) + at.getAttribute('aria-label'), hidden: bottom > document.querySelector('.file-end')!.getBoundingClientRect().top && top > 100 };
      });
      if (!on) continue;
      seen.add(on.name);
      expect(on.hidden, `${on.name} at ${height}`).toBe(false);
    }
    expect(seen.size).toBeGreaterThan(5);
  }
});

test('a file that cannot be read says why and what to do, and the next one can be chosen at once', async ({ arrive }) => {
  const olive = await arrive(OLIVE);
  const { page } = olive;
  const error = start(page).getByRole('alert');
  for (const [name, content, words] of [
    ['script.pdf', '%PDF-1.7', 'This is a PDF.'],
    ['script.docx', 'PK\x03\x04', 'Open it in the program it comes from and look there for Export or Download'],
    ['script.fdx', '<?xml version="1.0"?><FinalDraft><Content><Paragraph>', 'This file is damaged'],
    ['script.txt', '  \n', 'There is nothing in this file.'],
    ['bomb.fdx', `<FinalDraft><Content>${'<Paragraph/>'.repeat(620_000)}</Content></FinalDraft>`, 'This file is too large to be a script.'],
  ] as const) {
    await choose(olive, file(name, content));
    await expect(error, name).toContainText(words);
  }
  await choose(olive, file('letter.txt', 'Dear all,\n\nthis is only a letter.\n'));
  await expect(start(page).getByText('No scene headings were found. It can come in as plain lines, and you choose the elements yourself.')).toBeVisible();
  await expect(error).toHaveCount(0);
  await start(page).getByRole('button', { name: 'Back' }).click();
  await choose(olive, file('old.txt', Buffer.from('INT. CAF\xc9 - DAY\n\nShe waits.\n', 'latin1')));
  await expect(start(page).getByText('Some accents may be wrong')).toContainText('Look at these: CAFÉ');
});

test('a file can be dropped anywhere on the list of projects by the team, and never takes the page away', async ({ room, newcomer }) => {
  const { project, olive } = await room({ script: SCRIPT });
  await olive.page.goto('/');
  await expect(olive.page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  expect(await drop(olive.page, '.topbar', { name: 'home.fountain', text: FOUNTAIN })).toEqual([true, true]);
  await expect(heading(olive.page)).toBeFocused();
  // Another one takes its place.
  expect(await drop(olive.page, '.dialog-backdrop', { name: 'a.txt', text: 'one' }, { name: 'b.txt', text: 'two' })).toEqual([true, true]);
  await expect(start(olive.page).getByRole('alert')).toHaveText('These are several files. Bring in one script after the other.');
  expect(await drop(olive.page, '.file-place', { name: 'shed.txt', text: 'INT. SHED - DAY\n\nShe waits.' })).toEqual([true, true]);
  await expect(start(olive.page).getByRole('textbox', { name: 'Title' })).toHaveValue('shed');

  // Cleo is a guest.
  const { page } = await newcomer('Cleo', project);
  await page.goto('/');
  await expect(page.getByRole('link', { name: `Open ${project.title}` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import a script' })).toHaveCount(0);
  expect(await drop(page, 'main', { name: 'home.fountain', text: FOUNTAIN })).toEqual([true, true]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('with the keyboard alone, and a window that is closed while the project is being made', async ({ arrive, made }) => {
  const olive = await arrive(OLIVE);
  const { page } = olive;
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).focus();
  await page.keyboard.press('Enter');
  await expect(start(page).getByLabel('Title')).toBeFocused();
  // Up to "Start with", and there to the other choice.
  await page.keyboard.press('Shift+Tab');
  await expect(start(page).getByRole('radio', { name: 'An empty script' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(start(page).getByRole('radio', { name: 'A file from another program' })).toBeFocused();
  await expect(start(page).getByLabel('Choose a file')).toBeVisible();
  // Asked for early: it takes a moment until the browser hands over its window instead of opening it.
  const choosing = page.waitForEvent('filechooser');
  await page.keyboard.press('Tab');
  await expect(start(page).getByLabel('Choose a file')).toBeFocused();
  await page.keyboard.press('Enter');
  const chooser = await choosing;
  const title = `Closed ${Date.now()}`;
  await chooser.setFiles(file(`${title}.fountain`, 'INT. SHED - DAY\n\nShe waits.\n'));
  await expect(heading(page)).toBeFocused();
  let answer = () => {};
  const asked = new Promise<void>((resolve) => {
    void page.route('**/api/projects', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const response = await route.fetch();
      resolve();
      await new Promise<void>((go) => (answer = go));
      await route.fulfill({ response });
    });
  });
  await start(page).getByRole('textbox', { name: 'Title' }).focus();
  await page.keyboard.press('Enter');
  await expect(start(page).getByRole('button', { name: 'Creating…' })).toBeVisible();
  await asked;
  await page.keyboard.press('Escape');
  await expect(start(page)).toHaveCount(0);
  answer();
  // It is in the list, and nobody is taken away from there.
  const card = page.getByRole('link', { name: `Open ${title}` });
  await expect(card).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  made(await card.getAttribute('href'));
});
