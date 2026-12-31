// Comments, History, the title and the projects page: nothing that somebody has begun is lost, and every version can be told from the others.
import type { Locator, Page } from '@playwright/test';
import { BEN, OLIVE, archive, connect, newProject, post, type Project } from './people';
import { SCRIPT, expect, giveRole, remove, test, type ScriptPage } from './script';

const BEFORE = 'What was there before is in History, under \u201cBefore restore\u201d.';
const rainWith = (more: string) => SCRIPT.map((line) => (line.startsWith('action: Rain.') ? line + more : line));

/** A script that is far longer than the window, with the well-known scenes in the middle. */
const FILLER = (what: string) => Array.from({ length: 90 }, (_, i) => `action: ${what} ${i + 1}. Nobody says anything for a while.`);
const LONG = [...FILLER('Above'), ...SCRIPT, ...FILLER('Below')];

const commentsOf = ({ page }: ScriptPage) => page.getByRole('complementary', { name: 'Comments' });
const historyOf = ({ page }: ScriptPage) => page.getByRole('complementary', { name: 'Version history' });
const openComments = ({ page }: ScriptPage) => page.getByRole('button', { name: /^Comments/ }).click();
const openHistory = ({ page }: ScriptPage) => page.getByRole('button', { name: 'History', exact: true }).click();

async function comment(person: ScriptPage, word: string, text: string): Promise<void> {
  await person.select(word);
  await person.page.keyboard.press('ControlOrMeta+Alt+m');
  await commentsOf(person).getByRole('textbox').fill(text);
  await commentsOf(person).getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(commentsOf(person).locator('.thread', { hasText: text })).toBeVisible();
}

async function nameDraft(person: ScriptPage, name: string): Promise<void> {
  await historyOf(person).getByRole('button', { name: 'Name the current version' }).click();
  await historyOf(person).getByLabel('Draft name').fill(name);
  await person.page.keyboard.press('Enter');
  await expect(historyOf(person).locator('.version', { hasText: name }).first()).toBeVisible();
}

/** Whether these words can be seen, or how far they are from that. */
const inSight = (person: ScriptPage, words: Locator) =>
  expect.poll(async () => {
    const [box, window] = await Promise.all([words.boundingBox(), person.page.locator('.paper-scroll').boundingBox()]);
    return box !== null && window !== null && box.y >= window.y && box.y + box.height <= window.y + window.height;
  });

/** Where the caret or the selection is, and how far down the window is. */
const whereIs = ({ page }: ScriptPage) =>
  page.evaluate(() => {
    const { anchorNode, anchorOffset, focusOffset } = getSelection()!;
    return { text: anchorNode?.textContent, anchorOffset, focusOffset };
  });
const scrolled = ({ page }: ScriptPage) => page.locator('.paper-scroll').evaluate((dom) => dom.scrollTop);

