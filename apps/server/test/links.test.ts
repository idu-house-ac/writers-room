// Reading links: who may make and end them, when they end by themselves, and that nothing but the script goes out.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_TITLE_PAGE, type Notification, type ProjectDetail, type ProjectSummary, type ReadingScript, type ReadLink, type SnapshotSummary } from '@writers-room/shared';
import { EXAMPLE_VALUES, loadConfig } from '../src/config';
import { idOf, keyOf } from '../src/links';
import { Press } from '../src/pdf/press';
import { Shelf, Together } from '../src/shelf';
import { addMember, createProject, createTestApp, makeUser, TEST_DATABASE_URL, until, whileChanging, type TestContext, type TestUser } from './helpers';
import { openPage } from './page';

const SECRET = 'test-secret-test-secret-test-secret';
const configWith = (SESSION_SECRET: string) => loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL, SESSION_SECRET }, () => undefined);
const TITLE_PAGE = { ...EMPTY_TITLE_PAGE, title: 'The Long Way', authors: 'Ada Example', draft: 'Second draft', contact: 'ada@agency.example' };

let ctx: TestContext;
let ada: TestUser;
let ben: TestUser;
let wren: TestUser;
let boss: TestUser;
let project: ProjectDetail;

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'HEAD';
const send = (user: TestUser | null, method: Method, url: string, payload?: object) => ctx.app.inject({ method, url: `/api${url}`, ...(user && { headers: { cookie: user.cookie } }), ...(payload && { payload }) });
const USUAL = { reader: 'Dana Reed', reads: 'now', titlePage: true, watermark: null, buttons: true, lasts: 'month' };
const make = (user: TestUser | null, choices: object = {}, id = project.id) => send(user, 'POST', `/projects/${id}/links`, { ...USUAL, ...choices });
/** The key of a new link. */
async function keyFor(user: TestUser, choices: object = {}, id = project.id): Promise<string> {
  const res = await make(user, choices, id);
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json().link.address as string).split('/read/')[1]!;
}
const read = (key: string) => send(null, 'GET', `/read/${key}`);
const answerTo = async (key: string): Promise<ReadingScript> => (await read(key)).json();
/** 200, or why not. */
const opens = async (key: string): Promise<string> => {
  const res = await read(key);
  return res.statusCode === 200 ? 'yes' : `${res.statusCode} ${res.json().error.code}`;
};
const links = async (user = ada, id = project.id): Promise<ReadLink[]> => (await send(user, 'GET', `/projects/${id}/links`)).json().links;
const detail = async (who: TestUser) => (await send(who, 'GET', `/projects/${project.id}`)).json().project as ProjectDetail;
const textOf = ({ lines }: ReadingScript) => lines.map(({ runs }) => runs.map(({ text }) => text).join('')).join(' / ');

beforeAll(async () => {
  ctx = await createTestApp();
  ada = await makeUser(ctx, 'ada@example.com', 'Ada Obi');
  ben = await makeUser(ctx, 'ben@example.com', 'Ben');
  wren = await makeUser(ctx, 'wren@example.com', 'Wren', 'guest');
  boss = await makeUser(ctx, 'boss@example.com', 'Boss', 'admin');
});
afterAll(() => ctx.close());

/** One of Ada and Ben, with a few lines and a title page. Wren writes in it. */
beforeEach(async () => {
  const lines = [
    { id: 'l1', element: 'sceneHeading', runs: [{ text: 'INT. ROOM - DAY' }] },
    { id: 'l2', element: 'action', runs: [{ text: 'Rain ' }, { text: 'falls', marks: ['bold', 'italic'] }, { text: '.' }] },
  ];
  const made = await send(ada, 'POST', '/projects', { title: 'Working title 7', formatProfile: 'feature', headingSpace: 1, lines, titlePage: TITLE_PAGE });
  project = made.json().project;
  await ctx.db.query('update users set closed_at = null');
  await ctx.db.query(`update users set standing = 'team' where id = $1`, [ben.id]);
  await addMember(ctx, project.id, ben.id, 'owner');
  await addMember(ctx, project.id, wren.id, 'writer');
});

describe('the key in the address', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const config = configWith(SECRET);

  it('is bound to the link and to the secret of this server', () => {
    const key = keyOf(config, id);
    expect(key).toMatch(/^0f8fad5bd9cb469fa16570867728950e[a-z2-7]{26}$/);
    expect(idOf(config, key)).toBe(id);
    // Some programs write everything in capitals.
    expect(idOf(config, key.toUpperCase())).toBe(id);
    for (let i = 0; i < key.length; i++) expect(idOf(config, key.slice(0, i) + (key[i] === '3' ? '4' : '3') + key.slice(i + 1)), `sign ${i}`).toBeNull();
    for (const wrong of ['', id, key.slice(0, -1), `${key}a`, key.slice(0, 32), `${key.slice(0, 57)}é`]) expect(idOf(config, wrong)).toBeNull();
    expect(idOf(configWith('another-secret-another-secret'), key)).toBeNull();
  });

  it('does not exist as long as everybody can read the secret', () => {
    const example = configWith(EXAMPLE_VALUES.SESSION_SECRET);
    expect(idOf(example, keyOf(example, id))).toBeNull();
  });
});

