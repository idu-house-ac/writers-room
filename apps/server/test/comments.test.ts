import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommentThread, ProjectDetail } from '@writers-room/shared';
import { idToText } from '@writers-room/shared/script';
import { addMember, afterQuery, createProject, createTestApp, makeUser, until, wait, type TestContext, type TestUser } from './helpers';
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

  it('replies are nothing to somebody who is not in the project any more', async () => {
    const former = await makeUser(ctx, 'former@example.com', 'Former');
    await addMember(ctx, projectId, former.id, 'commenter');
    const { thread } = (await post(`/api/projects/${projectId}/comments`, former.cookie, { ...anchor, body: 'Is this right?' })).json();
    expect((await del(`/api/projects/${projectId}/members/${former.id}`, owner.cookie)).statusCode).toBe(200);
    const res = await post(`/api/projects/${projectId}/comments/${thread.id}/replies`, writer.cookie, { body: 'The end is a secret. @Former', mentions: [former.id] });
    expect(res.statusCode).toBe(201);
    expect((await get('/api/notifications', former.cookie)).json().notifications.map(({ type }: { type: string }) => type)).toEqual(['removed']);
    await ctx.db.query('delete from comment_threads where id = $1', [thread.id]);
  });

  it('what somebody was told in the project and has not read yet is gone when they are', async () => {
    const former = await makeUser(ctx, 'removed@example.com', 'Removed');
    await addMember(ctx, projectId, former.id, 'commenter');
    const { thread } = (await post(`/api/projects/${projectId}/comments`, writer.cookie, { ...anchor, body: 'The killer is the gardener. @Removed', mentions: [former.id] })).json();
    const bell = async () => {
      const { notifications, unread } = (await get('/api/notifications', former.cookie)).json();
      return [unread, notifications.map(({ type }: { type: string }) => type)];
    };
    expect(await bell()).toEqual([1, ['mention']]);
    await del(`/api/projects/${projectId}/members/${former.id}`, owner.cookie);
    expect(await bell()).toEqual([1, ['removed']]);
    await ctx.db.query('delete from comment_threads where id = $1', [thread.id]);
  });

  it('the bell shows how a comment begins, and never half an emoji', async () => {
    const body = `${'x'.repeat(139)}🎬 and more`;
    const { statusCode, json } = await post(`/api/projects/${projectId}/comments`, owner.cookie, { ...anchor, body, mentions: [writer.id] });
    expect(statusCode).toBe(201);
    const { id } = json().thread;
    expect((await post(`/api/projects/${projectId}/comments/${id}/replies`, writer.cookie, { body })).statusCode).toBe(201);
    for (const { cookie } of [writer, owner]) expect((await get('/api/notifications', cookie)).json().notifications[0].payload.excerpt).toBe(`${'x'.repeat(139)}🎬`);
    await ctx.db.query('delete from comment_threads where id = $1', [id]);
    await ctx.db.query(`delete from notifications where payload->>'threadId' = $1`, [id]);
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

  let version: string;
  beforeAll(async () => {
    version = (await post(`/api/projects/${projectId}/snapshots`, owner.cookie, { name: 'First draft' })).json().snapshots[0].id;
  });

  for (const [role, canRead, canComment, canEdit, canDuplicate, canManage] of table) {
    it(`${role}: read ${canRead}, comment ${canComment}, edit ${canEdit}, duplicate ${canDuplicate}, manage ${canManage}`, async () => {
      const cookie = { owner, writer, commenter, reader }[role].cookie;
      const ok = (code: number, allowed: boolean) => expect(allowed ? code < 300 : code === 403, `${role} got ${code}`).toBe(true);
      ok((await get(`/api/projects/${projectId}`, cookie)).statusCode, canRead);
      ok((await get(`/api/projects/${projectId}/comments`, cookie)).statusCode, canRead);
      ok((await get(`/api/projects/${projectId}/snapshots`, cookie)).statusCode, canComment);
      ok((await get(`/api/projects/${projectId}/snapshots/${version}`, cookie)).statusCode, canComment);
      ok((await post(`/api/projects/${projectId}/snapshots/${version}/restore`, cookie)).statusCode, canEdit);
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
    await page.stored(1);
    const [long, short, twice] = [await comment(page, 1, 4, 16, 'long'), await comment(page, 2, 0, 3, 'short'), await comment(page, 3, 3, 8, 'twice')];
    expect([long, short, twice].map(({ quotedText }) => quotedText)).toEqual(['pours coffee', 'Ben', 'rains']);
    // The lines go, and other lines with the same words come.
    page.write('INT. CAFE - DAY');
    page.add('It rains.').add('BEN waits.').add('And it rains.').add('Ann  POURS coffee into a mug.');
    await page.stored(2);
    page.close();
    await everybodyLeft();
    // They are moved one after the other, and one of them not at all.
    await until('the comments have been looked after', async () => {
      const now = await threads();
      return [long, short].every((thread) => now.find(({ id }) => id === thread.id)!.anchorStart !== thread.anchorStart);
    });
    await wait(100);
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

  it.each<[string, (page: Page) => ReturnType<Page['anchors']>]>([
    ['were there all along, in a script that has only just been written', (page) => page.anchors(4, 0, 15)],
    ['are there, while their own have not reached the server yet', () => ({ anchorStart: idToText([77, 3]), anchorEnd: idToText([77, 17]), quotedText: 'Something moves' })],
  ])('do not go to words that %s', async (_which, wordsOf) => {
    const theirs = await createProject(ctx, owner.cookie);
    const page = await openPage(ctx, owner.cookie, theirs);
    page.write('Something moves.', 'Ann looks up.', 'It is quiet.', 'Ben waits.', 'Something moves.');
    await page.stored(1);
    const url = `/api/projects/${theirs.id}/comments`;
    const made = (await post(url, owner.cookie, { ...wordsOf(page), body: 'What is it?' })).json().thread as CommentThread;
    page.keep((row) => row < 4);
    await page.stored(2);
    page.close();
    await until('nobody is connected any more', () => !ctx.live.presence([theirs.id])[theirs.id]);
    await wait(200);
    const [now] = (await get(url, owner.cookie)).json().threads as CommentThread[];
    expect(now).toMatchObject({ anchorStart: made.anchorStart, anchorEnd: made.anchorEnd });
  });

  it.each(['made', 'attached'])('do not go to words that were there already, when their own go in the moment in which they are %s', async (which) => {
    const theirs = await createProject(ctx, owner.cookie);
    const url = `/api/projects/${theirs.id}/comments`;
    const page = await openPage(ctx, owner.cookie, theirs);
    await page.write('It is quiet.').stored(1);
    const earlier = which === 'made' ? null : ((await post(url, owner.cookie, { ...page.anchors(0, 0, 5), body: 'Is it?' })).json().thread as CommentThread);
    await page.add('Something moves.').add('Something moves.').stored(2);
    const { quotedText, ...there } = page.anchors(2, 0, 15);
    // The line is gone before the server looks after the comments.
    afterQuery(ctx, /into comment_threads|update comment_threads/, async () => {
      page.keep((row) => row < 2);
      await wait(100);
    });
    if (earlier) await patch(`${url}/${earlier.id}`, owner.cookie, { ...there, quotedText });
    else await post(url, owner.cookie, { ...there, quotedText, body: 'What is it?' });
    page.close();
    await until('nobody is connected any more', () => !ctx.live.presence([theirs.id])[theirs.id]);
    await wait(200);
    expect((await get(url, owner.cookie)).json().threads).toMatchObject([there]);
  });
});

describe('comments whose words go while somebody is writing', () => {
  let own: TestContext;
  let ann: TestUser;
  beforeAll(async () => {
    own = await createTestApp({ keepData: true, live: { checkEvery: 20 } });
    ann = await makeUser(own, 'ann@example.com', 'Ann');
  });
  afterAll(() => own.close());

  /** A script with these lines, open in front of Ann. */
  const write = async (...lines: string[]) => {
    const theirs = await createProject(own, ann.cookie);
    const page = await openPage(own, ann.cookie, theirs);
    page.write(...lines);
    await page.stored(1);
    const url = `/api/projects/${theirs.id}/comments`;
    const ask = async (method: 'GET' | 'POST' | 'PATCH', at = '', payload?: object) => (await own.app.inject({ method, url: `${url}${at}`, headers: { cookie: ann.cookie }, ...(payload && { payload }) })).json();
    return {
      page,
      comment: async (anchors: ReturnType<Page['anchors']>) => ((await ask('POST', '', { ...anchors, body: 'What is it?' })) as { thread: CommentThread }).thread.id,
      attach: (id: string, anchors: ReturnType<Page['anchors']>) => ask('PATCH', `/${id}`, anchors),
      anchor: async () => {
        const [thread] = ((await ask('GET')) as { threads: CommentThread[] }).threads;
        return { anchorStart: thread!.anchorStart, anchorEnd: thread!.anchorEnd };
      },
      /** Until the comments have been looked after twice, and nothing has changed since. Lines come with that. */
      looks: async () => {
        const { query } = own.db;
        let n = 0;
        own.db.query = ((...args: Parameters<typeof query>) => {
          if (/from comment_threads where/.test(String(args[0]))) n++;
          return query.apply(own.db, args);
        }) as unknown as typeof query;
        await until('the comments have been looked after twice', () => {
          page.add(' ');
          return n > 1;
        });
        own.db.query = query;
        await wait(100);
      },
    };
  };

  it('do not go to the same words in another scene', async () => {
    const { page, comment, anchor, looks } = await write('INT. KITCHEN - DAY', 'Ann cooks.', 'EXT. STREET - DAY', 'Ben runs.', 'INT. KITCHEN - DAY', 'Ben eats.');
    const { quotedText, ...first } = page.anchors(0, 0, 18);
    await comment({ ...first, quotedText });
    await looks();
    // The scene goes. The other one, which reads the same, was there all the time.
    page.keep((line) => line > 1);
    await looks();
    expect(page.texts.slice(0, 4)).toEqual(['EXT. STREET - DAY', 'Ben runs.', 'INT. KITCHEN - DAY', 'Ben eats.']);
    expect(await anchor()).toEqual(first);
    // Somebody types it once more. Then that is where it belongs.
    page.add('Int. kitchen - day');
    const { quotedText: _, ...there } = page.anchors(page.texts.length - 1, 0, 18);
    await until('the comment is there', async () => (await anchor()).anchorStart !== first.anchorStart);
    expect(await anchor()).toEqual(there);
    page.close();
  });

  it('do not go to a short word that is written somewhere else', async () => {
    const { page, comment, anchor, looks } = await write('INT. CAFE - DAY', 'Cat hums.', ...Array.from({ length: 12 }, (_, i) => `Line ${i}.`));
    const { quotedText, ...first } = page.anchors(1, 0, 3);
    await comment({ ...first, quotedText });
    page.keep((line) => line !== 1);
    await looks();
    page.add('Cat sleeps.');
    await looks();
    expect(await anchor()).toEqual(first);
    page.close();
  });

  it('do not go to words that were there already when somebody attached them to others', async () => {
    const { page, comment, attach, anchor, looks } = await write('Something moves.', 'It is quiet.');
    const id = await comment(page.anchors(0, 0, 15));
    page.keep((line) => line > 0);
    await looks();
    // Twice, so that nobody knows which one is meant.
    page.add('Something moves.').add('Something moves.');
    await looks();
    const { quotedText, ...second } = page.anchors(page.texts.indexOf('Something moves.'), 0, 15);
    expect(await anchor()).not.toEqual(second);
    await attach(id, { ...second, quotedText });
    expect(await anchor()).toEqual(second);
    page.keep((line) => line !== page.texts.indexOf('Something moves.'));
    expect(page.texts.filter((text) => text === 'Something moves.')).toHaveLength(1);
    await looks();
    expect(await anchor()).toEqual(second);
    page.close();
  });
});
