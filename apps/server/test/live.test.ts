import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { PAGE_RULES, type ProjectDetail } from '@writers-room/shared';
import { SCRIPT_FORMAT } from '@writers-room/shared/script';
import { addMember, afterQuery, createProject, createTestApp, makeUser, refuseQueries, signIn, confirmAddress, forgotPassword, until, wait, type TestContext, type TestUser } from './helpers';
import { openPage, Page, storedText, type PageOptions } from './page';

let ctx: TestContext;
let owner: TestUser;
let writer: TestUser;
let reader: TestUser;
let stranger: TestUser;
let project: ProjectDetail;
let pages: Page[] = [];

const open = async (user: TestUser | null, options?: PageOptions): Promise<Page> => {
  const page = await openPage(ctx, user && user.cookie, project, options);
  pages.push(page);
  return page;
};
const request = (user: TestUser, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  ctx.app.inject({ method, url, headers: { cookie: user.cookie }, ...(payload && { payload }) });
const membership = (user: TestUser) => `/api/projects/${project.id}/members/${user.id}`;
const everybodyLeft = () => until('nobody is connected any more', () => !ctx.live.presence([project.id])[project.id]);

beforeAll(async () => {
  ctx = await createTestApp();
  owner = await makeUser(ctx, 'owner@example.com', 'Olive Owner');
  writer = await makeUser(ctx, 'writer@example.com', 'Will Writer');
  reader = await makeUser(ctx, 'reader@example.com', 'Rae Reader');
  stranger = await makeUser(ctx, 'stranger@example.com', 'Sam Stranger');
  project = await createProject(ctx, owner.cookie, 'Together');
  await addMember(ctx, project.id, writer.id, 'writer');
  await addMember(ctx, project.id, reader.id, 'reader');
});
afterEach(async () => {
  for (const page of pages.splice(0)) page.close();
  await everybodyLeft();
});
afterAll(() => ctx.close());

describe('who is let in', () => {
  it('nobody without a session, without a role in the project, or for a project that is not there', async () => {
    expect((await open(null)).refused).toBe('signed-out');
    expect((await open(stranger)).refused).toBe('no-access');
    expect((await open(owner, { name: 'something' })).refused).toBe('not-in-backup');
  });

  it('nobody is told that they were removed when a backup was put back that does not have them, or the project', async () => {
    const before = { v: SCRIPT_FORMAT, rules: PAGE_RULES, edition: crypto.randomUUID() };
    expect((await open(stranger, { hello: before })).refused).toBe('not-in-backup');
    expect((await open(owner, { name: crypto.randomUUID() })).refused).toBe('not-in-backup');
  });

  it('the same id in capitals is not a second script', async () => {
    const page = await open(owner, { name: project.id.toUpperCase() });
    expect(page.refused).toBe('not-in-backup');
    expect(page.synced).toBe(0);
  });

  it('pages from before an update, and copies from before a backup was put back, are told so', async () => {
    expect((await open(owner, { hello: 'cookie' })).refused).toBe('update-required');
    // Somebody else has signed in with this browser. What this page has is not theirs.
    const hello = { v: SCRIPT_FORMAT, rules: PAGE_RULES, edition: project.edition };
    expect((await open(writer, { hello: { ...hello, user: owner.id } })).refused).toBe('other-person');
    expect((await open(writer, { hello: { ...hello, user: writer.id } })).refused).toBeNull();
    expect((await open(owner, { hello: { ...hello, v: SCRIPT_FORMAT - 1 } })).refused).toBe('update-required');
    // A page from before pages were broken in another way would show other page numbers than everybody else.
    expect((await open(owner, { hello: { ...hello, rules: undefined } })).refused).toBe('update-required');
    expect((await open(owner, { hello: { v: SCRIPT_FORMAT, rules: PAGE_RULES, edition: crypto.randomUUID() } })).refused).toBe('other-edition');
  });

  it('pages of other sites do not get a connection, although the browser sends the cookie along', async () => {
    const { default: WebSocket } = await import('ws');
    const answer = (headers: Record<string, string>) =>
      ctx.port().then(
        (port) =>
          new Promise<number>((resolve) => {
            const socket = new WebSocket(`ws://127.0.0.1:${port}/collab`, { headers });
            socket.on('unexpected-response', (_request, response) => resolve(response.statusCode!));
            socket.on('open', () => resolve(101));
            socket.on('error', () => undefined);
            setTimeout(() => socket.terminate(), 1_000).unref();
          }),
      );
    expect(await answer({ cookie: owner.cookie, origin: 'https://other.example.com' })).toBe(403);
    expect(await answer({ cookie: owner.cookie, origin: 'null' })).toBe(403);
    expect(await answer({ cookie: owner.cookie, origin: ctx.appOrigin })).toBe(101);
    expect(await answer({ cookie: owner.cookie, origin: `http://127.0.0.1:${await ctx.port()}` })).toBe(101);
  });
});

describe('writing together', () => {
  it('everybody has the same, and it is stored with its page count and who wrote last', async () => {
    const a = await open(owner);
    a.write('INT. KITCHEN - DAY');
    const b = await open(writer);
    expect(b.reads).toBe('INT. KITCHEN - DAY');
    b.add('From the second window.');
    await until('the words have arrived', () => a.reads === 'INT. KITCHEN - DAY / From the second window.');
    await until('it is stored', async () => (await storedText(ctx, project.id)) === a.reads);
    const [listed] = (await request(owner, 'GET', '/api/projects')).json().projects;
    expect(listed).toMatchObject({ pageCount: 1, lastEditedBy: { name: 'Will Writer' } });
  });

  it('readers see everything, and what they write goes nowhere', async () => {
    const w = await open(writer);
    const r = await open(reader);
    expect(r.reads).toBe(w.reads);
    expect(r.heard('role')).toEqual([{ type: 'role', role: 'reader' }]);
    r.add('sneaky');
    w.add('fair');
    await until('the reader has it', () => r.reads.includes('fair'));
    await until('it is stored', async () => (await storedText(ctx, project.id)).includes('fair'));
    expect(w.reads).not.toContain('sneaky');
    expect(await storedText(ctx, project.id)).not.toContain('sneaky');
  });

  it('what was written without a connection goes in when it is back', async () => {
    const a = await open(owner);
    const b = await open(writer);
    b.socket.disconnect();
    await until('the connection is gone', () => b.closed.length);
    b.add('written offline');
    a.add('written online meanwhile');
    await wait(100);
    expect(a.reads).not.toContain('written offline');
    void b.socket.connect();
    await until('both have both', () => a.reads === b.reads && a.reads.includes('written offline') && a.reads.includes('written online meanwhile'));
  });

  it('nothing gets lost when pages come and go quickly', async () => {
    const words = Array.from({ length: 40 }, (_, i) => `quick${i}.`);
    for (const word of words) {
      const page = await open(owner);
      expect(page.refused).toBeNull();
      page.add(word);
      page.mark(1);
      // Some leave as soon as they have written, some once it is stored.
      if (words.indexOf(word) % 3 === 0) await page.stored(1);
      else await wait(words.indexOf(word) % 7);
      page.close();
    }
    await everybodyLeft();
    await until('all of it is stored', async () => {
      const text = await storedText(ctx, project.id);
      return words.every((word) => text.includes(word));
    });
  });
});

describe('a brand new script', () => {
  it('is empty, and two people can begin at the same time', async () => {
    const fresh = await createProject(ctx, owner.cookie, 'New');
    await addMember(ctx, fresh.id, writer.id, 'writer');
    expect(await storedText(ctx, fresh.id)).toBe('');
    const [a, b] = [await openPage(ctx, owner.cookie, fresh), await openPage(ctx, writer.cookie, fresh)];
    expect(a.script.lines).toEqual([]);
    expect(Y.encodeStateAsUpdate(a.doc)).toEqual(new Uint8Array([0, 0]));
    a.write('INT. A - DAY');
    b.write('INT. B - DAY');
    await until('both have both', () => a.reads === b.reads && a.script.lines.length === 2);
    expect(a.texts.toSorted()).toEqual(['INT. A - DAY', 'INT. B - DAY']);
    a.close();
    b.close();
  });
});

describe('"Saved"', () => {
  it('is said when the words are in the database, not before', async () => {
    const page = await open(owner);
    page.mark(0);
    await until('there is an answer when nothing was written', () => page.savedUpTo === 0);
    page.add('Every word of this.');
    page.mark(1);
    page.add('And of this.');
    page.mark(2);
    await until('it is said to be saved', () => page.savedUpTo === 2);
    expect(await storedText(ctx, project.id)).toContain('Every word of this. / And of this.');
  });

  it('is only said for what came before the mark', async () => {
    const page = await open(owner);
    const release = await holdQueries(/update project_docs/);
    page.add('first');
    page.mark(1);
    await until('it is being stored', () => release.waiting());
    page.add('second');
    page.mark(2);
    await wait(50);
    expect(page.savedUpTo).toBe(-1);
    release();
    await until('the first is saved', () => page.savedUpTo >= 1);
    await until('the second is saved, too', () => page.savedUpTo === 2);
  });

  it('is not said while words from before the mark are still on their way', async () => {
    // Written without a connection. The mark is the first thing that gets through when it is back.
    const page = new Page(await ctx.port(), owner.cookie, project, {});
    pages.push(page);
    page.add('written on the train');
    page.mark(1);
    await until('the page has the script', () => page.synced);
    await wait(100);
    expect(page.savedUpTo).toBe(-1);
    page.mark(1);
    await until('it is said now', () => page.savedUpTo === 1);
    expect(await storedText(ctx, project.id)).toContain('written on the train');
  });

  it('is not said for words that did not get through, and what comes after them; the page sends them again', async () => {
    const page = await open(owner);
    page.lose('lost on the way');
    page.add('what came after it');
    page.mark(2);
    await until('it has connected again', () => page.synced === 2);
    expect(page.savedUpTo).toBe(-1);
    page.mark(2);
    await until('everything is stored', () => page.savedUpTo === 2);
    expect(await storedText(ctx, project.id)).toContain('lost on the way / what came after it');
  });

  it('is not said to somebody whose words are not taken', async () => {
    const r = await open(reader);
    r.add('sneaky');
    r.mark(1);
    await wait(200);
    expect(r.savedUpTo).toBe(-1);
    r.mark(0);
    await until('a reader who has not written gets an answer', () => r.savedUpTo === 0);
  });

  it('when storing fails everybody hears that, the words stay, and it is tried again', async () => {
    const a = await open(owner);
    const r = await open(reader);
    const repair = refuseQueries(ctx, /update project_docs/);
    a.add('while the disk is full');
    a.mark(1);
    await until('both hear it', () => a.heard('store-failed').length && r.heard('store-failed').length);
    expect(a.heard('saved')).toEqual([]);
    const health = await ctx.app.inject('/api/health');
    expect(health.statusCode).toBe(503);
    expect(health.json()).toEqual({ ok: false, problems: [expect.stringContaining('cannot be stored')] });
    // Everybody leaves, and somebody else comes: the words are still there.
    a.close();
    r.close();
    await everybodyLeft();
    await wait(100);
    const w = await open(writer);
    expect(w.reads).toContain('while the disk is full');
    w.mark(0);
    await until('this page hears it, too', () => w.heard('store-failed').length);
    repair();
    await until('it is stored by itself', () => w.savedUpTo === 0);
    expect(await storedText(ctx, project.id)).toContain('while the disk is full');
    expect((await ctx.app.inject('/api/health')).statusCode).toBe(200);
    expect(ctx.complaints.splice(0).every((line) => /could not be stored.*no space left on device$/.test(line))).toBe(true);
  });

  it('when everybody has left before it could be stored, it is stored later', async () => {
    const a = await open(owner);
    const repair = refuseQueries(ctx, /update project_docs/);
    a.add('the last words of the evening');
    await until('it has failed', () => ctx.live.failing);
    a.close();
    await everybodyLeft();
    await wait(200);
    repair();
    await until('it works again', () => !ctx.live.failing);
    expect(await storedText(ctx, project.id)).toContain('the last words of the evening');
    ctx.complaints.length = 0;
  });
});

describe('ending somebody’s access', () => {
  const endsWith = async (page: Page, reason: string, end: () => Promise<unknown>) => {
    await end();
    page.add('after the end');
    await until('the page hears it', () => page.heard('ended').length);
    expect(page.heard('ended')).toEqual([{ type: 'ended', reason }]);
    await until('the connection is closed', () => page.closed.length);
    // The page would not try again. This one does, and is not let in.
    await until('it is refused', () => page.refused === reason);
    await wait(100);
    expect(await storedText(ctx, project.id)).not.toContain('after the end');
  };

  it('removing somebody ends it at once, in every window they have', async () => {
    const [first, second] = [await open(writer), await open(writer)];
    const o = await open(owner);
    await endsWith(first, 'no-access', () => request(owner, 'DELETE', membership(writer)));
    expect(second.heard('ended')).toHaveLength(1);
    o.add('the others write on');
    await until('that is stored', async () => (await storedText(ctx, project.id)).includes('the others write on'));
    await addMember(ctx, project.id, writer.id, 'writer');
  });

  it('removing somebody also reaches a page that is being let in at that moment', async () => {
    afterQuery(ctx, /d\.edition\s+from sessions/, () => request(owner, 'DELETE', membership(writer)));
    const page = await open(writer);
    await until('the page hears it', () => page.heard('ended').length);
    expect(page.heard('ended')).toEqual([{ type: 'ended', reason: 'no-access' }]);
    await until('the connection is closed', () => page.closed.length);
    await addMember(ctx, project.id, writer.id, 'writer');
  });

  it('a page hears it when the project is gone, or this person, because a backup was put back', async () => {
    const lost = await createProject(ctx, owner.cookie, 'Newer than the backup');
    const [here, there] = [await openPage(ctx, owner.cookie, lost), await open(writer)];
    pages.push(here);
    await ctx.db.query('delete from projects where id = $1', [lost.id]);
    await ctx.db.query('delete from project_members where user_id = $1', [writer.id]);
    await ctx.db.query('update project_docs set edition = gen_random_uuid() where project_id = $1', [project.id]);
    await ctx.live.recheck();
    for (const page of [here, there]) {
      await until('the page hears it', () => page.heard('ended').length);
      expect(page.heard('ended')).toEqual([{ type: 'ended', reason: 'not-in-backup' }]);
    }
    await ctx.db.query('update project_docs set edition = $2 where project_id = $1', [project.id, project.edition]);
    await addMember(ctx, project.id, writer.id, 'writer');
  });

  it('leaving a project ends it, too', async () => {
    const page = await open(writer);
    await endsWith(page, 'no-access', () => request(writer, 'DELETE', membership(writer)));
    await addMember(ctx, project.id, writer.id, 'writer');
  });

  it('signing out ends it in the windows of that session only', async () => {
    const other = { ...writer, cookie: await signIn(ctx, writer.email) };
    const [here, there] = [await open(other), await open(writer)];
    await endsWith(here, 'signed-out', () => request(other, 'POST', '/api/auth/sign-out'));
    there.add('still here');
    there.mark(1);
    await until('the other window goes on', () => there.savedUpTo === 1);
  });

  it('a new password ends it everywhere', async () => {
    const page = await open(writer);
    await confirmAddress(ctx, writer.email);
    const token = await forgotPassword(ctx, writer.email);
    await endsWith(page, 'signed-out', () => ctx.app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { token, password: 'another-password' } }));
    writer = { ...writer, cookie: await signIn(ctx, writer.email, 'another-password') };
  });

  it('a new role counts at once, in both directions', async () => {
    const page = await open(writer);
    await request(owner, 'PATCH', membership(writer), { role: 'commenter' });
    await until('the page hears it', () => page.heard('role').at(-1)?.role === 'commenter');
    page.add('no longer allowed');
    await wait(150);
    expect(await storedText(ctx, project.id)).not.toContain('no longer allowed');
    expect(page.closed).toEqual([]);

    const again = await open(writer);
    await request(owner, 'PATCH', membership(writer), { role: 'writer' });
    await until('the page hears it', () => again.heard('role').at(-1)?.role === 'writer');
    again.add('allowed again');
    await again.stored(1);
    expect(await storedText(ctx, project.id)).toContain('allowed again');
  });

  it('words that were not taken do not keep later ones out', async () => {
    const page = await open(writer);
    await request(owner, 'PATCH', membership(writer), { role: 'reader' });
    // The page does not know that yet.
    page.add('Too late, or too early.');
    page.mark(1);
    await until('the page hears it', () => page.heard('role').at(-1)?.role === 'reader');
    await wait(100);
    expect(page.savedUpTo).toBe(-1);
    // It was a mistake.
    await request(owner, 'PATCH', membership(writer), { role: 'writer' });
    await until('the page hears it', () => page.heard('role').at(-1)?.role === 'writer');
    page.write(...page.texts.slice(0, -1), 'Too late, or too early. And on.');
    await page.stored(2);
    expect(await storedText(ctx, project.id)).toContain('Too late, or too early. And on.');
  });

  it('several changes one right after the other end with the last one', async () => {
    const page = await open(writer);
    const roles = ['reader', 'writer', 'commenter', 'writer', 'reader'];
    await Promise.all(roles.map((role) => request(owner, 'PATCH', membership(writer), { role })));
    const now = (await ctx.db.query('select role from project_members where user_id = $1 and project_id = $2', [writer.id, project.id])).rows[0].role;
    await until('the page has heard the last one', () => page.heard('role').at(-1)?.role === now);
    await wait(100);
    expect(page.heard('role').at(-1)?.role).toBe(now);
    await request(owner, 'PATCH', membership(writer), { role: 'writer' });
  });
});

