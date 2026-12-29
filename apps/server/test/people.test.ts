import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PeopleList, Person } from '@writers-room/shared';
import { addMember, afterQuery, confirmAddress, createProject, createTestApp, makeUser, signIn, tokenFromMail, until, type TestContext, type TestUser } from './helpers';
import { openPage } from './page';

let ctx: TestContext;
let boss: TestUser;
let ada: TestUser;
let n = 0;

beforeAll(async () => {
  ctx = await createTestApp();
  boss = await makeUser(ctx, 'boss@example.com', 'Boss', 'admin');
});
beforeEach(async () => {
  ctx.mailer.clear();
  await ctx.db.query('delete from sent_mail');
  ada = await makeUser(ctx, `ada${++n}@example.com`, `Ada ${n}`);
});
afterAll(() => ctx.close());

const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, who: TestUser | null = boss, payload?: object) =>
  ctx.app.inject({ method, url: `/api${url}`, headers: who ? { cookie: who.cookie } : {}, ...(payload && { payload }) });
const list = async (): Promise<PeopleList> => (await call('GET', '/people')).json();
const person = async (id: string): Promise<Person> => (await list()).people.find((p) => p.id === id)!;
const close = (who: TestUser, by = boss) => call('POST', `/people/${who.id}/close`, by);
const open = (who: TestUser) => call('POST', `/people/${who.id}/open`);
const place = (who: TestUser, standing: string, by = boss) => call('PATCH', `/people/${who.id}`, by, { standing });
const me = async (who: TestUser) => (await call('GET', '/auth/me', who)).statusCode;
const news = async (who: TestUser) => (await call('GET', '/notifications', who)).json().notifications;

describe('the list of people', () => {
  it('is for administrators only, with everything that can be done on it', async () => {
    const urls = [['GET', '/people'], ['PATCH', `/people/${ada.id}`], ['POST', `/people/${ada.id}/close`], ['POST', `/people/${ada.id}/open`], ['POST', `/people/${ada.id}/password-link`], ['POST', '/people/checked'], ['POST', `/people/projects/${ada.id}/own`]] as const;
    for (const [method, url] of urls) {
      expect((await call(method, url, null)).statusCode, url).toBe(401);
      expect((await call(method, url, ada, method === 'GET' ? undefined : { standing: 'admin' })).statusCode, url).toBe(403);
    }
    // The rest of the app is open to them as before.
    expect((await call('GET', '/projects', ada)).statusCode).toBe(200);
  });

  it('has everybody, and says what depends on them', async () => {
    const [first, second] = [await createProject(ctx, ada.cookie, 'One'), await createProject(ctx, ada.cookie, 'Two')];
    await addMember(ctx, first.id, boss.id, 'owner');
    expect(await person(ada.id)).toMatchObject({ name: ada.name, email: ada.email, emailConfirmed: false, standing: 'team', closedAt: null, projects: 2, onlyOwnerOf: 1 });
    await close(ada);
    expect(await person(ada.id)).toMatchObject({ closedAt: expect.any(String), onlyOwnerOf: 0 });
    expect((await list()).withoutOwner).toEqual([{ id: second.id, title: 'Two', members: 1 }]);
    expect((await list()).people.at(-1)!.id).toBe(ada.id);
    await open(ada);
    expect((await list()).withoutOwner).toEqual([]);
  });

  it('asks to be looked at after an update, until somebody has', async () => {
    expect((await list()).toCheck).toBe(false);
    await ctx.db.query(`insert into to_check (what) values ('people')`);
    expect((await list()).toCheck).toBe(true);
    expect((await call('POST', '/people/checked')).json().toCheck).toBe(false);
  });
});

