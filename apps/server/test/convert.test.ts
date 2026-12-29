import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { CommentThread, ProjectDetail, SnapshotDetail } from '@writers-room/shared';
import { findStretch, idFromText, runsText, ScriptDoc, type ScriptLine } from '@writers-room/shared/script';
import { convertScripts, linesOfOldScript, prepareDatabase, skipUnconverted } from '../src/convert';
import { createDb, migrate, MIGRATIONS_DIR, type Db } from '../src/db';
import { loadScript } from '../src/docs';
import { addMember, createProject, createTestApp, makeUser, signIn, TEST_DATABASE_URL, until, type TestContext, type TestUser } from './helpers';
import { openPage, storedText } from './page';
import sample from './samples/format1.json' with { type: 'json' };

/** A database the way the version before left it. */
async function oldDatabase(): Promise<Db> {
  const db = createDb(TEST_DATABASE_URL);
  await db.query('drop schema public cascade; create schema public;');
  const dir = await mkdtemp(path.join(tmpdir(), 'writers-room-'));
  for (const file of await readdir(MIGRATIONS_DIR)) if (file < '005') await cp(path.join(MIGRATIONS_DIR, file), path.join(dir, file));
  await migrate(db, dir);
  await rm(dir, { recursive: true });
  return db;
}

interface OldProject {
  title: string;
  state?: Uint8Array;
  comments?: { anchorStart: string; anchorEnd: string; quotedText: string; status?: string }[];
  versions?: { content: unknown; name?: string }[];
}

async function insertProject(db: Db, userId: string, { title, state, comments = [], versions = [] }: OldProject): Promise<string> {
  const { id } = (await db.query(`insert into projects (title, format_profile, created_by) values ($1, 'feature', $2) returning id`, [title, userId])).rows[0];
  await db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, userId]);
  if (state) await db.query('insert into project_docs (project_id, crdt_state, page_count) values ($1, $2, 7)', [id, Buffer.from(state)]);
  for (const { anchorStart, anchorEnd, quotedText, status = 'open' } of comments) {
    await db.query('insert into comment_threads (project_id, anchor_start, anchor_end, quoted_text, status, created_by) values ($1, $2, $3, $4, $5, $6)', [id, anchorStart, anchorEnd, quotedText, status, userId]);
  }
  for (const { content, name } of versions) {
    await db.query(`insert into snapshots (project_id, crdt_snapshot, content, content_hash, page_count, name, kind) values ($1, $2, $3, 'old', 1, $4, $5)`, [id, Buffer.from(state!), JSON.stringify(content), name ?? null, name ? 'named' : 'auto']);
  }
  return id;
}

/** What somebody had written in the old editor. */
class OldScript {
  readonly doc = new Y.Doc();
  readonly lines = this.doc.getXmlFragment('script');

  add(element: string, ...texts: string[]): this {
    const line = new Y.XmlElement(element);
    line.insert(0, texts.map((text) => new Y.XmlText(text)));
    this.lines.push([line]);
    return this;
  }
  text(row: number, i = 0): Y.XmlText {
    return (this.lines.get(row) as Y.XmlElement).get(i) as Y.XmlText;
  }
  anchor(row: number, offset: number, i = 0): string {
    return Buffer.from(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(this.text(row, i), offset))).toString('base64');
  }
  comment(quotedText: string, [row, from]: [number, number], [lastRow, to]: [number, number], status?: string) {
    return { anchorStart: this.anchor(row, from), anchorEnd: this.anchor(lastRow, to), quotedText, status };
  }
  get state(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc);
  }
  copy(): OldScript {
    const copy = new OldScript();
    Y.applyUpdate(copy.doc, this.state);
    return copy;
  }
}

const base64 = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));
const asLines = (lines: readonly Pick<ScriptLine, 'element' | 'runs'>[]) => lines.map(({ element, runs }) => ({ element, runs }));
const plain = (element: string, text: string) => ({ element, runs: text ? [{ text }] : [] });

let ctx: TestContext;
let owner: TestUser;
const ids: Record<'real' | 'made' | 'empty' | 'broken', string> = {} as never;
const made = new OldScript();
const logged: string[] = [];

