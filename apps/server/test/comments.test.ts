import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommentThread, ProjectDetail } from '@writers-room/shared';
import { idToText } from '@writers-room/shared/script';
import { addMember, createProject, createTestApp, makeUser, until, wait, type TestContext, type TestUser } from './helpers';
import { openPage, type Page } from './page';

let ctx: TestContext;
let owner: TestUser;
let writer: TestUser;
let commenter: TestUser;
let reader: TestUser;
let stranger: TestUser;
let project: ProjectDetail;
let projectId: string;

beforeAll(async () => {
  ctx = await createTestApp();
  owner = await makeUser(ctx, 'owner@example.com', 'Owner');
  writer = await makeUser(ctx, 'writer@example.com', 'Writer');
  commenter = await makeUser(ctx, 'commenter@example.com', 'Commenter');
  reader = await makeUser(ctx, 'reader@example.com', 'Reader');
  stranger = await makeUser(ctx, 'stranger@example.com', 'Stranger');
  project = await createProject(ctx, owner.cookie, 'Notes');
  projectId = project.id;
  await addMember(ctx, projectId, writer.id, 'writer');
  await addMember(ctx, projectId, commenter.id, 'commenter');
  await addMember(ctx, projectId, reader.id, 'reader');
});
afterAll(() => ctx.close());

const get = (url: string, cookie: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie } });
const post = (url: string, cookie: string, payload?: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url, headers: { cookie }, payload });
const patch = (url: string, cookie: string, payload?: Record<string, unknown>) => ctx.app.inject({ method: 'PATCH', url, headers: { cookie }, payload });
const del = (url: string, cookie: string) => ctx.app.inject({ method: 'DELETE', url, headers: { cookie } });
const anchor = { anchorStart: idToText([1, 2]), anchorEnd: idToText([1, 13]), quotedText: 'pours coffee' };