describe('who is here', () => {
  const seenBy = (page: Page) => [...page.provider.awareness!.getStates().values()].filter((state) => state.user);

  it('the server says who somebody is, whatever their page says', async () => {
    const a = await open(owner);
    const w = await open(writer);
    w.provider.awareness!.setLocalState({ user: { id: owner.id, name: 'Olive Owner', color: 'red' }, cursor: { anchor: 'x' }, more: 'x'.repeat(5_000) });
    await until('the owner sees somebody', () => seenBy(a).length);
    expect(seenBy(a)).toEqual([{ user: { id: writer.id, name: 'Will Writer', color: writer.colour }, cursor: null }]);
    const cursor = { anchor: { left: [1, 2], right: null }, head: { left: null, right: [3, 4] } };
    w.provider.awareness!.setLocalState({ user: null, cursor });
    await until('the caret is there', () => seenBy(a)[0]?.cursor);
    expect(seenBy(a)).toEqual([{ user: { id: writer.id, name: 'Will Writer', color: writer.colour }, cursor }]);
  });

  it('nobody can speak for another page or make it disappear', async () => {
    const a = await open(owner);
    a.provider.awareness!.setLocalState({ cursor: null });
    const w = await open(writer);
    await until('the writer sees the owner', () => seenBy(w).length === 1);
    // A page that claims to be the owner's: the same number, a newer state.
    const fake = await open(reader, { client: a.doc.clientID });
    for (let i = 0; i < 5; i++) fake.provider.awareness!.setLocalState({ user: { name: 'Somebody' }, cursor: null });
    fake.provider.awareness!.setLocalState(null);
    await wait(150);
    expect(seenBy(w).map(({ user }) => user.name)).toEqual(['Olive Owner']);
  });

  it('somebody who connects again keeps their caret when the old connection closes', async () => {
    const a = await open(owner);
    const before = await open(writer, { client: 77 });
    before.provider.awareness!.setLocalState({ cursor: null });
    await until('the owner sees them', () => seenBy(a).length === 1);
    const after = await open(writer, { client: 77 });
    // The new page has heard of its own number from the old one, so it counts on from there.
    after.provider.awareness!.setLocalState({ cursor: null });
    after.provider.awareness!.setLocalState({ cursor: null });
    await wait(50);
    before.socket.destroy();
    await wait(150);
    expect(seenBy(a).map(({ user }) => user.name)).toEqual(['Will Writer']);
  });

  it('the dashboard shows it to members only', async () => {
    await open(writer);
    const presence = async (user: TestUser) => (await request(user, 'GET', '/api/presence')).json().presence;
    expect((await presence(owner))[project.id]).toEqual([{ id: writer.id, name: 'Will Writer', avatarUrl: null, colour: writer.colour }]);
    expect(await presence(stranger)).toEqual({});
  });
});

