// What stands around the script: the header, the tools, focus mode, windows, messages and the status bar.
import type { Page } from '@playwright/test';
import { BEN, OLIVE, connect } from './people';
import { SCRIPT, expect, test, type ScriptPage } from './script';

/** Several pages, so that most of them cannot be seen. */
const LONG = Array.from({ length: 12 }, (_, i) => [...SCRIPT, `action: Number ${i + 1}: a ballerina crosses.`]).flat();

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const find = (page: Page) => page.getByRole('search');
const inFocus = (page: Page) => page.locator('.focus-mode');
const title = (page: Page) => page.getByRole('heading', { level: 1 }).locator('.truncate');
/** How much wider the title is than what can be seen of it. */
const cutOff = (page: Page) => title(page).evaluate((words) => words.scrollWidth - words.clientWidth);

/** Buttons and fields that a click does not get to, because something else lies there or they are outside of the window. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const isIn = (each: Element) => each.getClientRects().length && !each.closest('.list, .comments-list, .paper, .comment-fab');
    return [...document.querySelectorAll('button, a, input, textarea')].filter(isIn).flatMap((each) => {
      const { left, right, top, bottom } = each.getBoundingClientRect();
      const there = [left + 3, (left + right) / 2, right - 3].map((x) => document.elementFromPoint(x, (top + bottom) / 2));
      return there.every((dom) => dom && each.contains(dom)) ? [] : [each.getAttribute('aria-label') ?? each.textContent];
    });
  });

/** Lines of the script that have letters where the way out of focus mode is. */
const underTheWayOut = (page: Page) =>
  page.evaluate(() => {
    const button = document.querySelector('.leave-focus')!.getBoundingClientRect();
    const isThere = ({ left, right, top, bottom }: DOMRect) => right > button.left && left < button.right && bottom > button.top && top < button.bottom;
    const area = document.querySelector('.paper-scroll')!.getBoundingClientRect();
    if (area.top >= button.bottom) return [];
    return [...document.querySelectorAll('.paper .el, .pb-number')].flatMap((line) => {
      const letters = document.createRange();
      letters.selectNodeContents(line);
      return [...letters.getClientRects()].some(isThere) ? [line.textContent] : [];
    });
  });

test('nothing in the header is pushed out of the window by a long title and many people', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const { page } = olive;
  await Promise.all(['Christopher Moore', 'Maximiliana Alder', 'Bartholomew Okonkwo', 'Sofia Lindqvist'].map((name) => newcomer(name, project)));
  await page.getByRole('heading', { level: 1 }).click();
  await page.getByLabel('Project title').fill('The extraordinarily long and winding title of a feature film about a laundromat');
  await page.keyboard.press('Enter');
  await expect(page.locator('.presence-chip')).toHaveCount(5);
  expect(await cutOff(page)).toBeGreaterThan(0);
  for (const width of [1680, 1512, 1440, 1401, 1100, 900, 700, 390]) {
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

  // The faces have no names there that could give way, so the field does.
  const gap = () =>
    page.evaluate(() => {
      const { right } = [...document.querySelectorAll('.presence-chip')].at(-1)!.getBoundingClientRect();
      const beside = [...document.querySelectorAll('.presence ~ *')].find((each) => each.getClientRects().length)!;
      return beside.getBoundingClientRect().left - right;
    });
  for (const width of [1366, 1280, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    await page.getByRole('heading', { level: 1 }).click();
    await expect(page.getByLabel('Project title')).toBeFocused();
    expect(await gap(), String(width)).toBeGreaterThan(4);
    await page.keyboard.press('Escape');
  }
});

test('nothing moves when the title becomes a field', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  const height = () => page.locator('.project-head').evaluate((head) => head.getBoundingClientRect().height);
  for (const width of [1360, 1024, 900]) {
    await page.setViewportSize({ width, height: 800 });
    const before = await height();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(page.getByLabel('Project title')).toBeFocused();
    expect(await height(), String(width)).toBe(before);
    await page.keyboard.press('Escape');
  }
});

