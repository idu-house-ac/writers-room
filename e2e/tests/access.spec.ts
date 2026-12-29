import { BEN, OLIVE, PASSWORD, connect, invite } from './people';
import { SCRIPT, ScriptPage, expect, giveRole, remove, test, withLines } from './script';

test('somebody who is removed loses the open script at once', async ({ room }) => {
  const { project, olive, ben } = await room();
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await remove(olive.page, 'Ben');
  const { user } = (await (await olive.page.request.get('/api/auth/me')).json()) as { user: { name: string } };
  await expect(ben.page.getByRole('alert')).toHaveText(`You are no longer a member of this project, so it is closed. If you think that is a mistake, ask ${user.name}.`);
  await expect(ben.paper).toHaveCount(0);
  // The door stays shut.
  const received: number[] = [];
  ben.page.on('websocket', (socket) => socket.url().includes('/collab') && socket.on('framereceived', ({ payload }) => received.push(payload.length)));
  await ben.page.goto(`/projects/${project.id}`);
  await expect(ben.page.getByRole('heading', { name: 'You can’t open this script' })).toBeVisible();
  expect(received).toEqual([]);
});

test('a writer who becomes a reader goes on reading, and can no longer write', async ({ room }) => {
  const { olive, ben } = await room();
  await ben.click('Rain. Tomas drags');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await giveRole(olive.page, 'Ben', 'reader');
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

test('a comment that somebody was writing when they became a reader can still be copied', async ({ room }) => {
  const { olive, ben } = await room();
  const panel = ben.page.getByRole('complementary', { name: 'Comments' });
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await ben.select('Twelve');
  await ben.page.getByRole('button', { name: 'Comment', exact: true }).last().click();
  await panel.getByLabel('Comment', { exact: true }).fill('Why twelve?');
  await giveRole(olive.page, 'Ben', 'reader');
  await expect(panel).toContainText('You can no longer comment here. Copy this if you want to keep it.');
  await expect(panel.getByLabel('Your last words')).toHaveValue('Why twelve?');
  await expect(panel).toContainText('No open comments.');
  await expect(panel.getByRole('button', { name: 'Comment', exact: true })).toHaveCount(0);
  await giveRole(olive.page, 'Ben', 'commenter');
  await expect(panel.getByLabel('Comment', { exact: true })).toHaveValue('Why twelve?');
});

test('somebody who becomes a reader while offline sees the script as it is, and their last words go in once they may write again', async ({ room }) => {
  const { olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.page.keyboard.press('Enter');
  await ben.type('He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await giveRole(olive.page, 'Ben', 'reader');
  ben.reconnect();
  const notices = ben.page.locator('.editor-notice');
  await expect(notices).toHaveText([/^Your role in this project is now Reader/, /^This browser has words of yours that never reached the server/]);
  await expect(ben.page.locator('textarea.words')).toHaveValue('He wrote this on a train.');
  await ben.reads(SCRIPT);
  // And back again.
  await giveRole(olive.page, 'Ben', 'writer');
  await expect(notices).toHaveText([/^Your role in this project is now Writer/]);
  await ben.shows('He wrote this on a train.');
  await ben.click('He wrote this');
  await ben.type(' And off again.');
  const expected = withLines(SCRIPT, 'action: Rain.', 'action: He wrote this on a train. And off again.');
  await Promise.all([ben.reads(expected), olive.reads(expected)]);
});

test('a comment that somebody was writing can also be copied when the script is opened anew for their other role', async ({ room }) => {
  const { olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.type(' He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await ben.select('Twelve');
  await ben.page.getByRole('button', { name: 'Comment', exact: true }).last().click();
  await ben.page.getByRole('complementary', { name: 'Comments' }).getByLabel('Comment', { exact: true }).fill('Why twelve?');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await giveRole(olive.page, 'Ben', 'commenter');
  ben.reconnect();
  const notice = ben.page.locator('.editor-notice').filter({ hasText: 'You were writing a comment. Copy it if you want to keep it.' });
  await expect(notice.getByLabel('Your last words')).toHaveValue('Why twelve?');
  await ben.reads(SCRIPT);
});

test('a stored comment that somebody has only opened to change it is not taken for one they were writing', async ({ room }) => {
  const { olive, ben } = await room();
  const panel = ben.page.getByRole('complementary', { name: 'Comments' });
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await ben.select('Twelve');
  await ben.page.getByRole('button', { name: 'Comment', exact: true }).last().click();
  await panel.getByLabel('Comment', { exact: true }).fill('Why twelve?');
  await panel.getByRole('button', { name: 'Comment', exact: true }).click();
  await panel.getByText('Why twelve?').hover();
  await panel.getByRole('button', { name: 'Edit' }).click();
  await expect(panel.getByRole('button', { name: 'Save' })).toBeVisible();
  await giveRole(olive.page, 'Ben', 'reader');
  await expect(panel.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await expect(panel).toContainText('Why twelve?');
  await expect(panel.getByLabel('Your last words')).toHaveCount(0);
});

test('a comment that somebody was writing can also be copied when a backup was put back in the meantime', async ({ room }) => {
  let hangUp = async () => {};
  let edition: string | null = null;
  const { project, ben } = await room({
    prepare: async ({ page }, person) => {
      if (person !== BEN) return;
      await page.routeWebSocket(/\/collab/, (connection) => {
        // The page says which edition of the script it has. Once, the server hears of another one, as after a restore.
        const has = edition;
        edition = null;
        const server = connection.connectToServer();
        if (has) connection.onMessage((message) => server.send(Buffer.from(Buffer.from(message).toString('latin1').replace(has, crypto.randomUUID()), 'latin1')));
        hangUp = () => connection.close();
      });
    },
  });
  await ben.select('Twelve');
  await ben.page.getByRole('button', { name: 'Comment', exact: true }).last().click();
  await ben.page.getByRole('complementary', { name: 'Comments' }).getByLabel('Comment', { exact: true }).fill('Why twelve?');
  const prefix = `wr2:${project.id}:`;
  edition = await ben.page.evaluate(async (prefix) => (await indexedDB.databases()).find(({ name }) => name!.startsWith(prefix))!.name!.slice(prefix.length), prefix);
  await hangUp();
  const notices = ben.page.locator('.editor-notice');
  await expect(notices).toHaveText([/^You were writing a comment\. Copy it if you want to keep it\.|^This script was put back from a backup\./, /./]);
  await expect(notices.getByLabel('Your last words')).toHaveValue('Why twelve?');
  await ben.reads(SCRIPT);
});

test('somebody who was a reader for a moment writes on, and their words survive as before', async ({ room }) => {
  const { project, olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await ben.click('Rain. Tomas drags');
  // Not everything is stored yet when he hears of it.
  await ben.type(' And off again.');
  await giveRole(olive.page, 'Ben', 'reader');
  await expect(ben.status).toHaveText('Read only');
  await giveRole(olive.page, 'Ben', 'writer');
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
  // Not everything is stored yet when it hears of it.
  await other.click('Unpacked boxes');
  await other.type(' And this at home.');
  await giveRole(olive.page, 'Ben', 'reader');
  await expect(other.page.locator('.editor-notice')).toHaveText([/^Your role in this project is now Reader/, /^This browser has words of yours that never reached the server/]);
  await expect(other.page.locator('textarea.words')).toHaveValue('Rain. Tomas drags a chair under the awning. He wrote this on a train.');
  await ben.page.close();
  await giveRole(olive.page, 'Ben', 'writer');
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
  await giveRole(olive.page, 'Ben', 'reader');
  ben.reconnect();
  await ben.open(project);
  const notices = ben.page.locator('.editor-notice');
  await expect(notices).toHaveText([/^This browser has words of yours that never reached the server/]);
  await ben.reads(SCRIPT);
  await giveRole(olive.page, 'Ben', 'writer');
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
  await giveRole(olive.page, 'Ben', 'reader');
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
  const share = olive.page.getByRole('button', { name: 'Share' });
  const box = olive.page.getByRole('dialog');
  await share.click();
  await giveRole(olive.page, 'Ben', 'owner');
  await olive.page.keyboard.press('Escape');
  const ben = await connect(playwright, BEN);
  await invite(ben, project.id, 'cleo@example.com', 'writer');
  await ben.dispose();
  await share.click();
  await expect(box).toContainText('cleo@example.com');
  const asked = await remove(olive.page, 'Ben');
  expect(asked).toContain('Their open invitation to cleo@example.com ends too.');
  await expect(box).toContainText('No open invitations.');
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

test('title and members are up to date again when the connection is back', async ({ room, newcomer }) => {
  const { project, olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await newcomer('Cleo', project);
  const faces = ben.page.locator('.avatar-stack .avatar');
  await expect(faces).toHaveCount(3);
  await ben.disconnect();
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await remove(olive.page, 'Cleo');
  await olive.page.request.patch(`/api/projects/${project.id}`, { data: { title: 'Night Bus' } });
  ben.reconnect();
  await expect(ben.page.getByRole('heading', { name: 'Night Bus' })).toBeVisible();
  await expect(faces).toHaveCount(2);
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
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await remove(olive.page, 'Ben');
  await ben.page.goto(`/projects/${project.id}`);
  const words = ben.page.locator('textarea.words');
  await expect(words).toHaveValue('Rain. Tomas drags a chair under the awning. He wrote this on a train.');
  await ben.page.getByRole('button', { name: 'Copy my last words' }).click();
  await expect(ben.page.getByText('Copied')).toBeVisible();
  // They are in safe hands, so nothing of the script stays behind.
  await ben.page.reload();
  await expect(ben.page.getByRole('heading', { name: 'You can’t open this script' })).toBeVisible();
  await ben.page.waitForTimeout(500);
  await expect(words).toHaveCount(0);
});
