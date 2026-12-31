// The pages around accounts and sharing when something has changed since they were opened, and with the keyboard alone.
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { linkFor } from './mail';
import { OLIVE, PASSWORD, archive, changePerson, connect, invite, join, keep, newAddress, newProject, post, type Project } from './people';
import { expect, test as base } from './script';

interface Somebody {
  id: string;
  email: string;
  api: APIRequestContext;
  page: Page;
}

const test = base.extend<{
  owner: APIRequestContext;
  project: Project;
  /** Somebody new with an account of their own. They are a writer in the project, but have nothing open yet. */
  somebody: (name: string) => Promise<Somebody>;
}>({
  owner: async ({ playwright }, use) => {
    const owner = await connect(playwright, OLIVE);
    await use(owner);
    await owner.dispose();
  },
  project: async ({ owner }, use, { title }) => {
    const project = await newProject(owner, title.slice(0, 30));
    await use(project);
    await archive(owner, project.id);
  },
  somebody: async ({ playwright, arrive, owner, project }, use) => {
    const all: APIRequestContext[] = [];
    await use(async (name) => {
      const api = await connect(playwright);
      all.push(api);
      const email = newAddress(name);
      const { user } = await join(api, await invite(owner, project.id, email, 'writer'), { name, password: PASSWORD });
      await keep(api, name);
      const { page } = await arrive(name);
      return { id: user.id, email, api, page };
    });
    await Promise.all(all.map((api) => api.dispose()));
  },
});

const removeFrom = async (owner: APIRequestContext, project: Project, person: Somebody) => expect(await owner.delete(`/api/projects/${project.id}/members/${person.id}`)).toBeOK();
/** Somebody comes back to the window after a while. */
const comeBack = async (page: Page, sees: Locator) =>
  expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(sees).toBeVisible({ timeout: 500 });
  }).toPass();
const choose = async (page: Page, project: Project, action: string) => {
  await page.getByRole('button', { name: `Actions for ${project.title}` }).click();
  await page.getByRole('menuitem', { name: action }).click();
};
const bell = async (page: Page) => {
  await page.getByRole('button', { name: /^Notifications/ }).click();
  return page.getByRole('dialog', { name: 'Notifications' });
};

test('whoever withdraws an invitation too late is told who has joined with it', async ({ arrive, project, playwright }) => {
  const { page } = await arrive(OLIVE);
  await page.goto('/');
  await choose(page, project, 'Share…');
  const box = page.getByRole('dialog', { name: `Share ${project.title}` });
  const [eve, fay] = [newAddress('Eve'), newAddress('Fay')];
  for (const email of [eve, fay]) {
    await box.getByLabel('Email address').fill(email);
    await box.getByRole('button', { name: /^(Send invitation|Make an invitation link)$/ }).click();
    await expect(box.getByRole('button', { name: `Withdraw the invitation to ${email}` })).toBeVisible();
  }
  // Nobody has tried to copy it yet, so nothing has failed.
  await expect(box.getByRole('textbox', { name: `Invitation link for ${fay}` })).toBeVisible();
  await expect(box).not.toContainText('did not copy');
  // Nothing tells this window, because no script is open.
  await box.getByRole('button', { name: `Copy invitation link for ${eve}` }).click();
  const link = await box.getByRole('textbox', { name: `Invitation link for ${eve}` }).inputValue();
  const person = await connect(playwright);
  await join(person, link, { name: 'Eve Stranger', password: PASSWORD });
  await person.dispose();
  await box.getByRole('button', { name: `Withdraw the invitation to ${eve}` }).click();
  await box.getByRole('button', { name: 'Withdraw it' }).click();
  await expect(box.getByRole('alert')).toHaveText('Eve Stranger is in this project already. To take that back, remove them from the project.');
  await expect(box.getByRole('alert')).toBeInViewport();
  await expect(box.getByRole('button', { name: 'Remove Eve Stranger' })).toBeVisible();
  await expect(box.getByRole('button', { name: `Withdraw the invitation to ${eve}` })).toHaveCount(0);

  // Whoever does this with the keyboard goes on where the row was.
  await box.getByRole('button', { name: `Withdraw the invitation to ${fay}` }).press('Enter');
  await box.getByRole('button', { name: 'Withdraw it' }).press('Enter');
  await expect(box).toContainText('No open invitations.');
  await expect(box.getByRole('heading', { name: 'Open invitations' })).toBeFocused();
  await expect(box.getByRole('alert')).toHaveCount(0);
});

