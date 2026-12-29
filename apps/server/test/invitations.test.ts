import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { InviteSummary, Notification, ProjectDetail } from '@writers-room/shared';
import { MailError } from '../src/mail';
import { MAIL_LIMITS } from '../src/post';
import { loadConfig } from '../src/config';
import { addMember, confirmAddress, cookieFrom, createProject, createTestApp, makeUser, TEST_DATABASE_URL, tokenFromMail, wait, type TestContext, type TestUser } from './helpers';

let ctx: TestContext;
let owner: TestUser;
let project: ProjectDetail;
let n = 0;

beforeAll(async () => {
  ctx = await createTestApp();
  owner = await makeUser(ctx, 'olive@example.com', 'Olive');
});
beforeEach(async () => {
  Object.assign(ctx.mailer, { on: true, trouble: null });
  ctx.mailer.clear();
  await ctx.db.query('delete from sent_mail');
  project = await createProject(ctx, owner.cookie, 'Night Shift');
});
afterAll(() => ctx.close());

const call = (method: 'GET' | 'POST' | 'DELETE', url: string, who: { cookie: string } | null = null, payload?: object) =>
  ctx.app.inject({ method, url: `/api${url}`, headers: who ? { cookie: who.cookie } : {}, ...(payload && { payload }) });
const inviting = (email: string, role = 'writer', by = owner) => call('POST', `/projects/${project.id}/invites`, by, { email, role });
const tokenOf = (link: string) => link.split('/').at(-1)!;
const preview = async (token: string, who: { cookie: string } | null = null) => (await call('GET', `/auth/invites/${token}`, who)).json().invite;
const join = (token: string, payload: object, who: { cookie: string } | null = null) => call('POST', `/auth/invites/${token}/accept`, who, payload);
const mine = async (who: TestUser) => (await call('GET', '/invitations', who)).json();
const bell = async (who: TestUser): Promise<Notification[]> => (await call('GET', '/notifications', who)).json().notifications;
const members = async () => (await ctx.db.query<{ email: string; role: string }>('select u.email, m.role from project_members m join users u on u.id = m.user_id where project_id = $1 order by added_at', [project.id])).rows.map((r) => `${r.email} ${r.role}`);
const someone = (standing: 'guest' | 'team' | 'admin' = 'guest') => makeUser(ctx, `p${++n}@example.com`, `P${n}`, standing);
const old = (which = 'true') => ctx.db.query(`update invite_links set expires_at = now() - interval '1 minute' where ${which}`);

describe('what became of the email', () => {
  it('is said, and there is a link to pass on every time', async () => {
    const results: [string, string][] = [];
    const settings = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, SESSION_SECRET: 'a-secret-only-for-this-test-0123456789', SMTP_HOST: 'mail.example.com' });
    const noMailbox = new MailError({ message: 'no', command: 'RCPT TO', response: '550 5.1.1 no such user' }, settings);
    for (const [name, on, trouble] of [['sent', true, null], ['off', false, null], ['failed', true, new Error('down')], ['refused', true, noMailbox]] as const) {
      Object.assign(ctx.mailer, { on, trouble });
      const res = await inviting(`${name}@example.com`);
      expect([res.statusCode, (await preview(tokenOf(res.json().link))).state]).toEqual([201, 'open']);
      results.push([name, res.json().mail]);
    }
    expect(results).toEqual([['sent', 'sent'], ['off', 'off'], ['failed', 'failed'], ['refused', 'refused']]);
    expect(ctx.mailer.messages.map(({ to }) => to)).toEqual(['sent@example.com']);
  });


  it('nobody can send junk: not one person to many, nor many to one, not even at the same time', async () => {
    const many = await Promise.all(Array.from({ length: MAIL_LIMITS.invite.bySender! + 5 }, (_, i) => inviting(`many${i}@example.com`)));
    expect(many.every((res) => res.statusCode === 201)).toBe(true);
    expect(many.filter((res) => res.json().mail === 'limit')).toHaveLength(5);
    expect(ctx.mailer.messages).toHaveLength(MAIL_LIMITS.invite.bySender!);
    // Another one can still send some, but not to one address for ever.
    const other = await someone('team');
    await addMember(ctx, project.id, other.id, 'owner');
    const one = [];
    for (let i = 0; i < 11; i++) one.push((await inviting('one@example.com', 'writer', other)).json().mail);
    expect(one).toEqual([...Array<string>(10).fill('sent'), 'limit']);
  });

  it('the title is not in the subject, and only the link in the email shows whose address it is', async () => {
    const { link } = (await inviting('nadia@example.com')).json();
    expect(ctx.mailer.last()!.subject).toBe('Olive invited you to Writers Room');
    expect(tokenFromMail(ctx, 'invite')).not.toBe(tokenOf(link));
  });
});

