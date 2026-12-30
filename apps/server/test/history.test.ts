import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMPTY_TITLE_PAGE, type CommentThread, type ProjectDetail, type SnapshotDetail, type SnapshotSummary, type TitlePage } from '@writers-room/shared';
import { runsText, type ScriptLine } from '@writers-room/shared/script';
import { hashOf, withIds, type VersionLine } from '../src/snapshots';
import { addMember, afterQuery, createProject, createTestApp, makeUser, refuseQueries, until, wait, type TestContext, type TestUser } from './helpers';
import { openPage, storedText, type Page } from './page';

let ctx: TestContext;
let owner: TestUser;
let writer: TestUser;
let commenter: TestUser;
let project: ProjectDetail;

beforeAll(async () => {
  ctx = await createTestApp();
  owner = await makeUser(ctx, 'owner@example.com', 'Olive');
  writer = await makeUser(ctx, 'writer@example.com', 'Will');
  commenter = await makeUser(ctx, 'commenter@example.com', 'Cam');
  project = await createProject(ctx, owner.cookie, 'History');
  await addMember(ctx, project.id, writer.id, 'writer');
  await addMember(ctx, project.id, commenter.id, 'commenter');
});
afterAll(() => ctx.close());

const url = (path = '') => `/api/projects/${project.id}/snapshots${path}`;
const get = (user: TestUser, path?: string) => ctx.app.inject({ method: 'GET', url: url(path), headers: { cookie: user.cookie } });
const post = (user: TestUser, path?: string, payload?: object) => ctx.app.inject({ method: 'POST', url: url(path), headers: { cookie: user.cookie }, ...(payload && { payload }) });
const versions = async (): Promise<SnapshotSummary[]> => (await get(owner)).json().snapshots;
const version = async (id: string): Promise<SnapshotDetail> => (await get(owner, `/${id}`)).json().snapshot;
const reading = async (id: string) => (await version(id)).blocks.map(({ text }) => text).join(' / ');
const everybodyLeft = () => until('nobody is connected any more', () => !ctx.live.presence([project.id])[project.id]);
const leave = async (...pages: Page[]) => {
  for (const page of pages) page.close();
  await everybodyLeft();
  await wait(50);
};

const line = (text: string, id?: string, element: ScriptLine['element'] = 'action'): VersionLine => ({ ...(id && { id }), element, runs: text ? [{ text }] : [] });

describe('lines of versions that have no ids', () => {
  const now = [line('INT. A - DAY', 'a', 'sceneHeading'), line('One.', 'b'), line('', 'c'), line('Two.', 'd'), line('', 'e'), line('Three.', 'f')] as ScriptLine[];
  const ids = (...version: VersionLine[]) => {
    let fresh = 0;
    return withIds(version, now).map(({ id }) => (now.some((other) => other.id === id) ? id : `new${++fresh}`));
  };

  it('are the lines of the script that read the same and stand in the same order', () => {
    expect(ids(...now.map(({ id: _, ...rest }) => rest))).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(ids(line('INT. A - DAY', undefined, 'sceneHeading'), line('One, but different.'), line(''), line('Two.'))).toEqual(['a', 'new1', 'c', 'd']);
    // Another kind of line is another line.
    expect(ids(line('INT. A - DAY'), line('One.'))).toEqual(['new1', 'b']);
  });

  it('are new when they only look alike', () => {
    expect(ids(line('Three.'), line('Two.'), line('One.'))).toHaveLength(3);
    expect(new Set(ids(line(''), line(''), line(''), line(''))).size).toBe(4);
    expect(ids()).toEqual([]);
    expect(withIds([line('x')], [])[0]!.id).toBeTruthy();
  });

  it('keep the ids that they have', () => {
    expect(withIds([line('One.', 'mine')], now)[0]!.id).toBe('mine');
  });
});

