import { SCRIPT, expect, test, withLines } from './script';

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
