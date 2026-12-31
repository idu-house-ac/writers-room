import type { Locator } from '@playwright/test';
import { SCRIPT, expect, test, withLines, type ScriptPage } from './script';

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

test('a chosen word stays the only one while one colleague is right in front of it and another writes above it', async ({ room, newcomer }) => {
  const words = Array.from({ length: 14 }, (_, i) => `Rain falls on house number ${i + 100}.`).join(' ');
  const { project, olive, ben } = await room({ script: ['sceneHeading: EXT. STREET - DAY', `action: ${words}`] });
  const cleo = await newcomer('Cleo', project);
  const chosen = () => olive.page.evaluate(() => getSelection()!.toString().trim());
  const word = await cleo.placeOf('109', 'Rain falls');
  await cleo.page.mouse.click(word.left, word.y);
  await expect(olive.paper.locator('.remote-caret-label[data-name="Cleo"]')).toHaveCount(1);
  await olive.select('109', 'Rain falls');
  const above = await ben.placeOf('101', 'Rain falls');
  await ben.page.mouse.click(above.left, above.y);
  // A row may end behind each of the dashes, and Ben's caret says so.
  await ben.type('wait--no, half-open ');
  await olive.shows('wait--no, half-open ');
  expect(await chosen()).toBe('109');
  await olive.type('5');
  const now = `action: ${words.replace('101', 'wait--no, half-open 101').replace('109', '5')}`;
  await ben.shows(now.slice(8));
  await olive.shows(now.slice(8));
});

