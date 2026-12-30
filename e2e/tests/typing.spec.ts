import { SCRIPT, expect, giveRole, test, withLines } from './script';

test('a scene is written with Enter and Tab, and looks like a script', async ({ room }) => {
  const { project, olive, ben } = await room({ script: [] });
  const { keyboard } = olive.page;
  await olive.paper.click();
  await olive.type('int. diner - day');
  await keyboard.press('Enter');
  await olive.type('A bell. June wipes the counter.');
  await keyboard.press('Enter');
  await keyboard.press('Tab');
  await olive.type('june');
  await keyboard.press('Enter');
  await olive.type('(not looking up)');
  await keyboard.press('Enter');
  await olive.type('We are closed.');
  await expect(olive.status).toHaveText('Saved');
  await ben.open(project);
  await ben.reads([
    'sceneHeading: int. diner - day',
    'action: A bell. June wipes the counter.',
    'character: june',
    'parenthetical: (not looking up)',
    'dialogue: We are closed.',
  ]);
  // Capitals are a matter of how the page looks.
  for (const [i, shown] of ['uppercase', 'none', 'uppercase', 'none', 'none'].entries()) await expect(ben.lines.nth(i)).toHaveCSS('text-transform', shown);

  // Correcting a word in the middle of a heading puts every letter where it belongs.
  await olive.select('diner', 'int. diner');
  await olive.type('kitchen');
  await ben.reads([
    'sceneHeading: int. kitchen - day',
    'action: A bell. June wipes the counter.',
    'character: june',
    'parenthetical: (not looking up)',
    'dialogue: We are closed.',
  ]);
});

test('a script opens where one wants to begin', async ({ room }) => {
  const { project, olive, ben } = await room({ script: [] });
  // Ben's keyboard is on a button while Olive fills the empty script.
  await ben.page.getByRole('button', { name: 'History' }).focus();
  const top = () => ben.page.locator('.paper-scroll').evaluate((area) => area.scrollTop);
  await olive.paste(SCRIPT);
  await ben.reads(SCRIPT);
  // All of it fits into the window. The later visits begin with the copy that the browser has.
  for (let visit = 1; visit <= 4; visit++) {
    await ben.page.waitForTimeout(400);
    expect(await top(), `visit ${visit}`).toBe(0);
    await ben.open(project);
    await ben.reads(SCRIPT);
  }

  // Of a long one a writer sees the end, with the caret there, and a reader the beginning.
  const long = Array.from({ length: 9 }, () => SCRIPT).flat();
  await olive.paste(long);
  const all = [...SCRIPT.slice(0, -1), `${SCRIPT.at(-1)}${long[0]!.replace(/^\w+: /, '')}`, ...long.slice(1)];
  await ben.reads(all);
  await ben.open(project);
  await expect(ben.lines.last()).toBeInViewport();
  await ben.type(' He reads.');
  await olive.reads([...all.slice(0, -1), `${all.at(-1)} He reads.`]);
  await olive.page.getByRole('button', { name: 'Share' }).click();
  await giveRole(olive.page, 'Ben', 'reader');
  await expect(ben.status).toHaveText('Read only');
  for (let visit = 1; visit <= 3; visit++) {
    await ben.open(project);
    await ben.shows('He reads.');
    await ben.page.waitForTimeout(400);
    expect(await top(), `visit ${visit} as a reader`).toBe(0);
  }
});