describe('when a backup was put back', () => {
  it('pages that still have the script from before are told so, and do not get into the new one', async () => {
    const page = await open(owner);
    const before = page.reads;
    await ctx.db.query('update project_docs set edition = gen_random_uuid() where project_id = $1', [project.id]);
    page.add('belongs to the script from before');
    await until('the page hears it', () => page.heard('ended').length);
    expect(page.heard('ended')).toEqual([{ type: 'ended', reason: 'other-edition' }]);
    page.close();
    await everybodyLeft();
    expect(await storedText(ctx, project.id)).toBe(before);
    project = (await request(owner, 'GET', `/api/projects/${project.id}`)).json().project;
    let fresh = await open(owner);
    // As long as the script from before is not put away yet, a page has to try again.
    for (; fresh.refused; fresh = await open(owner)) {
      expect(fresh.refused).toBe('permission-denied');
      await wait(20);
    }
    expect(fresh.reads).toBe(before);
  });

  it('at the very moment when somebody opens the script, it is not mixed with the one from before', async () => {
    const old = project;
    afterQuery(ctx, /d\.edition\s+from sessions/, () => ctx.db.query('update project_docs set edition = gen_random_uuid() where project_id = $1', [project.id]));
    const page = await open(owner);
    await until('the page hears it', () => page.heard('ended').length);
    expect(page.heard('ended')).toEqual([{ type: 'ended', reason: 'other-edition' }]);
    expect(page.reads).toBe('');
    page.close();
    await everybodyLeft();
    project = (await request(owner, 'GET', `/api/projects/${project.id}`)).json().project;
    expect(project.edition).not.toBe(old.edition);
  });

  it('a page with the new edition waits until the old script is put away', async () => {
    const old = await open(owner);
    await ctx.db.query('update project_docs set edition = gen_random_uuid() where project_id = $1', [project.id]);
    project = (await request(owner, 'GET', `/api/projects/${project.id}`)).json().project;
    const first = await open(writer);
    expect(first.refused).toBe('permission-denied');
    await until('the old page hears it', () => old.heard('ended').length);
    old.close();
    await everybodyLeft();
    await until('the new one gets in', async () => (await open(writer)).synced);
    expect(ctx.complaints.splice(0)).toEqual([]);
  });
});

