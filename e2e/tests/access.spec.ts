import { BEN, OLIVE, PASSWORD, connect, invite } from './people';
import { SCRIPT, ScriptPage, expect, test, withLines } from './script';

test('somebody who is removed loses the open script at once', async ({ room }) => {
  const { project, olive, ben } = await room();
  olive.page.on('dialog', (dialog) => dialog.accept());
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await olive.page.getByRole('dialog').locator('.member-row', { hasText: 'Ben' }).getByRole('button', { name: 'Remove' }).click();
  await expect(ben.page.getByRole('alert')).toContainText('You are no longer a member of this project');
  await expect(ben.paper).toHaveCount(0);
  // The door stays shut.
  const received: number[] = [];
  ben.page.on('websocket', (socket) => socket.url().includes('/collab') && socket.on('framereceived', ({ payload }) => received.push(payload.length)));
  await ben.page.goto(`/projects/${project.id}`);
  await expect(ben.page.getByText('This project does not exist or you are not a member of it.')).toBeVisible();
  expect(received).toEqual([]);
});

test('a writer who becomes a reader goes on reading, and can no longer write', async ({ room }) => {
  const { olive, ben } = await room();
  await ben.click('Rain. Tomas drags');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await olive.page.getByRole('dialog').getByLabel('Role for Ben').selectOption('reader');
  await expect(ben.page.getByText('Your role in this project is now Reader.')).toBeVisible();
  await expect(ben.status).toHaveText('Read only');
  await ben.type('This does not get in.');
  await olive.page.keyboard.press('Escape');
  await olive.click('Unpacked boxes');
  await olive.type(' The kettle clicks.');
  const expected = SCRIPT.map((line) => (line.startsWith('action: Unpacked') ? `${line} The kettle clicks.` : line));
  await ben.reads(expected);
  await olive.reads(expected);
});

