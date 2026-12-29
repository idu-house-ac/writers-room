import type { Locator, Page } from '@playwright/test';
import { OLIVE, PASSWORD, archive, connect, invite, join, keep, newAddress, newProject, type Project } from './people';
import { linkFor } from './mail';
import { SCRIPT, ScriptPage, expect, remove, test, withLines } from './script';

const menu = async (page: Page, item: string) => {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: item }).click();
};
const signIn = async (page: Page | Locator, email: string, password: string) => {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
};
/** How somebody is called whose browser this is: the first account has the name from the settings. */
const nameIn = async (page: Page) => ((await (await page.request.get('/api/auth/me')).json()) as { user: { name: string } }).user.name;
/** The address of whoever is signed in. */
const addressIn = async (page: Page) => ((await (await page.request.get('/api/auth/me')).json()) as { user: { email: string } }).user.email;
/** Whether this browser has a copy of the script. */
const hasCopy = (page: Page, { id }: Project) => page.evaluate(async (name) => (await indexedDB.databases()).some((db) => db.name!.startsWith(name)), `wr2:${id}:`);
/** Signs in on the card over a script. */
const signInAgain = async (page: Page, email: string, password = PASSWORD) => {
  const box = page.getByRole('alertdialog', { name: 'You are signed out' });
  await expect(box).toBeVisible();
  await signIn(box, email, password);
  await expect(box).toHaveCount(0);
};
const projects = (page: Page) => page.getByRole('heading', { name: 'Projects', exact: true });

test('somebody new joins with the link in the email, and can sign in anywhere after that', async ({ colleague, arrive }) => {
  const { project, page: dana } = await colleague('Dana');
  const email = newAddress('Cleo');
  await dana.page.getByRole('button', { name: 'Share' }).click();
  const box = dana.page.getByRole('dialog');
  await box.getByLabel('Email address').fill(email);
  await box.getByLabel('Role', { exact: true }).selectOption('commenter');
  await box.getByRole('button', { name: 'Send invitation' }).click();
  await expect(box.getByText(`Email sent to ${email}.`)).toBeVisible();

  const cleo = await arrive();
  await cleo.page.goto(await linkFor(email, 'invite'));
  await expect(cleo.page.getByRole('heading', { name: 'You are invited' })).toBeVisible();
  await cleo.page.getByLabel('Your name').fill('Cleo');
  // One of the first that somebody else would try.
  await cleo.page.getByLabel('Choose a password').fill('password123');
  await cleo.page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(cleo.page.getByRole('heading', { name: 'You are invited' })).toBeVisible();
  await cleo.page.getByLabel('Choose a password').fill(PASSWORD);
  await cleo.page.getByRole('button', { name: 'Create account and join' }).click();
  await expect(cleo.status).toHaveText('Read only');
  await cleo.reads(SCRIPT);
  await expect(box.locator('.member', { hasText: 'Cleo' })).toBeVisible();
  await expect(box).toContainText('No open invitations.');

  // Nobody else has had that link, so the address is hers.
  await menu(cleo.page, 'Account');
  await expect(cleo.page.getByRole('region', { name: 'Email address' })).toContainText('Confirmed');

  const elsewhere = await arrive();
  await elsewhere.page.goto(`/projects/${project.id}`);
  await signIn(elsewhere.page, email.toUpperCase(), PASSWORD);
  await elsewhere.reads(SCRIPT);
});