const get = async (url: string) => (await ctx.app.inject({ method: 'GET', url: `/api/projects/${url}`, headers: { cookie: owner.cookie } })).json();
const post = (url: string, payload?: object) => ctx.app.inject({ method: 'POST', url: `/api/projects/${url}`, headers: { cookie: owner.cookie }, ...(payload && { payload }) });
const project = async (id: string): Promise<ProjectDetail> => (await get(id)).project;
const scriptOf = async (id: string): Promise<ScriptDoc> => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, (await loadScript(ctx.db, id)).state);
  return new ScriptDoc(doc);
};
/** The words that a comment is on now. */
const wordsOf = (script: ScriptDoc, { anchorStart, anchorEnd }: CommentThread): string | null => {
  const [first, last] = [idFromText(anchorStart), idFromText(anchorEnd)];
  const place = first && last && findStretch(script, first, last);
  if (!place) return null;
  const { lines } = script;
  const [i, j] = [place.from, place.to].map(({ line }) => lines.findIndex(({ id }) => id === line)) as [number, number];
  return lines
    .slice(i, j + 1)
    .map(({ runs }, k) => runsText(runs).slice(k ? 0 : place.from.offset, i + k === j ? place.to.offset : undefined))
    .join(' / ');
};

beforeAll(async () => {
  const db = await oldDatabase();
  const { id: userId } = (await db.query(`insert into users (email, name, colour, password_hash) values ('owner@example.com', 'Olive', '#abcdef', 'x') returning id`)).rows[0];
  const { comment, version } = sample;
  ids.real = await insertProject(db, userId, { title: 'Real', state: base64(sample.state), comments: [comment], versions: [{ content: version.content }] });

  made.add('sceneHeading', 'INT. ROOM - DAY').add('action', 'One two three.').add('action').add('action', '').add('poem', 'Not a line that anybody knows.').add('dialogue', 'Four ', 'five six.').add('character', 'ANN');
  made.text(1).format(4, 3, { bold: true, blink: true });
  made.text(1).format(6, 4, { italic: true });
  const ben = made.copy();
  ben.text(1).insert(3, ' and a half');
  ben.lines.delete(6, 1);
  Y.applyUpdate(made.doc, ben.state);
  const comments = [
    made.comment('two', [1, 15], [1, 18]),
    made.comment('DAY One', [0, 12], [1, 3]),
    // From the end of one line to the beginning of another: there is nothing in between but empty lines.
    made.comment('gone', [1, made.text(1).length], [4, 0], 'detached'),
    made.comment('Four five six', [5, 0], [5, 0], 'detached'),
    made.comment('five', [5, 0], [5, 0], 'detached'),
    { anchorStart: 'bm9uc2Vuc2U=', anchorEnd: '', quotedText: 'nonsense' },
    { ...made.comment('resolved', [1, 0], [1, 3], 'resolved') },
  ];
  const content = { type: 'doc', content: [{ type: 'sceneHeading', content: [{ type: 'text', text: 'INT. ROOM - DAY' }] }, { type: 'action' }, { type: 'haiku', content: [{ type: 'text', text: 'Old', marks: [{ type: 'underline' }, { type: 'link' }] }] }] };
  ids.made = await insertProject(db, userId, { title: 'Made', state: made.state, comments, versions: [{ content, name: 'First draft' }, { content }] });
  ids.empty = await insertProject(db, userId, { title: 'Empty' });
  const before = { type: 'doc', content: [{ type: 'action', content: [{ type: 'text', text: 'Before it broke.' }] }] };
  ids.broken = await insertProject(db, userId, { title: 'Broken', state: new Uint8Array([1, 2, 3, 4]), versions: [{ content: before }] });

  // Two servers start at the same time, and one of the version before is still running.
  const [first, second] = [createDb(TEST_DATABASE_URL), createDb(TEST_DATABASE_URL)];
  await Promise.all([first, second].map((server) => prepareDatabase(server, (line) => logged.push(line))));
  await expect(db.query('update project_docs set crdt_state = $1', [Buffer.from([0, 0])])).rejects.toThrow('crdt_state');
  for (const server of [db, first, second]) await server.end();
  ctx = await createTestApp({ keepData: true });
  await ctx.db.query(`update users set password_hash = (select $1::text)`, ['x']);
  const helper = await makeUser(ctx, 'helper@example.com');
  await ctx.db.query('update users set password_hash = (select password_hash from users where id = $1)', [helper.id]);
  owner = { ...helper, id: userId, cookie: await signIn(ctx, 'owner@example.com') };
});
afterAll(() => ctx.close());