/** Statements like this wait until the returned function is called. */
async function holdQueries(like: RegExp): Promise<(() => void) & { waiting: () => number }> {
  const { query } = ctx.db;
  let waiting = 0;
  let go!: () => void;
  const gate = new Promise<void>((resolve) => (go = resolve));
  const held = async (...args: Parameters<typeof query>) => {
    if (like.test(String(args[0]))) {
      waiting++;
      await gate;
    }
    return query.apply(ctx.db, args) as unknown;
  };
  ctx.db.query = held as unknown as typeof query;
  const release = () => {
    ctx.db.query = query;
    go();
  };
  return Object.assign(release, { waiting: () => waiting });
}

describe('two servers at the same time, as in the middle of some updates', () => {
  it('do not write over what people have written on the other one', async () => {
    const other = await createTestApp({ keepData: true });
    try {
      const olive = await open(owner);
      const will = await openPage(other, writer.cookie, project);
      pages.push(will);
      let n = 0;
      const write = async (page: Page, text: string) => {
        page.add(text);
        await page.stored(++n);
        expect(await storedText(ctx, project.id)).toContain(text);
      };
      await write(olive, 'Olive one.');
      await write(will, 'Will one.');
      expect(await storedText(ctx, project.id)).toContain('Olive one.');
      expect(will.texts).toContain('Olive one.');
      await write(olive, 'Olive two.');
      await write(olive, 'Olive three.');
      await write(will, 'Will two.');
      const text = await storedText(ctx, project.id);
      for (const words of ['Olive one.', 'Will one.', 'Olive two.', 'Olive three.', 'Will two.']) expect(text.split(words)).toHaveLength(2);
      expect(will.reads).toBe(text);
      will.close();
    } finally {
      await other.close();
    }
  });
});