describe('making a link', () => {
  it('is for Owners only, and so is everything else that is done with one', async () => {
    const reader = await makeUser(ctx, `r${project.id}@example.com`, 'Rio', 'guest');
    await addMember(ctx, project.id, reader.id, 'reader');
    const stranger = await makeUser(ctx, `s${project.id}@example.com`, 'Stranger');
    await keyFor(ada);
    const [{ id }] = (await links()) as [ReadLink];
    const all: [Method, string, object?][] = [['GET', ''], ['POST', '', USUAL], ['DELETE', `/${id}`], ['POST', `/${id}/renew`], ['GET', `/${id}/address`]];
    for (const [method, rest, payload] of all) {
      const answers = await Promise.all([wren, reader, stranger, null].map((who) => send(who, method, `/projects/${project.id}/links${rest}`, payload)));
      expect(answers.map(({ statusCode }) => statusCode), `${method} ${rest}`).toEqual([403, 403, 404, 401]);
    }
    // Nor do the others hear that there are any.
    expect([(await detail(wren)).links, (await detail(wren)).readers]).toEqual([[], undefined]);
    expect([(await detail(ben)).links.length, (await detail(ben)).readers]).toEqual([1, ['Dana Reed']]);
    const listed = ((await send(wren, 'GET', '/projects')).json().projects as ProjectSummary[]).find((one) => one.id === project.id);
    expect(listed).not.toHaveProperty('readers');
  });

  it('keeps the script as it is right now, whatever is written afterwards', async () => {
    const page = await openPage(ctx, ada.cookie, project);
    page.add('Written just now.');
    await until('it has arrived', async () => (await ctx.live.read(project.id)).lines.length === 3);
    const key = await keyFor(ada, { reader: '  Dana \n Reed ' });
    page.add('Written later.');
    await until('it has arrived', async () => (await ctx.live.read(project.id)).lines.length === 4);
    const answer = await answerTo(key);
    expect(textOf(answer)).toBe('INT. ROOM - DAY / Rain falls. / Written just now.');
    // The draft says for whom it was, and that is only for the project.
    expect([answer.draft, answer.newest]).toEqual([null, false]);
    const { snapshots } = (await send(ada, 'GET', `/projects/${project.id}/snapshots`)).json() as { snapshots: SnapshotSummary[] };
    expect(snapshots.filter(({ kind }) => kind === 'named').map(({ name }) => name)).toEqual(['Sent to Dana Reed']);
    expect(await links()).toMatchObject([{ state: 'works', reader: 'Dana Reed', draft: { name: 'Sent to Dana Reed' }, createdBy: { name: 'Ada Obi' }, opened: 0, openedAt: null }]);
    page.close();
  });

  it('keeps its title and its pages too, unless it shows the newest script', async () => {
    const bare = (await send(ada, 'POST', '/projects', { title: 'The Long Night', formatProfile: 'feature', headingSpace: 2, lines: [{ id: 'l1', element: 'action', runs: [{ text: 'Rain.' }] }] })).json().project as ProjectDetail;
    const [now, newest] = [await keyFor(ada, {}, bare.id), await keyFor(ada, { reads: 'newest' }, bare.id)];
    await send(ada, 'PATCH', `/projects/${bare.id}`, { title: 'Dana said no', headingSpace: 1 });
    expect(await answerTo(now)).toMatchObject({ title: 'The Long Night', setup: { formatProfile: 'feature', headingSpace: 2 } });
    expect(await answerTo(newest)).toMatchObject({ title: 'Dana said no', setup: { formatProfile: 'feature', headingSpace: 1 } });
  });

  it('is refused with a name across the pages that would be a row of boxes', async () => {
    for (const wrong of ['漢字', 'שלום', 'Dana 漢']) expect((await make(ada, { watermark: wrong })).json().error.message, wrong).toBe('The PDF has no typeface for some letters of the name across the pages. Write it in Latin letters.');
    for (const right of ['Žofie Ọlá', 'Ελένη', 'Дарья', 'Dana 🎬', '👩\u200d💻 Dana']) expect((await make(ada, { watermark: right })).statusCode, right).toBe(201);
    // On the screen every browser has typefaces of its own.
    expect((await make(ada, { watermark: '漢字', buttons: false })).statusCode).toBe(201);
  });

  it('shows a named draft of this very project, and no other version', async () => {
    const draftOf = async (id: string) => {
      await send(ada, 'POST', `/projects/${id}/snapshots`, { name: 'First draft' });
      const { snapshots } = (await send(ada, 'GET', `/projects/${id}/snapshots?list=named`)).json() as { snapshots: SnapshotSummary[] };
      return snapshots[0]!.id;
    };
    const other = await createProject(ctx, ada.cookie, 'Other');
    const [draft, theirs] = [await draftOf(project.id), await draftOf(other.id)];
    await ctx.db.query(`insert into snapshots (project_id, content_hash, page_count, kind, lines) select project_id, 'x', 1, 'auto', lines from snapshots where id = $1`, [draft]);
    const { rows } = await ctx.db.query<{ id: string }>(`select id from snapshots where project_id = $1 and kind = 'auto'`, [project.id]);
    for (const wrong of [theirs, rows[0]!.id]) expect((await make(ada, { reads: 'draft', draft: wrong })).statusCode).toBe(404);
    for (const wrong of ['abc', undefined]) expect((await make(ada, { reads: 'draft', draft: wrong })).json().error.message).toBe('Choose the draft that they read.');
    expect(await answerTo(await keyFor(ada, { reads: 'draft', draft }))).toMatchObject({ draft: 'First draft', newest: false });
    // The table does not take one either.
    await expect(ctx.db.query(`update read_links set snapshot_id = $1 where snapshot_id is not null`, [theirs])).rejects.toThrow(/foreign key/);
  });

  it('says what is missing or too long', async () => {
    const said = async (choices: object) => (await make(ada, choices)).json().error.message as string;
    expect(await said({ reader: '  ' })).toBe('Say for whom the link is.');
    expect(await said({ reader: 'x'.repeat(101) })).toContain('at most 100 characters');
    expect(await said({ watermark: 'x'.repeat(61) })).toContain('at most 60 characters');
    expect((await make(ada, { lasts: 'century' })).statusCode).toBe(400);
    expect(await links()).toEqual([]);
  });

  it('leaves nothing behind when its maker is removed at this very moment', async () => {
    const res = await whileChanging(
      ctx,
      async (tx) => {
        await tx.query('select 1 from projects where id = $1 for update', [project.id]);
        await tx.query('delete from project_members where project_id = $1 and user_id = $2', [project.id, ben.id]);
      },
      () => make(ben, { reads: 'newest' }),
    );
    expect(res.statusCode).toBe(404);
    expect((await ctx.db.query('select from read_links where project_id = $1', [project.id])).rowCount).toBe(0);
  });
});

