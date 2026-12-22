import { PASSWORD } from './people';
import { SCRIPT, expect, test, withLines } from './script';

test('somebody who is removed loses the open script at once', async ({ room }) => {
  const { project, olive, ben } = await room();
  olive.page.on('dialog', (dialog) => dialog.accept());
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await olive.page.getByRole('dialog').locator('.member-row', { hasText: 'Ben' }).getByRole('button', { name: 'Remove' }).click();
  await expect(ben.page.getByRole('alert')).toContainText('You are no longer a member of this project');
  await expect(ben.paper).toHaveCount(0);
  // The door stays shut.
  const received: number[] = [];
  ben.page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => received.push(payload.length)));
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
  await cleo.click('Rain. Tomas drags');
  await cleo.page.keyboard.press('Enter');
  await cleo.type('Here again.');
  await olive.reads(withLines(SCRIPT, 'action: Rain.', 'action: Here again.'));
});
