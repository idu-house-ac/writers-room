import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../src/auth/password';
import { createSession } from '../src/auth/session';
import { withTransaction } from '../src/db';
import { addMember, afterQuery, confirmAddress, cookieFrom, createProject, createTestApp, forgotPassword, makeUser, signIn, tokenFromMail, until, wait, whileChanging, type TestContext, type TestUser } from './helpers';
import { openPage } from './page';

let ctx: TestContext;
let ada: TestUser;
let n = 0;

beforeAll(async () => {
  ctx = await createTestApp();
});
beforeEach(async () => {
  vi.useRealTimers();
  Object.assign(ctx.mailer, { on: true, trouble: null });
  ctx.mailer.clear();
  await ctx.db.query('delete from sent_mail');
  ada = await makeUser(ctx, `ada${++n}@example.com`, 'Ada');
});
afterAll(() => ctx.close());

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, cookie = ada.cookie, payload?: object) =>
  ctx.app.inject({ method, url: `/api${url}`, headers: cookie ? { cookie } : {}, ...(payload && { payload }) });
const me = async (cookie = ada.cookie) => (await call('GET', '/auth/me', cookie)).json().user;
const account = async (cookie = ada.cookie) => (await call('GET', '/account', cookie)).json().account;

describe('somebody’s own account', () => {
  it('is nobody else’s', async () => {
    for (const [method, url] of [['GET', '/account'], ['PATCH', '/account'], ['POST', '/account/password'], ['POST', '/account/email'], ['POST', '/account/confirm-email'], ['POST', '/account/sign-out-others'], ['GET', '/invitations']] as const) {
      expect((await call(method, url, '', method === 'GET' ? undefined : {})).statusCode, url).toBe(401);
    }
  });

  it('has a name that everybody sees, and that cannot be a web address', async () => {
    expect((await call('PATCH', '/account', ada.cookie, { name: '  Ada Lovelace ' })).json().user.name).toBe('Ada Lovelace');
    expect((await me()).name).toBe('Ada Lovelace');
    for (const name of ['', '   ', 'x'.repeat(101), 'see https://example.com', 'win.example.com/now', 'www.example.com', 'Ada\nLovelace']) expect((await call('PATCH', '/account', ada.cookie, { name })).statusCode, name).toBe(400);
    // Names with a dot in them are not web addresses.
    for (const name of ['J.R.R. Tolkien', 'Dr. Ada', 'Ada Jr.']) expect((await call('PATCH', '/account', ada.cookie, { name })).statusCode, name).toBe(200);
  });

  it('has a password that takes the present one to change, and then only this browser stays signed in', async () => {
    const other = await signIn(ctx, ada.email);
    const change = (current: unknown, password: unknown) => call('POST', '/account/password', ada.cookie, { current, password });
    expect((await change('wrong one', 'blue teapot')).json().error.code).toBe('wrong_password');
    expect((await change('password123', 'password')).statusCode).toBe(400);
    expect((await change('password123', undefined)).json().error.message).toBe('Choose a password.');
    expect((await change(undefined, 'blue teapot')).json().error.message).toBe('Enter your password.');
    expect((await account()).otherSessions).toBe(1);
    expect((await change('password123', 'blue teapot')).statusCode).toBe(200);
    expect([(await me())?.name, await me(other)]).toEqual(['Ada', undefined]);
    await expect(signIn(ctx, ada.email)).rejects.toThrow('sign-in failed');
    await signIn(ctx, ada.email, 'blue teapot');
  });

  it('ends links for a new password from before when it gets one', async () => {
    await confirmAddress(ctx, ada.email);
    const token = await forgotPassword(ctx, ada.email);
    await call('POST', '/account/password', ada.cookie, { current: 'password123', password: 'blue teapot' });
    expect((await call('GET', `/auth/reset-password/${token}`, '')).statusCode).toBe(404);
  });

  it.each([
    ['a new password', '/account/password', { current: 'password123', password: 'blue teapot' }],
    ['signing out everywhere else', '/account/sign-out-others', {}],
  ])('%s closes the windows in other browsers at once', async (_what, url, payload) => {
    const project = await createProject(ctx, ada.cookie, 'Hers');
    const there = await openPage(ctx, await signIn(ctx, ada.email), project);
    await call('POST', url, ada.cookie, payload);
    await until('the window hears it', () => there.heard('ended').length).finally(() => there.close());
    expect(there.heard('ended')).toEqual([{ type: 'ended', reason: 'signed-out' }]);
  });

  it('has its new name at once on the pages of others, also when its own are closed', async () => {
    const project = await createProject(ctx, ada.cookie, 'Hers');
    const dan = await makeUser(ctx, `dan${n}@example.com`, 'Dan', 'guest');
    await addMember(ctx, project.id, dan.id, 'writer');
    const page = await openPage(ctx, ada.cookie, project);
    const isTold = async (name: string) => {
      const before = page.heard('project').length;
      await call('PATCH', '/account', dan.cookie, { name });
      await until('the page hears it', () => page.heard('project').length > before);
    };
    await isTold('Daniel');
    // And at the caret, when they write themselves.
    const his = await openPage(ctx, dan.cookie, project);
    await isTold('Danny');
    his.provider.awareness!.setLocalState({ cursor: null });
    await until('the caret has the name', () => [...page.provider.awareness!.getStates().values()].some(({ user }) => user?.name === 'Danny')).finally(() => {
      his.close();
      page.close();
    });
  });

  it('can be signed out of everywhere else', async () => {
    const other = await signIn(ctx, ada.email);
    expect((await call('POST', '/account/sign-out-others')).statusCode).toBe(200);
    expect([(await me())?.name, await me(other)]).toEqual(['Ada', undefined]);
    expect(await account()).toEqual({ otherSessions: 0, newEmail: null, sendsEmail: true });
  });

  it('nobody stays in who was just signing in with the old password when it changed', async () => {
    afterQuery(ctx, /from users where email = \$1/, () => call('POST', '/account/password', ada.cookie, { current: 'password123', password: 'blue teapot' }));
    const res = await call('POST', '/auth/sign-in', '', { email: ada.email, password: 'password123' });
    expect(res.statusCode).toBe(401);
    expect(() => cookieFrom(res)).toThrow();
  });
});

