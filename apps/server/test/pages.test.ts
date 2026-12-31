// What belongs to a script besides its lines: the title page, and how its pages are laid out.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { countedAs, EMPTY_TITLE_PAGE, type ProjectDetail, type SnapshotDetail, type SnapshotSummary, type TitlePage } from '@writers-room/shared';
import type { ScriptLine } from '@writers-room/shared/script';
import { packLines } from '../src/snapshots';
import { addMember, createProject, createTestApp, makeUser, until, type TestContext, type TestUser } from './helpers';
import { openPage } from './page';

let ctx: TestContext;
let owner: TestUser;
let reader: TestUser;

beforeAll(async () => {
  ctx = await createTestApp();
  owner = await makeUser(ctx, 'owner@example.com', 'Olive');
  reader = await makeUser(ctx, 'reader@example.com', 'Rio', 'guest');
});
afterAll(() => ctx.close());

const send = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object, user = owner) => ctx.app.inject({ method, url: `/api/projects${url}`, headers: { cookie: user.cookie }, ...(payload && { payload }) });
const projectNow = async (id: string): Promise<ProjectDetail> => (await send('GET', `/${id}`)).json().project;
const versions = async (id: string): Promise<SnapshotSummary[]> => (await send('GET', `/${id}/snapshots`)).json().snapshots;
const version = async (id: string, snapshot: string): Promise<SnapshotDetail> => (await send('GET', `/${id}/snapshots/${snapshot}`)).json().snapshot;
const titlePage = async (id: string): Promise<TitlePage | null> => (await ctx.live.read(id)).titlePage;

/** So many scenes with one line each. A heading, its line and the blank lines in between take 4 rows, or 5. */
const scenes = (count: number): ScriptLine[] =>
  Array.from({ length: count }, (_, i): ScriptLine[] => [
    { id: `h${i}`, element: 'sceneHeading', runs: [{ text: `INT. ROOM ${i} - DAY` }] },
    { id: `a${i}`, element: 'action', runs: [{ text: 'Nothing happens.' }] },
  ]).flat();
const ADA = { ...EMPTY_TITLE_PAGE, title: 'The Long Way', authors: 'Ada Example' };