describe('the version history', () => {
  let draft: SnapshotSummary;

  it('has a version from when the last person left, but none that reads like the one before', async () => {
    const page = await openPage(ctx, owner.cookie, project);
    page.write('INT. START - DAY', 'First version of the scene.');
    await until('it is stored', async () => (await storedText(ctx, project.id)) === page.reads);
    expect(await versions()).toEqual([]);
    await leave(page);
    await until('there is a version', async () => (await versions()).length === 1);
    const [first] = await versions();
    expect(first).toMatchObject({ kind: 'auto', name: null, pageCount: 1, createdBy: null, authors: [{ name: 'Olive' }] });

    const again = await openPage(ctx, writer.cookie, project);
    again.write('INT. START - DAY', 'First version of the scene!');
    again.write('INT. START - DAY', 'First version of the scene.');
    await wait(100);
    await leave(again);
    expect(await versions()).toHaveLength(1);
  });

  it('gets a named draft from Owners and Writers, with the words that were just written', async () => {
    expect((await post(commenter, '', { name: 'No' })).statusCode).toBe(403);
    expect((await post(owner, '', { name: '  ' })).statusCode).toBe(400);
    const page = await openPage(ctx, writer.cookie, project);
    page.add('Written this very moment.');
    page.mark(1);
    await until('the words have arrived', async () => (await ctx.live.read(project.id)).lines.length === 3);
    const res = await post(owner, '', { name: 'Draft 1 – table read' });
    expect(res.statusCode).toBe(201);
    draft = res.json().snapshots[0];
    // Will wrote it, Olive only gave it a name.
    expect(draft).toMatchObject({ kind: 'named', name: 'Draft 1 – table read', createdBy: { name: 'Olive' }, authors: [{ name: 'Will' }] });
    expect(await version(draft.id)).toEqual({
      ...draft,
      blocks: [
        { type: 'action', text: 'INT. START - DAY' },
        { type: 'action', text: 'First version of the scene.' },
        { type: 'action', text: 'Written this very moment.' },
      ],
      lines: [
        { element: 'action', runs: [{ text: 'INT. START - DAY' }] },
        { element: 'action', runs: [{ text: 'First version of the scene.' }] },
        { element: 'action', runs: [{ text: 'Written this very moment.' }] },
      ],
      titlePage: EMPTY_TITLE_PAGE,
    });
    expect((await get(commenter, `/${draft.id}`)).statusCode).toBe(200);
    expect((await get(owner, `/${crypto.randomUUID()}`)).statusCode).toBe(404);
    expect((await get(owner, '/not-an-id')).statusCode).toBe(404);
    await leave(page);
  });

  it('goes back to a version for everybody who has the script open, and keeps what was there', async () => {
    const [a, b] = [await openPage(ctx, owner.cookie, project), await openPage(ctx, commenter.cookie, project)];
    const reader = await makeUser(ctx, 'reader@example.com', 'Rea', 'guest');
    await addMember(ctx, project.id, reader.id, 'reader');
    const r = await openPage(ctx, reader.cookie, project);
    const heading = a.anchors(0, 5, 10);
    a.write('INT. START - DAY', 'Second version, quite different.', 'Written this very moment.', 'A brand new fourth line.');
    await until('both have it', () => b.reads === a.reads);
    const written = a.reads;
    const comment = async (anchors: object, body: string): Promise<CommentThread> =>
      (await ctx.app.inject({ method: 'POST', url: `/api/projects/${project.id}/comments`, headers: { cookie: owner.cookie }, payload: { ...anchors, body } })).json().thread;
    const kept = await comment(heading, 'on the heading');
    const loose = await comment(a.anchors(3, 2, 13), 'on the new line');

    expect((await post(commenter, `/${draft.id}/restore`)).statusCode).toBe(403);
    const res = await post(owner, `/${draft.id}/restore`);
    expect(res.statusCode).toBe(200);
    const then = 'INT. START - DAY / First version of the scene. / Written this very moment.';
    await until('both have the draft', () => a.reads === then && b.reads === then);
    const { blocks: _blocks, lines: _lines, titlePage: _titlePage, ...summary } = await version(draft.id);
    const [before] = res.json().snapshots as SnapshotSummary[];
    // Whoever went back can take that back, and nobody else is told how.
    expect(a.heard('restore')).toEqual([{ type: 'restore', by: 'Olive', version: summary, before: before!.id }]);
    expect(b.heard('restore')).toEqual([{ type: 'restore', by: 'Olive', version: summary }]);
    // Earlier versions are not for Readers: they hear who it was, not what the version is called.
    expect(r.heard('restore')).toEqual([{ type: 'restore', by: 'Olive', version: null }]);
    r.close();
    expect(await storedText(ctx, project.id)).toBe(then);

    expect(before).toMatchObject({ kind: 'pre_restore', createdBy: { name: 'Olive' }, authors: [{ name: 'Olive' }] });
    expect(await reading(before!.id)).toBe(written);

    // The comment on words that are gone waits for them, and the other one is where it was.
    const threads = (await ctx.app.inject({ method: 'GET', url: `/api/projects/${project.id}/comments`, headers: { cookie: owner.cookie } })).json().threads as CommentThread[];
    expect(threads.find(({ id }) => id === kept.id)).toMatchObject({ status: 'open', anchorStart: heading.anchorStart });
    expect(threads.find(({ id }) => id === loose.id)).toMatchObject({ status: 'open', quotedText: 'brand new f' });
    await leave(a, b);
    // Going back does not make an automatic version on top.
    expect((await versions())[0]).toEqual(before);

    // And forward again: the comment has its words back, and nobody is there to see it.
    expect((await post(owner, `/${before!.id}/restore`)).statusCode).toBe(200);
    expect(await storedText(ctx, project.id)).toBe(written);
    const c = await openPage(ctx, owner.cookie, project);
    const [now] = (await ctx.db.query('select anchor_start, anchor_end from comment_threads where id = $1', [loose.id])).rows;
    expect(c.anchors(3, 2, 13)).toMatchObject({ anchorStart: now.anchor_start, anchorEnd: now.anchor_end });
    await leave(c);
  });

  it('loses nothing that somebody writes while it goes back', async () => {
    const page = await openPage(ctx, writer.cookie, project);
    const count = (await versions()).length;
    // Whatever arrives before the script changes is in the version from before. What comes after is in the script.
    let n = 0;
    const typing = setInterval(() => page.add(`typed${n++}.`), 2);
    await wait(30);
    const res = await post(owner, `/${draft.id}/restore`);
    await wait(30);
    clearInterval(typing);
    await until('it is stored', async () => (await storedText(ctx, project.id)) === page.reads);
    const list = res.json().snapshots as SnapshotSummary[];
    expect(list).toHaveLength(count + 1);
    const before = await reading(list[0]!.id);
    const lost = Array.from({ length: n }, (_, i) => `typed${i}.`).filter((word) => !before.includes(word) && !page.reads.includes(word));
    expect(lost).toEqual([]);
    expect(n).toBeGreaterThan(10);
    await leave(page);
  });

  it('does not go back when the script as it is could not be kept', async () => {
    const reads = await storedText(ctx, project.id);
    const repair = refuseQueries(ctx, /insert into snapshots/);
    expect((await post(owner, `/${draft.id}/restore`)).statusCode).toBe(500);
    repair();
    expect(await storedText(ctx, project.id)).toBe(reads);
    ctx.complaints.length = 0;
  });

  it('tells everybody that it has gone back, also when it cannot look up the version again afterwards', async () => {
    const [a, b] = [await openPage(ctx, owner.cookie, project), await openPage(ctx, writer.cookie, project)];
    b.add('It goes when Olive goes back.');
    await b.stored(1);
    let repair = () => {};
    afterQuery(ctx, /insert into snapshots/, async () => void (repair = refuseQueries(ctx, /from snapshots s .* where s\.id = \$1/s)));
    expect((await post(owner, `/${draft.id}/restore`)).statusCode).toBe(200);
    repair();
    expect(ctx.complaints).toEqual([expect.stringContaining('could not be looked up again')]);
    ctx.complaints.length = 0;
    const { blocks: _blocks, lines: _lines, titlePage: _titlePage, ...summary } = await version(draft.id);
    await until('both have the draft', () => a.reads === b.reads && !a.reads.includes('It goes'));
    expect(b.heard('restore')).toEqual([{ type: 'restore', by: 'Olive', version: summary }]);
    expect(a.heard('restore')).toHaveLength(1);
    await leave(a, b);
  });

  it('nor when that is so for words that somebody wrote in the meantime', async () => {
    const page = await openPage(ctx, writer.cookie, project);
    let repair = () => {};
    afterQuery(ctx, /insert into snapshots/, async () => {
      page.add('Written while it was going back.');
      await page.stored(1);
      repair = refuseQueries(ctx, /update snapshots/);
    });
    expect((await post(owner, `/${draft.id}/restore`)).statusCode).toBe(500);
    repair();
    expect(await storedText(ctx, project.id)).toContain('Written while it was going back.');
    expect(page.texts).toContain('Written while it was going back.');
    await leave(page);
  });
});