describe('an address', () => {
  it('is theirs once they have opened the link that was sent to it', async () => {
    expect(await me()).toMatchObject({ emailConfirmed: false, askToConfirm: true });
    expect((await call('POST', '/account/confirm-email')).json()).toEqual({ mail: 'sent' });
    const token = tokenFromMail(ctx, 'confirm-email');
    expect((await call('POST', '/auth/confirm-email', '', { token })).statusCode).toBe(401);
    const ben = await makeUser(ctx, `ben${n}@example.com`, 'Ben');
    const wrong = await call('POST', '/auth/confirm-email', ben.cookie, { token });
    expect([wrong.statusCode, wrong.json().error]).toMatchObject([409, { code: 'other_person', details: { email: ada.email } }]);
    const res = await call('POST', '/auth/confirm-email', ada.cookie, { token });
    expect(res.json().user).toMatchObject({ emailConfirmed: true, askToConfirm: false });
    expect(await me()).toMatchObject({ emailConfirmed: true });
    expect((await call('POST', '/auth/confirm-email', ada.cookie, { token })).statusCode).toBe(404);
  });

  it('is not asked about when the server sends no emails', async () => {
    ctx.mailer.on = false;
    expect(await me()).toMatchObject({ emailConfirmed: false, askToConfirm: false });
    expect((await call('POST', '/account/confirm-email')).json()).toEqual({ mail: 'off' });
    expect((await call('POST', '/account/email', ada.cookie, { email: 'new@example.com', password: 'password123' })).json().error.code).toBe('no_email');
  });

  it('changes once the new one is confirmed, and the old one hears of it', async () => {
    await confirmAddress(ctx, ada.email);
    const old = await forgotPassword(ctx, ada.email);
    const change = (email: string, password = 'password123') => call('POST', '/account/email', ada.cookie, { email, password });
    expect((await change('new@example.com', 'wrong one')).statusCode).toBe(403);
    expect((await change(ada.email)).statusCode).toBe(400);
    const ben = await makeUser(ctx, `taken${n}@example.com`, 'Ben');
    expect((await change(ben.email)).json().error.code).toBe('taken');
    expect((await change(`New${n}@Example.com`)).json()).toEqual({ mail: 'sent' });
    expect(ctx.mailer.last()!.to).toBe(`new${n}@example.com`);
    expect([(await me()).email, (await account()).newEmail]).toEqual([ada.email, `new${n}@example.com`]);
    const token = tokenFromMail(ctx, 'confirm-email');
    ctx.mailer.clear();
    expect((await call('POST', '/auth/confirm-email', ada.cookie, { token })).json().user).toMatchObject({ email: `new${n}@example.com`, emailConfirmed: true });
    await until('the old address hears of it', () => ctx.mailer.last());
    expect(ctx.mailer.last()!.to).toBe(ada.email);
    expect((await account()).newEmail).toBeNull();
    // Whoever reads the old mailbox cannot use what was sent there before.
    expect((await call('GET', `/auth/reset-password/${old}`, '')).statusCode).toBe(404);
    await signIn(ctx, `new${n}@example.com`);
  });

  it('the email to a new one does not say whose account it is, but with which address to sign in', async () => {
    await call('POST', '/account/email', ada.cookie, { email: `new${n}@example.com`, password: 'password123' });
    const { text, html } = ctx.mailer.last()!;
    for (const part of [text, html]) {
      expect(part).toContain('sign in with the address that you have had until now');
      expect(part).not.toMatch(/\bAda\b|ada\d/);
    }
    // The one for the present address is another.
    await call('POST', '/account/confirm-email');
    expect(ctx.mailer.last()!.text).toMatch(/^Hello Ada,\n\nPlease confirm/);
  });

  it('only waits for a link that really went out', async () => {
    const change = async (email: string) => (await call('POST', '/account/email', ada.cookie, { email, password: 'password123' })).json().mail;
    ctx.mailer.trouble = new Error('down');
    expect([await change(`lost${n}@example.com`), (await account()).newEmail]).toEqual(['failed', null]);
    ctx.mailer.trouble = null;
    expect([await change(`there${n}@example.com`), (await account()).newEmail]).toEqual(['sent', `there${n}@example.com`]);
    ctx.mailer.trouble = new Error('down');
    expect([await change(`lost${n}@example.com`), (await account()).newEmail]).toEqual(['failed', `there${n}@example.com`]);
    expect((await call('POST', '/auth/confirm-email', ada.cookie, { token: tokenFromMail(ctx, 'confirm-email') })).json().user.email).toBe(`there${n}@example.com`);
  });

  it('cannot be used to write to strangers all day', async () => {
    const guest = await makeUser(ctx, `guest${n}@example.com`, 'Gus', 'guest');
    const write = async (i: number) => (await call('POST', '/account/email', guest.cookie, { email: `stranger${i}@example.com`, password: 'password123' })).json().mail;
    const said = [];
    for (let i = 0; i < 11; i++) said.push(await write(i));
    expect(said).toEqual([...Array<string>(10).fill('sent'), 'limit']);
    await ctx.db.query(`update sent_mail set sent_at = now() - interval '23 hours'`);
    expect(await write(11)).toBe('limit');
    await ctx.db.query(`update sent_mail set sent_at = now() - interval '25 hours'`);
    expect(await write(12)).toBe('sent');
    // Nor to fill one mailbox.
    const again = [];
    for (let i = 0; i < 6; i++) again.push((await call('POST', '/account/confirm-email')).json().mail);
    expect(again).toEqual([...Array<string>(5).fill('sent'), 'limit']);
  });

  it('that two people get at the same moment belongs to the first of them', async () => {
    const email = `both${n}@example.com`;
    await call('POST', '/account/email', ada.cookie, { email, password: 'password123' });
    const token = tokenFromMail(ctx, 'confirm-email');
    const ben = await makeUser(ctx, `ben${n}@example.com`, 'Ben');
    const res = await whileChanging(ctx, (tx) => tx.query('update users set email = $2 where id = $1', [ben.id, email]), () => call('POST', '/auth/confirm-email', ada.cookie, { token }));
    expect([res.statusCode, res.json().error]).toEqual([409, { code: 'taken', message: `There is an account with the address ${email} already.` }]);
  });

  it('that somebody else has got in the meantime is not taken from them', async () => {
    await call('POST', '/account/email', ada.cookie, { email: `soon${n}@example.com`, password: 'password123' });
    const token = tokenFromMail(ctx, 'confirm-email');
    await makeUser(ctx, `soon${n}@example.com`, 'Ben');
    expect((await call('POST', '/auth/confirm-email', ada.cookie, { token })).json().error.code).toBe('taken');
    expect((await me()).email).toBe(ada.email);
  });

  it('has a link that is good for a week', async () => {
    await call('POST', '/account/confirm-email');
    await ctx.db.query(`update email_links set expires_at = now() - interval '1 minute'`);
    expect((await call('POST', '/auth/confirm-email', ada.cookie, { token: tokenFromMail(ctx, 'confirm-email') })).statusCode).toBe(410);
  });
});