describe('the title page', () => {
  it('is part of versions, and going back brings it back', async () => {
    const project = await createProject(ctx, owner.cookie);
    const page = await openPage(ctx, owner.cookie, project);
    page.write('One.');
    page.script.setTitlePage(ADA);
    await until('it has arrived', async () => (await titlePage(project.id))?.authors === 'Ada Example');
    await send('POST', `/${project.id}/snapshots`, { name: 'With Ada' });
    page.script.setTitlePage({ authors: 'Ben Example', draft: 'Second' });
    await until('it has arrived', async () => (await titlePage(project.id))?.draft === 'Second');

    const [named] = await versions(project.id);
    expect((await version(project.id, named!.id)).titlePage).toEqual(ADA);
    expect((await send('POST', `/${project.id}/snapshots/${named!.id}/restore`)).statusCode).toBe(200);
    await until('it is back on the page', () => page.script.titlePage()?.authors === 'Ada Example' && page.script.titlePage()?.draft === '');
    const before = (await versions(project.id)).find(({ kind }) => kind === 'pre_restore');
    expect((await version(project.id, before!.id)).titlePage).toMatchObject({ authors: 'Ben Example', draft: 'Second' });
    page.close();
  });

  it('says in the list of projects who has written it, and not who is in the project', async () => {
    const project = await createProject(ctx, owner.cookie);
    const listed = async () => (await ctx.app.inject({ url: '/api/projects', headers: { cookie: owner.cookie } })).json().projects.find(({ id }: { id: string }) => id === project.id).writtenBy;
    expect(await listed()).toBeNull();
    const page = await openPage(ctx, owner.cookie, project);
    for (const [fields, says] of [
      [{ authors: 'Ada Example\nBen Example' }, { credit: 'Written by', authors: 'Ada Example\nBen Example' }],
      [{ credit: 'Story by' }, { credit: 'Story by', authors: 'Ada Example\nBen Example' }],
      [{ authors: ' ' }, null],
    ] as const) {
      page.script.setTitlePage(fields);
      await until(`it says ${JSON.stringify(says)}`, async () => JSON.stringify(await listed()) === JSON.stringify(says));
    }
    page.close();
  });

  it('makes a version of its own when nothing else has changed', async () => {
    const project = await createProject(ctx, owner.cookie);
    let page = await openPage(ctx, owner.cookie, project);
    page.write('One.');
    page.close();
    await until('there is a version', async () => (await versions(project.id)).length === 1);
    page = await openPage(ctx, owner.cookie, project);
    page.script.setTitlePage({ title: 'New' });
    page.close();
    await until('there is another one', async () => (await versions(project.id)).length === 2);
  });

  it('stays as it is with a version from before anybody had written one', async () => {
    const project = await createProject(ctx, owner.cookie);
    const page = await openPage(ctx, owner.cookie, project);
    page.write('One.');
    await until('it has arrived', async () => (await ctx.live.read(project.id)).lines.length === 1);
    await send('POST', `/${project.id}/snapshots`, { name: 'Early' });
    page.script.setTitlePage(ADA);
    await until('it has arrived', async () => (await titlePage(project.id))?.authors === 'Ada Example');
    const [early] = await versions(project.id);
    expect((await version(project.id, early!.id)).titlePage).toBeNull();
    await send('POST', `/${project.id}/snapshots/${early!.id}/restore`);
    expect(await titlePage(project.id)).toEqual(ADA);
    page.close();
  });

  it('goes again when somebody takes back that a version with one was restored', async () => {
    const project = await createProject(ctx, owner.cookie);
    const [lines, id] = [scenes(1), project.id];
    const { rows } = await ctx.db.query<{ id: string }>(`insert into snapshots (project_id, lines, content_hash, kind, title_page) values ($1, $2, 'x', 'auto', $3) returning id`, [id, await packLines(lines), ADA]);
    await send('POST', `/${id}/snapshots/${rows[0]!.id}/restore`);
    expect(await titlePage(id)).toEqual(ADA);
    const before = (await versions(id)).find(({ kind }) => kind === 'pre_restore')!;
    expect((await version(id, before.id)).titlePage).toEqual(EMPTY_TITLE_PAGE);
    await send('POST', `/${id}/snapshots/${before.id}/restore`);
    expect(await titlePage(id)).toEqual(EMPTY_TITLE_PAGE);
  });

  it('stays as it is with a version that does not know one', async () => {
    const project = (await send('POST', '', { title: 'Old', formatProfile: 'feature', lines: scenes(1), titlePage: ADA })).json().project as ProjectDetail;
    const { rows } = await ctx.db.query<{ id: string }>(`insert into snapshots (project_id, lines, content_hash, kind) values ($1, $2, 'x', 'auto') returning id`, [project.id, await packLines(scenes(2))]);
    expect((await version(project.id, rows[0]!.id)).titlePage).toBeNull();
    await send('POST', `/${project.id}/snapshots/${rows[0]!.id}/restore`);
    expect((await ctx.live.read(project.id)).lines).toHaveLength(4);
    expect(await titlePage(project.id)).toEqual(ADA);
  });

  it('goes along when a project is duplicated, or saved from a browser', async () => {
    const made = await send('POST', '', { title: 'Saved', formatProfile: 'feature', headingSpace: 1, lines: scenes(1), titlePage: { ...ADA, contact: 7, other: 'x' } });
    const saved = made.json().project as ProjectDetail;
    expect([saved.headingSpace, await titlePage(saved.id)]).toEqual([1, ADA]);
    const copy = (await send('POST', `/${saved.id}/duplicate`)).json().project as ProjectDetail;
    expect([copy.headingSpace, await titlePage(copy.id)]).toEqual([1, ADA]);
  });

  it('is kept with what somebody had written on their own', async () => {
    const project = (await send('POST', '', { title: 'Own', formatProfile: 'feature', lines: scenes(1), titlePage: ADA })).json().project as ProjectDetail;
    const own = (payload: object) => send('POST', `/${project.id}/snapshots/own`, payload).then((res) => res.json().kept);
    expect(await own({ lines: scenes(1) })).toBe(false);
    expect(await own({ lines: scenes(1), titlePage: null })).toBe(false);
    expect(await own({ lines: scenes(1), titlePage: ADA })).toBe(false);
    expect(await own({ lines: scenes(1), titlePage: { ...ADA, date: 'May \ud83d4' } })).toBe(true);
    const [kept] = await versions(project.id);
    expect((await version(project.id, kept!.id)).titlePage).toEqual({ ...ADA, date: 'May 4' });
  });
});

