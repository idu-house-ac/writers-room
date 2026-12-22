import { expect, test } from './script';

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