describe('a forgotten password', () => {
  const forgot = async (email = ada.email) => (await call('POST', '/auth/forgot-password', '', { email })).json();

  it('says whether emails go out at all, but never whether there is an account', async () => {
    expect([await forgot(), await forgot('ghost@example.com')]).toEqual([{ mail: 'on' }, { mail: 'on' }]);
    ctx.mailer.on = false;
    expect([await forgot(), await forgot('ghost@example.com')]).toEqual([{ mail: 'off' }, { mail: 'off' }]);
  });

  it('nor does it give an account away when the mail server stops working, or works again', async () => {
    await confirmAddress(ctx, ada.email);
    const start = Date.now();
    const answers = async (minutes: number) => {
      // For a minute it remembers how the mail server is.
      vi.useFakeTimers({ toFake: ['Date'], now: start + minutes * 61_000 });
      const said = [await forgot('ghost@example.com'), await forgot()];
      await until('the email to the account is over', async () => (await ctx.db.query('select from sent_mail where result is not null and recipient = $1', [ada.email])).rowCount === minutes);
      return [...said, await forgot('ghost@example.com')].map(({ mail }) => mail);
    };
    ctx.mailer.trouble = new Error('down');
    expect(await answers(1)).toEqual(['trouble', 'trouble', 'trouble']);
    ctx.mailer.trouble = null;
    expect(await answers(2)).toEqual(['on', 'on', 'on']);
    // Any other email says how it is as well, for example that it does not take ours.
    await ctx.db.query(`insert into sent_mail (kind, recipient, result, problem) values ('invite', 'x@example.com', 'failed', 'no')`);
    expect(await answers(3)).toEqual(['trouble', 'trouble', 'trouble']);
  });

  it('an address that nobody has confirmed gets a hint, not a key, and the administrators hear of it', async () => {
    const boss = await makeUser(ctx, `boss${n}@example.com`, 'Bo', 'admin');
    const news = async () => (await call('GET', '/notifications', boss.cookie)).json().notifications;
    await forgot();
    await until('the administrator is told', async () => (await news()).length);
    expect(ctx.mailer.last()!.to).toBe(ada.email);
    expect(ctx.mailer.last()!.text).toContain('ask an administrator of Writers Room: they know about it now');
    expect(ctx.mailer.last()!.text).not.toContain('/reset-password/');
    expect(await news()).toMatchObject([{ type: 'stuck', payload: { actor: { name: 'Ada' }, email: ada.email } }]);

    // With a confirmed address it is not the address that keeps them out.
    const eve = await makeUser(ctx, `eve${n}@example.com`, 'Eve');
    await confirmAddress(ctx, eve.email);
    ctx.mailer.trouble = new Error('down');
    await forgot(eve.email);
    await until('the administrator is told', async () => (await news()).length === 2);
    expect((await news())[0].payload).toEqual({ actor: { id: eve.id, name: 'Eve' } });
    await ctx.db.query(`update users set standing = 'team' where id = $1`, [boss.id]);
  });

  it('the link shows whose it is, works once and ends all others', async () => {
    await confirmAddress(ctx, ada.email);
    const [first, second] = [await forgotPassword(ctx, ada.email), await forgotPassword(ctx, ada.email)];
    for (const token of [first, second]) expect((await call('GET', `/auth/reset-password/${token}`, '')).json()).toEqual({ name: 'Ada', email: ada.email });
    const weak = await call('POST', '/auth/reset-password', '', { token: second, password: ada.email });
    expect([weak.statusCode, weak.json().error.message]).toEqual([400, expect.stringContaining('your address')]);
    expect((await call('POST', '/auth/reset-password', '', { token: second, password: 'blue teapot' })).statusCode).toBe(200);
    for (const token of [first, second]) {
      const [look, use] = [await call('GET', `/auth/reset-password/${token}`, ''), await call('POST', '/auth/reset-password', '', { token, password: 'red teapot' })];
      expect([look.statusCode, use.statusCode]).toEqual([404, 404]);
    }
  });

  it('two people who use the same link at once do not both get in', async () => {
    await confirmAddress(ctx, ada.email);
    const token = await forgotPassword(ctx, ada.email);
    const results = await Promise.all(['blue teapot', 'red teapot'].map((password) => call('POST', '/auth/reset-password', '', { token, password })));
    expect(results.map((res) => res.statusCode).toSorted()).toEqual([200, 404]);
  });
});