test('a click on a tool leaves the keyboard in Find, in a comment and in the name of a draft', async ({ room }) => {
  const { olive, ben } = await room();
  const { page } = olive;
  const { keyboard } = page;
  const comment = page.locator('.comments-panel textarea');
  await olive.select('mug', 'Unpacked boxes');
  await keyboard.press('ControlOrMeta+Alt+m');
  await expect(comment).toBeFocused();
  await keyboard.type('Is ');
  await button(page, 'Focus').click();
  await keyboard.type('it ');
  await button(page, 'Leave focus mode').click();
  await keyboard.type('a ');
  await button(page, 'Zoom in').click();
  await keyboard.type('cup ');
  await button(page, 'Bold').click();
  await keyboard.type('of ');
  await olive.setElement('Dialogue');
  await keyboard.type('tea');
  // The same with what stands in the header.
  await ben.click('Twelve');
  await button(page, /is here$/).click();
  await keyboard.type(', ');
  await button(page, 'Share').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await keyboard.press('Escape');
  await keyboard.type('or ');
  await button(page, /^Notifications/).click();
  await button(page, /^Notifications/).click();
  await keyboard.type('soup?');
  await expect(comment).toHaveValue('Is it a cup of tea, or soup?');
  const changed = SCRIPT.map((line) => line.replace('action: Unpacked', 'dialogue: Unpacked'));
  await olive.reads(changed);
  await keyboard.press('ControlOrMeta+Enter');

  await keyboard.press('ControlOrMeta+f');
  await keyboard.type('tomas');
  await keyboard.press('Enter');
  for (const name of ['Focus', 'Leave focus mode', 'Italic']) {
    await button(page, name).click();
    await expect(page.getByLabel('Find', { exact: true })).toBeFocused();
    await keyboard.press('Enter');
  }
  await olive.reads(changed);
  await keyboard.press('Escape');

  await olive.select('chair', 'Rain. Tomas');
  await button(page, 'History').click();
  await button(page, 'Name the current version').click();
  await keyboard.type('Draft ');
  await button(page, 'Focus').click();
  await keyboard.type('two');
  await expect(page.getByLabel('Draft name')).toHaveValue('Draft two');
  await olive.reads(changed);
});

test('Enter twice behind a title or the name of a draft, or held down there, does nothing in the script', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  const { keyboard } = page;
  await olive.select('chair', 'Rain. Tomas');
  for (const then of ['twice', 'held'])
    for (const what of ['title', 'draft']) {
      if (what === 'title') await page.getByRole('heading', { level: 1 }).click();
      else {
        await button(page, 'History').click();
        await button(page, 'Name the current version').click();
      }
      await expect(page.getByLabel(what === 'title' ? 'Project title' : 'Draft name')).toBeFocused();
      await keyboard.type(`${what} ${then}`);
      await keyboard.press('Enter');
      await expect(olive.paper).toBeFocused();
      if (then === 'twice') await keyboard.press('Enter');
      else {
        for (let i = 0; i < 3; i++) await keyboard.down('Enter');
        await keyboard.up('Enter');
      }
      await page.waitForTimeout(600);
      expect(await olive.read(), `${what}, ${then}`).toEqual(SCRIPT);
      if (what === 'draft') await button(page, 'Close history').click();
    }
});

test('the button Comment stays above the selected words when the page around them changes', async ({ room }) => {
  const { olive } = await room({ script: LONG });
  const { page } = olive;
  await olive.select('ballerina', 'Number 3:');
  const beside = () =>
    page.evaluate(() => {
      const [button, words] = [document.querySelector('.comment-fab')!.getBoundingClientRect(), getSelection()!.getRangeAt(0).getBoundingClientRect()];
      return Math.abs(button.left + button.right - words.left - words.right) < 8 && button.bottom <= words.top && words.top - button.bottom < 20;
    });
  await expect.poll(beside).toBe(true);
  const steps: [string, () => Promise<void>][] = [
    ['zoom', () => button(page, 'Zoom in').click()],
    ['focus mode', () => button(page, 'Focus').click()],
    ['out of it', () => page.keyboard.press('Escape')],
    ['comments', () => button(page, 'Comments').click()],
    ['a narrower window', () => page.setViewportSize({ width: 1200, height: 800 })],
  ];
  for (const [what, step] of steps) {
    await step();
    await expect.poll(beside, what).toBe(true);
  }
});