describe('scripts of the version before', () => {
  it('are converted once, also when two servers start at the same time', () => {
    expect(logged.filter((line) => line.startsWith('Applied migrations'))).toHaveLength(1);
    expect(logged.filter((line) => line.endsWith('is stored in the new way.'))).toHaveLength(2);
  });

  it('read the same afterwards, with their page count', async () => {
    const old = new Y.Doc();
    Y.applyUpdate(old, base64(sample.state));
    const before = linesOfOldScript(old);
    expect(before).toHaveLength(24);
    expect(before[5]).toEqual({ element: 'dialogue', runs: [{ text: 'I believe one of yours has the ' }, { text: 'other half', marks: ['bold'] }, { text: ' of my life in it.' }] });
    expect(asLines((await scriptOf(ids.real)).lines)).toEqual(before);
    expect(await project(ids.real)).toMatchObject({ pageCount: 1, title: 'Real' });
  });

  it('whatever there was in them', async () => {
    expect(asLines((await scriptOf(ids.made)).lines)).toEqual([
      plain('sceneHeading', 'INT. ROOM - DAY'),
      { element: 'action', runs: [{ text: 'One and a half ' }, { text: 'tw', marks: ['bold'] }, { text: 'o', marks: ['bold', 'italic'] }, { text: ' th', marks: ['italic'] }, { text: 'ree.' }] },
      plain('action', ''),
      plain('action', ''),
      plain('action', 'Not a line that anybody knows.'),
      plain('dialogue', 'Four five six.'),
    ]);
  });

  it('a project that had none has an empty one', async () => {
    expect(await project(ids.empty)).toMatchObject({ pageCount: 0 });
    const page = await openPage(ctx, owner.cookie, await project(ids.empty));
    page.add('The first line.');
    await page.stored(1);
    expect(await storedText(ctx, ids.empty)).toBe('The first line.');
    page.close();
  });

  it('open in the browser, and what is written in them is stored', async () => {
    const page = await openPage(ctx, owner.cookie, await project(ids.real));
    expect(page.texts[0]).toBe('INT. LAUNDROMAT - NIGHT');
    page.add('A new line.');
    await page.stored(1);
    page.close();
  });
});

describe('comments of the version before', () => {
  it('are on the same words', async () => {
    const [thread] = (await get(`${ids.real}/comments`)).threads as CommentThread[];
    expect(wordsOf(await scriptOf(ids.real), thread!)).toBe('other half');
  });

  it('wait for their words when those are gone, and are not put on others that only read the same', async () => {
    const threads = (await get(`${ids.made}/comments`)).threads as CommentThread[];
    const script = await scriptOf(ids.made);
    const found = Object.fromEntries(threads.map((thread) => [thread.quotedText, [wordsOf(script, thread), thread.status]]));
    expect(found).toEqual({
      two: ['two', 'open'],
      'DAY One': ['DAY / One', 'open'],
      gone: [null, 'open'],
      'Four five six': [null, 'open'],
      five: [null, 'open'],
      nonsense: [null, 'open'],
      resolved: ['One', 'resolved'],
    });
  });
});