describe('what a reader gets', () => {
  /** The names of all fields, however deep. */
  const fieldsOf = (value: unknown, at = ''): string[] =>
    Array.isArray(value) ? value.flatMap((one) => fieldsOf(one, `${at}[]`)) : value && typeof value === 'object' ? Object.entries(value).flatMap(([name, one]) => [`${at}.${name}`, ...fieldsOf(one, `${at}.${name}`)]) : [];

  it('is the script and nothing else', async () => {
    const page = await openPage(ctx, wren.cookie, project);
    page.add('A secret that was taken out again.').add('It stays.');
    await until('it has arrived', async () => (await ctx.live.read(project.id)).lines.length === 4);
    const thread = await send(wren, 'POST', `/projects/${project.id}/comments`, { ...page.anchors(3, 0, 2), body: 'Between us: too long.' });
    expect(thread.statusCode).toBe(201);
    page.keep((row) => row !== 2);
    await until('it has arrived', async () => (await ctx.live.read(project.id)).lines.length === 3);
    const { rows: ids } = await ctx.db.query<{ id: string }>(
      `select id::text from users union select id::text from snapshots union select id::text from read_links union select id::text from comment_threads union select edition::text from project_docs union select id::text from projects`,
    );
    const lineIds = (await ctx.live.read(project.id)).lines.map(({ id }) => id!);

    for (const reads of ['now', 'newest']) {
      const res = await read(await keyFor(ada, { reads, watermark: 'Copy of D.R.' }));
      expect(res.statusCode).toBe(200);
      const answer = res.json() as ReadingScript;
      expect([...new Set(fieldsOf(answer))].sort()).toEqual(
        [
          '.title', '.from', '.draft', '.newest', '.changedAt', '.lines', '.titlePage', '.setup', '.watermark', '.buttons',
          '.lines[].element', '.lines[].runs', '.lines[].runs[].text', '.lines[].runs[].marks',
          ...['title', 'credit', 'authors', 'basedOn', 'draft', 'date', 'contact'].map((field) => `.titlePage.${field}`),
          '.setup.formatProfile', '.setup.headingSpace',
        ].sort(),
      );
      expect(answer).toMatchObject({ title: 'The Long Way', from: 'Ada Obi', draft: null, newest: reads === 'newest', titlePage: TITLE_PAGE, setup: { formatProfile: 'feature', headingSpace: 1 }, watermark: 'Copy of D.R.', buttons: true });
      expect(answer.lines).toEqual([
        { element: 'sceneHeading', runs: [{ text: 'INT. ROOM - DAY' }] },
        { element: 'action', runs: [{ text: 'Rain ' }, { text: 'falls', marks: ['bold', 'italic'] }, { text: '.' }] },
        { element: 'action', runs: [{ text: 'It stays.' }] },
      ]);
      for (const hidden of ['secret', 'Between us', 'Wren', 'Ben', 'Dana', 'Working title', '@example.com', ...lineIds]) expect(res.body).not.toContain(hidden);
      for (const { id } of ids) expect(res.body).not.toContain(id);
    }
    page.close();
  });

  it('has the title page only when the Owner wants it', async () => {
    const res = await read(await keyFor(ada, { titlePage: false }));
    expect(res.json()).toMatchObject({ title: 'The Long Way', titlePage: null });
    expect(res.body).not.toContain('agency');
    const bare = await createProject(ctx, ada.cookie, 'Bare');
    expect(await answerTo(await keyFor(ada, {}, bare.id))).toMatchObject({ title: 'Bare', titlePage: null, lines: [] });
  });

  it('comes without a cookie, is stored nowhere, and does not put off the end of a session', async () => {
    const key = await keyFor(ada);
    await ctx.db.query(`update sessions set last_seen_at = now() - interval '2 days', expires_at = now() + interval '3 days' where user_id = $1`, [ada.id]);
    const end = async () => (await ctx.db.query<{ expires_at: Date }>('select expires_at from sessions where user_id = $1 order by expires_at', [ada.id])).rows;
    const before = await end();
    for (const [method, url] of [['GET', `/read/${key}`], ['GET', `/read/${key}/pdf`], ['POST', `/read/${key}/opened`], ['GET', '/read/wrong'], ['GET', '/read/wrong/pdf']] as const) {
      const { headers } = await send(ada, method, url);
      expect(headers, url).not.toHaveProperty('set-cookie');
      expect(headers, url).toMatchObject({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow, noarchive', 'referrer-policy': 'same-origin' });
    }
    expect(await end()).toEqual(before);
    for (const url of [`/read/${key}`, `/read/${key}/pdf`]) expect((await send(null, 'HEAD', url)).statusCode).toBe(404);
  });

  it('is always the newest one when that was chosen, and is worked out only once for each', async () => {
    const key = await keyFor(ada, { reads: 'newest' });
    const spy = vi.spyOn(ctx.live, 'read');
    expect(textOf(await answerTo(key))).toBe('INT. ROOM - DAY / Rain falls.');
    await answerTo(key);
    expect(spy).toHaveBeenCalledTimes(1);

    const page = await openPage(ctx, wren.cookie, project);
    page.add('More.');
    // At once, and not only when it is stored: that is when the database says that something has changed.
    await until('it has arrived', () => ctx.live.markOf(project.id)?.endsWith(' 0') === false);
    expect(textOf(await answerTo(key))).toBe('INT. ROOM - DAY / Rain falls. / More.');
    await page.stored(1);
    await answerTo(key);
    spy.mockClear();
    await answerTo(key);
    await answerTo(key);
    expect(spy).not.toHaveBeenCalled();
    // What only the settings say counts as well.
    await send(ada, 'PATCH', `/projects/${project.id}`, { headingSpace: 2 });
    expect((await answerTo(key)).setup.headingSpace).toBe(2);
    await ctx.db.query(`update users set name = 'Ada B. Obi' where id = $1`, [ada.id]);
    expect((await answerTo(key)).from).toBe('Ada B. Obi');
    await ctx.db.query(`update users set name = 'Ada Obi' where id = $1`, [ada.id]);

    // Open, closed and open again, with as many changes as the first time.
    page.close();
    await until('nobody is in it', () => ctx.live.markOf(project.id) === null);
    expect(textOf(await answerTo(key))).toBe('INT. ROOM - DAY / Rain falls. / More.');
    const again = await openPage(ctx, wren.cookie, project);
    again.keep((row) => row < 2);
    await until('it is in the answer', async () => textOf(await answerTo(key)) === 'INT. ROOM - DAY / Rain falls.');
    again.close();
    spy.mockRestore();
  });
});

describe('a link ends', () => {
  const news = async (user: TestUser) => {
    const { notifications } = (await send(user, 'GET', '/notifications')).json() as { notifications: Notification[] };
    return notifications.filter(({ type, payload }) => type === 'links_ended' && payload.projectId === project.id).map(({ payload }) => payload);
  };

  it('when an Owner stops it, also one that another Owner has made', async () => {
    const key = await keyFor(ada);
    expect(await opens(key)).toBe('yes');
    const [{ id }] = (await links()) as [ReadLink];
    const res = await send(ben, 'DELETE', `/projects/${project.id}/links/${id}`);
    expect(res.json().links).toMatchObject([{ state: 'stopped', stoppedBy: { name: 'Ben' }, endedAt: expect.any(String) as string }]);
    expect(await opens(key)).toBe('410 ended');
    // It stays as it was when it is stopped once more.
    await send(ada, 'DELETE', `/projects/${project.id}/links/${id}`);
    expect(await links()).toMatchObject([{ state: 'stopped', stoppedBy: { name: 'Ben' } }]);
    for (const [method, rest] of [['GET', 'address'], ['POST', 'renew']] as const) expect((await send(ada, method, `/projects/${project.id}/links/${id}/${rest}`)).statusCode).toBe(409);
    const other = await createProject(ctx, ada.cookie, 'Other');
    expect((await send(ada, 'DELETE', `/projects/${other.id}/links/${id}`)).statusCode).toBe(404);
  });

  it('when its time is over, and whoever made it can go on with the same address', async () => {
    const key = await keyFor(ada, { lasts: 'week' });
    const [{ id, expiresAt }] = (await links()) as [ReadLink];
    // Two days longer than the week, so that the day that the list says is a whole one, also for a reader far away.
    expect(Date.parse(expiresAt!) - Date.now()).toBeGreaterThan(8.9 * 86_400_000);
    expect(Date.parse(expiresAt!) - Date.now()).toBeLessThan(9.1 * 86_400_000);
    await ctx.db.query(`update read_links set expires_at = now() - interval '1 minute' where id = $1`, [id]);
    expect(await opens(key)).toBe('410 ended');
    expect(await links()).toMatchObject([{ state: 'over', canRenew: true, stoppedBy: null, endedAt: expect.any(String) as string }]);
    expect((await send(ada, 'GET', `/projects/${project.id}/links/${id}/address`)).json().error.code).toBe('over');
    expect((await send(ben, 'POST', `/projects/${project.id}/links/${id}/renew`)).json().error.message).toBe('Only Ada Obi, who has made this link, can do that. Make one of your own.');
    const renewed = (await send(ada, 'POST', `/projects/${project.id}/links/${id}/renew`)).json().links as ReadLink[];
    expect(renewed).toMatchObject([{ state: 'works', endedAt: null }]);
    expect(Date.parse(renewed[0]!.expiresAt!) - Date.now()).toBeGreaterThan(28.9 * 86_400_000);
    expect(await opens(key)).toBe('yes');
    // One without an end does not get one by that.
    await keyFor(ada, { lasts: 'always' });
    const [always] = (await links()) as [ReadLink];
    await send(ada, 'POST', `/projects/${project.id}/links/${always.id}/renew`);
    expect(await links()).toMatchObject([{ expiresAt: null, state: 'works' }, { reader: 'Dana Reed' }]);
  });

  it('gives its address only to whoever has made it', async () => {
    const key = await keyFor(ada);
    const [{ id }] = (await links()) as [ReadLink];
    expect((await send(ada, 'GET', `/projects/${project.id}/links/${id}/address`)).json()).toEqual({ address: `http://localhost:5173/read/${key}` });
    const theirs = await send(ben, 'GET', `/projects/${project.id}/links/${id}/address`);
    expect([theirs.statusCode, theirs.body.includes(key.slice(32))]).toEqual([403, false]);
    expect(JSON.stringify(await links(ben))).not.toContain(key.slice(32));
  });

  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cli = (...args: string[]) => promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: root, env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL, SESSION_SECRET: SECRET, NODE_ENV: 'test' } });
  const member = (id: string) => `/projects/${project.id}/members/${id}`;
  /** Only somebody on the team can be an Owner. */
  const teamAgain = async () => {
    await send(boss, 'PATCH', `/people/${ben.id}`, { standing: 'team' });
    await send(ada, 'PATCH', member(ben.id), { role: 'owner' });
  };
  const ways: [string, () => PromiseLike<unknown>, { adaHears: boolean; back: () => PromiseLike<unknown> }][] = [
    ['gets another role', () => send(ada, 'PATCH', member(ben.id), { role: 'writer' }), { adaHears: false, back: () => send(ada, 'PATCH', member(ben.id), { role: 'owner' }) }],
    ['is removed', () => send(ada, 'DELETE', member(ben.id)), { adaHears: false, back: () => addMember(ctx, project.id, ben.id, 'owner') }],
    ['leaves', () => send(ben, 'DELETE', member(ben.id)), { adaHears: true, back: () => addMember(ctx, project.id, ben.id, 'owner') }],
    ['has a closed account', () => send(boss, 'POST', `/people/${ben.id}/close`, {}), { adaHears: true, back: () => send(boss, 'POST', `/people/${ben.id}/open`, {}) }],
    ['is made a guest', () => send(boss, 'PATCH', `/people/${ben.id}`, { standing: 'guest' }), { adaHears: true, back: teamAgain }],
    ['is made a guest on the server', () => cli('set-standing', '--email', 'ben@example.com', '--standing', 'guest'), { adaHears: true, back: teamAgain }],
  ];
  it.each(ways)('for good when its maker %s, and the other Owners hear of it', async (_name, end, { adaHears, back }) => {
    ada = { ...ada, cookie: (await makeSession(ada)) };
    ben = { ...ben, cookie: (await makeSession(ben)) };
    const [theirs, over, hers] = [await keyFor(ben, { reader: 'Kite Films', reads: 'newest' }), await keyFor(ben, { reader: 'Long ago', reads: 'newest' }), await keyFor(ada)];
    await ctx.db.query(`update read_links set expires_at = now() - interval '1 day' where project_id = $1 and reader = 'Long ago'`, [project.id]);
    await end();
    expect(await opens(theirs)).toBe('410 ended');
    expect(await opens(hers)).toBe('yes');
    expect(await links()).toMatchObject([{ reader: 'Dana Reed', state: 'works' }, { reader: 'Long ago', state: 'over', canRenew: false }, { reader: 'Kite Films', state: 'maker', stoppedBy: null }]);
    expect(Date.now() - Date.parse((await links())[1]!.endedAt!)).toBeGreaterThan(86_000_000);
    for (const user of [ada, wren]) expect(await news(user), user.name).toEqual(adaHears && user === ada ? [{ projectId: project.id, projectTitle: 'Working title 7', actor: { id: ben.id, name: 'Ben' }, readers: ['Kite Films'] }] : []);
    // They do not come back to life with the role.
    await back();
    const { rows } = await ctx.db.query(`select m.role from project_members m join users u on u.id = m.user_id where m.project_id = $1 and u.id = $2 and u.closed_at is null`, [project.id, ben.id]);
    expect(rows).toEqual([{ role: 'owner' }]);
    expect([await opens(theirs), await opens(over)]).toEqual(['410 ended', '410 ended']);
  });
  /** Closing an account has ended the one from before. */
  async function makeSession({ email, password }: TestUser): Promise<string> {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password } });
    return (res.headers['set-cookie'] as string[] | string).toString().split(';')[0]!;
  }

  it('also when somebody has changed the role behind the back of all this', async () => {
    const key = await keyFor(ben);
    await ctx.db.query(`update project_members set role = 'writer' where project_id = $1 and user_id = $2`, [project.id, ben.id]);
    expect(await opens(key)).toBe('410 ended');
  });

  it('for as long as the project is archived', async () => {
    const key = await keyFor(ada);
    await send(ada, 'POST', `/projects/${project.id}/archive`, {});
    expect(await opens(key)).toBe('410 ended');
    expect(await links()).toMatchObject([{ state: 'works' }]);
    await send(ada, 'POST', `/projects/${project.id}/unarchive`, {});
    expect(await opens(key)).toBe('yes');
  });

  it('with SESSION_SECRET, and the list says so', async () => {
    const key = await keyFor(ada);
    const [{ id }] = (await links()) as [ReadLink];
    expect(await detail(ada)).toMatchObject({ readers: ['Dana Reed'] });
    // As if it had been made with another one.
    await ctx.db.query(`update read_links set fingerprint = 'another' where id = $1`, [id]);
    expect(await opens(key)).toBe('410 ended');
    expect(await links()).toMatchObject([{ state: 'broken' }]);
    // Nobody is told, when they archive the script or bring it back, that this link would work.
    expect(await detail(ada)).toMatchObject({ readers: [] });
    for (const [method, rest] of [['GET', 'address'], ['POST', 'renew']] as const) expect((await send(ada, method, `/projects/${project.id}/links/${id}/${rest}`)).json().error.code).toBe('broken');
    for (const wrong of ['x', key.slice(0, -1), `${key.slice(0, -1)}2`]) expect(await opens(wrong)).toBe('404 unknown');
  });
});