describe('how pages are laid out', () => {
  it('has two blank lines above a heading, and the project can have one', async () => {
    const project = (await send('POST', '', { title: 'Space', formatProfile: 'feature', lines: scenes(50) })).json().project as ProjectDetail;
    await addMember(ctx, project.id, reader.id, 'reader');
    // 50 × 5 rows, without the blank lines at the top of a page, 54 to a page; and 50 × 4.
    expect([project.headingSpace, project.pageCount]).toEqual([2, 5]);
    await send('POST', `/${project.id}/snapshots`, { name: 'Draft' });
    const page = await openPage(ctx, owner.cookie, project);

    expect((await send('PATCH', `/${project.id}`, { headingSpace: 1 }, reader)).statusCode).toBe(403);
    expect((await send('PATCH', `/${project.id}`, { headingSpace: 3 })).statusCode).toBe(400);
    const changed = await send('PATCH', `/${project.id}`, { headingSpace: 1 });
    expect(changed.json().project).toMatchObject({ title: 'Space', headingSpace: 1 });
    await until('everybody hears of it, and who it was', () => page.messages.some((message) => message.type === 'project' && message.pagesBy === 'Olive'));
    await until('the script is counted anew', async () => (await projectNow(project.id)).pageCount === 4);
    await until('so is its version', async () => (await versions(project.id))[0]!.pageCount === 4);
    await until('those who have History open hear of that, too', () => page.messages.some(({ type }) => type === 'counted'));

    // What is written from now on is counted like that as well.
    page.add('x');
    page.close();
    await until('there is an automatic version', async () => (await versions(project.id)).length === 2);
    const { rows } = await ctx.db.query('select counted_as from project_docs where project_id = $1 union all select counted_as from snapshots where project_id = $1', [project.id]);
    expect(rows).toEqual(Array(3).fill({ counted_as: countedAs(changed.json().project) }));
  });

  it('is noticed when somebody changes it while the script is being opened', async () => {
    const project = (await send('POST', '', { title: 'Race', formatProfile: 'feature', lines: scenes(50) })).json().project as ProjectDetail;
    const page = await openPage(ctx, owner.cookie, project);
    // As if it had been changed on another server, or between the question to the database and its answer.
    await ctx.db.query('update projects set heading_space = 1 where id = $1', [project.id]);
    page.add('x');
    await until('the right number is stored', async () => (await projectNow(project.id)).pageCount === 4);
    page.close();
    await until('there is an automatic version', async () => (await versions(project.id))[0]?.pageCount === 4);
  });

  it('changes nothing that says when somebody has written something', async () => {
    const project = (await send('POST', '', { title: 'Untouched', formatProfile: 'feature', lines: scenes(50) })).json().project as ProjectDetail;
    await send('POST', `/${project.id}/snapshots`, { name: 'Draft' });
    // As before the update.
    await ctx.db.query('update project_docs set page_count = 4, counted_as = null where project_id = $1', [project.id]);
    await ctx.db.query('update snapshots set page_count = 4, counted_as = null, title_page = null where project_id = $1', [project.id]);
    const stamps = async () => (await ctx.db.query('select p.updated_at, d.updated_at as stored_at, d.revision, s.created_at, s.name from projects p join project_docs d on d.project_id = p.id join snapshots s on s.project_id = p.id where p.id = $1', [project.id])).rows;
    const before = await stamps();
    const again = await createTestApp({ keepData: true });
    try {
      await again.port();
      await until('all of it is counted anew', async () => (await projectNow(project.id)).pageCount === 5 && (await versions(project.id))[0]!.pageCount === 5);
    } finally {
      await again.close();
    }
    expect(await stamps()).toEqual(before);
  });

  it('says 0 pages as long as nothing is written', async () => {
    const project = await createProject(ctx, owner.cookie);
    await ctx.db.query('update project_docs set page_count = 7, counted_as = null where project_id = $1', [project.id]);
    await send('PATCH', `/${project.id}`, { headingSpace: 1 });
    await until('it is counted anew', async () => (await projectNow(project.id)).pageCount === 0);
  });
});
