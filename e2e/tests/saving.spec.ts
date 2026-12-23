import { BEN, archive } from './people';
import { SCRIPT, expect, test, withLines } from './script';

test('"Saved" means that the words can be read from the server', async ({ room, arrive }) => {
  const { project, olive, ben } = await room();
  await ben.click('Rain. Tomas drags');
  await ben.type(' He sits as if this were the plan.');
  await expect(ben.status).toHaveText('Saved');
  // The browser is gone without a goodbye, and a new one has nothing but what the server knows.
  await ben.disconnect();
  await ben.page.context().close();
  const again = await arrive(BEN);
  await again.open(project);
  const expected = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} He sits as if this were the plan.` : line));
  await again.reads(expected);
  await olive.reads(expected);
});

test('leaving a script changes nothing in it', async ({ room, newcomer }) => {
  const { project, olive } = await room();
  const cat = await newcomer('Cat', project);
  const { page } = cat;
  const ways: [words: string, leave: () => Promise<unknown>][] = [
    ['for the list of projects', () => page.getByRole('link', { name: 'Writers Room home' }).click()],
    ['with the back button', () => page.goBack()],
    ['by signing out', async () => {
      await page.getByRole('button', { name: 'Account menu' }).click();
      await page.getByRole('menuitem', { name: 'Sign out' }).click();
    }],
  ];
  let expected = SCRIPT;
  for (const [words, leave] of ways) {
    await page.goto('/');
    await page.getByRole('link', { name: `Open ${project.title}` }).click();
    await cat.reads(expected);
    await cat.click('Rain. Tomas drags');
    await cat.type(` She leaves ${words}.`);
    expected = expected.map((line) => (line.startsWith('action: Rain.') ? `${line} She leaves ${words}.` : line));
    await expect(cat.status).toHaveText('Saved');
    await leave();
    await expect(cat.paper).toHaveCount(0);
    await page.waitForTimeout(500);
    await olive.reads(expected);
  }
});

test('"Saved" is not shown while the server has not answered', async ({ room }) => {
  let hold = false;
  const waiting: (() => void)[] = [];
  const { ben } = await room({
    prepare: async ({ page }, person) => {
      if (person !== BEN) return;
      await page.routeWebSocket(/\/collab/, (connection) => {
        const server = connection.connectToServer();
        server.onMessage((message) => {
          if (hold) waiting.push(() => connection.send(message));
          else connection.send(message);
        });
      });
    },
  });
  hold = true;
  await ben.click('Rain. Tomas drags');
  await ben.type(' Nobody answers.');
  await expect(ben.status).toHaveText('Saving…');
  await ben.page.waitForTimeout(1500);
  await expect(ben.status).toHaveText('Saving…');
  hold = false;
  for (const send of waiting) send();
  await expect(ben.status).toHaveText('Saved');
});

test('words written offline join the script, wherever their scene has gone', async ({ room }) => {
  const { olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.type(' He wrote this on a train.');
  await ben.page.keyboard.press('Enter');
  await ben.type('And this in a tunnel.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await olive.moveScene('EXT. LAUNDROMAT', 'INT. LAUNDROMAT');
  await olive.click('Unpacked boxes');
  await olive.type(' The kettle clicks.');
  ben.reconnect();
  const written = withLines(SCRIPT, 'action: Rain.', 'action: And this in a tunnel.').map((line) =>
    line.startsWith('action: Rain.') ? `${line} He wrote this on a train.` : line.startsWith('action: Unpacked') ? `${line} The kettle clicks.` : line,
  );
  const expected = [...written.slice(6, 11), ...written.slice(0, 6), ...written.slice(11)];
  await expect(ben.status).toHaveText('Saved', { timeout: 40_000 });
  await ben.reads(expected);
  await olive.reads(expected);
});

test('words written offline are still there after the browser was closed', async ({ room }) => {
  const { project, olive, ben } = await room({ prepare: (page, person) => (person === BEN ? page.cutable() : Promise.resolve()) });
  await ben.click('Rain. Tomas drags');
  await ben.disconnect();
  await ben.type(' He wrote this on a train.');
  await expect(ben.status).toHaveText('Offline, changes saved locally');
  await ben.page.goto('about:blank');
  ben.reconnect();
  await ben.open(project);
  const expected = SCRIPT.map((line) => (line.startsWith('action: Rain.') ? `${line} He wrote this on a train.` : line));
  await ben.reads(expected);
  await olive.reads(expected);
});

test('a script that a backup does not have becomes a project again, out of the browser of somebody who had it open', async ({ room }) => {
  const { project, olive, ben } = await room();
  const { page } = ben;
  const { project: archived } = await room();
  await ben.open(archived);
  await ben.reads(SCRIPT);
  await archive(olive.page.request, archived.id);
  // This is what a server says after a backup was put back from before the project. All scripts are other editions then.
  await page.route(`**/api/projects/${project.id}`, (route) => route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'Project not found.' } } }));
  await page.route('**/api/projects/*/editions/*', (route) => route.fulfill({ json: { current: false } }));
  await page.route(/\/api\/projects(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const { projects } = (await (await route.fetch()).json()) as { projects: { id: string }[] };
    await route.fulfill({ json: { projects: projects.filter(({ id }) => id !== project.id) } });
  });
  await page.goto('/');
  // Both have the same name, but the other one is only archived.
  const missing = page.getByText(`${project.title} is missing here`);
  await expect(missing).toHaveCount(1);
  await missing.getByRole('link', { name: 'Look at it' }).click();
  await expect(page.getByLabel('The script in this browser')).toHaveValue(/^INT\. LAUNDROMAT - NIGHT\nTwelve machines/);
  await page.getByRole('button', { name: 'Make a new project with it' }).click();
  await expect(ben.status).toHaveText('Saved');
  await ben.reads(SCRIPT);
  await page.goto('/');
  await expect(page.getByRole('link', { name: `Open ${project.title}` })).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(missing).toHaveCount(0);
});