describe('guessing', () => {
  const guess = (email: string, password = 'wrong one', headers: Record<string, string> = {}, remoteAddress = '198.51.100.7') =>
    ctx.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password }, headers, remoteAddress });

  it('ends after ten tries for one address, the same for one without an account, and whatever place it comes from', async () => {
    for (const email of [ada.email, `ghost${n}@example.com`]) {
      const answers = [];
      for (let i = 0; i < 11; i++) answers.push(await guess(email.toUpperCase(), 'wrong one', {}, `198.51.100.${i}`));
      expect(answers.map((res) => res.statusCode), email).toEqual([...Array<number>(10).fill(401), 429]);
      expect(answers.at(-1)!.json().error).toEqual({ code: 'too_many_tries', message: expect.stringMatching(/^Too many wrong passwords. Wait 15 minutes and try again, or choose a new password/) });
    }
    // Not even with the right one.
    expect((await guess(ada.email, 'password123')).statusCode).toBe(429);
  });

  it('many at once are not more', async () => {
    const answers = await Promise.all(Array.from({ length: 25 }, () => guess(ada.email)));
    expect(answers.filter((res) => res.statusCode === 401)).toHaveLength(10);
  });

  it('by somebody else does not lock people out of the browser that they have been signed in with', async () => {
    const res = await guess(ada.email, 'password123');
    const known = [res.headers['set-cookie']].flat().find((cookie) => cookie!.startsWith('wr_known='))!.split(';')[0]!;
    for (let i = 0; i < 11; i++) await guess(ada.email);
    expect((await guess(ada.email, 'password123')).statusCode).toBe(429);
    expect((await guess(ada.email, 'password123', { cookie: known })).statusCode).toBe(200);
    // It is only known for that one person, and has to be a real one.
    const ben = await makeUser(ctx, `ben${n}@example.com`, 'Ben');
    for (let i = 0; i < 11; i++) await guess(ben.email);
    expect((await guess(ben.email, 'password123', { cookie: known })).statusCode).toBe(429);
    expect((await guess(ada.email, 'password123', { cookie: known.slice(0, -3) + 'xyz' })).statusCode).toBe(429);
    // And there is an end to it as well.
    const answers = [];
    for (let i = 0; i < 11; i++) answers.push((await guess(ada.email, 'wrong one', { cookie: known })).statusCode);
    expect(answers.at(-1)).toBe(429);
  });

  it('is forgotten with a new password: it was about the one before', async () => {
    const res = await guess(ada.email, 'password123');
    const known = { cookie: [res.headers['set-cookie']].flat().find((cookie) => cookie!.startsWith('wr_known='))!.split(';')[0]! };
    for (let i = 0; i < 11; i++) await Promise.all([guess(ada.email), guess(ada.email, 'wrong one', known)]);
    expect((await guess(ada.email, 'password123')).statusCode).toBe(429);
    await confirmAddress(ctx, ada.email);
    await call('POST', '/auth/reset-password', '', { token: await forgotPassword(ctx, ada.email), password: 'blue teapot' });
    expect([(await guess(ada.email, 'blue teapot')).statusCode, (await guess(ada.email, 'blue teapot', known)).statusCode]).toEqual([200, 200]);

    // Also when it was set with the command on the server, which is another program.
    const elsewhere = (password: string, headers = {}) => guess(ada.email, password, headers, '203.0.113.9');
    for (let i = 0; i < 11; i++) await Promise.all([elsewhere('wrong one'), elsewhere('wrong one', known)]);
    expect((await elsewhere('blue teapot')).statusCode).toBe(429);
    await ctx.db.query('update users set password_hash = $2 where id = $1', [ada.id, await hashPassword('red teapot')]);
    expect([(await elsewhere('red teapot')).statusCode, (await elsewhere('red teapot', known)).statusCode]).toEqual([200, 200]);
  });

  it('signing in many times at the same moment is no trouble', async () => {
    const session = () => withTransaction(ctx.db, async (tx) => Boolean(await createSession(tx, ada.id)));
    expect(await Promise.all(Array.from({ length: 12 }, session))).toEqual(Array(12).fill(true));
  });

  it('the present password on the account page counts, too', async () => {
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await call('POST', '/account/password', ada.cookie, { current: 'wrong one', password: 'blue teapot' })).statusCode);
    expect(codes).toEqual([...Array<number>(10).fill(403), 429]);
  });

  it('for many addresses from one place ends as well', async () => {
    const codes = [];
    for (let i = 0; i < 51; i++) codes.push((await guess(`someone${i}@example.com`, 'wrong one', {}, `2001:db8:1:2::${i}`)).statusCode);
    expect(codes).toEqual([...Array<number>(50).fill(401), 429]);
    expect((await guess(`other@example.com`, 'wrong one', {}, `2001:db8:1:3::1`)).statusCode).toBe(401);
  });
});