test('somebody who becomes a reader while offline sees the script as it is, and their last words go in once they may write again', async ({ room }) => {
  const { olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.page.keyboard.press('Enter');
  await ben.type('He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  const role = olive.page.getByRole('dialog').getByLabel('Role for Ben');
  await role.selectOption('reader');
  await expect(role).toHaveValue('reader');
  ben.reconnect();
  const notices = ben.page.locator('.editor-notice');
  await expect(notices).toHaveText([/^Your role in this project is now Reader/, /^This browser has words of yours that never reached the server/]);
  await expect(ben.page.locator('textarea.words')).toHaveValue('He wrote this on a train.');
  await ben.reads(SCRIPT);
  // And back again.
  await role.selectOption('writer');
  await expect(notices).toHaveText([/^Your role in this project is now Writer/]);
  await ben.shows('He wrote this on a train.');
  await ben.click('He wrote this');
  await ben.type(' And off again.');
  const expected = withLines(SCRIPT, 'action: Rain.', 'action: He wrote this on a train. And off again.');
  await Promise.all([ben.reads(expected), olive.reads(expected)]);
});

test('somebody who was a reader for a moment writes on, and their words survive as before', async ({ room }) => {
  const { project, olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await olive.page.getByRole('button', { name: 'Share' }).click();
  const role = olive.page.getByRole('dialog').getByLabel('Role for Ben');
  await ben.click('Rain. Tomas drags');
  // Not everything is stored yet when he hears of it.
  await ben.type(' And off again.');
  await role.selectOption('reader');
  await expect(ben.status).toHaveText('Read only');
  await role.selectOption('writer');
  const notices = ben.page.locator('.editor-notice');
  await expect(notices).toHaveText([/^Your role in this project is now Writer/]);
  await expect(ben.status).toHaveText('Saved');
  await ben.disconnect();
  await ben.click('Unpacked boxes');
  await ben.type(' He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await ben.page.goto('about:blank');
  ben.reconnect();
  await ben.open(project);
  const expected = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} And off again.` : line.startsWith('action: Unpacked') ? `${line} He wrote this on a train.` : line));
  await Promise.all([ben.reads(expected), olive.reads(expected)]);
});

test('a tab that may no longer write leaves alone what another one has written', async ({ room }) => {
  const { project, olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  const other = new ScriptPage(await ben.page.context().newPage());
  await other.open(project);
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.type(' He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  const role = olive.page.getByRole('dialog').getByLabel('Role for Ben');
  // Not everything is stored yet when it hears of it.
  await other.click('Unpacked boxes');
  await other.type(' And this at home.');
  await role.selectOption('reader');
  await expect(other.page.locator('.editor-notice')).toHaveText([/^Your role in this project is now Reader/, /^This browser has words of yours that never reached the server/]);
  await expect(other.page.locator('textarea.words')).toHaveValue('Rain. Tomas drags a chair under the awning. He wrote this on a train.');
  await ben.page.close();
  await role.selectOption('writer');
  const expected = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} He wrote this on a train.` : line.startsWith('action: Unpacked') ? `${line} And this at home.` : line));
  await Promise.all([other.reads(expected), olive.reads(expected)]);
  await expect(other.status).toHaveText('Saved');
});

test('words that a reader wrote before go in once they may write again', async ({ room }) => {
  const { project, olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.type(' He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await ben.page.goto('about:blank');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  const role = olive.page.getByRole('dialog').getByLabel('Role for Ben');
  await role.selectOption('reader');
  await expect(role).toHaveValue('reader');
  ben.reconnect();
  await ben.open(project);
  const notices = ben.page.locator('.editor-notice');
  await expect(notices).toHaveText([/^This browser has words of yours that never reached the server/]);
  await ben.reads(SCRIPT);
  await role.selectOption('writer');
  const expected = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} He wrote this on a train.` : line));
  await Promise.all([ben.reads(expected), olive.reads(expected)]);
  await expect(ben.status).toHaveText('Saved');
  await expect(notices).toHaveText([/^Your role in this project is now Writer/]);
});

test('words from an earlier visit do not look as if they were in the script when somebody has become a reader since', async ({ room }) => {
  const { project, olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.type(' He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await ben.page.goto('about:blank');
  // The page loads, but its connection to the script does not come about yet.
  await ben.page.unroute('**/api/**');
  await ben.page.goto(`/projects/${project.id}`);
  await ben.shows('He wrote this on a train.');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  const role = olive.page.getByRole('dialog').getByLabel('Role for Ben');
  await role.selectOption('reader');
  await expect(role).toHaveValue('reader');
  ben.reconnect();
  await expect(ben.page.locator('.editor-notice')).toHaveText([/^Your role in this project is now Reader/, /^This browser has words of yours that never reached the server/]);
  await ben.reads(SCRIPT);
});

test('signing in again after signing out in another tab goes on where one was', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const cleo = await newcomer('Cleo', project);
  await cleo.click('Rain. Tomas drags');
  const other = await cleo.page.context().newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Account menu' }).click();
  await other.getByRole('menuitem', { name: 'Sign out' }).click();
  const box = cleo.page.getByRole('alertdialog', { name: 'You are signed out' });
  await expect(box).toBeVisible();
  await box.getByLabel('Password').fill(PASSWORD);
  await box.getByRole('button', { name: 'Sign in' }).click();
  await expect(box).toHaveCount(0);
  // Without a click into the text first.
  await cleo.page.keyboard.press('Enter');
  await cleo.type('Here again.');
  await olive.reads(withLines(SCRIPT, 'action: Rain.', 'action: Here again.'));
});

test('an Owner who is removed takes open invitations along', async ({ room, playwright }) => {
  const { project, olive } = await room();
  const asked: string[] = [];
  olive.page.on('dialog', (dialog) => {
    asked.push(dialog.message());
    void dialog.accept();
  });
  const share = olive.page.getByRole('button', { name: 'Share' });
  const box = olive.page.getByRole('dialog');
  await share.click();
  await box.getByLabel('Role for Ben').selectOption('owner');
  await expect(box.getByLabel('Role for Ben')).toHaveValue('owner');
  await olive.page.keyboard.press('Escape');
  const ben = await connect(playwright, BEN);
  await invite(ben, project.id, 'cleo@example.com', 'writer');
  await ben.dispose();
  await share.click();
  await expect(box).toContainText('cleo@example.com');
  await box.locator('.member-row', { hasText: 'Ben' }).getByRole('button', { name: 'Remove' }).click();
  await expect(box).toContainText('No pending invitations.');
  expect(asked).toEqual(['Remove Ben from this project? Their open invitation to cleo@example.com will be cancelled too.']);
});

test('nobody has to sign in because the app is away for a moment', async ({ arrive }) => {
  const { page } = await arrive(OLIVE);
  await page.route('**/api/auth/me', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText('Writers Room cannot be reached right now. This page keeps trying.')).toBeVisible();
  await page.unroute('**/api/auth/me');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
});

test('somebody who could not be signed out is told so', async ({ arrive }) => {
  const { page } = await arrive(OLIVE);
  await page.route('**/api/auth/sign-out', (route) => route.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('alert')).toContainText('You are still signed in');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
});

test('words that never reached the server can be copied by somebody who was removed', async ({ room }) => {
  const { project, olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.type(' He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await ben.page.goto('about:blank');
  ben.reconnect();
  await ben.page.goto('/');
  await expect(ben.page.getByRole('article', { name: project.title })).toContainText('This browser may have words that are not in this script yet.');
  olive.page.on('dialog', (dialog) => dialog.accept());
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await olive.page.getByRole('dialog').locator('.member-row', { hasText: 'Ben' }).getByRole('button', { name: 'Remove' }).click();
  await expect(olive.page.getByRole('dialog').locator('.member-row', { hasText: 'Ben' })).toHaveCount(0);
  await ben.page.goto(`/projects/${project.id}`);
  const words = ben.page.locator('textarea.words');
  await expect(words).toHaveValue('Rain. Tomas drags a chair under the awning. He wrote this on a train.');
  await ben.page.getByRole('button', { name: 'Copy my last words' }).click();
  await expect(ben.page.getByText('Copied')).toBeVisible();
  // They are in safe hands, so nothing of the script stays behind.
  await ben.page.reload();
  await expect(ben.page.getByText('This project does not exist or you are not a member of it.')).toBeVisible();
  await ben.page.waitForTimeout(500);
  await expect(words).toHaveCount(0);
});
