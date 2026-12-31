import { BEN } from './people';
import { SCRIPT, expect, test, withLines } from './script';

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

test('a line that somebody typed right before going back goes as well, and that of a colleague who is typing stays', async ({ room }) => {
  const { olive, ben } = await room();
  olive.page.on('dialog', (dialog) => dialog.accept());
  await olive.page.getByRole('button', { name: 'History' }).click();
  const history = olive.page.getByLabel('Version history');
  await history.getByRole('button', { name: 'Name the current version' }).click();
  await history.getByLabel('Draft name').fill('First draft');
  await history.getByRole('button', { name: 'Save' }).click();
  const restore = history.locator('.version', { hasText: 'First draft' }).getByRole('button', { name: 'Restore' });
  await expect(restore).toBeVisible();

  await ben.click('Rain. Tomas drags');
  await ben.page.keyboard.press('Enter');
  const typing = ben.type('Somebody walks to the window and looks out for him, but the street is empty.');
  await olive.click('Unpacked boxes');
  await olive.page.keyboard.press('Enter');
  await olive.type('It goes.');
  await ben.shows('It goes.');
  await restore.click();
  await typing;
  const expected = withLines(SCRIPT, 'action: Rain.', 'action: Somebody walks to the window and looks out for him, but the street is empty.');
  await Promise.all([olive.reads(expected), ben.reads(expected)]);
});

test('a scene that was cut before somebody goes back to a draft can still be pasted, with everything that was in it', async ({ room }) => {
  const { olive, ben } = await room();
  const history = ben.page.getByLabel('Version history');
  ben.page.on('dialog', (dialog) => dialog.accept());
  await ben.page.getByRole('button', { name: 'History' }).click();
  await history.getByRole('button', { name: 'Name the current version' }).click();
  await history.getByLabel('Draft name').fill('First draft');
  await history.getByRole('button', { name: 'Save' }).click();
  await expect(history.locator('.version', { hasText: 'First draft' })).toBeVisible();

  await olive.click('Rain. Tomas drags');
  await olive.type(' And another chair.');
  const scene = SCRIPT.slice(6, 10).map((line) => (line.startsWith('action: Rain.') ? `${line} And another chair.` : line));
  await ben.reads([...SCRIPT.slice(0, 6), ...scene, ...SCRIPT.slice(10)]);
  await olive.click('EXT. LAUNDROMAT', 'start');
  await (await olive.line("INT. NADIA'S")).click({ position: { x: 1, y: 4 }, modifiers: ['Shift'] });
  await olive.page.waitForTimeout(100);
  await olive.page.keyboard.press('ControlOrMeta+x');
  await ben.reads([...SCRIPT.slice(0, 6), ...SCRIPT.slice(10)]);

  await history.locator('.version', { hasText: 'First draft' }).getByRole('button', { name: 'Restore' }).click();
  await Promise.all([olive.reads(SCRIPT), ben.reads(SCRIPT)]);
  await olive.click('You will have to read it');
  await olive.page.keyboard.press('Enter');
  await olive.page.keyboard.press('ControlOrMeta+v');
  // The draft keeps its scene, and what was cut is there as it was when it was cut, in place of the empty line.
  const both = [...SCRIPT, ...scene];
  await Promise.all([olive.reads(both), ben.reads(both)]);
  await expect(olive.status).toHaveText('Saved');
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
  await expect(page.getByRole('alert')).toContainText('This script could not be converted to the present version, so it cannot be opened right now. Nothing in it is lost.');
  await page.getByRole('button', { name: 'History' }).click();
  const version = page.locator('.version', { hasText: 'First draft' });
  await expect(version.getByRole('button', { name: 'Compare with now' })).toBeDisabled();
  await version.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('dialog')).toContainText('Twelve machines, one running.');
});
