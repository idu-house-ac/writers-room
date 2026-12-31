// Text from another program: what becomes of a script, what stays as it is, and the way to have it differently.
import type { Page } from '@playwright/test';
import { SCRIPT, expect, test, withLines, type ScriptPage } from './script';

const TEXT = 'INT. LAUNDROMAT - LATER\n\nNobody but the machines.\n\nNADIA\nWhere is he?\n\nTOMAS (O.S.)\nBehind you.\n';
/** The same as a word processor gives it, with a bold and an underlined word. */
const HTML = `<html><body><!--StartFragment--><p>INT.&nbsp;LAUNDROMAT - LATER</p><p>&nbsp;</p><p>Nobody but the <b>machines</b>.</p><p>&nbsp;</p>
  <p style="margin-left: 2in">NADIA<br>Where is <u>he</u>?</p><p>TOMAS (O.S.)</p><p>Behind you.</p><!--EndFragment--></body></html>`;
const RECOGNISED = ['sceneHeading: INT. LAUNDROMAT - LATER', 'action: Nobody but the machines.', 'character: NADIA', 'dialogue: Where is he?', 'character: TOMAS (O.S.)', 'dialogue: Behind you.'];
const AS_LINES = ['INT. LAUNDROMAT - LATER', 'Nobody but the machines.', 'NADIA', 'Where is he?', 'TOMAS (O.S.)', 'Behind you.'];

const message = (page: Page) => page.locator('.toast');
const asLines = (page: Page) => page.getByRole('button', { name: 'Paste as plain lines' });
const asScript = (page: Page) => page.getByRole('button', { name: 'Make it a script' });
const inScript = (page: Page) => page.evaluate(() => document.activeElement?.classList.contains('paper'));

/** Copies this in another program. */
async function copied({ page }: ScriptPage, text: string, html?: string): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(
    async ([text, html]) => {
      const data: Record<string, Blob> = { 'text/plain': new Blob([text!], { type: 'text/plain' }) };
      if (html) data['text/html'] = new Blob([html], { type: 'text/html' });
      await navigator.clipboard.write([new ClipboardItem(data)]);
    },
    [text, html],
  );
}
const paste = ({ page }: ScriptPage) => page.keyboard.press('ControlOrMeta+v');

test('a script from another program is one here, for everybody, and one press of Undo takes it back', async ({ room }) => {
  const { olive, ben } = await room();
  await copied(olive, TEXT, HTML);
  // In the middle of a line: both halves stay what they are.
  await olive.click('Rain. Tomas', 'start');
  for (let i = 0; i < 5; i++) await olive.page.keyboard.press('ArrowRight');
  await paste(olive);
  const pasted = SCRIPT.flatMap((line) => (line.startsWith('action: Rain.') ? ['action: Rain.', ...RECOGNISED, 'action:  Tomas drags a chair under the awning.'] : [line]));
  await olive.reads(pasted);
  await ben.reads(pasted);
  for (const { paper } of [olive, ben]) {
    await expect(paper.locator('[data-element="action"] strong')).toHaveText('machines');
    await expect(paper.locator('[data-element="dialogue"] u')).toHaveText('he');
  }
  await expect(message(olive.page)).toContainText('Pasted as a script: 1 scene, 2 characters.');
  await expect(message(ben.page)).toHaveCount(0);
  expect(await inScript(olive.page)).toBe(true);

  await olive.page.keyboard.press('ControlOrMeta+z');
  await olive.reads(SCRIPT);
  await ben.reads(SCRIPT);
  await expect(message(olive.page)).toHaveCount(0);
  await olive.page.keyboard.press('ControlOrMeta+Shift+z');
  await ben.reads(pasted);
  // The caret is behind it: whoever goes on writing does so in the last speech.
  await olive.type('!');
  await ben.reads(pasted.map((line) => (line === 'dialogue: Behind you.' ? `${line}!` : line)));
});