describe('comment threads', () => {
  let threadId: string;

  it('a Commenter can start a thread and mention a member, who gets a notification', async () => {
    const res = await post(`/api/projects/${projectId}/comments`, commenter.cookie, { ...anchor, body: 'Too early for coffee? @Writer', mentions: [writer.id, stranger.id] });
    expect(res.statusCode).toBe(201);
    const t = res.json().thread;
    threadId = t.id;
    expect(t.status).toBe('open');
    expect(t.quotedText).toBe('pours coffee');
    expect(t.comments).toHaveLength(1);
    expect(t.comments[0].mentions).toEqual([writer.id]); // the stranger is not a member, so dropped
    const n = await get('/api/notifications', writer.cookie);
    expect(n.json().unread).toBe(1);
    expect(n.json().notifications[0]).toMatchObject({ type: 'mention', payload: { projectId, threadId, actor: { name: 'Commenter' } } });
    expect((await get('/api/notifications', stranger.cookie)).json().unread).toBe(0);
  });

  it('replies notify the thread participants, and mentions take precedence', async () => {
    const res = await post(`/api/projects/${projectId}/comments/${threadId}/replies`, writer.cookie, { body: 'Never too early. @Owner thoughts?', mentions: [owner.id] });
    expect(res.statusCode).toBe(201);
    expect(res.json().thread.comments).toHaveLength(2);
    const c = await get('/api/notifications', commenter.cookie);
    expect(c.json().notifications[0]).toMatchObject({ type: 'reply', payload: { threadId, actor: { name: 'Writer' } } });
    const o = await get('/api/notifications', owner.cookie);
    expect(o.json().notifications[0].type).toBe('mention');
    expect(o.json().unread).toBe(1);
    // the author of the reply gets nothing
    expect((await get('/api/notifications', writer.cookie)).json().unread).toBe(1); // still only the earlier mention
  });

  it('marks notifications read', async () => {
    const before = await get('/api/notifications', owner.cookie);
    const id = before.json().notifications[0].id;
    expect((await post('/api/notifications/read', owner.cookie, { ids: [id] })).statusCode).toBe(200);
    expect((await get('/api/notifications', owner.cookie)).json().unread).toBe(0);
    await post('/api/notifications/read', commenter.cookie, {});
    expect((await get('/api/notifications', commenter.cookie)).json().unread).toBe(0);
  });

  it('resolves and reopens', async () => {
    const r = await patch(`/api/projects/${projectId}/comments/${threadId}`, owner.cookie, { status: 'resolved' });
    expect(r.statusCode).toBe(200);
    expect(r.json().thread.status).toBe('resolved');
    expect(r.json().thread.resolvedBy.name).toBe('Owner');
    const o = await patch(`/api/projects/${projectId}/comments/${threadId}`, commenter.cookie, { status: 'open' });
    expect(o.json().thread.status).toBe('open');
    expect(o.json().thread.resolvedBy).toBeNull();
  });

  it('lets authors edit and delete their own comments, and Owners delete anyone\'s', async () => {
    const list = await get(`/api/projects/${projectId}/comments`, owner.cookie);
    const thread = list.json().threads.find((t: { id: string }) => t.id === threadId);
    const [first, second] = thread.comments;
    expect((await patch(`/api/projects/${projectId}/comments/${threadId}/replies/${second.id}`, commenter.cookie, { body: 'x' })).statusCode).toBe(403);
    const edited = await patch(`/api/projects/${projectId}/comments/${threadId}/replies/${second.id}`, writer.cookie, { body: 'Never too early, edited.' });
    expect(edited.statusCode).toBe(200);
    expect(edited.json().thread.comments[1]).toMatchObject({ body: 'Never too early, edited.' });
    expect(edited.json().thread.comments[1].editedAt).not.toBeNull();
    expect((await del(`/api/projects/${projectId}/comments/${threadId}/replies/${first.id}`, writer.cookie)).statusCode).toBe(403);
    expect((await del(`/api/projects/${projectId}/comments/${threadId}/replies/${second.id}`, owner.cookie)).statusCode).toBe(200);
    const d = await del(`/api/projects/${projectId}/comments/${threadId}/replies/${first.id}`, commenter.cookie);
    expect(d.statusCode).toBe(200);
    expect(d.json().thread).toBeNull(); // last comment gone: thread removed
    expect((await get(`/api/projects/${projectId}/comments`, owner.cookie)).json().threads).toEqual([]);
  });

  it('attaches to other words, for everybody', async () => {
    const thread: CommentThread = (await post(`/api/projects/${projectId}/comments`, commenter.cookie, { ...anchor, body: 'Which coffee?' })).json().thread;
    const other = { anchorStart: idToText([7, 1]), anchorEnd: idToText([7, 4]), quotedText: 'mug' };
    const url = `/api/projects/${projectId}/comments/${thread.id}`;
    expect((await patch(url, reader.cookie, other)).statusCode).toBe(403);
    expect((await patch(url, owner.cookie, { anchorStart: other.anchorStart })).statusCode).toBe(400);
    expect((await patch(url, owner.cookie, other)).json().thread).toMatchObject({ ...other, status: 'open' });
    await del(`${url}/replies/${thread.comments[0]!.id}`, owner.cookie);
  });

  it('validates input', async () => {
    expect((await post(`/api/projects/${projectId}/comments`, owner.cookie, { ...anchor, body: '   ' })).statusCode).toBe(400);
    expect((await post(`/api/projects/${projectId}/comments`, owner.cookie, { body: 'no anchors' })).statusCode).toBe(400);
    expect((await post(`/api/projects/${projectId}/comments`, owner.cookie, { ...anchor, anchorEnd: 'AAED', body: 'hi' })).statusCode).toBe(400);
    expect((await post(`/api/projects/${projectId}/comments/00000000-0000-0000-0000-000000000000/replies`, owner.cookie, { body: 'hi' })).statusCode).toBe(404);
  });
});

