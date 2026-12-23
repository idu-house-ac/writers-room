import { BEN } from './people';
import { SCRIPT, expect, test } from './script';

test('an earlier version can be brought back, and what was there before it as well', async ({ room }) => {
  const { olive, ben } = await room();
  olive.page.on('dialog', (dialog) => dialog.accept());
  await olive.page.getByRole('button', { name: 'History' }).click();
  const history = olive.page.getByLabel('Version history');
  await history.getByRole('button', { name: 'Name the current version' }).click();
  await history.getByLabel('Draft name').fill('First draft');
  await history.getByRole('button', { name: 'Save' }).click();
  await expect(history.locator('.version', { hasText: 'First draft' })).toBeVisible();

  await ben.click('Rain. Tomas drags');
  await ben.type(' And another chair.');
  const changed = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} And another chair.` : line));
  await olive.reads(changed);
  await expect(ben.status).toHaveText('Saved');

  await history.locator('.version', { hasText: 'First draft' }).getByRole('button', { name: 'Restore' }).click();
  await Promise.all([olive.reads(SCRIPT), ben.reads(SCRIPT)]);
  await history.locator('.version', { hasText: 'Before' }).first().getByRole('button', { name: 'Restore' }).click();
  await Promise.all([olive.reads(changed), ben.reads(changed)]);
});

test('a script that an update could not convert says so, and its history can be read', async ({ room, arrive }) => {
  const { project, olive } = await room();
  await olive.page.getByRole('button', { name: 'History' }).click();
  await olive.page.getByLabel('Version history').getByRole('button', { name: 'Name the current version' }).click();
  await olive.page.getByLabel('Draft name').fill('First draft');
  await olive.page.getByLabel('Version history').getByRole('button', { name: 'Save' }).click();
  await expect(olive.page.locator('.version', { hasText: 'First draft' })).toBeVisible();

  const { page } = await arrive(BEN);
  const reason = 'not-converted';
  await page.routeWebSocket(/\/collab/, (connection) => {
    // What the server says: the name of the script as the page has written it, "sign-in", "refused", and why.
    connection.onMessage((message) => {
      const bytes = message as Buffer;
      connection.send(Buffer.concat([bytes.subarray(0, 1 + bytes[0]!), Buffer.from([2, 1, reason.length]), Buffer.from(reason)]));
    });
  });
  await page.goto(`/projects/${project.id}`);
  await expect(page.getByRole('alert')).toContainText('The last update could not convert this script, so it cannot be opened right now. Nothing in it is lost.');
  await page.getByRole('button', { name: 'History' }).click();
  const version = page.locator('.version', { hasText: 'First draft' });
  await expect(version.getByRole('button', { name: 'vs now' })).toBeDisabled();
  await version.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('dialog')).toContainText('Twelve machines, one running.');
});