test('End stays in its row when a page ends below it', async ({ room }) => {
  const words = Array.from({ length: 60 }, (_, i) => `Rain falls on house number ${i + 100}.`).join(' ');
  const { olive, ben } = await room({ script: ['sceneHeading: EXT. STREET - DAY', `action: ${words}`, `action: ${words}`, 'action: The end.'] });
  const end = olive.paper.locator('[data-element] .page-break');
  await end.evaluate((dom) => dom.scrollIntoView({ block: 'center' }));
  const { x, y } = (await end.boundingBox())!;
  await olive.page.mouse.click(x + 60, y - 8);
  await olive.page.waitForTimeout(100);
  await olive.page.keyboard.press('End');
  const caret = await olive.page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().top);
  expect(caret).toBeLessThan(y);
  await olive.type(' And stops.');
  // Behind the last sentence of the page, and in front of the first one of the next.
  await ben.shows('. And stops. Rain falls');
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

test('Undo says so when a colleague has already removed what it is about, and does not reach for something older', async ({ room }) => {
  const { olive, ben } = await room();
  await ben.click('Unpacked boxes.');
  await ben.type(' Dust everywhere.');
  // What follows within half a second goes back together.
  await ben.page.waitForTimeout(600);
  await ben.click('Rain. Tomas drags');
  await ben.type(' Thunder.');
  await olive.shows('Thunder.');
  await olive.click('Rain. Tomas drags');
  for (const _ of ' Thunder.') await olive.page.keyboard.press('Backspace');
  const left = SCRIPT.map((line) => (line.startsWith('action: Unpacked') ? `${line} Dust everywhere.` : line));
  await ben.reads(left);
  await ben.page.keyboard.press('ControlOrMeta+z');
  await expect(ben.page.getByText('Nothing to undo here')).toBeVisible();
  await Promise.all([olive.reads(left), ben.reads(left)]);
  await ben.page.getByRole('button', { name: 'Undo', exact: true }).click();
  await Promise.all([olive.reads(SCRIPT), ben.reads(SCRIPT)]);
  await expect(ben.page.getByText('Nothing to undo here')).toBeVisible();
  await expect(ben.page.getByText('Nothing to undo here')).toBeHidden({ timeout: 10_000 });
});

test('Undo selects the words again that were selected before, and none of a colleague', async ({ room }) => {
  const { olive, ben } = await room();
  const selected = () => olive.page.evaluate(() => getSelection()!.toString());
  const instead = (words: string) => SCRIPT.map((line) => line.replace('Tomas drags', words));
  const { left, y } = await olive.placeOf('Tomas drags', 'Rain. Tomas');
  await olive.page.mouse.click(left, y);
  for (const _ of 'Tomas drags') await olive.page.keyboard.press('Shift+ArrowRight');
  expect(await selected()).toBe('Tomas drags');
  await olive.type('Two men drag');
  await ben.reads(instead('Two men drag'));
  // Ben writes right behind these words.
  const end = await ben.placeOf('Two men drag', 'Rain. Two men');
  await ben.page.mouse.click(end.right, end.y);
  await ben.type(', slowly,');
  await olive.reads(instead('Two men drag, slowly,'));
  await olive.page.keyboard.press('ControlOrMeta+z');
  await ben.reads(instead('Tomas drags, slowly,'));
  await expect.poll(selected).toBe('Tomas drags');
  await olive.type('Nadia pulls');
  await ben.reads(instead('Nadia pulls, slowly,'));
  await olive.reads(instead('Nadia pulls, slowly,'));
});

test('the caret of a colleague does not change where the rows of a line end', async ({ room }) => {
  // Among these are some that fill their first row exactly.
  const lines = [57, 58, 59, 60, 61, 62].map((length) => `${'one two six ten '.repeat(4).slice(0, length - 1)}x`);
  // Every line twice, to compare the one with the caret with the one without.
  const { olive, ben } = await room({ script: ['sceneHeading: INT. DINER - DAY', ...lines.flatMap((line) => [`action: ${line}`, `action: ${line}`])] });
  const height = (page: ScriptPage, row: number) => page.lines.nth(row).evaluate((line) => line.getBoundingClientRect().height);
  const typeAtTheEnd = async (words: string, ...rows: number[]) => {
    for (const row of rows) {
      const { width, height } = (await ben.lines.nth(row).boundingBox())!;
      await ben.lines.nth(row).click({ position: { x: width - 2, y: height - 4 } });
      await ben.page.waitForTimeout(100);
      await ben.page.keyboard.press('End');
      await ben.type(words);
    }
  };
  /** Olive sees Ben's caret behind that many spaces, and all rows end where they would without it. */
  const undisturbed = async (row: number, spaces: number) => {
    await expect(olive.lines.nth(row).locator('.remote-caret')).toHaveAttribute('style', new RegExp(`--behind: ${spaces};`));
    const want = await height(ben, row);
    for (const page of [olive, ben]) for (const at of [row, row + 1]) expect(await height(page, at), `line ${at}, caret behind ${spaces} spaces`).toBe(want);
  };
  for (let row = 1; row < 2 * lines.length; row += 2) {
    await typeAtTheEnd('   ', row + 1, row);
    // Ben's caret is in the first of the two. It goes back through the spaces now.
    await expect.poll(async () => (await olive.read())[row]).toMatch(/x {3}$/);
    for (const spaces of [3, 2, 1, 0]) {
      await undisturbed(row, spaces);
      await ben.page.keyboard.press('ArrowLeft');
    }
  }
  // The same with a word behind them. Where that begins, the caret can be at the beginning of a row.
  for (const row of [5, 7, 9]) {
    await typeAtTheEnd('ten', row + 1, row);
    await expect.poll(async () => (await olive.read())[row]).toMatch(/x {3}ten$/);
    for (const _ of 'ten') await ben.page.keyboard.press('ArrowLeft');
    for (const spaces of [0, 2, 1, 0]) {
      await undisturbed(row, spaces);
      await ben.page.keyboard.press('ArrowLeft');
    }
  }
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

test('words that come back take along a caret that nobody has touched, and no other', async ({ room }) => {
  const { olive, ben } = await room();
  const without = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? 'action: Rain.' : line));
  for (const [first, behind] of [['nothing', 'Tomas drags'], ['a click', 'Rain.'], ['a key', 'Rain.']] as const) {
    const his = await ben.placeOf('Tomas drags', 'Rain.');
    await ben.page.mouse.click(his.right, his.y);
    // Olive takes out everything behind the first word. So his caret stands behind that.
    const hers = await olive.placeOf(' Tomas', 'Rain.');
    await olive.page.mouse.click(hers.left, hers.y);
    await olive.page.keyboard.press('Shift+End');
    await olive.page.keyboard.press('Backspace');
    await ben.reads(without);
    const there = await ben.placeOf('Rain.', 'Rain.');
    if (first === 'a click') await ben.page.mouse.click(there.right, there.y);
    if (first === 'a key') await ben.page.keyboard.press('End');
    await olive.page.keyboard.press('ControlOrMeta+z');
    await ben.reads(SCRIPT);
    await ben.type('!');
    await olive.reads(SCRIPT.map((line) => line.replace(behind, `${behind}!`)));
    await ben.page.keyboard.press('Backspace');
    await olive.reads(SCRIPT);
  }
});

test('letters that take several keys stay whole while a colleague types in the same line', async ({ room }) => {
  const { olive, ben } = await room();
  const words = 'Rain. Tomas drags a chair under the awning.';
  await olive.click(words, 'start');
  await ben.click(words);
  let typing = true;
  // She writes the words in front of his anew, letter by letter.
  const colleague = (async () => {
    for (let at = 0; typing; at = (at + 1) % words.length) {
      if (!at) await olive.page.keyboard.press('Home');
      await olive.page.keyboard.press('Delete', { delay: 20 });
      await olive.type(words[at]!);
    }
  })();
  const times = 4;
  for (let i = 0; i < times; i++) {
    await ben.type(' A caf');
    await ben.compose(['´'], 'é');
    await ben.type(', ');
    // A Japanese word is chosen from what its sound can mean, and on phones every word grows like this.
    await ben.compose(['k', 'こ', 'こn', 'こん', 'こんb', 'こんば', 'こんばん'], '今晩');
    await ben.type('.');
  }
  typing = false;
  await colleague;
  const expected = SCRIPT.map((line) => (line.endsWith(words) ? line + ' A café, 今晩.'.repeat(times) : line));
  await ben.reads(expected);
  await olive.reads(expected);
});

test('a new script can begin with a letter that takes several keys', async ({ room }) => {
  const { olive, ben } = await room({ script: [] });
  await ben.paper.click();
  await ben.compose(['´'], 'É');
  await ben.type('tude in rain.');
  // The empty line below is only there for the one whose caret is in it.
  await olive.paper.click();
  await olive.compose(['k', 'か', 'かz', 'かぜ'], '風');
  await olive.type(' all night.');
  for (const page of [olive, ben]) await page.reads(['action: Étude in rain.', 'action: 風 all night.']);
});

test('a letter that takes several keys replaces what is chosen, also beside the caret of a colleague', async ({ room }) => {
  const { olive, ben } = await room();
  const line = 'Rain. Tomas drags a chair under the awning.';
  for (const side of ['left', 'right'] as const) {
    const { [side]: x, y } = await ben.placeOf('Tomas', 'Rain.');
    await ben.page.mouse.click(x, y);
    await expect(olive.paper.locator('.remote-caret')).toHaveCount(1);
    for (const [steps, result] of [[['´'], 'É'], [['k', 'か', 'かz', 'かぜ'], '風']] as const) {
      // Without this the browser would count on from the last double click.
      await olive.click('Unpacked boxes.');
      await olive.select('Tomas', 'Rain.');
      // On a phone a word that is chosen can be marked by the keyboard, before anything is typed. It stays.
      await olive.paper.evaluate((paper) => ['start', 'end'].forEach((when) => paper.dispatchEvent(new CompositionEvent(`composition${when}`, { data: '', bubbles: true }))));
      await olive.compose([...steps], result);
      await olive.type('!');
      for (const page of [olive, ben]) await page.reads(SCRIPT.map((each) => each.replace(line, line.replace('Tomas', `${result}!`))));
      while ((await olive.read()).join() !== SCRIPT.join()) await olive.page.keyboard.press('ControlOrMeta+z', { delay: 60 });
      await ben.reads(SCRIPT);
    }
  }
  await olive.page.keyboard.press('ControlOrMeta+a');
  await olive.compose(['´'], 'É');
  for (const page of [olive, ben]) await page.reads(['action: É']);
});

test('a letter that takes several keys does the same as one from a single key', async ({ room }) => {
  const { olive, ben } = await room({ script: [] });
  const { page } = olive;
  const boats = Array.from({ length: 150 }, (_, i) => `Boat number ${i} comes in and <em>nobody waves.</em>`).join(' ');
  await olive.paste(['sceneHeading: INT. BOAT HOUSE - NIGHT', 'action: <strong>Rain falls</strong> on the roof.', `dialogue: ${boats}`, 'character: ROSA', 'action: Thunder rolls over the pier.', 'character: TOMAS']);
  await ben.shows('Thunder');
  const press = async (key: string, times = 1) => {
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
  };
  await olive.select('pier', 'Thunder');
  await press('Control+Alt+m');
  await page.getByPlaceholder('Comment on this selection.').fill('Which one?');
  await page.getByLabel('Comments').getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(olive.paper.locator('.comment-mark')).toHaveText('pier');

  /** Behind the last words of the first page, which are in italics. */
  const toPageEnd = async () => {
    const pageBreak = olive.paper.locator('[data-element="dialogue"] .page-break').first();
    await pageBreak.scrollIntoViewIfNeeded();
    const { x, y } = (await pageBreak.boundingBox())!;
    const height = await pageBreak.evaluate((element) => parseFloat(getComputedStyle(element.closest('[data-element]')!).lineHeight));
    await page.mouse.click(x + 150, y - height / 2);
    await press('End');
  };
  /** In front of a word in the middle of a line. */
  const toWord = async (person: ScriptPage) => {
    await (await person.line('Thunder')).scrollIntoViewIfNeeded();
    const { left, y } = await person.placeOf('over', 'Thunder');
    await person.page.mouse.click(left, y);
  };
  /** Where Ben's caret is, and what Olive chooses then. */
  const cases: [what: string, ben: () => Promise<void>, choose: () => Promise<void>][] = [
    ['the first word of a line, from its end, behind his caret', () => ben.click('Thunder', 'start'), async () => {
      await (await olive.line('Thunder')).scrollIntoViewIfNeeded();
      const { right, y } = await olive.placeOf('Thunder', 'Thunder');
      await page.mouse.click(right, y);
      await press(process.platform === 'darwin' ? 'Alt+Shift+ArrowLeft' : 'Control+Shift+ArrowLeft');
    }],
    ['a whole line behind his caret', () => ben.click('ROSA', 'start'), () => olive.select('ROSA')],
    ['bold words and the next one', () => ben.click('INT. BOAT'), async () => {
      await olive.click('Rain falls', 'start');
      await press('Shift+ArrowRight', 'Rain falls on'.length);
    }],
    ['words on two pages', () => ben.click('INT. BOAT'), async () => {
      await toPageEnd();
      await press('ArrowLeft', 5);
      await press('Shift+ArrowRight', 6);
    }],
    ['nothing, at the end of a page', () => ben.click('INT. BOAT'), toPageEnd],
    ['nothing, where his caret is, in the middle of a line', () => toWord(ben), () => toWord(olive)],
    ['nothing, where his caret is, at the end of a line', () => ben.click('Rain falls'), () => olive.click('Rain falls')],
    ['nothing, where he comes later', async () => undefined, async () => {
      await toWord(olive);
      await toWord(ben);
      await page.waitForTimeout(200);
    }],
    ['a line up to the beginning of the next one', () => ben.click('TOMAS'), async () => {
      await olive.click('Thunder', 'start');
      await press('Shift+ArrowDown');
    }],
    ['from the end of a line in italics into the next one', () => ben.click('INT. BOAT'), async () => {
      await olive.click('ROSA', 'start');
      await press('ArrowLeft');
      await press('Shift+ArrowRight', 2);
    }],
    ['a word with a comment and with him in it', async () => {
      await (await ben.line('Thunder')).scrollIntoViewIfNeeded();
      const { left, right, y } = await ben.placeOf('pier', 'Thunder');
      await ben.page.mouse.click((left + right) / 2, y);
    }, async () => {
      await olive.click('Thunder');
      await press('ArrowLeft');
      await press('Shift+ArrowLeft', 'pier'.length);
    }],
  ];
  const before = await olive.read();
  const inside = async (what: string) => (await olive.paper.locator(what).allTextContents()).join('');
  for (const [what, place, choose] of cases) {
    await place();
    const outcomes: string[] = [];
    for (const [steps, result] of [[[], '#'], [['´'], 'É'], [['k', 'か', 'かz', 'かぜ', 'かぜn', 'かぜの'], '風の']] as const) {
      // Without this the browser would count on from the last double click.
      await olive.click('INT. BOAT');
      await choose();
      await page.waitForTimeout(100);
      if (steps.length) await olive.compose([...steps], result);
      else await page.keyboard.press(result);
      const lines = async () => JSON.stringify([await olive.read(), await inside('.comment-mark'), await inside('strong, em')]).replaceAll(result, '#');
      if (!steps.length) {
        await olive.shows('#');
        outcomes.push(await lines());
      }
      await expect.poll(lines, `${result} for ${what}`).toBe(outcomes[0]);
      await ben.reads(await olive.read());
      // One press of Undo takes it back, once the letter is done.
      await page.waitForTimeout(100);
      await press('ControlOrMeta+z');
      for (const each of [olive, ben]) await each.reads(before);
    }
  }
});

test('a keyboard that changes the word in front of the caret does that also beside the caret of a colleague', async ({ room }) => {
  const { olive, ben } = await room({ script: ['action: Rain falls on the roof.', 'action: The end.'] });
  const input = await olive.page.context().newCDPSession(olive.page);
  const his = await ben.placeOf('falls', 'Rain');
  await ben.page.mouse.click(his.left, his.y);
  const { right, y } = await olive.placeOf('falls', 'Rain');
  await olive.page.mouse.click(right, y);
  await olive.page.waitForTimeout(100);
  // As a phone does with a word that is there already.
  const text = 'falling';
  await input.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length, replacementStart: 5, replacementEnd: 10 });
  await olive.page.waitForTimeout(90);
  await input.send('Input.insertText', { text });
  await olive.type('!');
  for (const each of [olive, ben]) await each.reads(['action: Rain falling! on the roof.', 'action: The end.']);
});