describe('closing an account', () => {
  it('ends everything at once: windows, sessions, links and invitations, but nothing that they wrote', async () => {
    const project = await createProject(ctx, boss.cookie, 'Night Shift');
    await addMember(ctx, project.id, ada.id, 'owner');
    await confirmAddress(ctx, ada.email);
    const { link } = (await call('POST', `/projects/${project.id}/invites`, ada, { email: `friend${n}@example.com`, role: 'writer' })).json();
    const { link: password } = (await call('POST', `/people/${ada.id}/password-link`)).json();
    const page = await openPage(ctx, ada.cookie, project);
    page.add('Her last words.');
    page.mark(1);
    await until('they are stored', () => page.savedUpTo === 1);
    expect((await close(ada)).statusCode).toBe(200);
    await until('the window hears it', () => page.heard('ended').length);
    expect(page.heard('ended')).toEqual([{ type: 'ended', reason: 'account-closed' }]);
    page.close();
    expect(await me(ada)).toBe(401);
    expect((await call('GET', `/auth/invites/${link.split('/').at(-1)}`, null)).statusCode).toBe(404);
    expect((await call('GET', `/auth/reset-password/${password.split('/').at(-1)}`, null)).statusCode).toBe(404);
    expect((await ctx.live.read(project.id)).lines.map(({ runs }) => runs[0]?.text)).toContain('Her last words.');
    expect((await call('GET', `/projects/${project.id}`)).json().project.members).toMatchObject([{ name: 'Boss' }, { name: ada.name, closed: true }]);

    // They are told, but only with the right password.
    const enter = (password: string) => call('POST', '/auth/sign-in', null, { email: ada.email, password } as never);
    expect((await enter('wrong one')).json().error.code).toBe('invalid_credentials');
    expect((await enter('password123')).json().error.code).toBe('account_closed');
    // A page that is still open somewhere, or opens again, gets the same answer.
    const late = await openPage(ctx, ada.cookie, project, { hello: { v: 2, edition: project.edition, user: ada.id } });
    expect(late.refused).toBe('account-closed');
    late.close();

    expect((await open(ada)).statusCode).toBe(200);
    ada = { ...ada, cookie: await signIn(ctx, ada.email) };
    expect((await call('GET', `/projects/${project.id}`, ada)).json().project.myRole).toBe('owner');
  });

  it('does not let them come back with an invitation, a forgotten password or a link', async () => {
    const project = await createProject(ctx, boss.cookie, 'Night Shift');
    await confirmAddress(ctx, ada.email);
    await close(ada);
    expect((await call('POST', `/projects/${project.id}/invites`, boss, { email: ada.email, role: 'writer' })).json().error.code).toBe('account_closed');
    ctx.mailer.clear();
    await call('POST', '/auth/forgot-password', null, { email: ada.email });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(ctx.mailer.messages.filter(({ text }) => text.includes('/reset-password/'))).toEqual([]);
    expect((await call('POST', `/people/${ada.id}/password-link`)).json().error.code).toBe('account_closed');
    const { link } = (await call('POST', `/projects/${project.id}/invites`, boss, { email: `new${n}@example.com`, role: 'writer' })).json();
    await ctx.db.query('update invites set email = $1 where email = $2', [ada.email, `new${n}@example.com`]);
    const res = await call('POST', `/auth/invites/${link.split('/').at(-1)}/accept`, null, { password: 'password123' });
    expect([res.statusCode, res.json().error.code]).toEqual([403, 'account_closed']);
  });

  it('nobody stays in who was just signing in', async () => {
    afterQuery(ctx, /from users where email = \$1/, () => close(ada));
    const res = await call('POST', '/auth/sign-in', null, { email: ada.email, password: 'password123' });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect((await ctx.db.query('select from sessions where user_id = $1', [ada.id])).rowCount).toBe(0);
  });

  it('is not possible for one’s own, and two administrators cannot close each other', async () => {
    expect((await close(boss)).statusCode).toBe(400);
    for (let i = 0; i < 5; i++) {
      const [one, two] = [await makeUser(ctx, `one${n}${i}@example.com`, 'One', 'admin'), await makeUser(ctx, `two${n}${i}@example.com`, 'Two', 'admin')];
      const codes = (await Promise.all([close(one, two), close(two, one)])).map((res) => res.statusCode);
      expect(codes.filter((code) => code === 200)).toHaveLength(1);
      await ctx.db.query('update users set closed_at = now() where id = any($1)', [[one.id, two.id]]);
    }
  });
});

describe('who is what', () => {
  it('a guest is no Owner and their invitations end; somebody has to look after what is left', async () => {
    const project = await createProject(ctx, ada.cookie, 'Hers');
    const { link } = (await call('POST', `/projects/${project.id}/invites`, ada, { email: `friend${n}@example.com`, role: 'writer' })).json();
    const page = await openPage(ctx, ada.cookie, project);
    expect((await place(ada, 'guest')).statusCode).toBe(200);
    await until('the window hears it', () => page.heard('role').at(-1)?.role === 'writer');
    page.close();
    expect((await call('GET', `/auth/invites/${link.split('/').at(-1)}`, null)).statusCode).toBe(404);
    expect((await news(ada))[0]).toMatchObject({ type: 'standing', payload: { standing: 'guest' } });
    expect((await list()).withoutOwner).toMatchObject([{ id: project.id }]);
    // An administrator takes it over, and everybody in it hears that. Not one that has an Owner.
    expect((await call('POST', `/people/projects/${project.id}/own`)).json().withoutOwner).toEqual([]);
    expect((await call('GET', `/projects/${project.id}`)).json().project.myRole).toBe('owner');
    expect((await news(ada))[0]).toMatchObject({ type: 'owner', payload: { projectTitle: 'Hers', actor: { name: 'Boss' } } });
    expect((await call('POST', `/people/projects/${project.id}/own`)).json().error.code).toBe('has_owner');
    expect((await call('POST', `/people/projects/${ada.id}/own`)).statusCode).toBe(404);
  });

  it('there is always an administrator', async () => {
    const res = await place(boss, 'team');
    expect([res.statusCode, res.json().error.message]).toEqual([400, 'There has to be an administrator. Make somebody else one first.']);
    await place(ada, 'admin');
    const codes = (await Promise.all([place(ada, 'team', boss), place(boss, 'team', ada)])).map((r) => r.statusCode);
    expect(codes.filter((code) => code === 200)).toHaveLength(1);
    await ctx.db.query(`update users set standing = case when id = $1 then 'admin' else 'team' end::standing where id in ($1, $2)`, [boss.id, ada.id]);
  });

  it('nobody who has only just stopped being an administrator changes anything any more', async () => {
    await place(ada, 'admin');
    afterQuery(ctx, /from sessions/, () => place(ada, 'team'));
    expect((await close(boss, ada)).statusCode).toBe(403);
    expect(await me(boss)).toBe(200);
  });

  it('is nothing else, and for nobody who is not there', async () => {
    expect((await place(ada, 'king')).statusCode).toBe(400);
    for (const id of ['nonsense', '00000000-0000-4000-8000-000000000000']) expect((await call('PATCH', `/people/${id}`, boss, { standing: 'team' })).statusCode).toBe(404);
    await close(ada);
    expect((await place(ada, 'admin')).json().error.code).toBe('account_closed');
  });
});

