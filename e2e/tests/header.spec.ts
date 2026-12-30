// What stands above the script: it has room for a long title and for everybody.
import { expect, test } from './script';

test('nothing in the header is pushed out of the window by a long title and many people', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const { page } = olive;
  await Promise.all(['Christopher', 'Maximiliana', 'Bartholomew'].map((name) => newcomer(name, project)));
  await page.getByRole('heading', { level: 1 }).click();
  await page.getByLabel('Project title').fill('The extraordinarily long and winding title of a feature film about a laundromat');
  await page.keyboard.press('Enter');
  await expect(page.locator('.presence-chip')).toHaveCount(4);
  for (const width of [1440, 1100, 900, 700, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const buttons = [...document.querySelectorAll('.project-head :is(button, a), .toolbar button')].filter((each) => each.getClientRects().length);
          const outside = buttons.filter((each) => each.getBoundingClientRect().right > innerWidth + 1 || each.getBoundingClientRect().left < -1);
          return { outside: outside.map((each) => each.textContent), isWide: document.documentElement.scrollWidth > innerWidth, some: buttons.length > 12 };
        }),
      )
      .toEqual({ outside: [], isWide: false, some: true });
  }
  await expect(page.getByRole('button', { name: 'Share' })).toBeVisible();
});