describe('a version has no words that are not in the stored script yet', () => {
  // Otherwise these would be there twice when the server ends right then, somebody goes back to that version, and then the page comes back that they were written in.
  let slow: TestContext;
  let page: Page;
  beforeAll(async () => {
    slow = await createTestApp({ keepData: true, live: { debounce: 60_000, maxDebounce: 60_000 } });
    page = await openPage(slow, writer.cookie, project);
  });
  afterAll(async () => {
    page.close();
    await slow.close();
  });

  const send = (path: string, payload?: object) => slow.app.inject({ method: 'POST', url: url(path), headers: { cookie: owner.cookie }, ...(payload && { payload }) });
  const add = async (text: string) => {
    page.add(text);
    await until('the server has it', async () => (await slow.live.read(project.id)).lines.some(({ runs }) => runs[0]?.text === text));
  };
  const taken = async (text: string, path: string, payload?: object) => {
    await add(text);
    expect(await storedText(slow, project.id)).not.toContain(text);
    let stored = '';
    afterQuery(slow, /insert into snapshots/, async () => void (stored = await storedText(slow, project.id)));
    await send(path, payload);
    expect(stored).toContain(text);
  };

  it('when somebody names a draft', () => taken('For the draft.', '', { name: 'Right away' }));
  it('when somebody goes back to another one', async () => taken('Before going back.', `/${(await versions())[0]!.id}/restore`));
  it('when it is an automatic one', async () => {
    const own = await createTestApp({ keepData: true, live: { debounce: 60_000, maxDebounce: 60_000, checkEvery: 20, versionEvery: 0 } });
    try {
      const other = await createProject(own, owner.cookie, 'Another');
      let stored = '';
      afterQuery(own, /insert into snapshots/, async () => void (stored = await storedText(own, other.id)));
      const writing = await openPage(own, owner.cookie, other);
      writing.add('For the automatic one.');
      await until('there is a version', () => stored);
      expect(stored).toBe('For the automatic one.');
      writing.close();
    } finally {
      await own.close();
    }
  });
  it('nor any that come in while the script is being stored', async () => {
    let late = 0;
    const ahead: string[] = [];
    const { query } = slow.db;
    const asked = async (...args: Parameters<typeof query>) => {
      const answer = (await query.apply(slow.db, args)) as unknown;
      if (/update project_docs/.test(String(args[0])) && late < 6) await add(`Late ${++late}.`);
      if (/(insert into|update) snapshots/.test(String(args[0]))) {
        const { rows } = await ctx.db.query<{ lines: Buffer }>('select lines from snapshots where project_id = $1 order by created_at desc limit 1', [project.id]);
        const lines = JSON.parse(gunzipSync(rows[0]!.lines).toString()) as ScriptLine[];
        const stored = await storedText(slow, project.id);
        ahead.push(...lines.map(({ runs }) => runsText(runs)).filter((text) => !stored.includes(text)));
      }
      return answer;
    };
    slow.db.query = asked as unknown as typeof query;
    try {
      await add('Something new.');
      expect((await send('', { name: 'In the middle of it' })).statusCode).toBe(201);
      const res = await send(`/${(await versions()).at(-1)!.id}/restore`);
      expect(res.statusCode).toBe(200);
      expect(late).toBeGreaterThan(2);
      expect(ahead).toEqual([]);
      // All of them are in the history before anything goes, or still in the script.
      const before = await reading((res.json().snapshots as SnapshotSummary[])[0]!.id);
      for (let n = 1; n <= late; n++) expect(before + page.reads).toContain(`Late ${n}.`);
    } finally {
      slow.db.query = query;
    }
  });
  it('and there is none as long as the script itself cannot be stored', async () => {
    const before = await versions();
    const repair = refuseQueries(slow, /update project_docs/);
    await add('The disk is full.');
    for (const res of [await send('', { name: 'Not now' }), await send(`/${before.at(-1)!.id}/restore`)]) {
      expect(res.statusCode).toBe(503);
      expect(res.json().error.message).toBe('The script cannot be stored right now. Try again in a moment.');
    }
    expect(await versions()).toEqual(before);
    expect(page.reads).toContain('The disk is full.');
    repair();
    expect((await send('', { name: 'Now' })).statusCode).toBe(201);
    expect(await reading((await versions())[0]!.id)).toContain('The disk is full.');
    expect(slow.complaints.splice(0).every((line) => /could not be stored.*no space left on device$/.test(line))).toBe(true);
  });
});