describe('an address', () => {
  it('that was mistyped can be corrected, until it is confirmed', async () => {
    const change = (email: string) => call('PATCH', `/people/${ada.id}`, boss, { email });
    expect((await change(boss.email)).json().error.code).toBe('taken');
    expect((await change(`right${n}@example.com`)).statusCode).toBe(200);
    expect((await news(ada))[0]).toMatchObject({ type: 'address', payload: { email: `right${n}@example.com` } });
    await call('PATCH', `/people/${ada.id}`, boss, { emailConfirmed: true });
    expect(await person(ada.id)).toMatchObject({ email: `right${n}@example.com`, emailConfirmed: true });
    expect((await change(`other${n}@example.com`)).json().error.code).toBe('confirmed');
  });
});

describe('a link for a new password', () => {
  const make = async (who = ada, by = boss) => (await call('POST', `/people/${who.id}/password-link`, by)).json().link.split('/').at(-1) as string;
  const use = (token: string) => call('POST', '/auth/reset-password', null, { token, password: 'blue teapot' });

  it('is for whoever cannot get an email; they hear that there was one', async () => {
    const token = await make();
    expect((await news(ada))[0]).toMatchObject({ type: 'password_link', payload: { actor: { name: 'Boss' } } });
    const res = await use(token);
    // It came from an administrator, not by email: that shows nothing about the address.
    expect(res.json().user).toMatchObject({ email: ada.email, emailConfirmed: false });
    expect(await me(ada)).toBe(401);
  });

  it('ends with the administrator who made it', async () => {
    const other = await makeUser(ctx, `other${n}@example.com`, 'Other', 'admin');
    const [first, second] = [await make(ada, other), await make(boss, other)];
    await place(other, 'team');
    for (const token of [first, second]) {
      expect((await call('GET', `/auth/reset-password/${token}`, null)).statusCode).toBe(404);
      expect((await use(token)).statusCode).toBe(404);
    }
  });
});

describe('at the same moment', () => {
  it('a project keeps an Owner while one leaves and the other is closed, or it is on the list', async () => {
    for (let i = 0; i < 6; i++) {
      const [one, two] = [await makeUser(ctx, `x${n}${i}@example.com`, 'One'), await makeUser(ctx, `y${n}${i}@example.com`, 'Two')];
      const project = await createProject(ctx, one.cookie, 'Ours');
      await addMember(ctx, project.id, two.id, 'owner');
      const answers = await Promise.all([close(one), call('DELETE', `/projects/${project.id}/members/${two.id}`, two), call('POST', `/projects/${project.id}/invites`, one, { email: `z${n}${i}@example.com`, role: 'writer' })]);
      expect(answers.map((res) => res.statusCode).filter((code) => code >= 500)).toEqual([]);
      const left = answers[1]!.statusCode === 204;
      expect((await list()).withoutOwner.some(({ id }) => id === project.id)).toBe(left);
      if (left) await call('POST', `/people/projects/${project.id}/own`);
      expect((await ctx.db.query('select from invite_links where created_by = $1', [one.id])).rowCount).toBe(0);
    }
  });

  it('an invitation that is being sent does not outlive the account of whoever sends it', async () => {
    const project = await createProject(ctx, boss.cookie, 'Ours');
    await addMember(ctx, project.id, ada.id, 'owner');
    afterQuery(ctx, /as my_role/, () => close(ada));
    const res = await call('POST', `/projects/${project.id}/invites`, ada, { email: `late${n}@example.com`, role: 'writer' });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect((await call('GET', `/projects/${project.id}/invites`)).json().invites).toEqual([]);
  });
});

it('the email that an invitation sends is the one that shows whose address it is', async () => {
  const project = await createProject(ctx, boss.cookie, 'Ours');
  await call('POST', `/projects/${project.id}/invites`, boss, { email: ada.email, role: 'reader' });
  await call('POST', `/auth/invites/${tokenFromMail(ctx, 'invite')}/accept`, ada, { as: ada.id });
  expect((await person(ada.id)).emailConfirmed).toBe(true);
});