describe('a link', () => {
  it('brings somebody new in as a guest, whose address counts as confirmed when it came by email', async () => {
    await inviting('new@example.com', 'commenter');
    const token = tokenFromMail(ctx, 'invite');
    expect(await preview(token)).toMatchObject({ state: 'open', email: 'new@example.com', accountExists: false, member: false });
    for (const [name, password, message] of [
      ['New', 'password', 'one of the first'],
      ['New', 'short', 'at least 8'],
      ['www.example.com/win', 'blue teapot', 'web address'],
      ['', 'blue teapot', 'Enter your name.'],
    ]) {
      const res = await join(token, { name, password });
      expect([res.statusCode, res.json().error.message]).toEqual([400, expect.stringContaining(message!)]);
    }
    const res = await join(token, { name: 'New', password: 'blue teapot' });
    expect(res.json()).toMatchObject({ projectId: project.id, role: 'commenter', user: { standing: 'guest', emailConfirmed: true, askToConfirm: false } });
    expect(await bell(owner)).toMatchObject([{ type: 'joined', payload: { projectTitle: 'Night Shift', role: 'commenter', actor: { name: 'New' } } }]);
    expect((await bell(owner))[0]!.payload).not.toHaveProperty('unconfirmed');
  });

  it('that was passed on by hand does not show whose address it is, and the Owners are told', async () => {
    const { link } = (await inviting('hand@example.com')).json();
    const res = await join(tokenOf(link), { name: 'Hand', password: 'blue teapot' });
    expect(res.json().user).toMatchObject({ emailConfirmed: false, askToConfirm: true });
    expect((await bell(owner))[0]).toMatchObject({ type: 'joined', payload: { unconfirmed: true } });
  });

  it('stays good when it is sent again, or another one is made', async () => {
    const { link: first } = (await inviting('twice@example.com')).json();
    const { invites } = (await inviting('twice@example.com')).json() as { invites: InviteSummary[] };
    const id = invites[0]!.id;
    const { link: third, mail } = (await call('POST', `/projects/${project.id}/invites/${id}/link`, owner)).json();
    expect(mail).toBeUndefined();
    expect(ctx.mailer.messages).toHaveLength(2);
    for (const link of [first, third]) expect((await preview(tokenOf(link))).state).toBe('open');
    // One that is too old does not come to life again with a new one.
    await old();
    const { link: fourth } = (await call('POST', `/projects/${project.id}/invites/${id}/resend`, owner)).json();
    expect((await preview(tokenOf(first))).state).toBe('expired');
    expect((await join(tokenOf(first), { name: 'Twice', password: 'blue teapot' })).statusCode).toBe(410);
    expect((await join(tokenOf(fourth), { name: 'Twice', password: 'blue teapot' })).statusCode).toBe(200);
  });

  it('that has been used says so for ever, and brings back whoever used it', async () => {
    const { link } = (await inviting('bookmark@example.com')).json();
    const token = tokenOf(link);
    const cookie = cookieFrom(await join(token, { name: 'Book', password: 'blue teapot' }));
    await old();
    expect(await preview(token)).toMatchObject({ state: 'used', joinedAs: null, member: false, accountExists: true });
    expect(await preview(token, { cookie })).toMatchObject({ state: 'used', member: true, project: { id: project.id } });
  });

  it('is not used up by somebody who tries out what a colleague will see', async () => {
    const { link } = (await inviting('colleague@example.com')).json();
    expect(await preview(tokenOf(link), owner)).toMatchObject({ state: 'open', member: true });
    const res = await join(tokenOf(link), { as: owner.id }, owner);
    expect([res.statusCode, res.json().error.code]).toEqual([409, 'already_member']);
    expect((await preview(tokenOf(link))).state).toBe('open');
  });

  it('lets somebody join with the account that they have, under another address', async () => {
    const nadia = await someone();
    const { link } = (await inviting('nadia@work.example')).json();
    const res = await join(tokenOf(link), { as: nadia.id }, nadia);
    expect(res.statusCode).toBe(200);
    expect(await members()).toEqual(['olive@example.com owner', `${nadia.email} writer`]);
    expect((await bell(owner))[0]!.payload).toMatchObject({ otherAddress: true, email: 'nadia@work.example' });
    // Later, on another computer: a hint, but not the whole address.
    expect((await preview(tokenOf(link))).joinedAs).toBe('p…@example.com');
  });

  it('never makes somebody join who has only just taken the place of somebody else in this browser', async () => {
    const [anna, ben] = [await someone(), await someone()];
    const { link } = (await inviting('x@example.com')).json();
    const res = await join(tokenOf(link), { as: anna.id }, ben);
    expect([res.statusCode, res.json().error.code]).toEqual([409, 'other_person']);
    expect((await join(tokenOf(link), { as: anna.id })).statusCode).toBe(401);
    expect(await members()).toHaveLength(1);
  });

  it('for an address that has an account asks for its password, and counts wrong ones like at the front door', async () => {
    const person = await someone();
    const { link } = (await inviting(person.email)).json();
    expect(await preview(tokenOf(link))).toMatchObject({ accountExists: true });
    for (let i = 0; i < 10; i++) expect((await join(tokenOf(link), { password: `wrong ${i}` })).statusCode).toBe(401);
    expect((await join(tokenOf(link), { password: 'password123' })).statusCode).toBe(429);
    // Whoever is sitting where they have been signed in before is not kept out by that.
    expect((await join(tokenOf(link), { as: person.id }, person)).statusCode).toBe(200);
  });

  it('is used once, also when two people press the button at the same moment', async () => {
    const [anna, ben] = [await someone(), await someone()];
    const { link } = (await inviting('one.only@example.com')).json();
    const codes = (await Promise.all([join(tokenOf(link), { as: anna.id }, anna), join(tokenOf(link), { as: ben.id }, ben)])).map((res) => res.statusCode);
    expect(codes.toSorted()).toEqual([200, 409]);
    expect(await members()).toHaveLength(2);
  });

  it('that nobody has made is not valid', async () => {
    expect((await call('GET', '/auth/invites/nonsense')).statusCode).toBe(404);
  });
});