test('the keyboard stays in the Share window when another Owner withdraws the invitation that it is on', async ({ arrive, project, owner }) => {
  const { page } = await arrive(OLIVE);
  const eve = newAddress('Eve');
  const { invites } = await post<{ invites: { id: string }[] }>(owner, `/projects/${project.id}/invites`, { email: eve, role: 'reader' });
  await page.goto(`/projects/${project.id}`);
  await page.getByRole('button', { name: 'Share' }).click();
  const box = page.getByRole('dialog');
  await box.getByRole('button', { name: `Withdraw the invitation to ${eve}` }).focus();
  expect(await owner.delete(`/api/projects/${project.id}/invites/${invites[0]!.id}`)).toBeOK();
  await expect(box).toContainText('No open invitations.');
  await expect(box.getByRole('heading', { name: 'Open invitations' })).toBeFocused();
});

test('whoever invites several people can type the next address while the first email is on its way', async ({ arrive, project }) => {
  const { page } = await arrive(OLIVE);
  let goOn!: () => void;
  const slow = new Promise<void>((resolve) => (goOn = resolve));
  await page.route('**/api/projects/*/invites', async (route) => {
    if (route.request().method() === 'POST') await slow;
    await route.continue();
  });
  await page.goto('/');
  await choose(page, project, 'Share…');
  const box = page.getByRole('dialog');
  const field = box.getByLabel('Email address');
  const [eve, fay] = [newAddress('Eve'), newAddress('Fay')];
  await field.fill(eve);
  await field.press('Enter');
  await expect(box.getByRole('button', { name: 'One moment…' })).toBeVisible();
  await field.fill(fay);
  goOn();
  await expect(box.getByRole('textbox', { name: `Invitation link for ${eve}` })).toBeVisible();
  await expect(field).toHaveValue(fay);
  await field.press('Enter');
  await expect(box.getByRole('textbox', { name: `Invitation link for ${fay}` })).toBeVisible();
  await expect(field).toHaveValue('');
});

test('a question in the Share window goes with the right to ask it', async ({ owner, project, somebody }) => {
  const [cleo, dov] = [await somebody('Cleo'), await somebody('Dov')];
  const giveHer = async (role: string) => expect(await owner.patch(`/api/projects/${project.id}/members/${cleo.id}`, { data: { role } })).toBeOK();
  await changePerson(owner, cleo.id, { standing: 'team' });
  await giveHer('owner');
  await cleo.page.goto('/');
  await choose(cleo.page, project, 'Share…');
  const box = cleo.page.getByRole('dialog');
  await box.getByLabel('Role for Dov').selectOption('reader');
  await giveHer('commenter');
  await box.getByRole('button', { name: 'Change to Reader' }).click();
  await expect(box.getByRole('alert')).toHaveText('Your role does not allow that.');
  await expect(box.getByRole('group', { name: 'Question' })).toHaveCount(0);
  await expect(box).toContainText('Only Owners can invite people and change roles');
  expect((await (await dov.api.get(`/api/projects/${project.id}`)).json()).project.myRole).toBe('writer');
});

test('the list of projects says nothing when it cannot be loaded anew, as long as it has one to show', async ({ arrive, project }) => {
  const { page } = await arrive(OLIVE);
  const away = () => page.route('**/api/projects', (route) => route.abort('internetdisconnected'));
  await page.goto('/');
  const card = page.getByRole('article', { name: project.title });
  await expect(card).toBeVisible();
  await away();
  let failed = 0;
  page.on('requestfailed', (request) => void (failed += Number(request.url().endsWith('/api/projects'))));
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => failed, { timeout: 500 }).toBeGreaterThan(0);
  }).toPass();
  await expect(card).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  // But whoever has nothing yet is told.
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText('Writers Room cannot be reached right now.');
  await page.unroute('**/api/projects');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(card).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the link of an invitation goes from the window when somebody else withdraws it', async ({ arrive, owner, project }) => {
  const olive = await arrive(OLIVE);
  await olive.open(project);
  await olive.page.getByRole('button', { name: 'Share' }).click();
  const box = olive.page.getByRole('dialog');
  const email = newAddress('Fay');
  await box.getByLabel('Email address').fill(email);
  await box.getByRole('button', { name: /^(Send invitation|Make an invitation link)$/ }).click();
  const link = box.getByRole('textbox', { name: `Invitation link for ${email}` });
  await expect(link).toBeVisible();
  const { project: now } = (await (await owner.get(`/api/projects/${project.id}`)).json()) as { project: { invites: { id: string }[] } };
  await owner.delete(`/api/projects/${project.id}/invites/${now.invites[0]!.id}`);
  await expect(box).toContainText('No open invitations.');
  await expect(link).toHaveCount(0);
});

