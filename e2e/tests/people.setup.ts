import { test as setup } from '@playwright/test';
import { BEN, OLIVE, PASSWORD, archive, changePerson, connect, invite, join, keep, newAddress, newProject, post } from './people';

setup('the owner signs in and a colleague gets an account', async ({ playwright }) => {
  const olive = await connect(playwright);
  const { user } = await post<{ user: { id: string; email: string } }>(olive, '/auth/sign-in', {
    email: process.env.E2E_OWNER_EMAIL ?? 'owner@example.com',
    password: process.env.E2E_OWNER_PASSWORD ?? 'change-me-please',
  });
  await keep(olive, OLIVE);
  // An invitation is the only way to get an account.
  const project = await newProject(olive, 'An account for Ben');
  const ben = await connect(playwright);
  const { user: him } = await join(ben, await invite(olive, project.id, newAddress('Ben'), 'writer'), { name: 'Ben', password: PASSWORD });
  // So that nobody is asked for it above a script.
  for (const { id, email } of [user, him]) await changePerson(olive, id, { confirm: email });
  await keep(ben, BEN);
  await archive(olive, project.id);
});