describe('under the bell', () => {
  it('somebody with an account finds the invitation, and joins or says no', async () => {
    const [person, other] = [await someone(), await someone()];
    await Promise.all([person, other].map(({ email }) => confirmAddress(ctx, email)));
    await inviting(person.email, 'reader');
    const { invitations, hidden } = await mine(person);
    expect([invitations, hidden]).toEqual([[{ id: expect.any(String), role: 'reader', project: { title: 'Night Shift' }, invitedBy: { name: 'Olive' }, expiresAt: expect.any(String) }], 0]);
    const url = `/invitations/${invitations[0].id}`;
    expect((await call('POST', `${url}/accept`, other)).statusCode).toBe(404);
    expect((await call('POST', `${url}/accept`, person)).json()).toEqual({ projectId: project.id });
    expect((await mine(person)).invitations).toEqual([]);
    expect((await call('POST', `${url}/accept`, person)).json().error.code).toBe('used');

    const second = await createProject(ctx, owner.cookie, 'Day Shift');
    await call('POST', `/projects/${second.id}/invites`, owner, { email: person.email, role: 'writer' });
    const [no] = (await mine(person)).invitations;
    expect((await call('POST', `/invitations/${no.id}/decline`, person)).statusCode).toBe(200);
    expect((await mine(person)).invitations).toEqual([]);
    expect((await bell(owner))[0]).toMatchObject({ type: 'declined', payload: { projectTitle: 'Day Shift', actor: { name: person.name } } });
    expect((await call('GET', `/projects/${second.id}/invites`, owner)).json().invites).toEqual([]);
    expect((await preview(tokenFromMail(ctx, 'invite'))).state).toBe('ended');
  });

  it('is only said that there is one as long as nobody knows whose address it is', async () => {
    const person = await someone();
    await inviting(person.email);
    const { rows } = await ctx.db.query('select id from invites where email = $1', [person.email]);
    expect(await mine(person)).toEqual({ invitations: [], hidden: 1 });
    expect((await call('POST', `/invitations/${rows[0].id}/accept`, person)).statusCode).toBe(403);
    // Without a mail server nobody can confirm anything.
    ctx.mailer.on = false;
    expect((await mine(person)).invitations).toHaveLength(1);
    ctx.mailer.on = true;
    // The link that came by email shows it as well.
    const res = await join(tokenFromMail(ctx, 'invite'), { as: person.id }, person);
    expect(res.json().user.emailConfirmed).toBe(true);
  });

  it('is nothing that is too old, or for a project that they are in', async () => {
    const person = await someone();
    await confirmAddress(ctx, person.email);
    await inviting(person.email);
    await ctx.db.query(`update invites set expires_at = now() - interval '1 minute' where email = $1`, [person.email]);
    expect(await mine(person)).toEqual({ invitations: [], hidden: 0 });
    await ctx.db.query(`update invites set expires_at = now() + interval '1 day' where email = $1`, [person.email]);
    await addMember(ctx, project.id, person.id, 'reader');
    expect(await mine(person)).toEqual({ invitations: [], hidden: 0 });
  });
});

