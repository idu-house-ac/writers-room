// Comments: they belong to their words, and what somebody has written of one is never lost, sent twice or out of sight.
import type { Locator, Route, WebSocketRoute } from '@playwright/test';
import { BEN, OLIVE, archive, changePerson, connect, invite, newProject } from './people';
import { SCRIPT, expect, test, withLines, type ScriptPage } from './script';

test('a comment is marked for everybody at once, and follows its words', async ({ room }) => {
  const { olive, ben } = await room();
  await ben.select('Unpacked');
  await ben.page.keyboard.press('ControlOrMeta+Alt+m');
  await ben.page.getByPlaceholder('Comment on this selection.').fill('How many boxes?');
  await ben.page.getByLabel('Comments').getByRole('button', { name: 'Comment', exact: true }).click();
  for (const page of [ben, olive]) await expect(page.paper.locator('.comment-mark')).toHaveText('Unpacked');
  await olive.page.getByRole('button', { name: /^Comments/ }).click();
  await expect(olive.page.getByLabel('Comments').getByText('How many boxes?')).toBeVisible();

  // The scene goes to the top, the line becomes another element, and a new line begins in front of the words.
  await olive.moveScene("INT. NADIA'S APARTMENT", 'INT. LAUNDROMAT');
  await olive.click('Unpacked boxes', 'start');
  await olive.setElement('dialogue');
  await olive.page.keyboard.press('Enter');
  const moved = [...SCRIPT.slice(10), ...SCRIPT.slice(0, 10)].map((line) => (line.startsWith('action: Unpacked') ? line.replace('action', 'dialogue') : line));
  await ben.reads(withLines(moved, "sceneHeading: INT. NADIA'S", 'dialogue: '));
  for (const page of [ben, olive]) {
    await expect(page.paper.locator('.comment-mark')).toHaveText('Unpacked');
    await expect(page.page.getByText('no longer in the script')).toHaveCount(0);
  }
});

const commentsOf = ({ page }: ScriptPage) => page.getByRole('complementary', { name: 'Comments' });
const threadsOf = (person: ScriptPage) => commentsOf(person).locator('.comment-body');
const openComments = ({ page }: ScriptPage) => page.getByRole('button', { name: /^Comments/ }).click();
const openHistory = ({ page }: ScriptPage) => page.getByRole('button', { name: 'History', exact: true }).click();
const rainWith = (more: string) => SCRIPT.map((line) => line.replace('a chair', `a chair${more}`));

/** Chooses a word and begins to write a comment on it. */
async function begin(person: ScriptPage, word: string, text: string, line = word): Promise<void> {
  await person.select(word, line);
  await person.page.keyboard.press('ControlOrMeta+Alt+m');
  await expect(commentsOf(person).locator('.composing textarea:focus')).toHaveCount(1);
  await person.page.keyboard.type(text);
}

/** From here on what is written in the comments is on its way for as long as the test wants. The oldest one arrives first. */
async function slowLine({ page }: ScriptPage): Promise<{ arrives: () => Promise<void>; fails: () => Promise<void> }> {
  const onTheirWay: Route[] = [];
  await page.route('**/comments{,/**}', (route) => (route.request().method() === 'GET' ? route.fallback() : void onTheirWay.push(route)));
  const next = async () => {
    await expect.poll(() => onTheirWay.length).toBeGreaterThan(0);
    return onTheirWay.shift()!;
  };
  return { arrives: async () => (await next()).continue(), fails: async () => (await next()).abort('connectionfailed') };
}