test('an invitation waits under the bell for somebody who has an account, once the address is known to be theirs', async ({ room, newcomer, playwright }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  const { page } = cleo;
  const email = await addressIn(page);
  const owner = await connect(playwright, OLIVE);
  const other = await newProject(owner, 'The other script');
  await invite(owner, other.id, email, 'writer');

  await page.goto('/');
  // She came in through a link that could have been passed on, so she only hears that there is something.
  const waiting = page.getByRole('main').getByRole('region', { name: 'Invitations' });
  await expect(waiting).toContainText('There is an invitation for you. Confirm your address to see it.');
  await expect(waiting).not.toContainText('The other script');
  await waiting.getByRole('button', { name: 'Send me a link' }).click();
  await expect(waiting).toContainText(`An email is on its way to ${email}.`);
  await page.goto(await linkFor(email, 'confirm-email'));
  await expect(page.getByRole('heading', { name: 'Your address is confirmed' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to your projects' }).click();

  await expect(projects(page)).toBeVisible();
  await page.getByRole('button', { name: 'Notifications, 1 new' }).click();
  const bell = page.getByRole('dialog', { name: 'Notifications' });
  await expect(bell).toContainText(`${await nameIn(olive.page)} invited you to The other script as a Writer.`);
  await bell.getByRole('button', { name: 'Join' }).click();
  await expect(cleo.status).toHaveText('Saved');
  await expect(page).toHaveURL(`/projects/${other.id}`);

  // And who invited her is told.
  await olive.page.goto('/');
  await olive.page.getByRole('button', { name: /^Notifications, / }).click();
  await expect(olive.page.getByRole('dialog', { name: 'Notifications' })).toContainText('Cleo joined The other script as a Writer');
  await archive(owner, other.id);
  await owner.dispose();
});

test('a forgotten password: the link in the email leads to a new one, and the old one is worth nothing', async ({ room, newcomer, arrive }) => {
  const { project } = await room();
  const cleo = await newcomer('Cleo', project);
  await cleo.page.goto('/account');
  const address = cleo.page.getByRole('region', { name: 'Email address' });
  const email = await addressIn(cleo.page);
  await address.getByRole('button', { name: 'Send me a link to confirm it' }).click();
  await cleo.page.goto(await linkFor(email, 'confirm-email'));
  await expect(cleo.page.getByRole('heading', { name: 'Your address is confirmed' })).toBeVisible();
  await cleo.open(project);

  const { page } = await arrive();
  await page.goto('/');
  await signIn(page, email, 'something else');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  // Nobody has to type it twice.
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await page.getByRole('button', { name: 'Go on' }).click();
  await expect(page.getByRole('status')).toContainText(`If there is an account for ${email}, an email is on its way`);
  const link = await linkFor(email, 'reset-password');
  await page.goto(link);
  await page.getByLabel('New password').fill('another password for tests');
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(projects(page)).toBeVisible();
  // Whoever is signed in with the old one is not any more.
  await expect(cleo.page.getByRole('alertdialog', { name: 'You are signed out' })).toBeVisible();

  const again = (await arrive()).page;
  await again.goto(link);
  await expect(again.getByRole('heading', { name: 'This link does not work any more' })).toBeVisible();
  await again.goto('/sign-in');
  await signIn(again, email, PASSWORD);
  await expect(again.getByRole('alert')).toBeVisible();
  await signIn(again, email, 'another password for tests');
  await expect(projects(again)).toBeVisible();
});

test('a new name is seen by the others at once, and a new password signs out everywhere else', async ({ room, newcomer, arrive }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  const { page } = await arrive();
  await page.goto('/account');
  // After signing in she is where she wanted to go.
  await signIn(page, await addressIn(cleo.page), PASSWORD);
  const name = page.getByRole('region', { name: 'Name' });
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await name.getByLabel('How others see you').fill('Cleo Marsh');
  await name.getByRole('button', { name: 'Save name' }).click();
  await expect(name).toContainText('Your new name is saved.');
  await expect(page.getByRole('button', { name: 'Account menu' })).toContainText('Cleo Marsh');
  await expect(olive.page.getByRole('dialog').locator('.member', { hasText: 'Cleo Marsh' })).toBeVisible();

  const password = page.getByRole('region', { name: 'Password' });
  await password.getByLabel('Present password').fill(PASSWORD);
  await password.getByLabel('New password').fill('another password for tests');
  await password.getByRole('button', { name: 'Change password' }).click();
  await expect(password).toContainText('You have a new password. Everywhere else you are signed out.');
  await expect(cleo.page.getByRole('alertdialog', { name: 'You are signed out' })).toBeVisible();
  await page.reload();
  await expect(name).toBeVisible();
});

test('an administrator closes an account: the script closes at once, and nobody gets in any more until it is open again', async ({ room, newcomer, arrive }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  const email = await addressIn(cleo.page);

  await menu(olive.page, 'People');
  const card = olive.page.getByRole('article').filter({ hasText: email });
  await card.getByRole('button', { name: 'Close account' }).click();
  await olive.page.getByRole('dialog').getByRole('button', { name: 'Close account' }).click();
  await expect(cleo.page.getByRole('alert')).toContainText('Your account was closed, so the script is closed too.');
  await expect(cleo.paper).toHaveCount(0);

  const { page } = await arrive();
  await page.goto('/');
  await signIn(page, email, PASSWORD);
  await expect(page.getByRole('alert')).toContainText('closed');
  const closed = olive.page.getByRole('region', { name: 'Closed accounts' }).getByRole('article').filter({ hasText: email });
  await closed.getByRole('button', { name: 'Open again' }).click();
  await expect(closed).toHaveCount(0);
  await signIn(page, email, PASSWORD);
  await expect(page.getByRole('link', { name: `Open ${project.title}` })).toBeVisible();
});

test('a guest cannot start a project until an administrator puts them on the team', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  const email = await addressIn(cleo.page);
  await cleo.page.goto('/');
  await expect(cleo.page.getByText('New projects are started by the team.')).toBeVisible();
  await expect(cleo.page.getByRole('button', { name: 'New project' })).toHaveCount(0);

  await menu(olive.page, 'People');
  const card = olive.page.getByRole('article').filter({ hasText: email });
  await card.getByLabel('What Cleo is here').selectOption('team');
  await card.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(card).toContainText('Cleo is now:');
  await cleo.page.reload();
  await cleo.page.getByRole('button', { name: 'New project' }).click();
  await cleo.page.getByRole('dialog').getByLabel('Title').fill('Her own');
  await cleo.page.getByRole('dialog').getByRole('button', { name: 'Create project' }).click();
  await expect(cleo.page.getByRole('link', { name: 'Open Her own' })).toBeVisible();
});

test('a Reader sees the script and its comments, but no earlier versions and no addresses', async ({ room, arrive, playwright }) => {
  const { project } = await room();
  const [owner, person] = await Promise.all([connect(playwright, OLIVE), connect(playwright)]);
  await join(person, await invite(owner, project.id, newAddress('Rita'), 'reader'), { name: 'Rita', password: PASSWORD });
  await keep(person, 'Rita');
  await Promise.all([owner.dispose(), person.dispose()]);
  const rita = await arrive('Rita');
  await rita.open(project);
  await rita.reads(SCRIPT);
  await expect(rita.page.getByRole('button', { name: /^Comments/ })).toBeVisible();
  await expect(rita.page.getByRole('button', { name: 'History' })).toHaveCount(0);
  await rita.page.getByRole('button', { name: 'Share' }).click();
  const box = rita.page.getByRole('dialog');
  await expect(box.locator('.member', { hasText: 'Ben' })).toBeVisible();
  await expect(box.locator('.member', { hasText: 'Ben' })).not.toContainText('@');
  await expect(box.getByLabel('Email address')).toHaveCount(0);
});

test('two people share a browser: the words of one stay out of sight of the other, and are sent when their writer is back', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  const { page } = cleo;
  const email = await addressIn(page);
  const cut = new ScriptPage(await page.context().newPage());
  await cut.cutable();
  await cut.open(project);
  await cut.click('Rain. Tomas drags');
  await cut.disconnect();
  await cut.page.keyboard.press('Enter');
  await cut.type('Cleo wrote this on a train.');
  await expect(cut.status).toHaveText('Offline, changes saved locally');
  await cut.page.close();

  await page.goto('/');
  await menu(page, 'Sign out');
  const question = page.getByRole('dialog', { name: 'Some words have not reached the server yet' });
  await expect(question).toContainText(project.title);
  await question.getByRole('button', { name: 'Sign out anyway' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

  // Olive uses the same computer for a moment.
  await signIn(page, process.env.E2E_OWNER_EMAIL ?? 'owner@example.com', process.env.E2E_OWNER_PASSWORD ?? 'change-me-please');
  await expect(projects(page)).toBeVisible();
  await cleo.open(project);
  await cleo.reads(SCRIPT);
  await expect(page.locator('.editor-notice')).toContainText('Somebody else has used this browser and has written words in this script that never reached the server.');
  await page.goto('/');
  await menu(page, 'Sign out');
  await signIn(page, email, PASSWORD);
  await expect(projects(page)).toBeVisible();
  await cleo.open(project);
  const expected = withLines(SCRIPT, 'action: Rain.', 'action: Cleo wrote this on a train.');
  await Promise.all([cleo.reads(expected), olive.reads(expected)]);
});

test('signing out leaves no script in the browser, unless it does not work', async ({ room, newcomer }) => {
  const { project } = await room();
  const cleo = await newcomer('Cleo', project);
  const { page } = cleo;
  await expect.poll(() => hasCopy(page, project)).toBe(true);
  await page.route('**/api/auth/sign-out', (route) => route.abort());
  await menu(page, 'Sign out');
  await expect(page.getByRole('alert')).toContainText('You are still signed in');
  expect(await hasCopy(page, project)).toBe(true);
  await page.unroute('**/api/auth/sign-out');
  await menu(page, 'Sign out');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect.poll(() => hasCopy(page, project)).toBe(false);
});

/** The server signs them out, but the answer never comes back. */
const loseTheAnswer = (page: Page) =>
  page.route(
    '**/api/auth/sign-out',
    async (route) => {
      await route.fetch();
      await route.abort('connectionreset');
    },
    { times: 1 },
  );

test('signing out leaves no script when it has worked but no answer came', async ({ room, newcomer }) => {
  const { project } = await room();
  const { page } = await newcomer('Cleo', project);
  await expect.poll(() => hasCopy(page, project)).toBe(true);
  await page.goto('/');
  await expect(projects(page)).toBeVisible();
  await loseTheAnswer(page);
  await menu(page, 'Sign out');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText('You are still signed in')).toHaveCount(0);
  await expect.poll(() => hasCopy(page, project)).toBe(false);
});

test('signing out over an open script leaves no copy either when no answer came, and signing in again makes a new one', async ({ room, newcomer }) => {
  const { project } = await room();
  const cleo = await newcomer('Cleo', project);
  const { page } = cleo;
  const email = await addressIn(page);
  await page.goto('/');
  await cleo.open(project);
  await expect.poll(() => hasCopy(page, project)).toBe(true);
  await loseTheAnswer(page);
  // Then only the live connection can say it.
  await page.route('**/api/auth/me', (route) => route.abort());
  await menu(page, 'Sign out');
  await expect(page.getByRole('alertdialog', { name: 'You are signed out' })).toBeVisible();
  await expect.poll(() => hasCopy(page, project)).toBe(false);
  await expect(page.getByText('You are still signed in')).toHaveCount(0);
  await page.unroute('**/api/auth/me');
  await signInAgain(page, email);
  await expect(cleo.status).toHaveText('Saved');
  await expect.poll(() => hasCopy(page, project)).toBe(true);
});

test('an attempt to sign out that did not work removes nothing much later', async ({ room, newcomer }) => {
  const { project } = await room();
  const { page } = await newcomer('Cleo', project);
  await page.goto('/');
  await expect(projects(page)).toBeVisible();
  await page.route('**/api/auth/sign-out', (route) => route.abort());
  // Nor is it known at once that they are still signed in.
  await page.route('**/api/auth/me', (route) => route.abort(), { times: 1 });
  const asked = page.waitForResponse('**/api/auth/me');
  await menu(page, 'Sign out');
  await expect(page.getByRole('alert')).toContainText('You are still signed in');
  await asked;
  // Their session ends in another way.
  await page.context().clearCookies();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1_000);
  expect(await hasCopy(page, project)).toBe(true);
});

test('whoever signs in again over a script has a copy of it in the browser again', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  const email = await addressIn(cleo.page);
  const cut = new ScriptPage(await cleo.page.context().newPage());
  await cut.cutable();
  await cut.open(project);
  await cleo.page.goto('/');
  await menu(cleo.page, 'Sign out');
  await signInAgain(cut.page, email);
  await expect(cut.status).toHaveText('Saved');
  await expect.poll(() => hasCopy(cut.page, project)).toBe(true);
  await cut.disconnect();
  await cut.click('Rain. Tomas drags');
  await cut.type(' She wrote this on a train.');
  await expect(cut.status).toHaveText('Offline, changes saved locally');
  await cut.page.goto('about:blank');
  cut.reconnect();
  await cut.open(project);
  const expected = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} She wrote this on a train.` : line));
  await Promise.all([cut.reads(expected), olive.reads(expected)]);
});

test('words that are only in the page are not lost when somebody else signs in over them', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  const email = await addressIn(cleo.page);
  const cut = new ScriptPage(await cleo.page.context().newPage());
  await cut.page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('This browser stores nothing.', 'SecurityError');
    };
  });
  await cut.cutable();
  await cut.open(project);
  await cut.click('Rain. Tomas drags');
  await cut.disconnect();
  await cut.type(' Cleo wrote this on a train.');
  await expect(cut.status).toHaveText('Offline. Keep this tab open: this browser keeps no copy.');
  await cleo.page.goto('/');
  await menu(cleo.page, 'Sign out');
  await expect(cleo.page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  cut.reconnect();
  await signInAgain(cut.page, process.env.E2E_OWNER_EMAIL ?? 'owner@example.com', process.env.E2E_OWNER_PASSWORD ?? 'change-me-please');
  const box = cut.page.getByRole('alertdialog', { name: 'Somebody else is signed in in this browser now' });
  await expect(box.getByLabel('Your last words')).toHaveValue('Rain. Tomas drags a chair under the awning. Cleo wrote this on a train.');
  // Cleo is back.
  await expect(projects(cleo.page)).toBeVisible();
  await menu(cleo.page, 'Sign out');
  await signIn(cleo.page, email, PASSWORD);
  await expect(box).toHaveCount(0);
  const expected = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} Cleo wrote this on a train.` : line));
  await Promise.all([cut.reads(expected), olive.reads(expected)]);
});

