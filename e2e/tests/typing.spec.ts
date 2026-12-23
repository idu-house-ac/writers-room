import { SCRIPT, expect, test, withLines } from './script';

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