describe('guests', () => {
  it('do not start projects and do not copy those of others', async () => {
    const guest = await makeUser(ctx, `guest${n}@example.com`, 'Gus', 'guest');
    const project = await createProject(ctx, ada.cookie, 'Hers');
    await addMember(ctx, project.id, guest.id, 'writer');
    for (const [url, payload] of [['/projects', { title: 'Mine', formatProfile: 'feature' }], [`/projects/${project.id}/duplicate`, {}]] as const) {
      const res = await call('POST', url, guest.cookie, payload);
      expect([res.statusCode, res.json().error.code]).toEqual([403, 'team_only']);
    }
  });

  it('can save what only their browser still has: it belongs to the administrator then', async () => {
    const guest = await makeUser(ctx, `guest${n}@example.com`, 'Gus', 'guest');
    const lost = { title: 'Lost', formatProfile: 'feature', lines: [{ id: 'one', element: 'action', runs: [{ text: 'It rains.' }] }] };
    const nobody = await call('POST', '/projects', guest.cookie, lost);
    expect([nobody.statusCode, nobody.json().error.message]).toEqual([503, expect.stringContaining('Keep this page open')]);
    const boss = await makeUser(ctx, `boss${n}@example.com`, 'Bo', 'admin');
    const { project } = (await call('POST', '/projects', guest.cookie, lost)).json();
    expect(project).toMatchObject({ title: 'Lost', myRole: 'writer', members: expect.arrayContaining([expect.objectContaining({ name: 'Bo', role: 'owner' })]) });
    expect((await call('GET', '/notifications', boss.cookie)).json().notifications[0]).toMatchObject({ type: 'kept', payload: { projectTitle: 'Lost', actor: { name: 'Gus' } } });
    await ctx.db.query(`update users set standing = 'team' where id = $1`, [boss.id]);
  });

  it('see no addresses and nothing about who is what, unless they are Owners', async () => {
    const guest = await makeUser(ctx, `guest${n}@example.com`, 'Gus', 'guest');
    const project = await createProject(ctx, ada.cookie, 'Hers');
    await call('POST', `/projects/${project.id}/invites`, ada.cookie, { email: 'x@example.com', role: 'reader' });
    for (const role of ['writer', 'commenter', 'reader']) {
      await ctx.db.query('delete from project_members where user_id = $1', [guest.id]);
      await addMember(ctx, project.id, guest.id, role);
      expect((await call('GET', `/projects/${project.id}`, guest.cookie)).json().project.invites, role).toEqual([]);
    }
    const [theirs, hers] = [await call('GET', `/projects/${project.id}`, guest.cookie), await call('GET', `/projects/${project.id}`)];
    expect(theirs.body).not.toContain('@');
    expect(theirs.json().project.members[0]).not.toHaveProperty('standing');
    expect(hers.json().project.members).toMatchObject([{ email: ada.email, standing: 'team' }, { email: guest.email, standing: 'guest' }]);
    await call('POST', `/projects/${project.id}/snapshots`, ada.cookie, { name: 'First draft' });
    await wait(20);
    for (const url of ['/projects', '/presence', '/notifications', '/account', '/status']) expect((await call('GET', url, guest.cookie)).body, url).not.toContain('@');
    expect((await call('GET', `/projects/${project.id}/snapshots`, guest.cookie)).statusCode).toBe(403);
  });

  it('become Owners only through an administrator, who puts them on the team with it', async () => {
    const [guest, boss] = [await makeUser(ctx, `guest${n}@example.com`, 'Gus', 'guest'), await makeUser(ctx, `boss${n}@example.com`, 'Bo', 'admin')];
    const project = await createProject(ctx, ada.cookie, 'Hers');
    await addMember(ctx, project.id, guest.id, 'writer');
    await addMember(ctx, project.id, boss.id, 'owner');
    const promote = (cookie: string) => call('PATCH', `/projects/${project.id}/members/${guest.id}`, cookie, { role: 'owner' });
    expect((await promote(ada.cookie)).json().error).toMatchObject({ code: 'team_only', message: expect.stringContaining('An administrator can put Gus on it.') });
    expect((await promote(boss.cookie)).statusCode).toBe(200);
    expect(await me(guest.cookie)).toMatchObject({ standing: 'team' });
    const types = (await call('GET', '/notifications', guest.cookie)).json().notifications.map(({ type }: { type: string }) => type);
    expect(types.toSorted()).toEqual(['role', 'standing']);
  });
});