test('the list of projects goes with the times: another role, removed, archived, none at all', async ({ owner, project, somebody }) => {
  const cleo = await somebody('Cleo');
  const { page } = cleo;
  const other = await newProject(owner, 'The other script');
  await join(cleo.api, await invite(owner, other.id, cleo.email, 'writer'), { as: cleo.id });
  await page.goto('/');
  const card = page.getByRole('article', { name: project.title });
  await expect(card).toContainText('Writer');
  expect(await owner.patch(`/api/projects/${project.id}/members/${cleo.id}`, { data: { role: 'reader' } })).toBeOK();
  await comeBack(page, card.getByText('Reader'));

  await removeFrom(owner, project, cleo);
  await choose(page, project, 'Leave…');
  await page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByRole('dialog', { name: project.title }).getByRole('alert')).toHaveText('You are not in this project any more.');
  await page.getByRole('button', { name: 'Close' }).press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(card).toHaveCount(0);
  // Whoever does this with the keyboard was on the card that has gone.
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeFocused();

  await archive(owner, other.id);
  await comeBack(page, page.getByText('Your project is archived.'));
  await page.getByRole('button', { name: 'Show it' }).click();
  await expect(page.getByRole('article', { name: other.title })).toContainText('Archived');
  await removeFrom(owner, other, cleo);
  await choose(page, other, 'Share…');
  await expect(page.getByRole('dialog', { name: other.title }).getByRole('alert')).toHaveText('You are not in this project any more.');
  await page.keyboard.press('Escape');
  await expect(page.getByText('No projects yet.')).toBeVisible();
  await expect(page.getByText('New projects are started by the team.')).toBeVisible();
});

test('the page behind a message under the bell shows what the message says', async ({ owner, somebody }) => {
  const cleo = await somebody('Cleo');
  const { page } = cleo;
  await page.goto('/');
  await expect(page.getByText('New projects are started by the team.')).toBeVisible();
  await changePerson(owner, cleo.id, { standing: 'team' });
  await expect(await bell(page)).toContainText('put you on the team');
  await expect(page.getByRole('button', { name: 'New project' })).toBeVisible();
  await page.keyboard.press('Escape');

  await changePerson(owner, cleo.id, { standing: 'admin' });
  await (await bell(page)).getByRole('link', { name: /made you an administrator/ }).click();
  const me = page.getByRole('article', { name: 'Cleo' }).filter({ hasText: cleo.email });
  await expect(me).toContainText('(you)');

  // And the page notices with the first refusal that this is over.
  await changePerson(owner, cleo.id, { standing: 'team' });
  await me.getByRole('button', { name: 'This address is mine' }).click();
  await me.getByRole('button', { name: 'Yes, it is mine' }).click();
  await expect(page.getByText('Only administrators see this page.')).toBeVisible();
  await expect(me).toHaveCount(0);
});