it('says that a link has ended which a backup from before it does not know', async () => {
  const key = await keyFor(ada);
  await ctx.db.query('delete from read_links where project_id = $1', [project.id]);
  expect(await opens(key)).toBe('410 ended');
});

it('works out a script only once for everybody who opens it at the same moment', async () => {
  const key = await keyFor(ada, { reads: 'newest' });
  const spy = vi.spyOn(ctx.live, 'read');
  const all = await Promise.all(Array.from({ length: 40 }, () => read(key)));
  expect(all.map(({ statusCode, body }) => [statusCode, body === all[0]!.body])).toEqual(all.map(() => [200, true]));
  // Those who are still being let in when the first answer is ready take that one.
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});

describe('how often a link was opened', () => {
  it('counts others, but nobody from the project who is signed in in the same browser', async () => {
    const stranger = await makeUser(ctx, `x${project.id}@example.com`, 'Xeno');
    ada = { ...ada, cookie: (await makeUser(ctx, `a${project.id}@example.com`, 'Ada Two')).cookie };
    const key = await keyFor(ben);
    const opened = async (user: TestUser | null, headers: Record<string, string> = {}) =>
      (await ctx.app.inject({ method: 'POST', url: `/api/read/${key}/opened`, headers: { ...(user && { cookie: user.cookie }), ...headers } })).statusCode;
    const count = async () => (await links(ben)).map(({ opened: times, openedAt }) => [times, openedAt !== null]);
    await read(key);
    expect([await opened(ben), await opened(wren)]).toEqual([204, 204]);
    expect(await count()).toEqual([[0, false]]);
    expect([await opened(null), await opened(stranger)]).toEqual([204, 204]);
    expect(await count()).toEqual([[2, true]]);
    expect(await opened(null, { origin: 'https://evil.example' })).toBe(403);
    await ctx.db.query('update sessions set expires_at = now() where user_id = $1', [wren.id]);
    await opened(wren);
    expect(await count()).toEqual([[3, true]]);
    const [{ id }] = (await links(ben)) as [ReadLink];
    await send(ben, 'DELETE', `/projects/${project.id}/links/${id}`);
    expect(await opened(null)).toBe(410);
    expect(await count()).toEqual([[3, true]]);
  });
});