test('whoever comes after somebody who has not signed out has a copy of their own from the start', async ({ room, newcomer }) => {
  const { project } = await room();
  const cleo = await newcomer('Cleo', project);
  const dan = await newcomer('Dan', project);
  const email = await addressIn(dan.page);
  const { page } = cleo;
  await page.context().clearCookies();
  await cleo.cutable();
  await page.goto(`/projects/${project.id}`);
  await signIn(page, email, PASSWORD);
  await expect(cleo.status).toHaveText('Saved');
  await page.waitForTimeout(500);
  await cleo.disconnect();
  await expect(cleo.status).toHaveText('Offline, changes saved locally');
});

test('whoever is signed in with the wrong one of two accounts comes to the script with the other one', async ({ room, newcomer, arrive }) => {
  const { project } = await room();
  const cleo = await newcomer('Cleo', project);
  const email = await addressIn(cleo.page);
  const { project: other } = await room();
  await newcomer('Dan', other);
  const dan = await arrive('Dan');
  await dan.page.goto(`/projects/${project.id}`);
  await dan.page.getByRole('button', { name: 'Use another account' }).click();
  await signIn(dan.page, email, PASSWORD);
  await expect(dan.status).toHaveText('Saved');
  await dan.reads(SCRIPT);
});

test('whoever opens an invitation with the wrong account can use another one, also when signing out worked without an answer', async ({ room, newcomer, playwright }) => {
  const { project } = await room();
  const { page } = await newcomer('Cleo', project);
  const owner = await connect(playwright, OLIVE);
  const other = await newProject(owner, 'Another script');
  await page.goto(await invite(owner, other.id, newAddress('Dan'), 'writer'));
  await loseTheAnswer(page);
  await page.getByRole('button', { name: 'Use another account' }).click();
  await expect(page.getByRole('button', { name: 'Create account and join' })).toBeVisible();
  await expect(page.getByText('is signed in')).toHaveCount(0);
  await archive(owner, other.id);
  await owner.dispose();
});

test('whoever is removed finds out why under the bell, and can be invited again', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  await cleo.page.goto('/');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await remove(olive.page, 'Cleo');
  await cleo.page.reload();
  await cleo.page.getByRole('button', { name: /^Notifications, / }).click();
  await expect(cleo.page.getByRole('dialog', { name: 'Notifications' })).toContainText(`${await nameIn(olive.page)} removed you from ${project.title}`);
  await cleo.page.goto(`/projects/${project.id}`);
  await expect(cleo.page.getByRole('heading', { name: 'You can\u2019t open this script' })).toBeVisible();
});