describe('what somebody wrote without a connection', () => {
  const lines = [line('INT. ON THE TRAIN - DAY', 'x', 'sceneHeading'), line('Written in a tunnel.', 'y')];

  it('is kept as a version of theirs, once', async () => {
    const res = await post(writer, '/own', { lines });
    expect(res.json()).toEqual({ kept: true });
    const [own] = await versions();
    expect(own).toMatchObject({ kind: 'offline', createdBy: { name: 'Will' }, authors: [{ name: 'Will' }], pageCount: 1 });
    expect(await reading(own!.id)).toBe('INT. ON THE TRAIN - DAY / Written in a tunnel.');
    const { length } = await versions();
    expect((await post(writer, '/own', { lines })).json()).toEqual({ kept: true });
    expect(await versions()).toHaveLength(length);
  });

  it('is not kept when the script reads like that', async () => {
    const { lines: now } = await ctx.live.read(project.id);
    expect((await post(writer, '/own', { lines: now })).json()).toEqual({ kept: false });
  });

  it('is taken from people who may write, and only when it is a script', async () => {
    expect((await post(commenter, '/own', { lines })).statusCode).toBe(403);
    const bad = [{}, { lines: 'x' }, { lines: [{ element: 'action', runs: [] }] }, { lines: [{ ...lines[0], element: 'poem' }] }, { lines: [{ ...lines[0], runs: [{ text: 'x', marks: ['blink'] }] }] }, { lines: [{ ...lines[0], ids: [[1, 2]] }] }];
    for (const body of bad) expect((await post(writer, '/own', body)).statusCode, JSON.stringify(body)).toBe(400);
  });

  it('can be a very long script', async () => {
    const long = Array.from({ length: 6_000 }, (_, i) => line(`${i} ${'and so on '.repeat(20)}`, `l${i}`));
    expect((await post(writer, '/own', { lines: long })).json()).toEqual({ kept: true });
  });
});

