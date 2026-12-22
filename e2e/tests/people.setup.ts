import { test as setup } from '@playwright/test';
import { BEN, OLIVE, PASSWORD, archive, connect, invite, join, keep, newProject, post } from './people';

setup('the owner signs in and a colleague gets an account', async ({ playwright }) => {
  const olive = await connect(playwright);
  await post(olive, '/auth/sign-in', {
    email: process.env.E2E_OWNER_EMAIL ?? 'owner@example.com',
    password: process.env.E2E_OWNER_PASSWORD ?? 'change-me-please',
  });
  await keep(olive, OLIVE);
  // An invitation is the only way to get an account.
  const project = await newProject(olive, 'An account for Ben');
  const ben = await connect(playwright);
  await join(ben, await invite(olive, project.id, `ben-${Date.now()}@example.com`, 'writer'), { name: 'Ben', password: PASSWORD });
  await keep(ben, BEN);
  await archive(olive, project.id);
});