test('the page takes out the chosen words itself where Safari would do that before a letter begins, and get it wrong', async ({ room }) => {
  const { olive, ben } = await room({ script: [] });
  await olive.paste(['action: <strong>Rain falls</strong> on the roof.', 'action: The end.']);
  await ben.shows('The end.');
  const { page, paper } = olive;
  const choose = async () => {
    await olive.click('The end.');
    await olive.click('Rain falls', 'start');
    for (const _ of 'Rain falls') await page.keyboard.press('Shift+ArrowRight');
    await page.waitForTimeout(100);
  };
  /** What Safari says first, and whether the page has done it. Chrome does not know the name of that. */
  const takeOut = () => paper.evaluate((element) => {
    const event = new InputEvent('beforeinput', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'inputType', { value: 'deleteByComposition' });
    return !element.dispatchEvent(event);
  });
  const before = await olive.read();
  await choose();
  expect(await takeOut(), 'one piece, and nobody near').toBe(false);
  expect(await olive.read()).toEqual(before);
  const { right, y } = await ben.placeOf('falls', 'Rain');
  await ben.page.mouse.click(right, y);
  await expect(paper.locator('.remote-caret')).toHaveCount(1);
  await choose();
  expect(await takeOut(), 'beside the caret of a colleague').toBe(true);
  await page.keyboard.type('S');
  for (const each of [olive, ben]) await each.reads(['action: S on the roof.', 'action: The end.']);
  await expect(paper.locator('strong')).toHaveText('S');
  await page.keyboard.press('ControlOrMeta+z');
  for (const each of [olive, ben]) await each.reads(before);
});