test.describe('going back to a version', () => {
  test('is told to everybody, and whoever did it can take it back', async ({ room }) => {
    const { olive, ben } = await room();
    const asked: string[] = [];
    olive.page.on('dialog', (dialog) => {
      asked.push(dialog.message());
      void dialog.accept();
    });
    await openHistory(olive);
    await nameDraft(olive, 'First draft');
    await olive.click('Rain. Tomas drags');
    await olive.type(' And another chair.');
    await ben.reads(rainWith(' And another chair.'));
    await historyOf(olive).locator('.version', { hasText: 'First draft' }).getByRole('button', { name: 'Restore' }).click();
    await Promise.all([olive.reads(SCRIPT), ben.reads(SCRIPT)]);

    const mine = olive.page.getByRole('status').filter({ hasText: BEFORE });
    await expect(mine).toContainText(/You went back to First draft \(today, \d+:\d\d.*\)\. What was there/);
    expect(asked).toEqual([expect.stringMatching(/^Restore First draft \(today, \d+:\d\d.*\)\? Everybody in the project gets this version\. What is in the script now stays in History, under \u201cBefore restore\u201d\.$/)]);
    const his = ben.page.getByRole('status').filter({ hasText: BEFORE });
    await expect(his).toContainText(/^\S+ went back to First draft \(today, /);
    const seen = Date.now();
    await expect(his.getByRole('button', { name: 'Take that back' })).toHaveCount(0);

    // Whoever presses Undo to get it back is told where it is.
    await ben.click('Rain. Tomas drags');
    await ben.page.keyboard.press('ControlOrMeta+z');
    await expect(ben.page.getByText('Nothing to undo here. What was in the script before somebody went back to a version is in History')).toBeVisible();

    // There is time to read it: at least twenty seconds.
    await ben.page.waitForTimeout(seen + 19_500 - Date.now());
    await expect(his).toBeVisible();
    // When it does not work, the message says so and the button is still there.
    await olive.page.route('**/restore?*', (route) => route.abort());
    await mine.getByRole('button', { name: 'Take that back' }).click();
    await expect(mine).toContainText('cannot be reached');
    await olive.reads(SCRIPT);
    await olive.page.unroute('**/restore?*');
    await mine.getByRole('button', { name: 'Take that back' }).click();
    await Promise.all([olive.reads(rainWith(' And another chair.')), ben.reads(rainWith(' And another chair.'))]);
    await expect(ben.page.getByRole('status').filter({ hasText: 'went back to the copy from before a restore (today, ' })).toBeVisible();
  });

  test('can be done, and taken back, with the keyboard alone', async ({ room }) => {
    // So long everything that comes from the server over the open connection takes to get to Olive.
    let late = 0;
    const { olive, ben } = await room({
      prepare: async ({ page }, person) => {
        if (person !== OLIVE) return;
        await page.routeWebSocket(/\/collab/, (toPage) => {
          const toServer = toPage.connectToServer();
          toServer.onMessage((message) => void setTimeout(() => toPage.send(message), late));
        });
      },
    });
    const { keyboard } = olive.page;
    olive.page.on('dialog', (dialog) => void dialog.accept());
    await openHistory(olive);
    await nameDraft(olive, 'First draft');
    await ben.click('Rain. Tomas drags');
    await ben.type(' And another chair.');
    await olive.reads(rainWith(' And another chair.'));
    await historyOf(olive).locator('.version', { hasText: 'First draft' }).getByRole('button', { name: 'Restore' }).focus();
    await keyboard.press('Enter');
    await ben.reads(SCRIPT);
    // Enter does nothing yet: somebody may still be holding it down.
    await expect(olive.page.locator('.toast')).toBeFocused();
    await keyboard.press('Enter');
    await keyboard.press('Tab');
    await expect(olive.page.getByRole('button', { name: 'Take that back' })).toBeFocused();
    await ben.reads(SCRIPT);
    // The message about it comes a little later than the answer to the button, and gets the keyboard all the same.
    late = 40;
    await keyboard.press('Enter');
    await ben.reads(rainWith(' And another chair.'));
    await expect(olive.page.getByRole('status').filter({ hasText: 'You went back to the copy from before a restore' })).toBeVisible();
    await expect(olive.page.locator('.toast')).toBeFocused();
    late = 0;
    await keyboard.press('Escape');
    await expect(olive.page.locator('.toast')).toHaveCount(0);

    // As soon as somebody has written on, it would take that back as well.
    await historyOf(olive).locator('.version', { hasText: 'First draft' }).getByRole('button', { name: 'Restore' }).focus();
    await keyboard.press('Enter');
    await ben.reads(SCRIPT);
    // Colleagues can have the old script a moment before the message is here.
    await expect(olive.page.locator('.toast')).toBeFocused();
    await keyboard.press('Tab');
    await expect(olive.page.getByRole('button', { name: 'Take that back' })).toBeFocused();
    await ben.click('Rain. Tomas drags');
    await expect(olive.page.getByRole('button', { name: 'Take that back' })).toBeVisible();
    await ben.type(' He waits.');
    await expect(olive.page.getByRole('button', { name: 'Take that back' })).toHaveCount(0);
    await expect(olive.page.locator('.toast')).toBeFocused();
    await expect(olive.page.locator('.toast')).toContainText(BEFORE);
    await olive.reads(rainWith(' He waits.'));
  });

  test('is taken back once by a double click', async ({ room }) => {
    const { olive, ben } = await room();
    const { mouse } = olive.page;
    olive.page.on('dialog', (dialog) => void dialog.accept());
    await openHistory(olive);
    await nameDraft(olive, 'First draft');
    await ben.click('Rain. Tomas drags');
    await ben.type(' And another chair.');
    const written = rainWith(' And another chair.');
    await olive.reads(written);
    await historyOf(olive).locator('.version', { hasText: 'First draft' }).getByRole('button', { name: 'Restore' }).click();
    await ben.reads(SCRIPT);
    const back = olive.page.getByRole('button', { name: 'Take that back' });
    const { x, y, width, height } = (await back.boundingBox())!;
    // The second click comes to the button of the next message, which is in the same place by then.
    await mouse.move(x + width / 2, y + height / 2);
    await mouse.down();
    await mouse.up();
    await expect(olive.page.locator('.toast')).toContainText('You went back to the copy from before a restore');
    await mouse.down({ clickCount: 2 });
    await mouse.up({ clickCount: 2 });
    await olive.page.waitForTimeout(1000);
    await Promise.all([olive.reads(written), ben.reads(written)]);
    // A click of its own does what it says.
    await back.click();
    await Promise.all([olive.reads(SCRIPT), ben.reads(SCRIPT)]);
  });
});

test.describe('History', () => {
  test('names a draft without losing the keyboard, and forgets a name that was not wanted', async ({ room }) => {
    const { olive } = await room();
    const { page } = olive;
    const { keyboard } = page;
    const begin = historyOf(olive).getByRole('button', { name: 'Name the current version' });
    const field = historyOf(olive).getByLabel('Draft name');
    await olive.click('Unpacked boxes');
    await openHistory(olive);

    // Whoever came with the mouse goes on writing.
    for (const end of ['Cancel', 'Escape', 'Save', 'Enter']) {
      await begin.click();
      await expect(field).toHaveValue('');
      await keyboard.type('Half a name');
      if (end === 'Cancel' || end === 'Save') await historyOf(olive).getByRole('button', { name: end, exact: true }).click();
      else await keyboard.press(end);
      await expect(field).toHaveCount(0);
      await expect(olive.paper, end).toBeFocused();
    }
    await olive.type('!');
    await olive.shows('under a mug.!');
    await expect(historyOf(olive).locator('.version', { hasText: 'Half a name' })).toHaveCount(2);

    // With the keyboard, the button has it again.
    for (const end of ['Cancel', 'Escape', 'Save', 'Enter']) {
      await begin.press('Enter');
      await expect(field).toBeFocused();
      await expect(field).toHaveValue('');
      await keyboard.type('Another');
      if (end === 'Cancel' || end === 'Save') await historyOf(olive).getByRole('button', { name: end, exact: true }).press('Enter');
      else await keyboard.press(end);
      await expect(begin, end).toBeFocused();
    }
    await expect(historyOf(olive).getByRole('group', { name: /^Another \(/ })).toHaveCount(2);

    // Nobody is called back who has gone on already, and nothing is lost when it did not work.
    await page.route('**/snapshots?brief=1', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.fallback();
    });
    await begin.press('Enter');
    await keyboard.type('Slow');
    await keyboard.press('Enter');
    await page.getByLabel('Find', { exact: true }).or(page.getByRole('button', { name: 'Find', exact: true })).first().click();
    await expect(begin).toBeVisible();
    await expect(page.getByLabel('Find', { exact: true })).toBeFocused();
    await page.unroute('**/snapshots?brief=1');
    await page.route('**/snapshots?brief=1', (route) => route.abort());
    await begin.press('Enter');
    await keyboard.type('Lost');
    await historyOf(olive).getByRole('button', { name: 'Save', exact: true }).press('Enter');
    await expect(historyOf(olive).locator('.error')).toBeVisible();
    await expect(field).toHaveValue('Lost');
    await expect(historyOf(olive).getByRole('button', { name: 'Save', exact: true })).toBeFocused();
  });

  test('says the day and the time of every version, who wrote it and who named it', async ({ room, arrive }) => {
    const { project, olive, ben } = await room();
    await openHistory(olive);
    await nameDraft(olive, 'Draft');
    await ben.click('Rain. Tomas drags');
    await ben.type(' He waits.');
    await olive.reads(rainWith(' He waits.'));
    await expect(ben.status).toHaveText('Saved');
    await nameDraft(olive, 'Table read');
    // Two of the same name from the same minute.
    await nameDraft(olive, 'Draft');
    await expect(historyOf(olive).locator('.version')).toHaveCount(3);

    const second = historyOf(olive).locator('.version', { hasText: 'Table read' });
    await expect(second).toContainText(/\d+:\d\d.* \u00b7 named by /);
    await expect(second.getByRole('img', { name: 'Edited by Ben' })).toBeVisible();
    const names = await historyOf(olive).getByRole('group', { name: /^Draft/ }).evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')));
    expect(names).toHaveLength(2);
    expect(new Set(names).size, names.join()).toBe(2);
    await second.getByRole('button', { name: 'Preview' }).click();
    await expect(olive.page.getByRole('dialog', { name: /Table read \(today, \d+:\d\d/ })).toBeVisible();

    const day = async (days: number, title: string | RegExp) => {
      const later = await arrive(OLIVE);
      await later.page.clock.setFixedTime(Date.now() + days * 86_400_000);
      await later.open(project);
      await openHistory(later);
      await expect(historyOf(later).getByRole('heading', { name: title })).toBeVisible();
    };
    await expect(historyOf(olive).getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await day(1, 'Yesterday');
    await day(3, /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day \d+ [A-Z][a-z]+/);
  });

  test('shows the last fifty, and older ones when somebody asks for them', async ({ room, playwright }) => {
    const { project, olive } = await room();
    const api = await connect(playwright, OLIVE);
    for (let i = 1; i <= 53; i++) await post(api, `/projects/${project.id}/snapshots`, { name: `Number ${i}.` });
    await api.dispose();
    await openHistory(olive);
    const versions = historyOf(olive).locator('.version');
    await expect(versions).toHaveCount(50);
    await expect(versions.last()).toContainText('Number 4.');
    await historyOf(olive).getByRole('button', { name: 'Show older ones' }).press('Enter');
    await expect(versions).toHaveCount(53);
    await expect(versions.nth(50).getByRole('button', { name: 'Preview' })).toBeFocused();
    await expect(historyOf(olive).getByRole('button', { name: 'Show older ones' })).toHaveCount(0);
  });
});

test.describe('what is half-written in the comments', () => {
  test('is still there after the panel was closed, after History and in focus mode, and moves to other words', async ({ room }) => {
    const { ben, olive } = await room();
    const { page } = ben;
    const field = commentsOf(ben).getByRole('textbox');
    await ben.select('Unpacked');
    await page.keyboard.press('ControlOrMeta+Alt+m');
    await expect(field).toBeFocused();
    await page.keyboard.type('@Own');
    await commentsOf(ben).getByRole('option').first().waitFor();
    await page.keyboard.press('Enter');
    await page.keyboard.type('how many boxes');

    await commentsOf(ben).getByRole('button', { name: 'Close comments' }).click();
    await openComments(ben);
    await expect(field).toHaveValue('@Owner how many boxes');
    await openHistory(ben);
    await expect(field).toHaveCount(0);
    await openComments(ben);
    await expect(field).toHaveValue('@Owner how many boxes');
    await page.getByRole('button', { name: 'Focus', exact: true }).click();
    await expect(field).toHaveValue('@Owner how many boxes');
    await page.keyboard.press('Escape');
    await commentsOf(ben).getByRole('button', { name: /^Resolved/ }).click();
    await expect(field).toHaveValue('@Owner how many boxes');

    await ben.select('Rain', 'Rain. Tomas drags');
    await page.keyboard.press('ControlOrMeta+Alt+m');
    await expect(field).toHaveValue('@Owner how many boxes');
    await expect(field).toHaveAccessibleName('What you have written is now about these words');
    await expect(field).toHaveAccessibleDescription('Rain');
    await expect(field).toBeFocused();
    await page.keyboard.type(' are in the rain?');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(field).toHaveCount(0);
    for (const person of [ben, olive]) await expect(person.paper.locator('.comment-mark')).toHaveText('Rain');
    await openComments(olive);
    await expect(commentsOf(olive).getByText('how many boxes are in the rain?')).toHaveCount(1);
    // Whoever was mentioned before the panel was closed is told.
    await olive.page.getByRole('button', { name: /^Notifications/ }).click();
    await expect(olive.page.locator('.notification', { hasText: 'how many boxes are in the rain?' }).first()).toContainText(/mention/i);
    await olive.page.keyboard.press('Escape');
    // It has been sent, so the next one begins empty.
    await ben.select('Unpacked');
    await page.keyboard.press('ControlOrMeta+Alt+m');
    await expect(field).toHaveValue('');
    await commentsOf(ben).getByRole('button', { name: 'Cancel' }).click();
    await expect(field).toHaveCount(0);
  });

  test('is kept for a reply and for a change as well, also when somebody resolves or deletes the comment', async ({ room }) => {
    const { ben, olive } = await room();
    await comment(ben, 'Unpacked', 'How many boxes?');
    await openComments(olive);
    const his = commentsOf(olive).locator('.thread', { hasText: 'How many boxes?' });
    await his.getByRole('button', { name: 'Reply' }).click();
    const reply = commentsOf(olive).getByRole('textbox');
    await expect(reply).toBeFocused();
    await olive.page.keyboard.type('Seven, I think');
    await openHistory(olive);
    await openComments(olive);
    await expect(reply).toHaveValue('Seven, I think');
    await expect(reply).toHaveAccessibleName('Reply to Ben');

    const mine = commentsOf(ben).locator('.thread');
    await mine.locator('.comment').hover();
    await mine.getByRole('button', { name: 'Edit' }).click();
    await ben.page.keyboard.type(' And whose?');
    await commentsOf(ben).getByRole('button', { name: 'Close comments' }).click();
    await openComments(ben);
    await expect(commentsOf(ben).getByLabel('Change this comment')).toHaveValue('How many boxes? And whose?');

    await mine.getByRole('button', { name: 'Resolve' }).click();
    await expect(commentsOf(olive).getByText('Ben has resolved this.')).toBeVisible();
    await expect(reply).toHaveValue('Seven, I think');
    await commentsOf(ben).getByRole('button', { name: 'Cancel' }).click();
    ben.page.on('dialog', (dialog) => void dialog.accept());
    await commentsOf(ben).getByRole('button', { name: /^Resolved/ }).click();
    await mine.locator('.comment').hover();
    await mine.getByRole('button', { name: 'Delete' }).click();
    await expect(commentsOf(olive).getByText('Somebody has deleted the comment that you were writing this for.')).toBeVisible();
    await expect(reply).toHaveValue('Seven, I think');
  });

  test('is shown to somebody who may not comment any more, or is removed from the project, also with the panel closed', async ({ room }) => {
    const { ben, olive } = await room();
    await ben.select('Unpacked');
    await ben.page.keyboard.press('ControlOrMeta+Alt+m');
    await commentsOf(ben).getByRole('textbox').fill('How many boxes?');
    await commentsOf(ben).getByRole('button', { name: 'Close comments' }).click();
    await olive.page.getByRole('button', { name: /^Share/ }).click();
    await giveRole(olive.page, 'Ben', 'reader');
    await expect(commentsOf(ben).getByText('You can no longer comment here. Copy this if you want to keep it.')).toBeVisible();
    await expect(commentsOf(ben).getByRole('textbox')).toHaveValue('How many boxes?');
    await commentsOf(ben).getByRole('button', { name: 'Close comments' }).click();
    await remove(olive.page, 'Ben');
    await expect(ben.page.getByRole('alert')).toContainText('You are no longer a member of this project');
    await expect(ben.page.getByText('You were writing a comment. Copy it if you want to keep it.')).toBeVisible();
    await expect(ben.page.getByRole('textbox')).toHaveValue('How many boxes?');
  });
});

test.describe('the words of a comment', () => {
  test('are shown by a click on it, and the caret stays where it was', async ({ room }) => {
    const { olive, ben } = await room({ script: LONG });
    await comment(ben, 'Unpacked', 'How many boxes?');
    await openComments(olive);
    await olive.click('Above 3.');
    const [caret, mark] = [await whereIs(olive), olive.paper.locator('.comment-mark')];
    const thread = commentsOf(olive).locator('.thread');
    await inSight(olive, mark).toBe(false);
    await thread.getByText('How many boxes?').click();
    await inSight(olive, mark).toBe(true);
    await expect(mark).toHaveClass(/comment-mark-active/);
    expect(await whereIs(olive)).toEqual(caret);
    // The keyboard is still in the script as well.
    await expect(olive.paper).toBeFocused();
    await olive.type('!');
    await olive.shows('Above 3. Nobody says anything for a while.!');

    // Its buttons do not move anything.
    await olive.click('Above 3.');
    const top = await scrolled(olive);
    await thread.getByRole('button', { name: 'Reply' }).click();
    await commentsOf(olive).getByRole('button', { name: 'Cancel' }).click();
    expect(await scrolled(olive)).toBe(top);
    // With the keyboard, the quoted words are a button.
    await thread.getByRole('button', { name: 'Unpacked' }).press('Enter');
    await inSight(olive, mark).toBe(true);

    // Nothing moves for words that are gone.
    await ben.click('Unpacked boxes');
    for (let i = 0; i < 'Unpacked boxes. A will on the kitchen counter under a mug.'.length; i++) await ben.page.keyboard.press('Backspace');
    await expect(thread).toContainText('no longer in the script');
    await olive.click('Above 3.');
    const before = await scrolled(olive);
    await thread.getByText('How many boxes?').click();
    await olive.page.waitForTimeout(300);
    expect(await scrolled(olive)).toBe(before);
    await expect(thread.getByRole('button', { name: 'Unpacked' })).toHaveCount(0);
  });

  test('are shown to somebody who comes from the bell', async ({ room, arrive }) => {
    const { project, olive, ben } = await room({ script: LONG });
    await comment(olive, 'Unpacked', 'How many boxes?');
    await commentsOf(olive).getByRole('button', { name: 'Close comments' }).click();
    await olive.click('Above 3.');
    await openComments(ben);
    await commentsOf(ben).getByRole('button', { name: 'Reply' }).click();
    await commentsOf(ben).getByRole('textbox').fill('Seven, I think.');
    await commentsOf(ben).getByRole('button', { name: 'Reply' }).click();
    const thread = (await commentsOf(ben).locator('.thread').getAttribute('id'))!.replace('thread-', '');
    const { page } = olive;
    const mark = olive.paper.locator('.comment-mark');
    await inSight(olive, mark).toBe(false);
    await page.getByRole('button', { name: /notification/i }).click();
    await page.locator('.notification', { hasText: 'Seven, I think.' }).first().click();
    await inSight(olive, mark).toBe(true);

    const again = await arrive(OLIVE);
    await again.page.goto(`/projects/${project.id}?thread=${thread}`);
    await expect(commentsOf(again).locator('.thread')).toHaveClass(/active/);
    await inSight(again, again.paper.locator('.comment-mark')).toBe(true);
    await again.page.waitForTimeout(500);
    await inSight(again, again.paper.locator('.comment-mark')).toBe(true);
  });
});

test.describe('the title', () => {
  const heading = (page: Page) => page.getByRole('heading', { level: 1 });
  const button = (page: Page) => heading(page).getByRole('button');

  test('can be changed above the script, and colleagues see it at once', async ({ room }) => {
    const { project, olive, ben } = await room();
    const { page } = olive;
    const { keyboard } = page;
    const field = page.getByLabel('Project title');
    await expect(button(page)).toHaveAttribute('title', `Rename ${project.title}`);

    // With Find open, Escape only closes the field.
    await page.keyboard.press('ControlOrMeta+f');
    await button(page).click();
    await keyboard.type('Something else');
    await keyboard.press('Escape');
    await expect(field).toHaveCount(0);
    await expect(heading(page)).toHaveText(project.title);
    await expect(page.getByPlaceholder(/find/i).first()).toBeVisible();
    await expect(olive.paper).toBeFocused();

    await button(page).focus();
    await keyboard.press('Enter');
    await expect(field).toBeFocused();
    await keyboard.type('The other half');
    await keyboard.press('Enter');
    await expect(button(page)).toBeFocused();
    for (const person of [olive, ben]) await expect(heading(person.page)).toHaveText('The other half');

    // Leaving the field saves as well, and does not take the keyboard away from where somebody has gone.
    await button(ben.page).click();
    await ben.page.keyboard.type('Laundromat');
    await ben.click('Rain. Tomas drags');
    await expect(heading(olive.page)).toHaveText('Laundromat');
    await ben.type('!');
    await ben.shows('under the awning.!');
  });

  test('stays in the field when it could not be saved, and the reason stands beside it', async ({ room }) => {
    const { project, olive } = await room();
    const { page } = olive;
    const field = page.getByLabel('Project title');
    await button(page).click();
    await field.fill('');
    await page.keyboard.press('Enter');
    await expect(page.locator('.project-head').getByRole('alert')).toBeVisible();
    await expect(field).toBeVisible();
    await page.route(`**/api/projects/${project.id}`, (route) => (route.request().method() === 'PATCH' ? route.abort() : route.fallback()));
    await field.fill('The other half');
    await page.keyboard.press('Enter');
    await expect(page.locator('.project-head').getByRole('alert')).toBeVisible();
    await expect(field).toHaveValue('The other half');
    await page.unroute(`**/api/projects/${project.id}`);
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('The other half');
  });

  test('can be changed on the projects page', async ({ room, arrive }) => {
    const { project, ben } = await room();
    const { page } = await arrive(OLIVE);
    await page.goto('/');
    const search = page.getByRole('searchbox').or(page.getByPlaceholder(/search/i)).first();
    await search.fill(project.title);
    await page.getByRole('button', { name: `Actions for ${project.title}` }).first().click();
    await page.getByRole('menuitem', { name: 'Rename\u2026' }).click();
    const title = `Renamed ${Date.now()}`;
    await page.getByRole('dialog', { name: `Rename ${project.title}` }).getByLabel('Title').fill(title);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('article', { name: title })).toBeVisible();
    await expect(heading(ben.page)).toHaveText(title);
  });
});

test.describe('the projects page', () => {
  const card = (page: Page, title: string) => page.getByRole('article', { name: title, exact: true });
  const search = (page: Page) => page.getByRole('searchbox').or(page.getByPlaceholder(/search/i)).first();

  test('says what is in a copy, and shows new projects whatever was being looked for', async ({ playwright, arrive }) => {
    const api = await connect(playwright, OLIVE);
    const mark = Date.now().toString(36);
    const made: Project[] = [await newProject(api, `Half ${mark}`)];
    const { page } = await arrive(OLIVE);
    await page.goto('/');
    await search(page).fill(`Half ${mark}`);
    await page.getByRole('button', { name: `Actions for Half ${mark}` }).click();
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'copied' })).toHaveText(`\u201cHalf ${mark} (copy)\u201d has the script as it is now. People, comments and earlier versions were not copied.`);
    await expect(card(page, `Half ${mark} (copy)`)).toBeInViewport({ ratio: 0.5 });
    // The search still finds both, so it stays.
    await expect(search(page)).toHaveValue(`Half ${mark}`);

    const formats = page.getByRole('group', { name: 'Filter by format' }).getByRole('button');
    await formats.nth(2).click();
    await expect(card(page, `Half ${mark}`)).toHaveCount(0);
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByRole('dialog').getByLabel('Title').fill(`Another ${mark}`);
    await page.keyboard.press('Enter');
    await expect(card(page, `Another ${mark}`)).toBeInViewport({ ratio: 0.5 });
    await expect(search(page)).toHaveValue('');
    await expect(formats.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('People, comments and earlier versions')).toHaveCount(0);

    const { projects } = (await (await api.get('/api/projects')).json()) as { projects: Project[] };
    for (const { id } of [...made, ...projects.filter(({ title }) => title.includes(mark) && title !== made[0]!.title)]) await archive(api, id);
    await api.dispose();
  });

  test('says what went wrong until something else is done', async ({ playwright, arrive }) => {
    const api = await connect(playwright, OLIVE);
    const made = await newProject(api, `Alone ${Date.now().toString(36)}`);
    const { page } = await arrive(OLIVE);
    await page.route('**/duplicate', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong on the server.' } } }));
    // The list is loaded again by itself after a moment. That is not about this.
    const opened = Date.now();
    const again = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/projects' && Date.now() - opened > 3500);
    await page.goto('/');
    await page.getByRole('button', { name: `Actions for ${made.title}` }).click();
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    const error = page.getByRole('main').getByRole('alert');
    await expect(error).toHaveText('Something went wrong on the server.');
    await again;
    await page.waitForTimeout(500);
    await expect(error).toHaveText('Something went wrong on the server.');
    await page.getByRole('button', { name: `Actions for ${made.title}` }).click();
    await page.getByRole('menuitem', { name: 'Rename\u2026' }).click();
    await expect(error).toHaveCount(0);
    await archive(api, made.id);
    await api.dispose();
  });

  test('shows by itself how long a script is that somebody has just left', async ({ room }) => {
    const { project, olive } = await room({ script: LONG });
    const { page } = olive;
    await expect(olive.status).toHaveText('Saved');
    const pages = page.locator('.statusbar').getByText(/^\d+ pages$/);
    const before = (await pages.textContent())!;
    await olive.click('Above 1.', 'start');
    for (const key of ['ControlOrMeta+a', 'ControlOrMeta+c', 'ArrowRight', 'ControlOrMeta+v']) await page.keyboard.press(key);
    await expect(pages).not.toHaveText(before);
    const now = (await pages.textContent())!;
    await page.getByRole('link', { name: /Writers Room/ }).first().click();
    await expect(card(page, project.title)).toContainText(now);
  });

  test('and all others never speak of 0 pages or 1 pages', async ({ room, arrive }) => {
    const { project, olive } = await room({ script: [] });
    const nowhere = async (page: Page) => expect(await page.locator('body').innerText()).not.toMatch(/\b0 pages|\b1 pages|0 min/);
    await openHistory(olive);
    await nameDraft(olive, 'Nothing yet');
    await nowhere(olive.page);
    await historyOf(olive).getByRole('button', { name: 'Preview' }).click();
    await expect(olive.page.getByRole('dialog')).toBeVisible();
    await nowhere(olive.page);
    await olive.page.keyboard.press('Escape');
    await olive.paper.click();
    await olive.type('fade in');
    await expect(olive.page.locator('.statusbar')).toContainText('1 page');
    await nameDraft(olive, 'Something');
    await nowhere(olive.page);
    const { page } = await arrive(BEN);
    await page.goto('/');
    await expect(card(page, project.title).first()).toBeVisible();
    await nowhere(page);
  });
});