test('two administrators at once: an address and an account that have changed since the page was opened', async ({ arrive, owner, somebody }) => {
  const cleo = await somebody('Cleo');
  const { page } = await arrive(OLIVE);
  await page.goto('/people');
  // Whatever stands behind the @.
  const [name] = cleo.email.split('@');
  const card = page.getByRole('region', { name: 'Accounts', exact: true }).getByRole('article').filter({ hasText: `${name}@` });
  const theirs = card.getByRole('button', { name: 'This address is theirs' });
  // With the keyboard: Escape takes it back, and whoever does that is where they were.
  await theirs.press('Enter');
  await card.getByRole('button', { name: 'Yes, it is theirs' }).focus();
  await page.keyboard.press('Escape');
  await expect(card.getByRole('button', { name: 'Yes, it is theirs' })).toHaveCount(0);
  await expect(theirs).toBeFocused();

  await theirs.press('Enter');
  const right = `${name}@example.org`;
  await changePerson(owner, cleo.id, { email: right });
  await card.getByRole('button', { name: 'Yes, it is theirs' }).press('Enter');
  await expect(card.getByRole('alert')).toHaveText(`The address has been changed to ${right} in the meantime. Look at it again.`);
  await expect(card).toContainText(`reads the emails that go to ${right}?`);
  await expect(card).toContainText('Not confirmed');
  await card.getByRole('button', { name: 'Yes, it is theirs' }).press('Enter');
  await expect(card).toContainText('The address is confirmed.');
  // Both buttons for it are gone.
  await expect(card).toBeFocused();

  await post(owner, `/people/${cleo.id}/close`, {});
  await card.getByRole('button', { name: 'Link for a new password' }).click();
  await card.getByRole('button', { name: 'Make the link' }).click();
  await expect(page.getByRole('alert')).toHaveText('The account of Cleo is closed. Open it first.');
  await expect(page.getByRole('alert')).toBeInViewport();
  const closed = page.getByRole('region', { name: 'Closed accounts' }).getByRole('article').filter({ hasText: right });
  await closed.getByRole('button', { name: 'Open again' }).press('Enter');
  await expect(card).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const top = page.locator(':focus').getByRole('status');
  await expect(top).toHaveText('The account of Cleo is open again.');
  await expect(top).toBeInViewport();
  await card.getByRole('button', { name: 'Close account' }).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Close account' }).press('Enter');
  await expect(top).toHaveText('The account of Cleo is closed. It stands at the end of this page now.');
  await expect(closed).toBeVisible();
});

test('whoever takes over a project without an Owner is told so, and gets there', async ({ arrive, owner, somebody }) => {
  const cleo = await somebody('Cleo');
  await changePerson(owner, cleo.id, { standing: 'team' });
  const hers = await newProject(cleo.api, `Cleo alone ${cleo.id.slice(0, 8)}`);
  await post(owner, `/people/${cleo.id}/close`, {});
  const { page, status } = await arrive(OLIVE);
  await page.goto('/people');
  await page.getByRole('region', { name: 'Projects without an Owner' }).locator('.member-row', { hasText: hers.title }).getByRole('button', { name: 'Become Owner' }).click();
  const said = page.getByRole('status').filter({ hasText: `You are now the Owner of ${hers.title}.` });
  await expect(said).toBeInViewport();
  await said.getByRole('link', { name: 'Open it' }).click();
  await expect(status).toHaveText('Saved');
  await expect(page).toHaveURL(`/projects/${hers.id}`);
  await archive(owner, hers.id);
});