describe('who a named draft is credited to', () => {
  let own: ProjectDetail;
  let ben: TestUser;
  let olive: Page;
  let his: Page;
  beforeAll(async () => {
    ben = await makeUser(ctx, 'ben@example.com', 'Ben');
    own = await createProject(ctx, owner.cookie, 'Credits');
    await addMember(ctx, own.id, ben.id, 'writer');
    [olive, his] = [await openPage(ctx, owner.cookie, own), await openPage(ctx, ben.cookie, own)];
  });
  afterAll(() => {
    olive.close();
    his.close();
  });

  const writes = async (page: Page, text: string) => {
    page.add(text);
    await until('the server has it', async () => (await ctx.live.read(own.id)).lines.some(({ runs }) => runsText(runs) === text));
  };
  const call = (method: 'GET' | 'POST', path = '', payload?: object) => ctx.app.inject({ method, url: `/api/projects/${own.id}/snapshots${path}`, headers: { cookie: owner.cookie }, ...(payload && { payload }) });
  const all = async (): Promise<SnapshotSummary[]> => (await call('GET')).json().snapshots;
  const names = ({ authors }: SnapshotSummary) => authors.map(({ name }) => name).sort();
  const drafts = async () => Object.fromEntries((await all()).filter(({ kind }) => kind === 'named').map((draft) => [draft.name, names(draft)]));

  it('is whoever has written since the version before, and not whoever names it', async () => {
    await writes(his, 'By Ben.');
    await call('POST', '', { name: 'First' });
    await writes(olive, 'By Olive.');
    await call('POST', '', { name: 'Second' });
    expect(await drafts()).toEqual({ First: ['Ben'], Second: ['Olive'] });
  });

  it('is whoever wrote the version that reads the same, when nobody has written since', async () => {
    await call('POST', '', { name: 'Second again' });
    expect((await drafts())['Second again']).toEqual(['Olive']);
    const first = (await all()).find(({ name }) => name === 'First')!;
    await call('POST', `/${first.id}/restore`);
    await call('POST', '', { name: 'First again' });
    expect((await drafts())['First again']).toEqual(['Ben']);
  });

  it('nobody is forgotten when the draft could not be kept', async () => {
    await writes(his, 'By Ben again.');
    const repair = refuseQueries(ctx, /insert into snapshots/);
    expect((await call('POST', '', { name: 'Not kept' })).statusCode).toBe(500);
    repair();
    await call('POST', '', { name: 'Kept' });
    expect((await drafts()).Kept).toEqual(['Ben']);
  });

  it('and the next automatic version still names them, because their words are new in it as well', async () => {
    await writes(olive, 'The last words by Olive.');
    olive.close();
    his.close();
    await until('there is an automatic version', async () => (await all())[0]!.kind === 'auto');
    expect(names((await all())[0]!)).toEqual(['Ben', 'Olive']);
  });
});