describe('now and then', () => {
  it('looks whether everybody may still be here, whoever took it away from them', async () => {
    const own = await createTestApp({ keepData: true, live: { checkEvery: 50 } });
    try {
      const [ann, ben] = [await makeUser(own, 'ann1@example.com', 'Ann'), await makeUser(own, 'ben1@example.com', 'Ben')];
      const theirs = await createProject(own, ann.cookie);
      await addMember(own, theirs.id, ben.id, 'writer');
      const [a, b] = [await openPage(own, ann.cookie, theirs), await openPage(own, ben.cookie, theirs)];
      await own.db.query('delete from project_members where user_id = $1', [ben.id]);
      await until('Ben hears it', () => b.heard('ended').length);
      expect(b.heard('ended')[0]!.reason).toBe('no-access');
      await own.db.query(`update sessions set expires_at = now() where user_id = $1`, [ann.id]);
      await until('Ann hears it', () => a.heard('ended').length);
      expect(a.heard('ended')[0]!.reason).toBe('signed-out');
      a.close();
      b.close();
    } finally {
      await own.close();
    }
  });

  it('lets everybody stay when the database cannot be asked', async () => {
    const own = await createTestApp({ keepData: true, live: { checkEvery: 50 } });
    try {
      const ann = await makeUser(own, 'ann2@example.com', 'Ann');
      const theirs = await createProject(own, ann.cookie);
      const a = await openPage(own, ann.cookie, theirs);
      const repair = refuseQueries(own, /from unnest/);
      await until('it has tried', () => own.complaints.length > 1);
      repair();
      a.add('and writes on');
      await a.stored(1);
      expect(a.closed).toEqual([]);
      expect(new Set(own.complaints.splice(0))).toEqual(new Set(['It could not be looked up whether everybody may still be here: no space left on device']));
      a.close();
    } finally {
      await own.close();
    }
  });
});