test('the message has the same text as plain lines, by keyboard too, and goes away with the next letter', async ({ room }) => {
  const { olive } = await room();
  await copied(olive, TEXT, HTML);
  await olive.click('Rain. Tomas');
  await paste(olive);
  await expect(asLines(olive.page)).toBeVisible();
  // Tab writes in a script. After Esc it leaves it, and the button comes first.
  await olive.page.keyboard.press('Escape');
  await olive.page.keyboard.press('Tab');
  await expect(asLines(olive.page)).toBeFocused();
  await olive.page.keyboard.press('Enter');
  const [first, ...more] = AS_LINES;
  const plain = withLines(SCRIPT, 'action: Rain.', ...more.map((line) => `action: ${line}`)).map((line) => (line.startsWith('action: Rain.') ? `${line}${first}` : line));
  await olive.reads(plain);
  await expect(message(olive.page)).toHaveText('Pasted as plain lines.');
  await expect.poll(() => inScript(olive.page)).toBe(true);
  await expect(olive.paper.locator('strong')).toHaveText('machines');
  // One press for what the button did, one for the paste.
  await olive.page.keyboard.press('ControlOrMeta+z');
  await olive.reads(withLines(SCRIPT, 'action: Rain.', ...RECOGNISED));
  await olive.page.keyboard.press('ControlOrMeta+z');
  await olive.reads(SCRIPT);

  await paste(olive);
  await expect(asLines(olive.page)).toBeVisible();
  await olive.type('x');
  await expect(asLines(olive.page)).toHaveCount(0);
  await olive.reads(withLines(SCRIPT, 'action: Rain.', ...RECOGNISED).map((line) => (line === 'dialogue: Behind you.' ? `${line}x` : line)));
});

test('half a heading is not enough, but one press makes a script of it, whatever a colleague writes meanwhile', async ({ room }) => {
  const { olive, ben } = await room();
  await copied(olive, 'Int. basement\nThe pipes sing.');
  await olive.click('You will have to read it');
  await paste(olive);
  await expect(message(olive.page)).toContainText('Pasted as plain lines. It looks like a script.');
  const last = SCRIPT.at(-1)!;
  await ben.reads([...SCRIPT.slice(0, -1), `${last}Int. basement`, 'action: The pipes sing.']);
  // In other lines.
  await ben.click('Rain. Tomas');
  await ben.type(' Slowly.');
  const slowly = (lines: string[]) => lines.map((line) => (line.startsWith('action: Rain.') ? `${line} Slowly.` : line));
  await olive.shows('Slowly.');
  await asScript(olive.page).click();
  const made = slowly([...SCRIPT, 'sceneHeading: Int. basement', 'action: The pipes sing.']);
  await olive.reads(made);
  await ben.reads(made);
  await expect(message(olive.page)).toHaveText('It is a script now: 1 scene.');
  expect(await inScript(olive.page)).toBe(true);
  await olive.page.keyboard.press('ControlOrMeta+z');
  await olive.page.keyboard.press('ControlOrMeta+z');
  await olive.reads(slowly(SCRIPT));

  // In the lines themselves: then the button would take that away.
  await paste(olive);
  await expect(asScript(olive.page)).toBeVisible();
  await ben.click('The pipes sing');
  await ben.type(' Again.');
  await olive.shows('sing. Again.');
  await expect(asScript(olive.page)).toHaveCount(0);
  await expect(message(olive.page)).toContainText('It looks like a script.');
});

test('names and answers with numbers stay, paragraphs stay apart, and what is shown in capitals is in capitals', async ({ room }) => {
  const { olive } = await room();
  const rows = ['Int. bank - day', 'Through the window we see that both of the guards are asleep.', 'A clock strikes twice. Nobody comes to look what it is about.', 'Cop 1', 'How many?', 'Cop 2', '42.', 'Cop 1', 'When?'];
  const html = `<html><head><style><!-- p.Up {margin:0in; text-transform:uppercase;} --></style></head><body>${rows.map((row) => `<p class=${/^(Int|Cop)/.test(row) ? 'Up' : 'MsoNormal'}>${row}<o:p></o:p></p>`).join('\r\n')}</body></html>`;
  await copied(olive, rows.join('\r\n'), html);
  await olive.click('Rain. Tomas');
  await paste(olive);
  await olive.reads(withLines(SCRIPT, 'action: Rain.', 'sceneHeading: INT. BANK - DAY', `action: ${rows[1]}`, `action: ${rows[2]}`, 'character: COP 1', 'dialogue: How many?', 'character: COP 2', 'dialogue: 42.', 'character: COP 1', 'dialogue: When?'));
  await expect(message(olive.page)).toContainText('Pasted as a script: 1 scene, 2 characters.');
});