describe('the lists in History', () => {
  let own: ProjectDetail;
  const ask = (query = '', cookie = owner.cookie) => ctx.app.inject({ method: 'GET', url: `/api/projects/${own.id}/snapshots${query}`, headers: { cookie } });
  const ids = (list: SnapshotSummary[]) => list.map(({ id }) => id);
  const at = (minutes: number, seconds = 0) => new Date(Date.parse('2026-12-01T10:00:00Z') + (minutes * 60 + seconds) * 1000);
  beforeAll(async () => {
    own = await createProject(ctx, owner.cookie, 'Many versions');
    const insert = (kind: string, name: string | null, when: Date) =>
      ctx.db.query(`insert into snapshots (project_id, lines, content_hash, kind, name, created_at) values ($1, '', 'x', $2, $3, $4)`, [own.id, kind, name, when]);
    for (let i = 0; i < 7; i++) await insert('auto', null, at(i * 10));
    await insert('named', 'Old draft', at(-60));
    await insert('named', 'New draft', at(500));
    for (const second of [5, 40]) await insert('pre_restore', null, at(600, second));
  });

  it('come in pieces, each with the latest first and whether there are older ones', async () => {
    const everything = (await ask()).json();
    // Pages from before this ask without saying what, and get all there is.
    expect(Object.keys(everything)).toEqual(['snapshots']);
    expect(everything.snapshots).toHaveLength(11);
    const others = (everything.snapshots as SnapshotSummary[]).filter(({ kind }) => kind !== 'named');
    for (const limit of [1, 5, 8]) expect((await ask(`?list=others&limit=${limit}`)).json()).toEqual({ snapshots: others.slice(0, limit), more: true });
    for (const limit of [9, 50]) expect((await ask(`?list=others&limit=${limit}`)).json()).toEqual({ snapshots: others, more: false });
    // A draft is found however many automatic versions have come since.
    const named = (await ask('?list=named&limit=50')).json();
    expect(named.snapshots.map(({ name }: SnapshotSummary) => name)).toEqual(['New draft', 'Old draft']);
    expect(named.more).toBe(false);
    for (const wrong of ['?limit=0', '?limit=x', '?list=mine&limit=5']) expect((await ask(wrong)).statusCode, wrong).toBe(400);
    const reader = await makeUser(ctx, 'another-reader@example.com', 'Rio', 'guest');
    await addMember(ctx, own.id, reader.id, 'reader');
    expect((await ask('?list=named&limit=5', reader.cookie)).statusCode).toBe(403);
  });

  it('say which versions only their seconds tell apart', async () => {
    const { snapshots } = (await ask()).json() as { snapshots: SnapshotSummary[] };
    expect(ids(snapshots.filter(({ sameMinute }) => sameMinute))).toEqual(ids(snapshots.filter(({ kind }) => kind === 'pre_restore')));
  });

  it('are not sent along to a page that does not wait for them', async () => {
    const send = (path: string, payload?: object) => ctx.app.inject({ method: 'POST', url: `/api/projects/${own.id}/snapshots${path}`, headers: { cookie: owner.cookie }, ...(payload && { payload }) });
    const named = await send('?brief=1', { name: 'Short' });
    expect([named.statusCode, named.json()]).toEqual([201, {}]);
    const [draft] = (await ask('?list=named&limit=1')).json().snapshots as SnapshotSummary[];
    expect(draft!.name).toBe('Short');
    expect((await send(`/${draft!.id}/restore?brief=1`)).json()).toEqual({});
  });
});

