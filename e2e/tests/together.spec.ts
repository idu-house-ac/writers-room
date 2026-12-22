import { SCRIPT, expect, test, withLines } from './script';

test('what two people write at the same time stays where each of them wrote it', async ({ room }) => {
  const { olive, ben } = await room();
  const hers = ['She checks the clock.', 'Nothing moves.', 'A dryer stops.', 'She looks up.', 'Nobody is there.'];
  const his = ['Nadia sits down.', 'The mug is cold.', 'She reads on.', 'A page is missing.', 'Rain on the glass.'];
  await olive.click('The door chimes');
  await ben.click('Unpacked boxes');
  await Promise.all(
    ([[olive, hers], [ben, his]] as const).map(async ([page, lines]) => {
      for (const line of lines) {
        await page.page.keyboard.press('Enter');
        await page.type(line);
      }
    }),
  );
  const expected = withLines(
    withLines(SCRIPT, 'action: The door chimes', ...hers.map((line) => `action: ${line}`)),
    'action: Unpacked boxes',
    ...his.map((line) => `action: ${line}`),
  );
  await olive.reads(expected);
  await ben.reads(expected);
});

test('a selection never holds more than what was selected', async ({ room }) => {
  const { olive, ben } = await room();
  await ben.select('WILL');
  // A line with the same word appears above.
  await olive.click('The door chimes');
  await olive.page.keyboard.press('Enter');
  await olive.page.keyboard.press('Tab');
  await olive.type('WILL');
  await olive.page.keyboard.press('Enter');
  await olive.type('One moment, please.');
  const added = withLines(SCRIPT, 'action: The door chimes', 'character: WILL', 'dialogue: One moment, please.');
  await ben.reads(added);
  await ben.type('JUNE');
  const expected = added.map((line, i) => (i === added.lastIndexOf('character: WILL') ? 'character: JUNE' : line));
  await olive.reads(expected);
  await ben.reads(expected);
});

test('Undo takes back your own words and leaves those of a colleague', async ({ room }) => {
  const { olive, ben } = await room();
  await olive.click('Rain. Tomas drags');
  await olive.page.keyboard.press('Enter');
  await olive.type('He waits.');
  await ben.click('He waits.');
  await ben.type(' The street is empty.');
  await olive.reads(withLines(SCRIPT, 'action: Rain.', 'action: He waits. The street is empty.'));
  await olive.page.keyboard.press('ControlOrMeta+z');
  const without = withLines(SCRIPT, 'action: Rain.', 'action:  The street is empty.');
  await ben.reads(without);
  await olive.page.keyboard.press('ControlOrMeta+Shift+z');
  await ben.reads(withLines(SCRIPT, 'action: Rain.', 'action: He waits. The street is empty.'));
  await ben.page.keyboard.press('ControlOrMeta+z');
  await olive.reads(withLines(SCRIPT, 'action: Rain.', 'action: He waits.'));
});

test('a scene that is moved takes along what a colleague is typing in it', async ({ room }) => {
  const { olive, ben } = await room();
  await ben.click('Rain. Tomas drags');
  const typing = ben.type(' He counts the drops, one by one, and loses count.');
  await olive.shows('He counts');
  await olive.moveScene('EXT. LAUNDROMAT', 'INT. LAUNDROMAT');
  await typing;
  const written = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} He counts the drops, one by one, and loses count.` : line));
  const expected = [...written.slice(6, 10), ...written.slice(0, 6), ...written.slice(10)];
  await olive.reads(expected);
  await ben.reads(expected);
});

test('changing the element of a line leaves a colleague who is typing in it alone', async ({ room }) => {
  const { olive, ben } = await room();
  await ben.click('Rain. Tomas drags');
  const typing = ben.type(' He counts the drops, one by one, and loses count.');
  await olive.shows('He counts');
  await olive.click('Rain. Tomas drags');
  await olive.setElement('dialogue');
  await typing;
  const expected = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line.replace('action', 'dialogue')} He counts the drops, one by one, and loses count.` : line));
  await olive.reads(expected);
  await ben.reads(expected);
});

test('clicks, arrow keys and the mouse do what they should while a colleague is typing', async ({ room }) => {
  const { olive, ben } = await room();
  const { keyboard, mouse } = olive.page;
  await ben.click('One of yours has');
  const words = ' And I would like to have it back, if at all possible, before the winter comes and my feet get cold.';
  // As fast as it goes, so that something of Ben's arrives between any two things that Olive does.
  const typing = ben.page.keyboard.type(words, { delay: 10 });
  const place = await olive.placeOf('Unpacked boxes.', 'Unpacked boxes');
  await mouse.click(place.left + 1, place.y);
  for (let i = 0; i < 40; i++) await keyboard.press('ArrowRight');
  await keyboard.type('*');
  await olive.placeOf('Rain. Tomas', 'Rain. Tomas').then(({ left, y }) => mouse.click(left + 1, y));
  await keyboard.type('*');
  const [from, to] = [await olive.placeOf('Every', 'Every business'), await olive.placeOf('moment', 'Every business')];
  await mouse.move(from.left + 1, from.y);
  await mouse.down();
  for (let i = 1; i <= 15; i++) await mouse.move(from.left + 1 + ((to.right - from.left) * i) / 15, from.y);
  await mouse.up();
  await keyboard.type('This is the moment');
  await typing;
  const expected = SCRIPT.map((line) =>
    line
      .replace('of my life in it.', `of my life in it.${words}`)
      .replace('Rain. Tomas', '*Rain. Tomas')
      .replace('Every business has a moment', 'This is the moment'),
  );
  const boxes = expected.findIndex((line) => line.startsWith('action: Unpacked'));
  expected[boxes] = `${expected[boxes]!.slice(0, 48)}*${expected[boxes]!.slice(48)}`;
  await olive.reads(expected);
  await ben.reads(expected);
});

test('the first line on the screen stays where it is while a colleague writes further up', async ({ room }) => {
  const long = Array.from({ length: 12 }, (_, i) => [...SCRIPT, `action: Part ${i + 1} ends here.`]).flat();
  const { olive, ben } = await room({ script: long });
  // Ben has only scrolled, and not clicked anywhere.
  const place = await ben.line('Part 7 ends here.');
  const scroller = ben.page.locator('.paper-scroll');
  await place.evaluate((line) => line.scrollIntoView());
  await scroller.evaluate((area) => area.scrollBy(0, -3));
  const top = async () => (await place.boundingBox())!.y - (await scroller.boundingBox())!.y;
  await expect.poll(top).toBeCloseTo(3, 0);
  const before = await top();
  await olive.click('The door chimes');
  await olive.page.keyboard.press('Enter');
  await olive.type('Several new lines appear.');
  for (let i = 0; i < 5; i++) await olive.page.keyboard.press('Enter');
  await expect.poll(async () => (await ben.read()).length).toBe(long.length + 6);
  // The page breaks are worked out a moment later.
  await ben.page.waitForTimeout(500);
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
});