describe('the PDF of a link', () => {
  const pdfOf = (key: string) => send(null, 'GET', `/read/${key}/pdf`);

  it('opens in the browser, under the name of the script, and is made only once', async () => {
    const key = await keyFor(ben, { watermark: 'Dana Reed', reads: 'newest' });
    const spy = vi.spyOn(Press.prototype, 'run');
    const res = await pdfOf(key);
    expect([res.statusCode, res.headers['content-type'], res.headers['content-disposition']]).toEqual([200, 'application/pdf', expect.stringMatching(/^inline; filename="The Long Way - Second draft\.pdf"/)]);
    expect(res.rawPayload.toString('latin1')).toContain('/Watermark');
    expect((await pdfOf(key)).rawPayload.equals(res.rawPayload)).toBe(true);
    expect(spy.mock.calls.map(([who]) => who.kind)).toEqual(['reader']);
    spy.mockRestore();
  });

  it('has one place in the queue for everybody who presses the button at the same moment', async () => {
    const key = await keyFor(ben, { reads: 'newest' });
    const spy = vi.spyOn(Press.prototype, 'run');
    const all = await Promise.all(Array.from({ length: 40 }, () => pdfOf(key)));
    expect(all.map(({ statusCode, rawPayload }) => [statusCode, rawPayload.equals(all[0]!.rawPayload)])).toEqual(all.map(() => [200, true]));
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('says in a sentence on a page why there is none', async () => {
    const without = await keyFor(ben, { buttons: false });
    const key = await keyFor(ben);
    const said = async (which: string) => {
      const res = await pdfOf(which);
      expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
      return [res.statusCode, /<p>(.*?)<\/p>/.exec(res.body)![1], /<a href="(.*?)"/.exec(res.body)![1]];
    };
    expect(await said(without)).toEqual([403, 'Whoever sent you the script has not added a PDF to it. Ask them for one.', `/read/${without}`]);
    expect(await said('wrong%22%3E')).toEqual([404, expect.stringContaining('leads to no script'), '/read/']);
    const spy = vi.spyOn(Press.prototype, 'run');
    await pdfOf(await keyFor(ben));
    const press = spy.mock.contexts[0] as Press;
    spy.mockRestore();
    let end = () => {};
    const held = new Promise<void>((resolve) => (end = resolve));
    const nobodyLeaves = new AbortController().signal;
    const waiting = Array.from({ length: 6 }, (_, i) => press.run({ kind: 'reader', id: `link ${i}` }, nobodyLeaves, () => held));
    expect(await said(key)).toEqual([503, 'Writers Room is busy with other PDFs. Try again in a minute.', `/read/${key}`]);
    end();
    await Promise.all(waiting);
    expect((await pdfOf(key)).statusCode).toBe(200);
    const log = vi.spyOn(ctx.live, 'markOf').mockImplementationOnce(() => { throw new Error('ink'); });
    expect(await said(await keyFor(ben, { reads: 'newest' }))).toMatchObject([500, 'Something went wrong on the server. Try again in a minute.', expect.any(String)]);
    log.mockRestore();
  });
});

describe('a server on the internet', () => {
  it('lets one place ask for a script 120 times a minute and guess 30 times, keeps no key in its log and lets no search engine list the page', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'writers-room-'));
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>Writers Room</title>');
    let log = '';
    const site = await createTestApp({ keepData: true, env: { WEB_DIST: dir }, rateLimit: true, log: { write: (line) => void (log += line) } });
    const get = (url: string, remoteAddress = '203.0.113.20') => site.app.inject({ url, remoteAddress });
    const key = await keyFor(ben);
    for (const url of [`/read/${key}`, '/read', '/read/', '/read?x', '/read/abc%', '/READ/x']) {
      const { statusCode, headers, body } = await get(url);
      expect([statusCode, headers['content-type'], headers['x-robots-tag'], headers['cache-control']], url).toEqual([200, 'text/html; charset=utf-8', 'noindex, nofollow, noarchive', 'no-store']);
      // For previews in chats.
      expect(body).toBe('<!doctype html><title>Writers Room</title>');
    }
    expect((await get('/readers')).headers).not.toHaveProperty('x-robots-tag');
    // A whole company can sit behind one address.
    for (let i = 0; i < 120; i++) expect((await get(`/api/read/${key}`)).statusCode).toBe(200);
    const refused = await get(`/api/read/${key}`);
    expect([refused.statusCode, refused.json().error.message, refused.headers['cache-control']]).toEqual([429, 'There have been too many requests from your connection. Wait a minute and try again.', 'no-store']);
    expect((await get(`/api/read/${key}`, '203.0.113.21')).statusCode).toBe(200);
    for (let i = 0; i < 30; i++) await get('/api/read/wrong/pdf');
    const page = await get('/api/read/wrong/pdf');
    expect([page.statusCode, page.headers['content-type']]).toEqual([429, 'text/html; charset=utf-8']);
    expect(page.body).toContain('Wait a minute and try again.');
    expect(log).toContain('/api/read/…');
    // In whatever way it is written.
    for (const url of [`/READ/${key}`, `/api/%72ead/${key.toUpperCase()}`, `/api//read//${key}`, `/api/read%2F${key}/pdf`, `/api/read/%${key}`, `/api/rea%64/${key}`, `/read?key=${key}`, `/read/x/${key}`, `/${key}`]) await get(url, '203.0.113.22');
    expect(log.toLowerCase()).not.toContain(key.slice(32));
    await site.close();
    await rm(dir, { recursive: true });
  });

  it('makes no links as long as it has the secret from the example', async () => {
    const site = await createTestApp({ keepData: true, env: { SESSION_SECRET: EXAMPLE_VALUES.SESSION_SECRET } });
    const cookie = (await site.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: ben.email, password: ben.password } })).headers['set-cookie'] as string[];
    const headers = { cookie: cookie.toString().split(';')[0]! };
    const res = await site.app.inject({ method: 'POST', url: `/api/projects/${project.id}/links`, headers, payload: USUAL });
    expect([res.statusCode, res.json().error.code]).toEqual([409, 'example_secret']);
    expect((await site.app.inject({ url: `/api/projects/${project.id}`, headers })).json().project.canMakeLinks).toBe(false);
    await site.close();
  });
});