describe('the history of the version before', () => {
  it('reads the same, and one can go back to it', async () => {
    const [version] = (await get(`${ids.real}/snapshots`)).snapshots.filter(({ kind }: SnapshotDetail) => kind === 'auto').slice(-1);
    const { blocks } = (await get(`${ids.real}/snapshots/${version.id}`)).snapshot as SnapshotDetail;
    expect(blocks.map(({ text }) => text)).toEqual(sample.version.content.content.map(({ content }) => content.map(({ text }) => text).join('')));
    const page = await openPage(ctx, owner.cookie, await project(ids.real));
    const [thread] = (await get(`${ids.real}/comments`)).threads as CommentThread[];
    page.write(...page.texts.slice(0, 5), 'Something else.', ...page.texts.slice(6, 20));
    await until('the server has it', async () => (await ctx.live.read(ids.real)).lines.length === 20);
    expect((await post(`${ids.real}/snapshots/${version.id}/restore`)).statusCode).toBe(200);
    await until('it reads as it did', () => page.texts.length === 24);
    expect(page.script.lines[5]!.runs[1]).toEqual({ text: 'other half', marks: ['bold'] });
    // Its words are not the same letters any more, but they are there again.
    const [again] = (await get(`${ids.real}/comments`)).threads as CommentThread[];
    expect(again!.id).toBe(thread!.id);
    expect(wordsOf(await scriptOf(ids.real), again!)).toBe('other half');
    page.close();
  });

  it('keeps names, kinds and what it does not know', async () => {
    const list = (await get(`${ids.made}/snapshots`)).snapshots as SnapshotDetail[];
    expect(list.map(({ kind, name }) => [kind, name]).toSorted()).toEqual([['auto', null], ['named', 'First draft']]);
    const { snapshot } = await get(`${ids.made}/snapshots/${list[0]!.id}`);
    expect(snapshot.blocks).toEqual([{ type: 'sceneHeading', text: 'INT. ROOM - DAY' }, { type: 'action', text: '' }, { type: 'action', text: 'Old' }]);
    const { rows } = await ctx.db.query('select count(*)::int as n from snapshots where project_id <> $1 and (lines is null or content is not null or crdt_snapshot is not null)', [ids.broken]);
    expect(rows[0].n).toBe(0);
  });
});

describe('a script that cannot be converted', () => {
  it('stays as it is and does not hold up the others', async () => {
    // Each of the two servers has tried.
    expect(logged.filter((line) => line.includes('could not be converted'))).toEqual([expect.stringContaining(ids.broken), expect.stringContaining(ids.broken)]);
    const { rows } = await ctx.db.query('select format, state from project_docs where project_id = $1', [ids.broken]);
    expect(rows[0]).toEqual({ format: 1, state: Buffer.from([1, 2, 3, 4]) });
    expect((await project(ids.broken)).title).toBe('Broken');
  });

  it('makes the server say that something is wrong, to whoever watches it and to administrators', async () => {
    await ctx.db.query(`update users set standing = 'admin' where id = $1`, [owner.id]);
    const health = await ctx.app.inject('/api/health');
    expect(health.statusCode).toBe(503);
    expect(health.json().problems).toEqual(['One script could not be converted to the present version and cannot be opened. Nothing in it is lost.']);
    const status = async (cookie: string) => (await ctx.app.inject({ url: '/api/status', headers: { cookie } })).json().status;
    expect((await status(owner.cookie)).problems).toEqual(['“Broken” could not be converted to the present version and cannot be opened. Nothing in it is lost.']);
    // Somebody who is not in that project does not hear what it is called.
    const other = await makeUser(ctx, 'other@example.com', 'Other', 'admin');
    await createProject(ctx, other.cookie, 'Theirs');
    expect((await status(other.cookie)).problems).toEqual(['One script could not be converted to the present version and cannot be opened. Nothing in it is lost.']);
  });

  it('says so to whoever opens it, and its versions can still be read', async () => {
    const page = await openPage(ctx, owner.cookie, await project(ids.broken));
    expect(page.refused).toBe('not-converted');
    page.close();
    const [version] = (await get(`${ids.broken}/snapshots`)).snapshots as SnapshotDetail[];
    expect((await get(`${ids.broken}/snapshots/${version!.id}`)).snapshot.blocks).toEqual([{ type: 'action', text: 'Before it broke.' }]);
    for (const path of ['duplicate', 'snapshots', `snapshots/${version!.id}/restore`]) {
      const res = await post(`${ids.broken}/${path}`, path === 'snapshots' ? { name: 'Draft' } : undefined);
      expect([path, res.statusCode, res.json().error.message]).toEqual([path, 409, 'This script could not be converted to the present version, so it cannot be opened right now. Nothing in it is lost.']);
    }
  });

  it('is no news any more once a restore has said so: the server is well, but administrators still hear of it', async () => {
    expect(await skipUnconverted(ctx.db)).toEqual(['Broken']);
    expect((await ctx.app.inject('/api/health')).json()).toEqual({ ok: true });
    const status = await ctx.app.inject({ url: '/api/status', headers: { cookie: owner.cookie } });
    expect(status.json().status.problems).toEqual(['“Broken” could not be converted to the present version and cannot be opened. Nothing in it is lost.']);
    const page = await openPage(ctx, owner.cookie, await project(ids.broken));
    expect(page.refused).toBe('not-converted');
    page.close();
    expect(await skipUnconverted(ctx.db)).toEqual([]);
  });

  it('is tried again at the next start, and the others are left alone', async () => {
    const before = await project(ids.made);
    const again: string[] = [];
    await convertScripts(ctx.db, (line) => again.push(line));
    expect(again).toEqual([expect.stringContaining(`${ids.broken} could not be converted`)]);
    expect((await project(ids.made)).edition).toBe(before.edition);
    await ctx.db.query('update project_docs set state = $2 where project_id = $1', [ids.broken, Buffer.from(new OldScript().add('action', 'Repaired.').state)]);
    await convertScripts(ctx.db, () => undefined);
    expect(await storedText(ctx, ids.broken)).toBe('Repaired.');
    expect((await ctx.app.inject('/api/health')).statusCode).toBe(200);
  });

  it('is not one from a later version of Writers Room, which is left alone', async () => {
    const { state } = await loadScript(ctx.db, ids.real);
    await ctx.db.query('update project_docs set format = format + 1 where project_id = $1', [ids.real]);
    await convertScripts(ctx.db, (line) => expect.fail(line));
    expect(await skipUnconverted(ctx.db)).toEqual([]);
    expect((await ctx.app.inject('/api/health')).statusCode).toBe(503);
    await ctx.db.query('update project_docs set format = format - 1 where project_id = $1', [ids.real]);
    expect((await loadScript(ctx.db, ids.real)).state).toEqual(state);
  });
});