describe('the permissions table, enforced by the server', () => {
  const table = [
    ['owner', true, true, true, true, true],
    ['writer', true, true, true, true, false],
    ['commenter', true, true, false, false, false],
    ['reader', true, false, false, false, false],
  ] as const;

  for (const [role, canRead, canComment, canEdit, canDuplicate, canManage] of table) {
    it(`${role}: read ${canRead}, comment ${canComment}, edit ${canEdit}, duplicate ${canDuplicate}, manage ${canManage}`, async () => {
      const cookie = { owner, writer, commenter, reader }[role].cookie;
      const ok = (code: number, allowed: boolean) => expect(allowed ? code < 300 : code === 403, `${role} got ${code}`).toBe(true);
      ok((await get(`/api/projects/${projectId}`, cookie)).statusCode, canRead);
      ok((await get(`/api/projects/${projectId}/comments`, cookie)).statusCode, canRead);
      ok((await get(`/api/projects/${projectId}/snapshots`, cookie)).statusCode, canRead);
      ok((await post(`/api/projects/${projectId}/comments`, cookie, { ...anchor, body: 'hello' })).statusCode, canComment);
      ok((await patch(`/api/projects/${projectId}`, cookie, { title: 'Notes' })).statusCode, canEdit);
      ok((await post(`/api/projects/${projectId}/duplicate`, cookie)).statusCode, canDuplicate);
      ok((await get(`/api/projects/${projectId}/invites`, cookie)).statusCode, canManage);
      ok((await post(`/api/projects/${projectId}/archive`, cookie)).statusCode, canManage);
      if (canManage) await post(`/api/projects/${projectId}/unarchive`, cookie);

      const page = await openPage(ctx, cookie, project);
      expect(Boolean(page.synced)).toBe(canRead);
      page.add(`written by the ${role}`);
      await wait(100);
      expect((await ctx.live.read(projectId)).lines.some(({ runs }) => runs[0]?.text === `written by the ${role}`)).toBe(canEdit);
      page.close();
    });
  }

  it('non-members get 404 everywhere', async () => {
    expect((await get(`/api/projects/${projectId}/comments`, stranger.cookie)).statusCode).toBe(404);
    expect((await post(`/api/projects/${projectId}/comments`, stranger.cookie, { ...anchor, body: 'x' })).statusCode).toBe(404);
  });
});

describe('comments whose words are gone', () => {
  const threads = async (): Promise<CommentThread[]> => (await get(`/api/projects/${projectId}/comments`, owner.cookie)).json().threads;
  const comment = async (page: Page, row: number, from: number, to: number, body: string): Promise<CommentThread> =>
    (await post(`/api/projects/${projectId}/comments`, owner.cookie, { ...page.anchors(row, from, to), body })).json().thread;
  const everybodyLeft = () => until('nobody is connected any more', () => !ctx.live.presence([projectId])[projectId]);

  it('find them again when somebody typed or pasted them anew', async () => {
    const page = await openPage(ctx, owner.cookie, project);
    page.write('INT. CAFE - DAY', 'Ann pours coffee into a mug.', 'Ben waits.', 'It rains.');
    page.mark(1);
    await until('it is stored', () => page.savedUpTo === 1);
    const [long, short, twice] = [await comment(page, 1, 4, 16, 'long'), await comment(page, 2, 0, 3, 'short'), await comment(page, 3, 3, 8, 'twice')];
    expect([long, short, twice].map(({ quotedText }) => quotedText)).toEqual(['pours coffee', 'Ben', 'rains']);
    // The lines go, and other lines with the same words come.
    page.write('INT. CAFE - DAY');
    page.add('It rains.').add('BEN waits.').add('And it rains.').add('Ann  POURS coffee into a mug.');
    page.mark(2);
    await until('it is stored', () => page.savedUpTo === 2);
    page.close();
    await everybodyLeft();
    await until('the comments have been looked after', async () => (await threads()).find(({ id }) => id === long.id)!.anchorStart !== long.anchorStart);
    const again = await openPage(ctx, owner.cookie, project);
    const now = Object.fromEntries((await threads()).map(({ id, anchorStart, anchorEnd }) => [id, { anchorStart, anchorEnd }]));
    const { quotedText: _a, ...coffee } = again.anchors(4, 5, 17);
    const { quotedText: _b, ...ben } = again.anchors(2, 0, 3);
    expect(now[long.id]).toEqual(coffee);
    expect(now[short.id]).toEqual(ben);
    // There are two of these, and nobody knows which one was meant.
    expect(now[twice.id]).toEqual({ anchorStart: twice.anchorStart, anchorEnd: twice.anchorEnd });
    again.close();
    await everybodyLeft();
  });
});
