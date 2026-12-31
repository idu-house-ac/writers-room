import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SCRIPT_LIMITS } from '@writers-room/shared';
import { addMember, afterQuery, cookieFrom, createProject, createTestApp, makeUser, tokenFromMail, until, wait, type TestContext } from './helpers';
import { openPage, storedText } from './page';

let ctx: TestContext;
let owner: Awaited<ReturnType<typeof makeUser>>;
let stranger: Awaited<ReturnType<typeof makeUser>>;
let projectId: string;

beforeAll(async () => {
  ctx = await createTestApp();
  owner = await makeUser(ctx, 'amadin@example.com', 'Amadin');
  stranger = await makeUser(ctx, 'stranger@example.com', 'Stranger');
  projectId = (await createProject(ctx, owner.cookie, 'Night Shift')).id;
  await createProject(ctx, owner.cookie, 'Second Script', 'tv_single');
});
afterAll(() => ctx.close());

const get = (url: string, cookie: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie } });
const post = (url: string, cookie: string, payload?: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url, headers: { cookie }, payload });
const patch = (url: string, cookie: string, payload?: Record<string, unknown>) => ctx.app.inject({ method: 'PATCH', url, headers: { cookie }, payload });
const del = (url: string, cookie: string) => ctx.app.inject({ method: 'DELETE', url, headers: { cookie } });