describe('stopping', () => {
  it('stores what is open, and what was written a moment ago', async () => {
    const own = await createTestApp({ keepData: true, live: { debounce: 60_000, maxDebounce: 60_000 } });
    const ann = await makeUser(own, 'ann3@example.com', 'Ann');
    const [first, second] = [await createProject(own, ann.cookie, 'First'), await createProject(own, ann.cookie, 'Second')];
    const [a, b] = [await openPage(own, ann.cookie, first), await openPage(own, ann.cookie, second)];
    a.add('in the first script');
    b.add('in the second script');
    a.mark(1);
    b.mark(1);
    await until('the words have arrived', async () => (await own.live.read(first.id)).lines.length && (await own.live.read(second.id)).lines.length);
    expect(await storedText(own, first.id)).toBe('');
    // Not all of these arrive before the connection is closed. What arrives is stored.
    a.add('and one more');
    await own.live.stop();
    expect(await storedText(own, first.id)).toMatch(/^in the first script( \/ and one more)?$/);
    expect(await storedText(own, second.id)).toBe('in the second script');
    await until('the pages were let go', () => a.closed.length && b.closed.length);
    a.close();
    b.close();
    await own.close();
  });

  it('does not wait for ever for a database that is gone', async () => {
    const own = await createTestApp({ keepData: true });
    const ann = await makeUser(own, 'ann4@example.com', 'Ann');
    const theirs = await createProject(own, ann.cookie);
    const a = await openPage(own, ann.cookie, theirs);
    const repair = refuseQueries(own, /update project_docs|insert into snapshots/);
    a.add('not stored');
    await until('it has failed', () => own.live.failing);
    const start = Date.now();
    await own.live.stop(2_500);
    expect(Date.now() - start).toBeLessThan(3_000);
    expect(own.complaints.at(-1)).toMatch(/The last words .* could not be stored/);
    own.complaints.length = 0;
    repair();
    a.close();
    await own.close();
  });
});