it('a shelf keeps what is asked for, and never more than there is room for', () => {
  const shelf = new Shelf<string>((text) => text.length, 10);
  shelf.put('a', '1', 'aaaa');
  shelf.put('b', '1', 'bbbb');
  expect([shelf.find('a', '1'), shelf.find('a', '2'), shelf.find('c', '1')]).toEqual(['aaaa', null, null]);
  shelf.put('c', '1', 'cccc');
  expect([shelf.find('a', '1'), shelf.find('b', '1'), shelf.find('c', '1')]).toEqual(['aaaa', null, 'cccc']);
  shelf.put('a', '2', 'aa');
  shelf.put('d', '1', 'dddd');
  expect([shelf.find('a', '2'), shelf.find('c', '1'), shelf.find('d', '1')]).toEqual(['aa', 'cccc', 'dddd']);
  expect(shelf.put('e', '1', 'eeeeeeeeeeee')).toBe('eeeeeeeeeeee');
  expect([shelf.find('e', '1'), shelf.find('d', '1')]).toEqual([null, null]);
});

describe('work for which several people wait', () => {
  /** Work that goes on until it is told to end. */
  const held = () => {
    let end = (_result: string) => {};
    const result = new Promise<string>((resolve) => (end = resolve));
    return { result, end };
  };

  it('is done once, also for those who come while it is waiting for its turn', async () => {
    const together = new Together<string>();
    const [turn, done] = [held(), held()];
    let times = 0;
    const work = async (takes: (mark: string) => void) => {
      times++;
      takes(await turn.result);
      return done.result;
    };
    const first = together.run('a', '1', null, work);
    // The script is another one by now, and that is the one that will be taken.
    const second = together.run('a', '2', null, work);
    turn.end('2');
    await turn.result;
    await Promise.resolve();
    const third = together.run('a', '2', null, work);
    expect(times).toBe(1);
    // Too late for this one.
    const fourth = together.run('a', '3', null, async () => 'new');
    done.end('old');
    expect(await Promise.all([first, second, third, fourth])).toEqual(['old', 'old', 'old', 'new']);
    expect(await together.run('a', '2', null, async () => 'once more')).toBe('once more');
  });

  it('is given up when all of them have gone, and not before', async () => {
    const together = new Together<string>();
    const [ada, ben] = [new AbortController(), new AbortController()];
    const seen: string[] = [];
    const work = (_takes: unknown, nobody: AbortSignal) => {
      nobody.addEventListener('abort', () => seen.push('given up'));
      return held().result;
    };
    const waiting = [together.run('a', '1', ada.signal, work), together.run('a', '1', ben.signal, work)].map((one) => expect(one).rejects.toMatchObject({ code: 'gone_away' }));
    ada.abort();
    expect(seen).toEqual([]);
    ben.abort();
    expect(seen).toEqual(['given up']);
    await Promise.all(waiting);
    expect(await together.run('a', '1', null, async () => 'new')).toBe('new');
  });

  it('fails for all of them, and the next one tries again', async () => {
    const together = new Together<string>();
    const broken = async (takes: (mark: string) => void) => {
      takes('1');
      await Promise.resolve();
      throw new Error('ink');
    };
    await Promise.all([1, 2].map(() => expect(together.run('a', '1', null, broken)).rejects.toThrow('ink')));
    expect(() => together.run('a', '1', null, () => { throw new Error('busy'); })).toThrow('busy');
    expect(await together.run('a', '1', null, async () => 'new')).toBe('new');
  });
});