describe('projects dashboard', () => {
  it('lists only the projects the caller belongs to, newest first', async () => {
    const mine = await get('/api/projects', owner.cookie);
    expect(mine.statusCode).toBe(200);
    expect(mine.json().projects.map((p: { title: string }) => p.title)).toEqual(['Second Script', 'Night Shift']);
    expect(mine.json().projects[0].myRole).toBe('owner');
    expect(mine.json().projects[0].members).toHaveLength(1);

    const theirs = await get('/api/projects', stranger.cookie);
    expect(theirs.json().projects).toEqual([]);
  });

  it('hides a project from non-members with 404', async () => {
    expect((await get(`/api/projects/${projectId}`, stranger.cookie)).statusCode).toBe(404);
    expect((await patch(`/api/projects/${projectId}`, stranger.cookie, { title: 'x' })).statusCode).toBe(404);
  });

  it('tells whoever knows the edition of a script whether it is still that one, and nobody anything else', async () => {
    const { edition } = (await get(`/api/projects/${projectId}`, owner.cookie)).json().project;
    const current = async (id: string, edition: string) => (await get(`/api/projects/${id}/editions/${edition}`, stranger.cookie)).json();
    expect(await current(projectId, edition)).toEqual({ current: true });
    expect(await current(projectId, crypto.randomUUID())).toEqual({ current: false });
    expect(await current(crypto.randomUUID(), edition)).toEqual({ current: false });
    expect((await get(`/api/projects/${projectId}/editions/${edition}`, '')).statusCode).toBe(401);
  });

  it('validates new projects', async () => {
    expect((await post('/api/projects', owner.cookie, { title: '', formatProfile: 'feature' })).statusCode).toBe(400);
    expect((await post('/api/projects', owner.cookie, { title: 'x', formatProfile: 'stage_play' })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/projects', payload: { title: 'x', formatProfile: 'feature' } })).statusCode).toBe(401);
  });

  it('a title is one line, whoever gives it, and nothing is refused for that', async () => {
    const title = 'Harbour"\r\n\nYour account was locked.\u2028Unlock it';
    const { project } = (await post('/api/projects', stranger.cookie, { title, formatProfile: 'feature' })).json();
    expect(project.title).toBe('Harbour" Your account was locked. Unlock it');
    const url = `/api/projects/${project.id}`;
    expect((await patch(url, stranger.cookie, { title: '\tNight\nShift\n' })).json().project.title).toBe('Night Shift');
    expect((await patch(url, stranger.cookie, { title: '\n\n' })).statusCode).toBe(400);
    await ctx.db.query('delete from projects where id = $1', [project.id]);
  });

  it('archives and unarchives (owner only) and hides archived projects by default', async () => {
    const archived = await post(`/api/projects/${projectId}/archive`, owner.cookie);
    expect(archived.statusCode).toBe(200);
    expect(archived.json().project.archivedAt).not.toBeNull();
    const list = await get('/api/projects', owner.cookie);
    expect(list.json().projects.map((p: { title: string }) => p.title)).toEqual(['Second Script']);
    const withArchived = await get('/api/projects?archived=1', owner.cookie);
    expect(withArchived.json().projects).toHaveLength(2);
    expect((await post(`/api/projects/${projectId}/unarchive`, owner.cookie)).statusCode).toBe(200);
  });
});

describe('invites and roles', () => {
  let writer: { cookie: string; id: string };
  let commenter: { cookie: string; id: string };

  it('lets an Owner invite by email; the invitee creates an account and sees only that project', async () => {
    ctx.mailer.clear();
    const res = await post(`/api/projects/${projectId}/invites`, owner.cookie, { email: 'Aaron@Example.com', role: 'writer' });
    expect(res.statusCode).toBe(201);
    expect(res.json().invites).toHaveLength(1);
    expect(res.json().invites[0].email).toBe('aaron@example.com');
    expect(ctx.mailer.messages).toHaveLength(1);
    expect(ctx.mailer.last()!.to).toBe('aaron@example.com');
    expect(ctx.mailer.last()!.subject).toBe('Amadin invited you to Writers Room');
    expect(ctx.mailer.last()!.text).toContain('Night Shift');
    const token = tokenFromMail(ctx, 'invite');

    const preview = await ctx.app.inject({ method: 'GET', url: `/api/auth/invites/${token}` });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().invite).toMatchObject({
      email: 'aaron@example.com',
      role: 'writer',
      project: { id: projectId, title: 'Night Shift' },
      invitedBy: { name: 'Amadin' },
      accountExists: false,
      state: 'open',
      joinedAs: null,
      member: false,
    });

    const missingName = await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${token}/accept`, payload: { password: 'blue teapot' } });
    expect(missingName.statusCode).toBe(400);

    const accept = await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${token}/accept`, payload: { name: 'Aaron', password: 'blue teapot' } });
    expect(accept.statusCode).toBe(200);
    expect(accept.json().projectId).toBe(projectId);
    writer = { cookie: cookieFrom(accept), id: accept.json().user.id };

    const list = await get('/api/projects', writer.cookie);
    expect(list.json().projects.map((p: { title: string; myRole: string }) => [p.title, p.myRole])).toEqual([['Night Shift', 'writer']]);

    // single use
    const again = await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${token}/accept`, payload: { name: 'Aaron', password: 'blue teapot' } });
    expect([again.statusCode, again.json().error.code]).toEqual([409, 'used']);
    // no longer pending for the owner
    const detail = await get(`/api/projects/${projectId}`, owner.cookie);
    expect(detail.json().project.invites).toEqual([]);
    expect(detail.json().project.members).toHaveLength(2);
  });

  it('invites an existing account, which must sign in to accept', async () => {
    ctx.mailer.clear();
    await post(`/api/projects/${projectId}/invites`, owner.cookie, { email: 'stranger@example.com', role: 'commenter' });
    const token = tokenFromMail(ctx, 'invite');
    const preview = await ctx.app.inject({ method: 'GET', url: `/api/auth/invites/${token}` });
    expect(preview.json().invite.accountExists).toBe(true);

    const noPw = await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${token}/accept`, payload: {} });
    expect([noPw.statusCode, noPw.json().error.message]).toEqual([400, 'Enter your password.']);

    const wrongPw = await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${token}/accept`, payload: { password: 'wrong-password' } });
    expect(wrongPw.statusCode).toBe(401);

    // signed in as that person: accepted straight away
    const ok = await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${token}/accept`, headers: { cookie: stranger.cookie }, payload: { as: stranger.id } });
    expect(ok.statusCode).toBe(200);
    commenter = { cookie: stranger.cookie, id: stranger.id };
    const list = await get('/api/projects', commenter.cookie);
    expect(list.json().projects[0].myRole).toBe('commenter');
  });

  it('refuses to invite an existing member, and inviting an address again changes its role', async () => {
    const dup = await post(`/api/projects/${projectId}/invites`, owner.cookie, { email: 'aaron@example.com', role: 'reader' });
    expect(dup.statusCode).toBe(409);

    ctx.mailer.clear();
    const first = await post(`/api/projects/${projectId}/invites`, owner.cookie, { email: 'reader@example.com', role: 'reader' });
    expect(first.statusCode).toBe(201);
    const firstToken = tokenFromMail(ctx, 'invite');
    const second = await post(`/api/projects/${projectId}/invites`, owner.cookie, { email: 'reader@example.com', role: 'commenter' });
    expect(second.statusCode).toBe(200);
    expect(second.json().invites.filter((i: { email: string }) => i.email === 'reader@example.com')).toHaveLength(1);
    expect(second.json().invites.find((i: { email: string }) => i.email === 'reader@example.com').role).toBe('commenter');
    expect(ctx.mailer.messages).toHaveLength(2);
    expect([first.json().again, second.json().again]).toEqual([false, true]);
    // the first link still works, and lets them in as what they are invited as now
    expect((await ctx.app.inject({ method: 'GET', url: `/api/auth/invites/${firstToken}` })).json().invite).toMatchObject({ state: 'open', role: 'commenter' });
  });

  it('resends and revokes pending invites', async () => {
    const detail = await get(`/api/projects/${projectId}`, owner.cookie);
    const invite = detail.json().project.invites.find((i: { email: string }) => i.email === 'reader@example.com');
    ctx.mailer.clear();
    const resend = await post(`/api/projects/${projectId}/invites/${invite.id}/resend`, owner.cookie);
    expect(resend.statusCode).toBe(200);
    expect(ctx.mailer.messages).toHaveLength(1);
    const token = tokenFromMail(ctx, 'invite');
    const revoke = await del(`/api/projects/${projectId}/invites/${invite.id}`, owner.cookie);
    expect(revoke.statusCode).toBe(200);
    expect(revoke.json().invites).toEqual([]);
    expect((await ctx.app.inject({ method: 'GET', url: `/api/auth/invites/${token}` })).json().invite).toMatchObject({ state: 'ended', project: null });
    expect((await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${token}/accept`, payload: { name: 'Rae', password: 'blue teapot' } })).statusCode).toBe(404);
  });

  it('rejects an expired invite with 410', async () => {
    ctx.mailer.clear();
    await post(`/api/projects/${projectId}/invites`, owner.cookie, { email: 'late@example.com', role: 'reader' });
    const token = tokenFromMail(ctx, 'invite');
    await ctx.db.query(`update invite_links set expires_at = now() - interval '1 minute' from invites i where i.id = invite_id and email = 'late@example.com'`);
    const preview = await ctx.app.inject({ method: 'GET', url: `/api/auth/invites/${token}` });
    expect(preview.json().invite.state).toBe('expired');
    const accept = await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${token}/accept`, payload: { name: 'Late', password: 'blue teapot' } });
    expect(accept.statusCode).toBe(410);
  });

  it('enforces the permissions table on the server', async () => {
    // Writer: can edit, cannot manage members or archive.
    expect((await patch(`/api/projects/${projectId}`, writer.cookie, { title: 'Night Shift (v2)' })).statusCode).toBe(200);
    expect((await post(`/api/projects/${projectId}/invites`, writer.cookie, { email: 'x@example.com', role: 'reader' })).statusCode).toBe(403);
    expect((await get(`/api/projects/${projectId}/invites`, writer.cookie)).statusCode).toBe(403);
    expect((await patch(`/api/projects/${projectId}/members/${commenter.id}`, writer.cookie, { role: 'reader' })).statusCode).toBe(403);
    expect((await post(`/api/projects/${projectId}/archive`, writer.cookie)).statusCode).toBe(403);
    // They came as a guest. Only the team starts projects.
    expect((await post(`/api/projects/${projectId}/duplicate`, writer.cookie)).json().error.code).toBe('team_only');
    await ctx.db.query(`update users set standing = 'team' where id = $1`, [writer.id]);
    expect((await post(`/api/projects/${projectId}/duplicate`, writer.cookie)).statusCode).toBe(201);

    // Commenter: can read, cannot edit.
    expect((await get(`/api/projects/${projectId}`, commenter.cookie)).statusCode).toBe(200);
    expect((await get(`/api/projects/${projectId}`, commenter.cookie)).json().project.invites).toEqual([]);
    expect((await patch(`/api/projects/${projectId}`, commenter.cookie, { title: 'nope' })).statusCode).toBe(403);
    expect((await post(`/api/projects/${projectId}/duplicate`, commenter.cookie)).statusCode).toBe(403);

    // Owner changes roles and removes people.
    const demote = await patch(`/api/projects/${projectId}/members/${commenter.id}`, owner.cookie, { role: 'reader' });
    expect(demote.statusCode).toBe(200);
    expect((await get(`/api/projects/${projectId}`, commenter.cookie)).json().project.myRole).toBe('reader');

    // Reader still reads but cannot edit.
    expect((await patch(`/api/projects/${projectId}`, commenter.cookie, { title: 'nope' })).statusCode).toBe(403);

    const remove = await del(`/api/projects/${projectId}/members/${commenter.id}`, owner.cookie);
    expect(remove.statusCode).toBe(200);
    expect((await get(`/api/projects/${projectId}`, commenter.cookie)).statusCode).toBe(404);
  });

  it('never leaves a project without an Owner', async () => {
    expect((await patch(`/api/projects/${projectId}/members/${owner.id}`, owner.cookie, { role: 'writer' })).statusCode).toBe(400);
    expect((await del(`/api/projects/${projectId}/members/${owner.id}`, owner.cookie)).statusCode).toBe(400);
    // promote the writer, then the original owner may step down
    expect((await patch(`/api/projects/${projectId}/members/${writer.id}`, owner.cookie, { role: 'owner' })).statusCode).toBe(200);
    expect((await patch(`/api/projects/${projectId}/members/${owner.id}`, owner.cookie, { role: 'writer' })).statusCode).toBe(200);
    expect((await get(`/api/projects/${projectId}`, owner.cookie)).json().project.myRole).toBe('writer');
    // and the new owner can hand it back
    expect((await patch(`/api/projects/${projectId}/members/${owner.id}`, writer.cookie, { role: 'owner' })).statusCode).toBe(200);
  });

  it('lets somebody leave a project', async () => {
    const leave = await del(`/api/projects/${projectId}/members/${writer.id}`, writer.cookie);
    // writer is currently an owner too (promoted above), so leaving is allowed only because another owner remains
    expect(leave.statusCode).toBe(204);
    expect((await get(`/api/projects/${projectId}`, writer.cookie)).statusCode).toBe(404);
  });
});