describe('who may invite, and as what', () => {
  it('only Owners, and nobody as an Owner', async () => {
    const writer = await someone('team');
    await addMember(ctx, project.id, writer.id, 'writer');
    expect((await inviting('x@example.com', 'reader', writer)).statusCode).toBe(403);
    const res = await inviting('x@example.com', 'owner');
    expect([res.statusCode, res.json().error.message]).toEqual([400, expect.stringContaining('change their role once they have joined')]);
  });

  it('an invitation as Owner from before makes a guest a Writer, and somebody on the team an Owner', async () => {
    const [guest, colleague] = [await someone(), await someone('team')];
    for (const [person, role] of [[guest, 'writer'], [colleague, 'owner']] as const) {
      const { link } = (await inviting(person.email)).json();
      await ctx.db.query(`update invites set role = 'owner' where email = $1`, [person.email]);
      expect((await preview(tokenOf(link))).role).toBe(role);
      expect((await join(tokenOf(link), { as: person.id }, person)).json().role).toBe(role);
    }
  });

  it('Owners see whose address it is, when the link ends and who has made one', async () => {
    const person = await someone();
    await inviting(person.email);
    await inviting('nobody@example.com');
    const { invites } = (await call('GET', `/projects/${project.id}/invites`, owner)).json();
    expect(invites).toMatchObject([
      { email: person.email, account: { name: person.name, emailConfirmed: false }, expired: false, linksBy: [owner.id] },
      { email: 'nobody@example.com', account: null },
    ]);
  });

  it('two open invitations for one address, from a double click long ago, are no trouble', async () => {
    const person = await someone();
    const tokens = [];
    for (let i = 0; i < 2; i++) {
      tokens.push(tokenOf((await inviting('double@example.com')).json().link));
      await ctx.db.query(`update invites set email = 'double${i}@example.com' where email = 'double@example.com'`);
    }
    await ctx.db.query(`update invites set email = $1 where email like 'double%'`, [person.email]);
    expect((await inviting(person.email, 'reader')).statusCode).toBe(200);
    expect((await join(tokens[0]!, { as: person.id }, person)).statusCode).toBe(200);
    expect((await call('GET', `/projects/${project.id}/invites`, owner)).json().invites).toEqual([]);
    expect((await preview(tokens[1]!, person)).member).toBe(true);
  });
});

describe('at the same moment', () => {
  it('joining and being invited again, joining and closing the account, end well', async () => {
    const admin = await someone('admin');
    for (let i = 0; i < 6; i++) {
      const person = await someone();
      await confirmAddress(ctx, person.email);
      const { link, invites } = (await inviting(person.email)).json();
      const id = invites.find((invite: InviteSummary) => invite.email === person.email).id;
      const answers = await Promise.all([
        wait(i).then(() => join(tokenOf(link), { as: person.id }, person)),
        call('POST', `/invitations/${id}/accept`, person),
        wait(i % 3).then(() => call('POST', `/projects/${project.id}/invites/${id}/resend`, owner)),
        wait((i * 7) % 11).then(() => call('POST', `/people/${person.id}/close`, admin)),
      ]);
      expect(answers.map((res) => res.statusCode).filter((code) => code >= 500)).toEqual([]);
      const { rows } = await ctx.db.query('select count(*)::int as n from sessions where user_id = $1', [person.id]);
      expect(rows[0].n).toBe(0);
    }
  });
});