test('what somebody writes at the top stays there when a colleague puts lines in front', async ({ room }) => {
  const { olive, ben } = await room({ script: [] });
  await olive.paper.click();
  await ben.paper.click();
  await ben.type('Rosa stands at the window.');
  await olive.shows('Rosa stands at the window.');
  await olive.type('The ferry leaves.');
  for (const page of [olive, ben]) await page.reads(['action: Rosa stands at the window.', 'action: The ferry leaves.']);
  await olive.click('Rosa stands', 'start');
  await ben.click('Rosa stands', 'start');
  // Up to the beginning of the next line, so nothing goes into hers.
  await ben.paste(['sceneHeading: EXT. PIER - DAY', 'action: Gulls.', 'action: ']);
  await olive.shows('Gulls.');
  await olive.type('Old ');
  for (const page of [olive, ben]) await page.reads(['sceneHeading: EXT. PIER - DAY', 'action: Gulls.', 'action: Old Rosa stands at the window.', 'action: The ferry leaves.']);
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

test('the line that somebody writes in stays where it is while a colleague adds lines right above it', async ({ room }) => {
  const long = Array.from({ length: 12 }, (_, i) => [...SCRIPT, `action: Part ${i + 1} ends here.`]).flat();
  const { olive, ben } = await room({ script: long });
  await ben.click('Part 7 ends here.');
  const place = await ben.line('Part 7 ends here.');
  const scroller = ben.page.locator('.paper-scroll');
  await place.evaluate((line) => line.scrollIntoView({ block: 'center' }));
  await ben.page.waitForTimeout(300);
  const top = async () => (await place.boundingBox())!.y - (await scroller.boundingBox())!.y;
  const before = await top();
  // All of it is in view, and so is what stands above.
  expect(before).toBeGreaterThan(150);
  await olive.click('Part 7 ends here.', 'start');
  for (let i = 0; i < 4; i++) await olive.page.keyboard.press('Enter');
  await olive.page.keyboard.press('ArrowUp');
  await olive.type('Something new.');
  await expect.poll(async () => (await ben.read()).length).toBe(long.length + 4);
  await ben.shows('Something new.');
  await ben.page.waitForTimeout(500);
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
  await ben.type(' And so on.');
  await olive.shows('Part 7 ends here. And so on.');
});

test('the window does not jump when a colleague moves the scene in it, but follows what one is writing or selecting', async ({ room }) => {
  const names = [...'ABCDEFGHIJKLMN'];
  const lines = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen'];
  const scenes = names.flatMap((name) => [`sceneHeading: INT. ROOM ${name} - DAY`, ...lines.slice(0, name === 'A' ? 15 : name === 'H' ? 10 : 3).map((n) => `action: ${n} in ${name}. Somebody looks out of the window.`)]);
  const { olive, ben } = await room({ script: scenes });
  const scroller = ben.page.locator('.paper-scroll');
  const topOf = async (line: Locator) => (await line.boundingBox())!.y - (await scroller.boundingBox())!.y;
  /** The scenes in their order, once Ben has them like that and the page breaks have been worked out. */
  const order = async (expected: string) => {
    const headings = async () => (await ben.read()).flatMap((line) => /ROOM (.) - DAY/.exec(line)?.[1] ?? []).join('');
    await expect.poll(headings).toBe(expected);
    await ben.page.waitForTimeout(500);
  };
  // This scene begins above the window, and most of what is in the window are others. Once it has gone, there is a page
  // break for a moment, but further up later.
  await (await ben.line('Six in H.')).evaluate((line) => line.scrollIntoView({ block: 'start' }));
  await scroller.evaluate((area) => area.scrollBy(0, 30));
  await ben.click('Eight in H.');
  const below = await ben.line('INT. ROOM I');
  const was = await topOf(below);
  await olive.moveScene('ROOM H', 'ROOM B');
  await order('AHBCDEFGIJKLMN');
  expect(Math.abs((await topOf(below)) - was)).toBeLessThanOrEqual(1);

  // Now it goes past the scene that he is in. It is the longer one of the two, but his has not been moved.
  await olive.moveScene('ROOM H', 'ROOM K');
  await order('ABCDEFGIJHKLMN');
  const his = await ben.line('Two in K.');
  await his.evaluate((line) => line.scrollIntoView({ block: 'end' }));
  await ben.click('Two in K.');
  const height = await topOf(his);
  await olive.moveScene('ROOM H', 'ROOM L');
  await order('ABCDEFGIJKHLMN');
  expect(Math.abs((await topOf(his)) - height)).toBeLessThanOrEqual(1);
  await olive.moveScene('ROOM H', 'ROOM B');
  await order('AHBCDEFGIJKLMN');

  // What he is selecting with the mouse stays where the mouse is.
  const first = await ben.line('One in F.');
  await first.evaluate((line) => line.scrollIntoView({ block: 'center' }));
  const { x, y } = (await first.boundingBox())!;
  const { mouse } = ben.page;
  await mouse.move(x + 1, y + 8);
  await mouse.down();
  await mouse.move(x + 80, y + 40, { steps: 5 });
  await olive.moveScene('ROOM F', 'ROOM K');
  await order('AHBCDEGIJFKLMN');
  await mouse.move(x + 80, y + 72, { steps: 5 });
  await mouse.up();
  const selected = await ben.page.evaluate(() => getSelection()!.toString().split('\n').filter(Boolean));
  expect(selected).toEqual(['One in F. Somebody looks out of the window.', 'Two in F. Somebody looks out of the window.', expect.stringMatching(/^Three/)]);

  // This one is in it as a whole.
  const mine = await ben.line('Two in D.');
  await mine.evaluate((line) => line.scrollIntoView({ block: 'center' }));
  await ben.click('Two in D.');
  const above = await ben.line('INT. ROOM C');
  const before = await topOf(above);
  await olive.moveScene('ROOM D', 'ROOM L');
  await order('AHBCEGIJFKDLMN');
  expect(Math.abs((await topOf(above)) - before)).toBeLessThanOrEqual(1);
  await expect(mine).not.toBeInViewport();
  // His caret has gone along, and once he writes, he sees where.
  await ben.type(' It rains.');
  await expect(mine).toBeInViewport();
  await mine.evaluate((line) => line.scrollIntoView({ block: 'center' }));
  await ben.page.waitForTimeout(300);
  const there = await topOf(mine);
  const typing = ben.type(' It has been raining for days, and nobody knows when it will stop.');
  await olive.moveScene('ROOM D', 'ROOM F');
  await typing;
  await order('AHBCEGIJDFKLMN');
  expect(Math.abs((await topOf(mine)) - there)).toBeLessThanOrEqual(1);
  await olive.shows('Two in D. Somebody looks out of the window. It rains. It has been raining for days, and nobody knows when it will stop.');
});

test('a new line can be begun below the one that a colleague is still writing', async ({ room }) => {
  const { olive, ben } = await room();
  await olive.click('The door chimes');
  const writing = olive.type(' Somebody walks to the window and looks out for him, but the street is empty.');
  await ben.shows('Somebody walks');
  await ben.click('The door chimes');
  await ben.page.waitForTimeout(300);
  await ben.page.keyboard.press('Enter');
  await ben.type('Then the lights go out.');
  await writing;
  const line = SCRIPT.find((l) => l.startsWith('action: The door chimes'))!;
  const expected = withLines(SCRIPT, line, 'action: Then the lights go out.').map((l) => (l === line ? `${l} Somebody walks to the window and looks out for him, but the street is empty.` : l));
  for (const page of [olive, ben]) await page.reads(expected);
});

test('lines that are dragged with the mouse take along what a colleague is writing in them', async ({ room }) => {
  const { olive, ben } = await room();
  await ben.click('Rain. Tomas drags', 'start');
  const behind = await ben.placeOf('TOMAS', 'TOMAS (V.O.)');
  await ben.page.keyboard.down('Shift');
  await ben.page.mouse.click(behind.left + 1, behind.y);
  await ben.page.keyboard.up('Shift');
  await olive.click('Rain. Tomas drags');
  const from = await ben.placeOf('chair', 'Rain. Tomas drags');
  const to = await ben.placeOf('Unpacked', 'Unpacked boxes');
  const typing = olive.type(' It is a good chair, he thinks.');
  await ben.page.mouse.move((from.left + from.right) / 2, from.y);
  await ben.page.mouse.down();
  await ben.page.mouse.move((from.left + from.right) / 2 + 8, from.y, { steps: 4 });
  await ben.page.mouse.move(to.left + 1, to.y, { steps: 8 });
  await ben.page.mouse.up();
  await typing;
  const without = SCRIPT.filter((line) => !line.startsWith('action: Rain.'));
  const expected = withLines(without, 'sceneHeading: INT. NADIA', 'action: Rain. Tomas drags a chair under the awning. It is a good chair, he thinks.');
  await Promise.all([olive.reads(expected), ben.reads(expected)]);
});

test('a scene that is cut while a colleague goes on writing at its end comes back in one piece', async ({ room }) => {
  const { olive, ben } = await room();
  const { keyboard } = olive.page;
  const more = ' Or a family has a moment when it becomes a business, and nobody can say which is worse.';
  await ben.click('Every business');
  const typing = ben.type(more);
  await olive.shows('Or a');
  await olive.click('EXT. LAUNDROMAT', 'start');
  await keyboard.down('Shift');
  await olive.click('Every business');
  await keyboard.up('Shift');
  // More of it arrives behind what is selected.
  const so = (await olive.read())[9]!.length;
  await expect.poll(async () => (await olive.read())[9]!.length).toBeGreaterThan(so + 5);
  await keyboard.press('ControlOrMeta+x');
  await expect(olive.scenes).toHaveCount(2);
  await olive.click('You will have to read');
  await keyboard.press('ControlOrMeta+v');
  await typing;
  const scene = SCRIPT.slice(6, 10);
  const expected = [...SCRIPT.slice(0, 6), ...SCRIPT.slice(10), ...scene.slice(0, 3), scene[3]! + more];
  await Promise.all([olive.reads(expected), ben.reads(expected)]);
});

test('the same when it is selected from its end upwards, with the mouse or with the keys', async ({ room }) => {
  const { olive, ben } = await room();
  const { keyboard } = olive.page;
  const more = ' Or a family has a moment when it becomes a business, and nobody can say which is worse.';
  let lines = SCRIPT;
  for (const how of ['mouse', 'keys']) {
    await ben.click('Every business');
    const typing = ben.type(more);
    await olive.shows(more.slice(0, 5));
    await olive.click('Every business');
    if (how === 'mouse') {
      await olive.page.waitForTimeout(1700);
      await keyboard.down('Shift');
      await olive.click('EXT. LAUNDROMAT', 'start');
      await keyboard.up('Shift');
    } else {
      // Over the rows of the speech, the name and the action to the heading.
      for (let i = 0; i < 9 && !(await olive.page.evaluate(() => /Rain\. Tomas/.test(getSelection()!.toString()))); i++) await keyboard.press('Shift+ArrowUp', { delay: 60 });
      await keyboard.press('Shift+Home');
    }
    await keyboard.press('ControlOrMeta+x');
    await expect(olive.scenes).toHaveCount(2);
    await olive.click('You will have to read');
    await keyboard.press('ControlOrMeta+v');
    await typing;
    const scene = lines.slice(6, 10);
    lines = [...lines.slice(0, 6), ...lines.slice(10), ...scene.slice(0, 3), scene[3]! + more];
    await Promise.all([olive.reads(lines), ben.reads(lines)]);
    // Back, for the other way.
    for (let i = 0; i < 2; i++) await keyboard.press('ControlOrMeta+z');
    lines = SCRIPT.map((line) => (line === SCRIPT[9] ? line + more : line));
    await Promise.all([olive.reads(lines), ben.reads(lines)]);
    for (let i = 0; i < 20 && (await ben.read())[9] !== SCRIPT[9]; i++) await ben.page.keyboard.press('ControlOrMeta+z');
    lines = SCRIPT;
    await Promise.all([olive.reads(lines), ben.reads(lines)]);
  }
});

test('words can be selected with the mouse from where the caret of a colleague stands', async ({ room }) => {
  const { olive, ben } = await room();
  const { mouse } = olive.page;
  await ben.click('Rain. Tomas drags');
  await expect(olive.page.locator('.remote-caret')).toHaveCount(1);
  const chosen = () => olive.page.evaluate(() => getSelection()!.toString().trim());
  for (const [word, line] of [['chair', 'Rain. Tomas drags'], ['TOMAS', 'TOMAS (V.O.)']] as const) {
    // Words that are selected already would be dragged along.
    await olive.click('Twelve machines');
    const end = await olive.placeOf('awning.', 'Rain. Tomas drags');
    const to = await olive.placeOf(word, line);
    await mouse.move(end.right + 4, end.y);
    await mouse.down();
    await mouse.move(end.right - 6, end.y, { steps: 4 });
    await mouse.move(line.startsWith('TOMAS') ? to.right + 1 : to.left + 2, to.y, { steps: 12 });
    await mouse.up();
    await expect.poll(chosen).toMatch(word === 'chair' ? /^chair under the awning\.$/ : /^TOMAS/i);
  }
});
