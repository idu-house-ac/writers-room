import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMember, afterQuery, confirmAddress, cookieFrom, createProject, createTestApp, forgotPassword, makeUser, signIn, tokenFromMail, until, wait, type TestContext, type TestUser } from './helpers';

let ctx: TestContext;
let ada: TestUser;
let n = 0;

beforeAll(async () => {
  ctx = await createTestApp();
});
beforeEach(async () => {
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
    Object.assign(ctx.mailer, { on: true, trouble: new Error('down') });
    await confirmAddress(ctx, ada.email);
    await forgot();
    await until('that has failed', async () => (await ctx.db.query('select from sent_mail where result = \'failed\'')).rowCount);
    expect([await forgot(), await forgot('ghost@example.com')]).toEqual([{ mail: 'trouble' }, { mail: 'trouble' }]);
  });

  it('an address that nobody has confirmed gets a hint, not a key', async () => {
    await forgot();
    await until('the email is there', () => ctx.mailer.last()?.to === ada.email);
    expect(ctx.mailer.last()!.text).not.toContain('/reset-password/');
  });

  it('the link shows whose it is, works once, confirms the address and ends all others', async () => {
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
    await addMember(ctx, project.id, guest.id, 'reader');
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