test('a script is shown in its own typeface from the start', async ({ room }) => {
  const { project, ben } = await room({ script: SCRIPT });
  const { page } = ben;
  const PRIME = /courier-prime.*\.woff2/;
  const isThere = () => page.evaluate(() => document.fonts.check('12pt "Courier Prime"'));
  // In another one the rows can end elsewhere, and everything would move when the right one arrives.
  await page.route(PRIME, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await page.goto(`/projects/${project.id}`);
  await ben.lines.last().waitFor();
  expect(await isThere()).toBe(true);

  // If it does not come, the script is shown all the same.
  await page.route(PRIME, () => undefined);
  await ben.open(project);
  expect(await isThere()).toBe(false);
  await ben.reads(SCRIPT);
});

test('Undo and Redo also work while the keyboard is on a button', async ({ room }) => {
  const { olive, ben } = await room();
  const { page } = olive;
  await olive.click('Rain. Tomas drags');
  await olive.type(' He waits.');
  const written = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} He waits.` : line));
  await ben.reads(written);
  for (const button of ['Draft', 'Page']) {
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await ben.reads(SCRIPT);
    await page.keyboard.press('ControlOrMeta+y');
    await ben.reads(written);
  }
  // A text field has an Undo of its own.
  await page.getByRole('heading', { level: 1 }).click();
  await page.keyboard.type('x');
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(300);
  await ben.reads(written);
});

test('Undo in a field never goes on into the script', async ({ room }) => {
  const { olive, ben } = await room();
  const { page } = olive;
  const { keyboard } = page;
  await olive.click('Rain. Tomas drags');
  const words = [' He waits.', ' Nobody comes.', ' He sits down.'];
  for (const step of words) {
    await olive.type(step);
    await page.waitForTimeout(700);
  }
  const written = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? line + words.join('') : line));
  await ben.reads(written);

  const comment = page.getByPlaceholder('Comment on this selection.');
  const find = page.getByRole('textbox', { name: 'Find' });
  await olive.select('awning', 'Rain.');
  await keyboard.press('ControlOrMeta+Alt+m');
  for (const field of [comment, find]) {
    if (field === find) await keyboard.press('ControlOrMeta+f');
    await expect(field).toBeFocused();
    await olive.type('chair');
    // Far more often than there is something to take back in here.
    for (let i = 0; i < 12; i++) await keyboard.press('ControlOrMeta+z');
    // Find has opened with the word that is selected in the script.
    await expect(field).toHaveValue(field === find ? 'awning' : '');
    for (let i = 0; i < 12; i++) await keyboard.press('ControlOrMeta+Shift+z');
    await expect(field).toHaveValue('chair');
    await expect(field).toBeFocused();
    await page.waitForTimeout(300);
    await ben.reads(written);
  }

  // In the script it takes back what was written there.
  await olive.click('Rain. Tomas drags');
  await keyboard.press('ControlOrMeta+z');
  await ben.reads(written.map((line) => line.replace(' He sits down.', '')));
});

test('a key that follows an arrow key or a click at once does not touch what was selected before', async ({ room }) => {
  const { olive, ben } = await room();
  const { page } = olive;
  const input = await page.context().newCDPSession(page);
  const key = (type: 'rawKeyDown' | 'keyDown' | 'keyUp', name: string, windowsVirtualKeyCode: number, text?: string) =>
    input.send('Input.dispatchKeyEvent', { type, key: name, windowsVirtualKeyCode, text });
  const arrow = () => [key('rawKeyDown', 'ArrowRight', 39), key('keyUp', 'ArrowRight', 39)];
  const letter = () => [key('keyDown', 'x', 88, 'x'), key('keyUp', 'x', 88)];
  const enter = () => [key('keyDown', 'Enter', 13, '\r'), key('keyUp', 'Enter', 13)];
  /** Four lines are selected, from the first letter of one to the first letter of another. */
  const select = async () => {
    await olive.click('The door chimes.', 'start');
    await page.keyboard.down('Shift');
    await olive.click('One of yours', 'start');
    await page.keyboard.up('Shift');
    expect(await page.evaluate(() => getSelection()!.toString())).toContain('holding it up');
  };
  const undone = async () => {
    await page.keyboard.press('ControlOrMeta+z');
    await ben.reads(SCRIPT);
  };

  // They arrive together when the page has been busy for a moment.
  await select();
  await Promise.all([...arrow(), ...letter()]);
  await ben.reads(SCRIPT.map((line) => line.replace('One of yours', 'xOne of yours')));
  await undone();

  await select();
  await Promise.all([...arrow(), ...enter()]);
  await ben.reads(withLines(SCRIPT, 'parenthetical:', 'dialogue: '));
  await undone();

  await select();
  const { left, y } = await olive.placeOf('Rain.', 'Rain.');
  const mouse = (type: 'mousePressed' | 'mouseReleased') => input.send('Input.dispatchMouseEvent', { type, x: left + 1, y, button: 'left', clickCount: 1 });
  await Promise.all([mouse('mousePressed'), mouse('mouseReleased'), ...letter()]);
  await ben.reads(SCRIPT.map((line) => line.replace('Rain.', 'xRain.')));
});