test('links of invitations that are over say what is true, and lead on', async ({ arrive, owner, project, somebody }) => {
  const yas = await somebody('Yas');
  const { page } = yas;
  await changePerson(owner, yas.id, { confirm: yas.email });
  const second = await newProject(owner, 'Two invitations');
  const [first, other] = [await invite(owner, second.id, yas.email, 'writer'), await invite(owner, second.id, newAddress('Yas'), 'writer')];
  await join(yas.api, other, { as: yas.id });
  // The one that she has not used is over with it, but she is in.
  await page.goto(first);
  await expect(page.getByRole('heading', { name: 'You are in this project already' })).toBeVisible();
  await expect(page.getByRole('link', { name: `Open ${second.title}` })).toBeVisible();

  const stranger = (await arrive()).page;
  await stranger.goto(other);
  await expect(stranger.getByRole('heading', { name: `Sign in to open ${second.title}` })).toBeVisible();
  await expect(stranger.getByText(/^If it was not you, ask .+ for an invitation of your own\.$/)).toBeVisible();
  await stranger.goto('/invite/nothing');
  await expect(stranger.getByRole('main')).toContainText('It can also be that the invitation has ended, because whoever sent it can no longer invite people.');
  await stranger.goto('/forgot-password');
  await stranger.getByLabel('Email').fill(newAddress('Nobody'));
  await stranger.getByRole('button', { name: 'Go on' }).click();
  await expect(stranger.getByRole('status')).toContainText('ask an administrator of Writers Room: they can make you a link for a new password.');

  // Removed and invited again: the old link shows the new invitation.
  await removeFrom(owner, second, yas);
  await invite(owner, second.id, yas.email, 'reader');
  await page.goto(other);
  await expect(page.getByRole('heading', { name: 'This invitation has ended' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('whoever joined with it is not in the project any more');
  const waiting = page.getByRole('main').getByRole('region', { name: 'Invitations' });
  await expect(waiting).toContainText(`invited you to ${second.title} as a Reader.`);
  await waiting.getByRole('button', { name: 'Join' }).click();
  await expect(page).toHaveURL(`/projects/${second.id}`);
  await expect(page.locator('.save-status')).toHaveText('Read only');
  await archive(owner, second.id);
});

test('a new address: what the links say when something has come in between', async ({ arrive, owner, project, somebody, playwright }) => {
  const leo = await somebody('Leo');
  const { page } = leo;
  await page.goto('/account');
  const address = page.getByRole('region', { name: 'Email address' });
  const change = async (to: string) => {
    await address.getByRole('button', { name: 'Change address' }).click();
    await address.getByLabel('New address').fill(to);
    await address.getByLabel('Your password').fill(PASSWORD);
    await address.getByRole('button', { name: 'Send the link' }).click();
    await expect(address).toContainText(`An email is on its way to ${to}.`);
    await expect(address).toContainText(`You want to change it to ${to}.`);
    return linkFor(to, 'confirm-email');
  };
  const old = await change(newAddress('Leonew'));
  // A new password ends that, and the page does not go on speaking of an email.
  await address.getByRole('button', { name: 'Change address' }).click();
  await address.getByLabel('New address').fill('half@typed');
  const password = page.getByRole('region', { name: 'Password' });
  await password.getByLabel('Present password').fill(PASSWORD);
  await password.getByLabel('New password').fill(PASSWORD);
  await password.getByRole('button', { name: 'Change password' }).click();
  await expect(password).toContainText('You have a new password.');
  await expect(address).not.toContainText('An email is on its way');
  await expect(address).not.toContainText('You want to change it');
  await expect(address.getByLabel('New address')).toHaveValue('half@typed');
  await address.getByRole('button', { name: 'Cancel' }).click();

  // Somebody makes an account with the address that he wanted before he opens the link.
  const wanted = newAddress('Leonew');
  const link = await change(wanted);
  const second = await connect(playwright);
  await join(second, await invite(owner, project.id, wanted, 'writer'), { name: 'Leo the second', password: PASSWORD });
  await second.dispose();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Your address stays as it is' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText(`There is an account with the address ${wanted} already.`);
  await expect(page.getByRole('main')).toContainText(`You sign in with ${leo.email}, as before.`);
  await expect(page.getByRole('button', { name: 'Sign out and use the other account' })).toHaveCount(0);
  await page.goto(old);
  await expect(page.getByRole('main')).toContainText('or something about your address or your password has changed since');

  const elsewhere = (await arrive()).page;
  await elsewhere.goto(link);
  await expect(elsewhere.getByRole('main')).toContainText('If you are changing your address, sign in with the one that you have had until now.');
});

test('a window keeps the keyboard until it is closed, and long words stay inside it', async ({ arrive, owner, somebody }) => {
  const long = await newProject(owner, `Donaudampfschifffahrtselektrizitaetenhauptbetriebswerkbauunterbeamten${Date.now().toString(36)}`);
  const { page } = await arrive(OLIVE);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/');
  await choose(page, long, 'Share…');
  const box = page.getByRole('dialog', { name: `Share ${long.title}` });
  await expect(box.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
  await box.getByRole('button', { name: 'Leave this project' }).click();
  await expect(box).toContainText(`Leave ${long.title}?`);
  expect(await box.evaluate((dom) => dom.scrollWidth - dom.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(box.getByRole('button', { name: 'Leave this project' })).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(box.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(box.getByRole('button', { name: 'Leave this project' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Actions for ${long.title}` })).toBeFocused();

  const lena = await somebody('Lena');
  await changePerson(owner, lena.id, { confirm: lena.email });
  await invite(owner, long.id, lena.email, 'reader');
  await lena.page.setViewportSize({ width: 390, height: 780 });
  await lena.page.goto('/');
  const waiting = lena.page.getByRole('region', { name: 'Invitations' });
  await expect(waiting).toContainText(`invited you to ${long.title} as a Reader.`);
  expect(await lena.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await waiting.getByRole('button', { name: 'No thanks' }).click();
  await lena.page.keyboard.press('Escape');
  await expect(waiting.getByRole('button', { name: 'No thanks' })).toBeFocused();
  await archive(owner, long.id);
});