test.describe('a comment that is on its way', () => {
  test('is not sent twice, also by somebody who has closed the comments meanwhile', async ({ room }) => {
    const { ben } = await room();
    const line = await slowLine(ben);
    await begin(ben, 'Unpacked', 'How many boxes?');
    await ben.page.keyboard.press('ControlOrMeta+Enter');
    await openHistory(ben);
    await openComments(ben);
    const field = commentsOf(ben).getByRole('textbox');
    await expect(field).toHaveValue('How many boxes?');
    await expect(field).not.toBeEditable();
    await expect(commentsOf(ben).getByRole('button', { name: 'Sending…' })).toBeDisabled();
    await expect(commentsOf(ben).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await field.press('ControlOrMeta+Enter');
    await line.arrives();
    await expect(threadsOf(ben)).toHaveText(['How many boxes?']);
    await expect(field).toHaveCount(0);
  });

  test('says so when it could not be sent, wherever somebody is by then', async ({ room }) => {
    const { ben } = await room();
    const line = await slowLine(ben);
    await begin(ben, 'Unpacked', 'How many boxes?');
    await ben.page.keyboard.press('ControlOrMeta+Enter');
    await commentsOf(ben).getByRole('button', { name: 'Close comments' }).click();
    await line.fails();
    await expect(ben.page.getByRole('status').filter({ hasText: 'Your comment has not been sent, it is still in Comments. Writers Room cannot be reached right now.' })).toBeVisible();
    await openComments(ben);
    const field = commentsOf(ben).getByRole('textbox');
    await expect(field).toHaveValue('How many boxes?');
    await expect(commentsOf(ben).locator('.composing').getByRole('alert')).toHaveText('Writers Room cannot be reached right now.');
    await field.press('End');
    await ben.page.keyboard.type(' And whose?');
    await commentsOf(ben).getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(commentsOf(ben).getByRole('alert')).toHaveCount(0);
    await line.arrives();
    await expect(threadsOf(ben)).toHaveText(['How many boxes? And whose?']);
    await expect(ben.page.locator('.toast')).toHaveCount(0);
  });

  test('does not stand in the way of the next one', async ({ room }) => {
    const { ben } = await room();
    const line = await slowLine(ben);
    await begin(ben, 'Unpacked', 'How many boxes?');
    await ben.page.keyboard.press('ControlOrMeta+Enter');
    await begin(ben, 'Rain', 'Is it cold', 'Rain. Tomas drags');
    await line.arrives();
    await expect(threadsOf(ben)).toHaveText(['How many boxes?']);
    await ben.page.keyboard.type(' as well?');
    const field = commentsOf(ben).getByRole('textbox');
    await expect(field).toHaveValue('Is it cold as well?');
    await expect(field).toHaveAccessibleDescription('Rain');
    await ben.page.keyboard.press('ControlOrMeta+Enter');
    await line.arrives();
    await expect(threadsOf(ben)).toHaveText(['Is it cold as well?', 'How many boxes?']);
    await expect(field).toHaveCount(0);
    await ben.reads(SCRIPT);
  });

  test('keeps its words and its place when it could not be sent, also for the one that is written after that', async ({ room }) => {
    const { ben } = await room();
    const line = await slowLine(ben);
    await begin(ben, 'Unpacked', 'How many boxes?');
    await ben.page.keyboard.press('ControlOrMeta+Enter');
    await line.fails();
    await expect(commentsOf(ben).locator('.composing').getByRole('alert')).toBeVisible();
    await begin(ben, 'Rain', 'Is it cold?', 'Rain. Tomas drags');
    const fields = commentsOf(ben).getByRole('textbox');
    await expect(fields).toHaveCount(2);
    for (const [text, about] of [['How many boxes?', 'Unpacked'], ['Is it cold?', 'Rain']] as const) await expect(fields.and(commentsOf(ben).getByRole('textbox', { description: about }))).toHaveValue(text);
    await ben.reads(SCRIPT);
  });

  test('does not keep anybody who leaves, once it has arrived', async ({ room, newcomer }) => {
    const { project, olive } = await room();
    const dana = await newcomer('Dana', project);
    const { page } = dana;
    const line = await slowLine(dana);
    const question = page.getByRole('dialog', { name: 'Your comment has not been sent' });
    await begin(dana, 'Unpacked', 'How many boxes?');
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.getByRole('link', { name: 'Writers Room home' }).click();
    await expect(question).toBeVisible();
    await line.arrives();
    await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
    await expect(question).toHaveCount(0);
    await openComments(olive);
    await expect(threadsOf(olive)).toHaveText(['How many boxes?']);

    await page.getByRole('link', { name: `Open ${project.title}` }).click();
    await expect(dana.status).toHaveText('Saved');
    await begin(dana, 'Rain', 'Is it cold?', 'Rain. Tomas drags');
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await line.arrives();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(threadsOf(olive)).toHaveText(['Is it cold?', 'How many boxes?']);
  });

  test('is a second one when the next has been written before the first has arrived, and each keeps its own words', async ({ room }) => {
    const { ben, olive } = await room();
    const line = await slowLine(ben);
    await begin(ben, 'Unpacked', 'How many boxes?');
    await ben.page.keyboard.press('ControlOrMeta+Enter');
    await begin(ben, 'Rain', 'Is it cold?', 'Rain. Tomas drags');
    await ben.page.keyboard.press('ControlOrMeta+Enter');
    await expect(commentsOf(ben).getByRole('button', { name: 'Sending…' })).toHaveCount(2);
    // The first one does not get through. It waits there, and the other one is not held up by it.
    await line.fails();
    await expect(commentsOf(ben).getByRole('alert')).toHaveText('Writers Room cannot be reached right now.');
    await line.arrives();
    await expect(threadsOf(ben)).toHaveText(['Is it cold?']);
    await expect(commentsOf(ben).getByRole('textbox')).toHaveValue('How many boxes?');
    await commentsOf(ben).getByRole('button', { name: 'Comment', exact: true }).click();
    await line.arrives();
    await openComments(olive);
    const quoted = commentsOf(olive).locator('.thread', { hasText: 'How many boxes?' }).locator('.quote');
    await expect(quoted).toHaveText('Unpacked');
    await expect(threadsOf(olive)).toHaveText(['Is it cold?', 'How many boxes?']);
  });
});

test('Edit without a change puts nothing back over newer words, and is over when the comments are closed', async ({ room, arrive }) => {
  const { project, ben } = await room();
  await begin(ben, 'Unpacked', 'First text');
  await ben.page.keyboard.press('ControlOrMeta+Enter');
  await expect(threadsOf(ben)).toHaveText(['First text']);
  const later = await arrive(BEN);
  await later.open(project);
  await openComments(later);
  const edit = async (person: ScriptPage) => {
    await threadsOf(person).hover();
    await commentsOf(person).getByRole('button', { name: 'Edit' }).click();
    await expect(commentsOf(person).getByRole('textbox')).toBeFocused();
  };
  const sent: string[] = [];
  later.page.on('request', (request) => void (request.method() === 'PATCH' && sent.push(request.url())));

  await edit(later);
  await commentsOf(later).getByRole('button', { name: 'Close comments' }).click();
  await openComments(later);
  await expect(threadsOf(later)).toHaveText(['First text']);
  await expect(commentsOf(later).getByRole('textbox')).toHaveCount(0);

  await edit(later);
  await edit(ben);
  await ben.page.keyboard.type(', much better now');
  await ben.page.keyboard.press('ControlOrMeta+Enter');
  await expect(threadsOf(ben)).toHaveText(['First text, much better now']);
  // Letters that are taken out again are no change.
  await later.page.keyboard.type('!');
  await later.page.keyboard.press('Backspace');
  await commentsOf(later).getByRole('button', { name: 'Save' }).click();
  await expect(threadsOf(later)).toHaveText(['First text, much better now']);
  await later.page.waitForTimeout(500);
  for (const person of [ben, later]) await expect(threadsOf(person)).toHaveText(['First text, much better now']);
  expect(sent).toEqual([]);
});

test('nobody loses half a comment without a question', async ({ room, newcomer }) => {
  const { project } = await room();
  const dana = await newcomer('Dana', project);
  const { page } = dana;
  const { keyboard } = page;
  const field = commentsOf(dana).getByRole('textbox');
  const question = page.getByRole('dialog', { name: 'Your comment has not been sent' });
  const home = page.getByRole('link', { name: 'Writers Room home' });
  const projects = page.getByRole('heading', { name: 'Projects' });
  const step = (steps: number) => page.evaluate((steps) => history.go(steps), steps);
  const menu = async (item: string) => {
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  const reload = async (stay: boolean) => {
    const [dialog] = await Promise.all([page.waitForEvent('dialog'), page.evaluate(() => void setTimeout(() => location.reload()))]);
    expect(dialog.type()).toBe('beforeunload');
    await (stay ? dialog.dismiss() : dialog.accept());
  };
  const isStillThere = async () => {
    await expect(question).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/projects/${project.id}$`));
    await expect(field).toHaveValue('half of a thought');
  };

  // An empty field is nothing to ask about.
  await begin(dana, 'Unpacked', '');
  await home.click();
  await expect(projects).toBeVisible();
  await page.getByRole('link', { name: `Open ${project.title}` }).click();
  await expect(dana.status).toHaveText('Saved');
  await openComments(dana);
  await expect(field).toHaveCount(0);

  await begin(dana, 'Unpacked', 'half of a thought');
  await home.click();
  await expect(question.getByRole('textbox')).toHaveValue('half of a thought');
  await question.getByRole('button', { name: 'Stay here' }).click();
  await isStillThere();
  await menu('Account');
  await keyboard.press('Escape');
  await isStillThere();
  await step(-1);
  await expect(question).toBeVisible();
  // Whoever is still holding down Enter stays.
  await keyboard.press('Enter');
  await isStillThere();
  await reload(true);
  await isStillThere();
  await commentsOf(dana).getByRole('button', { name: 'Close comments' }).click();
  await menu('Sign out');
  await expect(question.getByRole('textbox')).toHaveValue('half of a thought');
  await question.getByRole('button', { name: 'Stay signed in' }).click();
  await openComments(dana);
  await isStillThere();

  await step(-1);
  await question.getByRole('button', { name: 'Leave anyway' }).click();
  await expect(projects).toBeVisible();
  await step(1);
  await expect(dana.status).toHaveText('Saved');
  await begin(dana, 'Unpacked', 'half of a thought');
  await reload(false);
  await expect(dana.status).toHaveText('Saved');
  await expect(field).toHaveCount(0);
  await begin(dana, 'Unpacked', 'half of a thought');
  await menu('Sign out');
  await question.getByRole('button', { name: 'Sign out anyway' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('the question before leaving is a window of its own, and shows nothing once somebody is signed out', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const dana = await newcomer('Dana', project);
  const { page } = dana;
  const question = page.getByRole('dialog', { name: 'Your comment has not been sent' });
  const share = page.getByRole('dialog', { name: /^Share/ });
  const back = () => page.evaluate(() => history.back());
  await page.goto('/');
  await page.getByRole('link', { name: `Open ${project.title}` }).click();
  await expect(dana.status).toHaveText('Saved');
  await begin(dana, 'Unpacked', 'half of a thought');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await back();
  await expect(question.getByRole('textbox')).toHaveValue('half of a thought');
  // Everything is drawn again when a colleague writes.
  await olive.click('Rain. Tomas');
  await olive.type(' He sits.');
  await dana.shows('He sits.');
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(share).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(share).toHaveCount(0);

  const other = await page.context().newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Account menu' }).click();
  await other.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('alertdialog', { name: 'You are signed out' })).toBeVisible();
  // Whoever sits there now is perhaps somebody else.
  await back();
  await expect(question).toBeVisible();
  await expect(question).not.toContainText('half of a thought');
  await expect(question.getByRole('textbox')).toHaveCount(0);
  await question.getByRole('button', { name: 'Stay here' }).click();
  await expect(page.getByRole('alertdialog', { name: 'You are signed out' })).toBeVisible();
});

test('half a comment can be copied when Writers Room was updated meanwhile', async ({ room }) => {
  let isUpdated = false;
  const connections: WebSocketRoute[] = [];
  const { ben } = await room({
    prepare: async ({ page }, person) => {
      if (person !== BEN) return;
      await page.routeWebSocket(/\/collab/, (connection) => {
        connections.push(connection);
        const server = connection.connectToServer();
        // The page says which version it is from when it connects.
        connection.onMessage((message) => server.send(isUpdated ? Buffer.from(message.toString('latin1').replace(/"v":\d/, '"v":0'), 'latin1') : message));
      });
    },
  });
  await begin(ben, 'Unpacked', 'half of a thought');
  isUpdated = true;
  for (const connection of connections) await connection.close();
  const card = ben.page.getByRole('alertdialog', { name: 'Writers Room was updated' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('You were writing a comment.');
  await expect(card.getByRole('textbox')).toHaveValue('half of a thought');
  const asked: string[] = [];
  ben.page.on('dialog', (dialog) => {
    asked.push(dialog.type());
    void dialog.accept();
  });
  isUpdated = false;
  await card.getByRole('button', { name: 'Reload the page' }).click();
  await expect(card).toHaveCount(0);
  await expect(ben.status).toHaveText('Saved');
  expect(asked).toEqual(['beforeunload']);
});

test('nobody loses half a comment by joining another project', async ({ room, newcomer, playwright }) => {
  const { project } = await room();
  const dana = await newcomer('Dana', project);
  const { page } = dana;
  const { user } = (await (await page.request.get('/api/auth/me')).json()) as { user: { id: string; email: string } };
  const olive = await connect(playwright, OLIVE);
  await changePerson(olive, user.id, { confirm: user.email });
  const other = await newProject(olive, 'Another script');
  await invite(olive, other.id, user.email, 'reader');
  await begin(dana, 'Unpacked', 'half of a thought');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByRole('dialog', { name: 'Your comment has not been sent' }).getByRole('button', { name: 'Stay here' }).click();
  await expect(commentsOf(dana).getByRole('textbox')).toHaveValue('half of a thought');
  await expect(page).toHaveURL(new RegExp(`/projects/${project.id}$`));
  await archive(olive, other.id);
  await olive.dispose();
});

test('half a comment is shown to somebody who leaves the project over it', async ({ room, newcomer }) => {
  const { project } = await room();
  const dana = await newcomer('Dana', project);
  await begin(dana, 'Unpacked', 'half of a thought');
  await dana.page.getByRole('button', { name: /^Share/ }).click();
  await dana.page.getByRole('button', { name: 'Leave this project' }).click();
  await dana.page.getByRole('group', { name: 'Question' }).getByRole('button', { name: /^Leave/ }).click();
  await expect(dana.page.getByText('You were writing a comment. Copy it if you want to keep it.')).toBeVisible();
  await expect(dana.page.getByRole('textbox')).toHaveValue('half of a thought');
  await dana.page.getByRole('link', { name: 'Back to projects' }).click();
  await expect(dana.page.getByRole('heading', { name: 'Projects' })).toBeVisible();
});

test('a new comment can be seen after it was sent, also when only resolved ones were shown', async ({ room }) => {
  const { ben } = await room();
  await openComments(ben);
  await commentsOf(ben).getByRole('button', { name: /^Resolved/ }).click();
  await begin(ben, 'Unpacked', 'How many boxes?');
  await ben.page.keyboard.press('ControlOrMeta+Enter');
  await expect(threadsOf(ben)).toHaveText(['How many boxes?']);
  await expect(commentsOf(ben).getByRole('button', { name: /^Open/ })).toHaveAttribute('aria-pressed', 'true');
});

test('whoever has sent a comment writes on behind its words, and the words stay', async ({ room }) => {
  const { ben } = await room();
  const { page } = ben;
  const button = (name: string) => commentsOf(ben).getByRole('button', { name, exact: true });
  await begin(ben, 'chair', 'Which one?', 'Rain. Tomas drags');
  await page.keyboard.press('ControlOrMeta+Enter');
  // At once, before the server has answered.
  await ben.type(' or two');
  await ben.reads(rainWith(' or two'));
  await expect(threadsOf(ben)).toHaveText(['Which one?']);

  await begin(ben, 'awning', 'Red?', 'Rain. Tomas drags');
  // With the keyboard on the button, and Enter held down a little longer.
  await button('Comment').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await ben.type(', red');
  await ben.reads(rainWith(' or two').map((line) => line.replace('awning', 'awning, red')));
  await begin(ben, 'kitchen', 'Which?', 'Unpacked');
  await button('Comment').click();
  await ben.type(' or bar');
  const all = rainWith(' or two').map((line) => line.replace('awning', 'awning, red').replace('kitchen', 'kitchen or bar'));
  await ben.reads(all);

  // An Enter soon after a click is meant for the script.
  await begin(ben, 'bar', 'Or both?', 'Unpacked');
  await button('Comment').click();
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await ben.type('A mug.');
  const parted = all.flatMap((line) => (line.includes(' or bar') ? [line.slice(0, line.indexOf(' or bar') + 7), `action: A mug.${line.slice(line.indexOf(' or bar') + 7)}`] : [line]));
  await ben.reads(parted);
  for (let i = 0; i < 9 && (await ben.read()).length > all.length; i++) await page.keyboard.press('ControlOrMeta+z');
  await ben.reads(all);

  // Whoever has thought better of it has the words selected as before.
  await begin(ben, 'Unpacked', 'Hm.');
  // Nobody is quicker than this.
  await page.waitForTimeout(300);
  await button('Cancel').click();
  await expect(ben.paper).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Unpacked');

  // Enter twice on a button, or held down there, does nothing in the script.
  for (const [name, then] of [['Cancel', 'Enter'], ['Cancel', 'hold'], ['Comment', 'Enter']] as const) {
    await begin(ben, 'machines', 'Hm?', 'Twelve');
    await button(name).focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    if (then === 'Enter') await page.keyboard.press('Enter');
    else {
      for (let i = 0; i < 3; i++) await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
    }
    await page.waitForTimeout(500);
    await ben.reads(all);
  }
  await expect(threadsOf(ben).filter({ hasText: 'Hm?' })).toHaveCount(1);

  // After a reply or a change the keyboard is in the thread that it was about.
  const first = commentsOf(ben).locator('.thread', { hasText: 'Which one?' });
  await first.getByRole('button', { name: 'Reply' }).click();
  await page.keyboard.type('The red one');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(first.locator('.comment-body')).toHaveText(['Which one?', 'The red one']);
  await expect(first.locator('button.quote')).toBeFocused();
  await ben.reads(all);
});

for (const [width, height] of [[1360, 860], [1100, 420], [780, 420]] as const) {
  test(`the names after @ and the whole field can be seen in a window of ${width} by ${height}`, async ({ room }) => {
    const { ben } = await room();
    for (const [word, line] of [['machines', 'Twelve'], ['door', 'The door'], ['Rain', 'Rain.'], ['chair', 'Rain.'], ['Unpacked', 'Unpacked'], ['kitchen', 'Unpacked']] as const) {
      await begin(ben, word, `About the ${word}`, line);
      await ben.page.keyboard.press('ControlOrMeta+Enter');
      await expect(threadsOf(ben).filter({ hasText: `About the ${word}` })).toHaveCount(1);
    }
    await ben.page.setViewportSize({ width, height });
    const names = ben.page.getByRole('option');
    const all = async (send: string) => {
      const field = commentsOf(ben).getByRole('textbox');
      const row = field.locator('xpath=../..');
      const parts = [field, row.getByRole('button', { name: 'Cancel' }), row.getByRole('button', { name: send, exact: true })];
      for (const part of parts) await onTop(part);
      await ben.page.keyboard.type('Hello @');
      await expect(names).toHaveCount(2);
      for (const part of [...parts, names.first(), names.last()]) await onTop(part);
      await ben.page.keyboard.press('Enter');
      await expect(field).toHaveValue(/^Hello @\w+ $/);
      await row.getByRole('button', { name: 'Cancel' }).click();
      await expect(field).toHaveCount(0);
    };
    const last = commentsOf(ben).locator('.thread').last();
    await last.getByRole('button', { name: 'Reply' }).click();
    await all('Reply');
    if (width < 800) return;
    // The list is at its end, and a new comment is at its beginning.
    await ben.select('Rain', 'Rain.');
    await ben.page.keyboard.press('ControlOrMeta+Alt+m');
    await expect(commentsOf(ben).getByRole('textbox')).toBeFocused();
    await all('Comment');
  });
}

/** The whole of it can be seen: nothing cuts it off, and nothing lies over it. */
async function onTop(part: Locator): Promise<void> {
  await expect(part).toBeInViewport({ ratio: 0.98 });
  const covered = await part.evaluate((dom) => {
    const { left, right, top, bottom } = dom.getBoundingClientRect();
    return [[left + 4, top + 4], [right - 4, bottom - 4], [(left + right) / 2, (top + bottom) / 2]].filter(([x, y]) => !dom.contains(document.elementFromPoint(x!, y!))).length;
  });
  expect(covered).toBe(0);
}