test('a title that has room is shown whole', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  for (const name of ['Up', 'Laundromat', 'The Other Half of My Life']) {
    await page.getByRole('heading', { level: 1 }).click();
    await page.getByLabel('Project title').fill(name);
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveText(name);
    for (const width of [1360, 1100]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await cutOff(page), `${name}, ${width}`).toBe(0);
    }
  }
});

test('the list under the bell goes with Esc, and with any other key that is pressed in the script', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  const list = page.getByRole('dialog', { name: 'Notifications' });
  await olive.click('Rain. Tomas drags');
  await button(page, /^Notifications/).click();
  await expect(list).toBeVisible();
  await page.keyboard.press('Shift');
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(page.getByText('Tab now leaves the script')).toHaveCount(0);
  await olive.type('!');
  await olive.shows('under the awning.!');

  await button(page, /^Notifications/).click();
  await expect(list).toBeVisible();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(list).toHaveCount(0);
  await expect(page.getByLabel('Find', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');

  // With the keyboard on it, it stays open for the keys that go through it.
  await button(page, /^Notifications/).press('Enter');
  await expect(list).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(button(page, /^Notifications/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(list).toHaveCount(0);
  await expect(page.getByLabel('Find', { exact: true })).toBeFocused();
});

test.describe('focus mode', () => {
  test('has nothing that lies over something else, and can always be left', async ({ room, playwright }) => {
    const { project, ben } = await room({ script: LONG, prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
    const { page } = ben;
    const api = await connect(playwright, OLIVE);
    const { members } = ((await (await api.get(`/api/projects/${project.id}`)).json()) as { project: { members: { id: string; role: string }[] } }).project;
    const role = (role: string) => api.patch(`/api/projects/${project.id}/members/${members.find((each) => each.role !== 'owner')!.id}`, { data: { role } });
    await ben.click('Rain. Tomas drags');
    await button(page, 'Focus').click();
    await role('commenter');
    await expect(ben.status).toHaveText('Read only');
    await role('writer');
    await expect(page.getByText('Your role in this project is now Writer.')).toBeVisible();
    await expect(ben.status).toHaveText('Saved');
    await api.dispose();

    const strip = page.locator('.editor-notice');
    const strips = await strip.count();
    for (const width of [1360, 1024, 900, 680, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.keyboard.press('ControlOrMeta+f');
      await expect(find(page)).toBeVisible();
      expect(await covered(page), `Find, ${width}`).toEqual([]);
      await expect(button(page, 'Leave focus mode')).toBeInViewport({ ratio: 1 });
      await button(page, 'Close find').click();
      await expect(find(page)).toHaveCount(0);
      await expect(inFocus(page)).toBeVisible();
    }
    for (const panel of [/^Comments/, 'History']) {
      await page.setViewportSize({ width: 1360, height: 800 });
      await button(page, 'Leave focus mode').click();
      await button(page, panel).first().click();
      await button(page, 'Focus').click();
      for (const width of [1360, 1024, 900, 680, 390]) {
        await page.setViewportSize({ width, height: 800 });
        expect(await covered(page), `${panel}, ${width}`).toEqual([]);
        await expect(button(page, 'Leave focus mode')).toBeInViewport({ ratio: 1 });
      }
      await button(page, /^Close (comments|history)$/).click();
      await expect(inFocus(page)).toBeVisible();
    }
    await strip.first().getByRole('button', { name: 'Close this message' }).click();
    await expect(strip).toHaveCount(strips - 1);
    await expect(inFocus(page)).toBeVisible();

    // The status bar is hidden there, but not what it says when something is wrong.
    await expect(ben.status).toBeHidden();
    await ben.disconnect();
    await expect(ben.status).toHaveText(/Offline/);
    await expect(ben.status).toBeInViewport({ ratio: 1 });
    expect(await covered(page), 'offline').toEqual([]);
    await button(page, 'Leave focus mode').click();
    await expect(inFocus(page)).toHaveCount(0);
  });

  test('never has the way out on top of the script, however large the page is', async ({ room }) => {
    const { olive } = await room({ script: LONG });
    const { page } = olive;
    for (const zoom of ['100%', '160%']) {
      await page.setViewportSize({ width: 1360, height: 800 });
      while (!(await page.getByRole('toolbar').innerText()).includes(zoom)) await button(page, 'Zoom in').click();
      await button(page, 'Focus').click();
      for (const width of [2200, 1700, 1360, 1359, 1024, 900, 680, 390]) {
        await page.setViewportSize({ width, height: 800 });
        // Line after line goes by there, and the number of a page.
        for (let top = 0; top < 1900; top += 95) {
          await page.locator('.paper-scroll').evaluate((area, top) => area.scrollTo(area.scrollWidth, top), top);
          expect(await underTheWayOut(page), `${zoom}, ${width}, ${top}`).toEqual([]);
        }
      }
      await button(page, 'Leave focus mode').click();
    }
  });

  test('does not hide the keyboard from those who go in and out with it', async ({ room }) => {
    const { olive } = await room();
    const { page } = olive;
    await button(page, 'Focus').press('Enter');
    await expect(inFocus(page)).toBeVisible();
    await expect(olive.paper).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(inFocus(page)).toHaveCount(0);
    await expect(olive.paper).toBeFocused();

    await button(page, 'Focus').press('Enter');
    await button(page, 'Leave focus mode').press('Enter');
    await expect(inFocus(page)).toHaveCount(0);
    await expect(button(page, 'Focus')).toBeFocused();
    await page.keyboard.press('Enter');
    await button(page, 'Leave focus mode').press('Escape');
    await expect(inFocus(page)).toHaveCount(0);
    await expect(button(page, 'Focus')).toBeFocused();

    // With the mouse one goes on writing, also when the keyboard was in a field that is hidden now.
    await page.getByRole('heading', { level: 1 }).click();
    await button(page, 'Focus').click();
    await expect(olive.paper).toBeFocused();
    await button(page, 'Leave focus mode').click();
    await expect(olive.paper).toBeFocused();
  });

  test('can be left by those who only read, and the keyboard has a place there', async ({ room, playwright }) => {
    const { project, ben } = await room();
    const { page } = ben;
    const api = await connect(playwright, OLIVE);
    const { members } = ((await (await api.get(`/api/projects/${project.id}`)).json()) as { project: { members: { id: string; role: string }[] } }).project;
    await api.patch(`/api/projects/${project.id}/members/${members.find(({ role }) => role !== 'owner')!.id}`, { data: { role: 'reader' } });
    await api.dispose();
    await expect(ben.status).toHaveText('Read only');
    await button(page, 'Focus').press('Enter');
    await expect(button(page, 'Leave focus mode')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Focus')).toBeFocused();
  });
});

test('zoom keeps the line with the caret, or the match of Find, in the window', async ({ room }) => {
  const { olive } = await room({ script: LONG });
  const { page } = olive;
  const isSeen = async (what: string) => {
    const [window, place] = await Promise.all([page.locator('.paper-scroll').boundingBox(), page.locator(what).boundingBox()]);
    return place!.y >= window!.y && place!.y + place!.height <= window!.y + window!.height;
  };
  await olive.click('Number 9');
  const line = `[data-id="${await (await olive.line('Number 9')).getAttribute('data-id')}"]`;
  for (const [name, times] of [['Zoom in', 4], ['Zoom out', 7]] as const) {
    for (let i = 0; i < times; i++) {
      await button(page, name).click();
      expect(await isSeen(line), `${name}, ${i + 1}`).toBe(true);
    }
  }
  await olive.type('!');
  await olive.shows('Number 9: a ballerina crosses.!');

  // The caret stays where it was while somebody only looks.
  await page.keyboard.press('ControlOrMeta+f');
  await olive.type('Number 5');
  await expect(page.locator('.search-current')).toBeVisible();
  // As low in the window as it can be.
  await page.locator('.search-current').evaluate((match) => {
    const window = match.closest('.paper-scroll')!;
    window.scrollTop -= window.getBoundingClientRect().bottom - match.getBoundingClientRect().bottom - 60;
  });
  expect(await isSeen('.search-current')).toBe(true);
  for (let i = 0; i < 8; i++) {
    await button(page, 'Zoom in').click();
    expect(await isSeen('.search-current'), `Find, ${i + 1}`).toBe(true);
  }
});

test.describe('the tools above the script', () => {
  test('leave the keyboard where it is, also when they are off', async ({ room }) => {
    const { olive } = await room();
    const { page } = olive;
    const tools = page.getByRole('toolbar');
    const off = async (name: string) => {
      await expect(button(page, name).first()).toBeDisabled();
      // Not Playwright's own click: it waits until the button is on.
      const { x, y, width, height } = (await tools.getByRole('button', { name, exact: true }).boundingBox())!;
      await page.mouse.click(x + width / 2, y + height / 2);
      await expect(olive.paper, name).toBeFocused();
    };
    await olive.click('Unpacked boxes');
    await off('Redo');
    await off('Comment');
    for (let i = 0; i < 6; i++) await button(page, 'Zoom in').click();
    await off('Zoom in');
    for (let i = 0; i < 12; i++) await button(page, 'Zoom out').click();
    await off('Zoom out');
    await olive.type('!');
    await olive.shows('under a mug.!');
    await expect(page.getByText(/^Nothing to/)).toHaveCount(0);
  });

  test('keep the keyboard when they are used with it', async ({ room }) => {
    const { olive } = await room();
    const { page } = olive;
    await olive.click('Unpacked boxes');
    for (const word of [' One.', ' Two.']) {
      await olive.type(word);
      await page.waitForTimeout(700);
    }
    const lines = await olive.lines.count();
    await button(page, 'Undo').focus();
    for (const rest of ['under a mug. One.', 'under a mug.']) {
      await page.keyboard.press('Enter');
      await expect(await olive.line('Unpacked boxes')).toHaveText(new RegExp(`${rest.replaceAll('.', '\\.')}$`));
      await expect(button(page, 'Undo')).toBeFocused();
    }
    // Until there is nothing left to take back, and once more.
    for (let i = 0; i < 20 && !(await button(page, 'Undo').isDisabled()); i++) await page.keyboard.press('Enter');
    await expect(button(page, 'Undo')).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Undo')).toBeFocused();
    await button(page, 'Redo').focus();
    for (let i = 0; i < 20 && !(await button(page, 'Redo').isDisabled()); i++) await page.keyboard.press('Space');
    await olive.shows('under a mug. One. Two.');
    await expect(olive.lines).toHaveCount(lines);
    await expect(button(page, 'Redo')).toBeFocused();

    await olive.select('Unpacked');
    await button(page, 'Bold').press('Enter');
    await expect(button(page, 'Bold')).toBeFocused();
    await expect(olive.paper.locator('strong')).toHaveText('Unpacked');
    await page.keyboard.press('Enter');
    await expect(olive.paper.locator('strong')).toHaveCount(0);
    while (!(await button(page, 'Zoom in').isDisabled())) await button(page, 'Zoom in').press('Enter');
    await expect(button(page, 'Zoom in')).toBeFocused();
  });

  test('let somebody go on with Enter who has just chosen an element with it', async ({ room }) => {
    const { olive } = await room();
    const { page } = olive;
    await olive.click('Unpacked boxes');
    await page.getByRole('button', { name: /^Element: / }).click();
    await page.getByRole('menuitemradio', { name: 'Shot' }).press('Enter');
    await expect(olive.paper).toBeFocused();
    await page.keyboard.press('Enter');
    await olive.type('He reads.');
    const line = SCRIPT.findIndex((each) => each.startsWith('action: Unpacked'));
    await olive.reads([...SCRIPT.slice(0, line), SCRIPT[line]!.replace('action', 'shot'), 'action: He reads.', ...SCRIPT.slice(line + 1)]);
  });
});

test('a click beside a window closes it, and one goes on writing', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  await olive.click('Unpacked boxes');
  let written = 'under a mug.';
  for (const mark of ['!', '?']) {
    await button(page, 'Share').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.mouse.click(12, 500);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(olive.paper).toBeFocused();
    await olive.type(mark);
    written += mark;
    await olive.shows(written);
  }
});

test('Esc closes the window in front and nothing else, also when the script was saved meanwhile', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  const escape = async () => {
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(olive.status).toHaveText('Saved');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await olive.click('Unpacked boxes');
  await page.keyboard.press('ControlOrMeta+f');
  await olive.click('Unpacked boxes');
  await page.keyboard.type('a');
  await button(page, 'Share').click();
  await escape();
  await expect(find(page)).toBeVisible();
  await button(page, 'Close find').click();

  await button(page, 'History').click();
  await button(page, 'Name the current version').click();
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await olive.click('Unpacked boxes');
  await button(page, 'Focus').click();
  await page.keyboard.type('b');
  await button(page, 'Preview').first().click();
  await escape();
  await expect(inFocus(page)).toBeVisible();
});

test('whoever presses Ctrl+S while the script is being saved hears when it is', async ({ room }) => {
  const { olive } = await room({ prepare: (page, person) => (person === OLIVE ? page.cutable() : Promise.resolve()) });
  const { page } = olive;
  const said = page.locator('.toast');
  await olive.click('Unpacked boxes');
  await page.keyboard.type(' More words.');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(said).toHaveText('Saving…');
  await expect(said).toHaveText('Saved. Writers Room saves while you type.', { timeout: 6_000 });
  await expect(olive.status).toHaveText('Saved');
  // Nobody has asked again.
  await expect(said).toHaveCount(0, { timeout: 15_000 });
  await page.keyboard.type(' And more.');
  await expect(olive.status).toHaveText('Saving…');
  await expect(olive.status).toHaveText('Saved');
  await expect(said).toHaveCount(0);

  await page.keyboard.type(' On the train.');
  await page.keyboard.press('ControlOrMeta+s');
  await olive.disconnect();
  await expect(said).toHaveText('Offline, changes saved locally');
});

test('the status bar is one line in every window, and says there how Tab leaves the script', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  const bar = page.locator('.statusbar');
  const height = async () => (await bar.boundingBox())!.height;
  for (const width of [1360, 1024, 960, 900, 820, 801, 790, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await olive.click('Unpacked boxes');
    const before = await height();
    expect(before, `${width}`).toBeLessThan(35);
    await expect(olive.paper).toHaveAccessibleDescription(/^Esc, then Tab leaves the script\./);
    await page.keyboard.press('Escape');
    await expect(bar.getByText('Tab now leaves the script')).toBeVisible();
    expect(await height(), `${width}, after Esc`).toBe(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    // It takes the place of the longer one, which is still read out.
    await expect(bar.getByText('Esc, then Tab leaves the script')).toBeHidden();
    await expect(olive.paper).toHaveAccessibleDescription(/^Esc, then Tab leaves the script\./);
  }
});

test('the letters that Enter would put in can be read in both themes', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  await olive.click('Unpacked boxes');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await olive.type('t');
  const rest = olive.paper.locator('[data-rest]');
  await expect(rest).toHaveAttribute('data-rest', /^OMAS/i);
  const contrast = () =>
    rest.evaluate((line) => {
      const light = (color: string) => {
        const [r, g, b] = color.match(/\d+/g)!.map((part) => (Number(part) / 255 <= 0.03928 ? Number(part) / 255 / 12.92 : ((Number(part) / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05;
      };
      return light(getComputedStyle(line.closest('.paper')!).backgroundColor) / light(getComputedStyle(line, '::after').color);
    });
  expect(await contrast()).toBeGreaterThan(4.5);
  await button(page, /^(Light|Dark)$/).click();
  await expect(rest).toHaveCount(1);
  expect(await contrast()).toBeGreaterThan(4.5);
});