it('a project that the version before made while the new one was already starting gets its script at the next start', async () => {
  const { rows } = await ctx.db.query<{ id: string }>(`insert into projects (title, format_profile, created_by) values ('In between', 'feature', $1) returning id`, [owner.id]);
  const { id } = rows[0]!;
  await addMember(ctx, id, owner.id, 'owner');
  expect((await get(id)).error.code).toBe('not_found');
  await convertScripts(ctx.db, () => undefined);
  expect(await project(id)).toMatchObject({ title: 'In between', pageCount: 0 });
});

describe('a browser that still has a copy from before the update', () => {
  const send = (id: string, copy: OldScript) => post(`${id}/snapshots/old-copy`, { update: Buffer.from(copy.state).toString('base64') });

  it('has nothing to say when the server had all of it', async () => {
    expect((await send(ids.made, made)).json()).toEqual({ kept: false });
    expect((await send(ids.made, new OldScript())).json()).toEqual({ kept: false });
  });

  it('gets the words that never reached the server into the history, once', async () => {
    const copy = made.copy();
    copy.text(0).insert(4, ' TRAIN');
    expect((await send(ids.made, copy)).json()).toEqual({ kept: true });
    const [own] = (await get(`${ids.made}/snapshots`)).snapshots as SnapshotDetail[];
    expect(own).toMatchObject({ kind: 'offline', createdBy: { name: 'Olive' } });
    expect((await get(`${ids.made}/snapshots/${own!.id}`)).snapshot.blocks[0]).toEqual({ type: 'sceneHeading', text: 'INT. TRAIN ROOM - DAY' });
    const { length } = (await get(`${ids.made}/snapshots`)).snapshots as SnapshotDetail[];
    expect((await send(ids.made, copy)).json()).toEqual({ kept: true });
    expect((await get(`${ids.made}/snapshots`)).snapshots).toHaveLength(length);
  });

  it('is not believed when it sends something else', async () => {
    expect((await post(`${ids.made}/snapshots/old-copy`, { update: 'AQIDBA==' })).statusCode).toBe(400);
    expect((await post(`${ids.made}/snapshots/old-copy`, { update: 'not base64!' })).statusCode).toBe(400);
    const reader = await makeUser(ctx, 'reader@example.com');
    await addMember(ctx, ids.made, reader.id, 'reader');
    const res = await ctx.app.inject({ method: 'POST', url: `/api/projects/${ids.made}/snapshots/old-copy`, headers: { cookie: reader.cookie }, payload: { update: Buffer.from(made.state).toString('base64') } });
    expect(res.statusCode).toBe(403);
  });
});