it('two versions that read the same have the same hash', () => {
  const runs = [{ text: 'a', marks: ['bold' as const] }, { text: 'b' }];
  const hash = (line: VersionLine, titlePage: TitlePage | null = null) => hashOf({ lines: [line], titlePage });
  expect(hash({ id: '1', element: 'action', runs })).toBe(hash({ id: '2', element: 'action', runs, ids: [[1, 2, 2]] }));
  expect(hash({ element: 'action', runs })).not.toBe(hash({ element: 'action', runs: [{ text: 'ab' }] }));
  expect(hash({ element: 'action', runs })).not.toBe(hash({ element: 'dialogue', runs }));
  // Nobody has written a title page: it reads like a version from before there were any.
  expect(hash({ element: 'action', runs }, EMPTY_TITLE_PAGE)).toBe(hash({ element: 'action', runs }));
  expect(hash({ element: 'action', runs }, { ...EMPTY_TITLE_PAGE, authors: 'Ada' })).not.toBe(hash({ element: 'action', runs }));
});

describe('automatic versions while people write', () => {
  it('come after a while, when something has changed', async () => {
    const own = await createTestApp({ keepData: true, live: { checkEvery: 40, versionEvery: 200 } });
    try {
      const ann = await makeUser(own, 'ann@example.com', 'Ann');
      const theirs = await createProject(own, ann.cookie);
      const count = async () => (await own.db.query('select kind from snapshots where project_id = $1', [theirs.id])).rows.length;
      const page = await openPage(own, ann.cookie, theirs);
      await wait(300);
      expect(await count()).toBe(0);
      page.add('one');
      await until('there is a version', async () => (await count()) === 1);
      await wait(300);
      expect(await count()).toBe(1);
      const repair = refuseQueries(own, /insert into snapshots/);
      page.add('two');
      await until('that could not be kept', () => own.complaints.length);
      expect(own.complaints[0]).toMatch(/no automatic version .* no space left/);
      repair();
      await until('it is made up for', async () => (await count()) === 2);
      own.complaints.length = 0;
      page.close();
    } finally {
      await own.close();
    }
  });
});
