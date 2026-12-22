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