test('the pages of a printed script lose their numbers and headers, and the message names the headers', async ({ room }) => {
  const { olive } = await room();
  const rain = Array.from({ length: 20 }, (_, i) => `It rains for the ${i + 1}th hour, and the harbour is empty.`);
  const text = ['INT. SHED - DAY', ...rain, 'BLUE REVISION 3/4/26   2.', ...rain, 'NADIA\nI knew that you would\n(MORE)', 'BLUE REVISION 3/4/26   3.', "NADIA (CONT'D)\ncome back.", ...rain].join('\n\n');
  await copied(olive, text);
  await olive.click('Rain. Tomas');
  await paste(olive);
  const lines = rain.map((line) => `action: ${line}`);
  await olive.reads(withLines(SCRIPT, 'action: Rain.', 'sceneHeading: INT. SHED - DAY', ...lines, ...lines, 'character: NADIA', 'dialogue: I knew that you would come back.', ...lines));
  await expect(message(olive.page)).toContainText('Pasted as a script: 1 scene, 1 character. Left out as page headers: “BLUE REVISION 3/4/26 2.” and 1 more.');
});

test('only the words with Shift, and ordinary text stays as it is', async ({ room }) => {
  const { olive } = await room();
  await olive.click('Rain. Tomas');
  await olive.page.keyboard.press('Enter');
  await copied(olive, TEXT, HTML);
  await olive.page.keyboard.press('ControlOrMeta+Shift+v');
  await olive.reads(withLines(SCRIPT, 'action: Rain.', ...AS_LINES.map((line) => `action: ${line}`), 'action: '));
  await expect(olive.paper.locator('strong')).toHaveCount(0);
  await expect(message(olive.page)).toHaveCount(0);
  await olive.page.keyboard.press('ControlOrMeta+z');

  await copied(olive, 'FOR THE SET\nmilk\nbread\n\nThe\u00a0pier\u200b,\ttoo.');
  await paste(olive);
  await olive.reads(withLines(SCRIPT, 'action: Rain.', 'action: FOR THE SET', 'action: milk', 'action: bread', 'action: The pier, too.'));
  await expect(message(olive.page)).toHaveCount(0);
});

test('signs around words are only signs, in one line and in several', async ({ room }) => {
  const { olive } = await room();
  await olive.click('Rain. Tomas');
  await olive.page.keyboard.press('Enter');
  await copied(olive, 'Dial *69* or **call** _now_ and __hear__ it.');
  await paste(olive);
  await olive.reads(withLines(SCRIPT, 'action: Rain.', 'action: Dial *69* or **call** _now_ and __hear__ it.'));
  await expect(olive.paper.locator('strong, em, u')).toHaveCount(0);
});

test('on a phone the message does not lie over the line that somebody goes on writing in', async ({ room }) => {
  const { olive } = await room();
  await olive.page.setViewportSize({ width: 390, height: 844 });
  await olive.click('You will have to read');
  await olive.page.keyboard.press('Enter');
  await copied(olive, `${TEXT}\n`.repeat(8));
  await paste(olive);
  await expect(message(olive.page)).toContainText('Pasted as a script');
  await olive.type(' Where are you?');
  await olive.page.keyboard.press('ControlOrMeta+z');
  await olive.page.keyboard.press('ControlOrMeta+z');
  await paste(olive);
  await expect(message(olive.page)).toContainText('Pasted as a script');
  const line = olive.lines.last();
  await expect(line).toBeInViewport();
  const [toast, last] = [(await message(olive.page).boundingBox())!, (await line.boundingBox())!];
  expect(last.y + last.height).toBeLessThanOrEqual(toast.y);
});

test('in the boxes around the script everything is pasted as it was copied', async ({ room }) => {
  const { olive } = await room();
  const { page } = olive;
  await copied(olive, 'INT.\u00a0SHED\u00a0- DAY\nNADIA\nNo.', '<p><b>INT.&nbsp;SHED&nbsp;- DAY</b><br>NADIA<br>No.</p>');

  await olive.select('Rain', 'Rain. Tomas');
  await page.keyboard.press('ControlOrMeta+Alt+m');
  const comment = page.getByPlaceholder('Comment on this selection.');
  await comment.focus();
  await paste(olive);
  await expect(comment).toHaveValue('INT.\u00a0SHED\u00a0- DAY\nNADIA\nNo.');
  await comment.fill('');
  await page.keyboard.press('Escape');

  await olive.click('Rain. Tomas');
  await page.keyboard.press('ControlOrMeta+f');
  const find = page.getByRole('textbox', { name: 'Find', exact: true });
  await expect(find).toBeFocused();
  await paste(olive);
  await expect(find).toHaveValue(/^INT\.\u00a0SHED\u00a0- DAY/);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Title page…' }).click();
  const notes = page.getByRole('dialog').getByLabel('Contact');
  await notes.focus();
  await paste(olive);
  await expect(notes).toHaveValue(/^INT\..SHED.- DAY\nNADIA\nNo\.$/);
  await expect(message(page)).toHaveCount(0);
  await olive.reads(SCRIPT);
});