describe('scripts of projects', () => {
  it('are there from the beginning, and empty', async () => {
    const project = await createProject(ctx, owner.cookie, 'Fresh');
    expect(project).toMatchObject({ pageCount: 0, writtenBy: null, invites: [], edition: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(await storedText(ctx, project.id)).toBe('');
  });

  it('can come from a browser that still has one after a backup was put back', async () => {
    const lines = [
      { id: 'one', element: 'sceneHeading', runs: [{ text: 'int. kitchen - day' }] },
      { id: 'two', element: 'action', runs: [{ text: 'It ' }, { text: 'rains.', marks: ['bold'] }], ids: [[5, 0, 9]] },
      { id: 'two', element: 'action', runs: [] },
    ];
    const made = await post('/api/projects', stranger.cookie, { title: 'Night Shift', formatProfile: 'feature', lines });
    expect([made.statusCode, made.json().project.pageCount]).toEqual([201, 1]);
    expect((await ctx.live.read(made.json().project.id)).lines).toMatchObject([lines[0], { id: 'two', element: 'action', runs: lines[1]!.runs }]);
    for (const wrong of [[{ id: 'one', element: 'song', runs: [] }], [{ element: 'action' }], 'text']) {
      expect((await post('/api/projects', stranger.cookie, { title: 'Night Shift', formatProfile: 'feature', lines: wrong })).statusCode).toBe(400);
    }
  });

  it('can come from a file that somebody on the team has brought', async () => {
    const line = (text: string) => ({ id: 'one', element: 'action', runs: [{ text }] });
    const bring = (cookie: string, lines: unknown[], more = {}) => post('/api/projects', cookie, { title: 'Lighthouse', formatProfile: 'feature', headingSpace: 1, from: 'file', lines, ...more });
    const made = await bring(owner.cookie, [line('It rains.')], { titlePage: { title: 'LIGHTHOUSE', authors: 'Ann Other' } });
    expect([made.statusCode, made.json().project]).toEqual([201, expect.objectContaining({ title: 'Lighthouse', headingSpace: 1, pageCount: 1, myRole: 'owner', writtenBy: { credit: 'Written by', authors: 'Ann Other' } })]);
    expect(await ctx.live.read(made.json().project.id)).toMatchObject({ lines: [{ element: 'action', runs: [{ text: 'It rains.' }] }], titlePage: { title: 'LIGHTHOUSE', authors: 'Ann Other' } });

    // A guest can save a script that only their browser has, but not start a project with a file.
    const guest = await makeUser(ctx, 'guest@files.example.com', 'Gus', 'guest');
    const refused = await bring(guest.cookie, [line('It rains.')]);
    expect([refused.statusCode, refused.json().error.code]).toEqual([403, 'team_only']);

    // The page looks at the same limits before it sends anything.
    for (const [lines, status] of [
      [Array(SCRIPT_LIMITS.lines).fill(line('x')), 201],
      [Array(SCRIPT_LIMITS.lines + 1).fill(line('x')), 400],
      [[line('x'.repeat(SCRIPT_LIMITS.lineChars))], 201],
      [[line('x'.repeat(SCRIPT_LIMITS.lineChars + 1))], 400],
      [Array(20).fill(line('x'.repeat(SCRIPT_LIMITS.bytes / 20))), 413],
    ] as const) {
      expect((await bring(owner.cookie, lines as unknown[])).statusCode).toBe(status);
    }
  });

  it('can be saved by a guest ten times a day', async () => {
    const [guest, other] = [await makeUser(ctx, 'busy@files.example.com', 'Bea', 'guest'), await makeUser(ctx, 'calm@files.example.com', 'Cal', 'guest')];
    await makeUser(ctx, 'admin@files.example.com', 'Ada', 'admin');
    const save = (cookie: string) => post('/api/projects', cookie, { title: 'Mine', formatProfile: 'feature', lines: [{ id: 'one', element: 'action', runs: [{ text: 'It rains.' }] }] });
    // Also when all of them come at the same moment.
    const answers = (await Promise.all(Array.from({ length: 12 }, () => save(guest.cookie)))).map((res) => res.statusCode).toSorted();
    expect(answers).toEqual([...Array(10).fill(201), 429, 429]);
    expect((await save(guest.cookie)).json().error.message).toBe('You have saved 10 scripts since yesterday, and that is the most in one day. Keep this page open, and ask an administrator of Writers Room.');
    expect([(await save(other.cookie)).statusCode, (await save(owner.cookie)).statusCode]).toEqual([201, 201]);
    await ctx.db.query(`update projects set created_at = now() - interval '25 hours' where created_by = $1`, [guest.id]);
    expect((await save(guest.cookie)).statusCode).toBe(201);
  });

  it('are copied as they read right now, without their history', async () => {
    const project = await createProject(ctx, owner.cookie, 'Original');
    const page = await openPage(ctx, owner.cookie, project);
    page.write('INT. ROOM - DAY', 'A secret that was taken out again.', 'What is left.');
    page.write('INT. ROOM - DAY', 'What is left.');
    await until('the server has it', async () => (await ctx.live.read(project.id)).lines.length === 2);
    const copy = (await post(`/api/projects/${project.id}/duplicate`, owner.cookie)).json().project;
    expect(copy).toMatchObject({ title: 'Original (copy)', pageCount: 1, myRole: 'owner' });
    expect(copy.edition).not.toBe(project.edition);
    expect(await storedText(ctx, copy.id)).toBe('INT. ROOM - DAY / What is left.');
    const { rows } = await ctx.db.query('select state from project_docs where project_id = $1', [copy.id]);
    expect(rows[0].state.toString('latin1')).not.toContain('secret');
    expect((await get(`/api/projects/${copy.id}/snapshots`, owner.cookie)).json().snapshots).toEqual([]);
    page.close();
  });

  it('everybody who has one open hears of a new title', async () => {
    const project = await createProject(ctx, owner.cookie, 'Working title');
    await addMember(ctx, project.id, stranger.id, 'reader');
    const page = await openPage(ctx, stranger.cookie, project);
    expect((await patch(`/api/projects/${project.id}`, stranger.cookie, { title: 'Not theirs' })).statusCode).toBe(403);
    expect(page.heard('project')).toEqual([]);
    expect((await patch(`/api/projects/${project.id}`, owner.cookie, { title: 'Real title' })).json().project.title).toBe('Real title');
    await until('the page hears it', () => page.heard('project').length);
    expect((await get(`/api/projects/${project.id}`, stranger.cookie)).json().project.title).toBe('Real title');
    page.close();
  });

  it('have one address, however it is written, and no other', async () => {
    expect((await get(`/api/projects/${projectId.toUpperCase()}`, owner.cookie)).json().project.id).toBe(projectId);
    expect((await get('/api/projects/not-an-id', owner.cookie)).statusCode).toBe(404);
    expect((await get(`/api/projects/${projectId}x`, owner.cookie)).statusCode).toBe(404);
    expect((await get(`/api/projects/${projectId}/comments`, owner.cookie)).statusCode).toBe(200);
    expect((await patch(`/api/projects/${projectId}/members/nobody`, owner.cookie, { role: 'reader' })).statusCode).toBe(404);
  });
});

describe('invitations of people who have to go', () => {
  const people = async (...names: string[]) => Promise.all(names.map((name) => makeUser(ctx, `${name}@invites.example.com`, name)));
  const invite = (id: string, cookie: string, email: string) => post(`/api/projects/${id}/invites`, cookie, { email, role: 'writer' });
  const open = async (id: string, cookie: string) => (await get(`/api/projects/${id}/invites`, cookie)).json().invites.map(({ email }: { email: string }) => email).toSorted();

  it('are withdrawn: those to them, and those from them', async () => {
    const [ada, bob] = await people('ada', 'bob');
    const { id } = await createProject(ctx, ada!.cookie, 'Theirs');
    await ctx.db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, bob!.id]);
    await invite(id, ada!.cookie, 'from.ada@example.com');
    await invite(id, bob!.cookie, 'from.bob@example.com');
    // Bob is afraid of being removed and keeps a door open for himself.
    await ctx.db.query(`with made as (insert into invites (project_id, email, role, invited_by, expires_at) values ($1, $2, 'owner', $3, now() + interval '7 days') returning id)
      insert into invite_links (token_hash, invite_id, by_email, created_by, expires_at) select 'x', id, false, $3, now() + interval '7 days' from made`, [id, bob!.email, bob!.id]);
    expect(await open(id, ada!.cookie)).toEqual(['bob@invites.example.com', 'from.ada@example.com', 'from.bob@example.com']);

    const answer = await del(`/api/projects/${id}/members/${bob!.id}`, ada!.cookie);
    expect(answer.json().project.members.map(({ name }: { name: string }) => name)).toEqual(['ada']);
    expect(answer.json().project.invites.map(({ email }: { email: string }) => email)).toEqual(['from.ada@example.com']);
    expect(await open(id, ada!.cookie)).toEqual(['from.ada@example.com']);
  });

  it('also when they only stop being an Owner', async () => {
    const [cem, dora] = await people('cem', 'dora');
    const { id } = await createProject(ctx, cem!.cookie, 'Theirs');
    await ctx.db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, dora!.id]);
    await invite(id, dora!.cookie, 'from.dora@example.com');
    const token = tokenFromMail(ctx, 'invite');
    expect((await get(`/api/auth/invites/${token}`, '')).statusCode).toBe(200);
    const answer = await patch(`/api/projects/${id}/members/${dora!.id}`, cem!.cookie, { role: 'writer' });
    expect(answer.json().project.invites).toEqual([]);
    expect((await get(`/api/auth/invites/${token}`, '')).statusCode).toBe(404);
  });

  it('are not made any more, nor sent again, by somebody who has to go at that very moment', async () => {
    const [ida, jon] = await people('ida', 'jon');
    for (const again of [false, true]) {
      const { id } = await createProject(ctx, ida!.cookie, 'Theirs');
      await ctx.db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, jon!.id]);
      if (again) await invite(id, ida!.cookie, 'friend@example.com');
      const [pending] = (await get(`/api/projects/${id}/invites`, ida!.cookie)).json().invites;
      const { length } = ctx.mailer.messages;
      afterQuery(ctx, /as my_role/, async () => expect((await del(`/api/projects/${id}/members/${jon!.id}`, ida!.cookie)).statusCode).toBe(200));
      const res = again ? await post(`/api/projects/${id}/invites/${pending.id}/resend`, jon!.cookie) : await invite(id, jon!.cookie, 'friend@example.com');
      expect(res.statusCode).toBe(404);
      expect(ctx.mailer.messages).toHaveLength(length);
      expect(await open(id, ida!.cookie)).toEqual(again ? ['friend@example.com'] : []);
    }
  });

  it('stay as long as somebody else has invited the same person, but not the links of whoever has to go', async () => {
    const [kim, lou] = await people('kim', 'lou');
    const { id } = await createProject(ctx, kim!.cookie, 'Theirs');
    await ctx.db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, lou!.id]);
    const [{ id: pending }] = (await invite(id, kim!.cookie, 'friend@example.com')).json().invites;
    const kims = tokenFromMail(ctx, 'invite');
    await ctx.db.query(`update invite_links set expires_at = now() + interval '1 day' where invite_id = $1`, [pending]);
    const { invites, link } = (await post(`/api/projects/${id}/invites/${pending}/resend`, lou!.cookie)).json();
    expect(invites).toMatchObject([{ email: 'friend@example.com', invitedBy: { name: 'lou' }, linksBy: expect.arrayContaining([kim!.id, lou!.id]) }]);
    await del(`/api/projects/${id}/members/${lou!.id}`, kim!.cookie);
    const [left] = (await get(`/api/projects/${id}/invites`, kim!.cookie)).json().invites;
    expect(left).toMatchObject({ email: 'friend@example.com', invitedBy: { name: 'kim' }, linksBy: [kim!.id], expired: false });
    expect(Date.parse(left.expiresAt) - Date.now()).toBeLessThan(25 * 60 * 60_000);
    expect((await get(`/api/auth/invites/${link.split('/').pop()}`, '')).statusCode).toBe(404);
    expect((await get(`/api/auth/invites/${kims}`, '')).json().invite.state).toBe('open');
  });

  it('are not there when somebody was removed while they were inviting', async () => {
    const [mia, ned] = await people('mia', 'ned');
    for (let i = 0; i < 8; i++) {
      const { id } = await createProject(ctx, mia!.cookie, 'Theirs');
      await ctx.db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, ned!.id]);
      const inviting = Array.from({ length: 4 }, (_, n) => wait(n * 2).then(() => invite(id, ned!.cookie, `friend${n}@example.com`)));
      await Promise.all([...inviting, wait(i).then(() => del(`/api/projects/${id}/members/${ned!.id}`, mia!.cookie))]);
      expect(await open(id, mia!.cookie)).toEqual([]);
    }
  });

  it('end as well when somebody leaves by themselves: with a link of their own they could come back at any time', async () => {
    const [eve, finn] = await people('eve', 'finn');
    const { id } = await createProject(ctx, eve!.cookie, 'Theirs');
    await ctx.db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, finn!.id]);
    await invite(id, finn!.cookie, 'from.finn@example.com');
    expect((await del(`/api/projects/${id}/members/${finn!.id}`, finn!.cookie)).statusCode).toBe(204);
    expect(await open(id, eve!.cookie)).toEqual([]);
    expect((await del(`/api/projects/${id}/members/${finn!.id}`, eve!.cookie)).statusCode).toBe(404);
  });

  it('two Owners who remove each other at the same moment do not leave a project without one', async () => {
    const [gus, hana] = await people('gus', 'hana');
    for (let i = 0; i < 8; i++) {
      const { id } = await createProject(ctx, gus!.cookie, 'Theirs');
      await ctx.db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, hana!.id]);
      await Promise.all([del(`/api/projects/${id}/members/${hana!.id}`, gus!.cookie), patch(`/api/projects/${id}/members/${gus!.id}`, hana!.cookie, { role: 'reader' })]);
      const { rows } = await ctx.db.query(`select count(*)::int as n from project_members where project_id = $1 and role = 'owner'`, [id]);
      expect(rows[0].n).toBeGreaterThan(0);
    }
  });
});
