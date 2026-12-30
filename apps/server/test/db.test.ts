import { createHash } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertNotNewer, prepareDatabase } from '../src/convert';
import { createDb, migrate, MIGRATIONS_DIR, patiently, resetDatabase, withTransaction } from '../src/db';
import { TEST_DATABASE_URL } from './helpers';

const log: string[] = [];
const db = createDb(TEST_DATABASE_URL, (m) => log.push(m));
// Somebody who closes connections from the outside, as a restart of the database does.
const outside = createDb(TEST_DATABASE_URL);
const breakConnections = (application: string) =>
  outside.query('select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1', [application]);

beforeAll(() => resetDatabase(db));
afterAll(async () => {
  await db.end();
  await outside.end();
});

describe('a broken connection', () => {
  it('is logged when it was idle, and the next query simply works', async () => {
    await Promise.all([1, 2, 3].map(() => db.query("select set_config('application_name', 'idle ones', false), pg_sleep(0.05)")));
    expect(db.idleCount).toBe(3);
    log.length = 0;
    await breakConnections('idle ones');
    await expect.poll(() => db.totalCount).toBe(0);
    expect(log).toHaveLength(1);
    expect(log[0]).toContain('Lost a connection to the database');
    expect((await db.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
  });

  it('fails only the transaction it was used for, with the real reason', async () => {
    const lost = withTransaction(db, async (tx) => {
      await tx.query("select set_config('application_name', 'busy one', false)");
      await breakConnections('busy one');
      await new Promise((r) => setTimeout(r, 50));
      await tx.query('select 1');
    });
    await expect(lost).rejects.toThrow(/terminat|connection|closed|not queryable/i);
    expect((await db.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
  });
});

describe('a database that does not answer', () => {
  const hasty = createDb(TEST_DATABASE_URL, () => {}, { connectionTimeoutMillis: 1000, query_timeout: 100 });
  afterAll(() => hasty.end());

  it('is not waited for for ever, unless something is known to take long', async () => {
    await expect(hasty.query('select pg_sleep(1)')).rejects.toThrow(/timeout/);
    expect((await hasty.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
    await hasty.query(patiently('select pg_sleep(0.3)'));
  });

  it('ends the transaction, and nobody gets that connection again', async () => {
    await expect(withTransaction(hasty, (tx) => tx.query('select pg_sleep(4)'))).rejects.toThrow(/timeout/);
    expect(hasty.totalCount).toBe(0);
  });

  it('is given up when it never takes the connection', async () => {
    const silent = createServer((socket) => void socket.on('error', () => {}));
    await new Promise<void>((done) => silent.listen(0, '127.0.0.1', done));
    const lost = createDb(`postgres://nobody@127.0.0.1:${(silent.address() as AddressInfo).port}/none`, () => {}, { connectionTimeoutMillis: 200, query_timeout: 100 });
    await expect(lost.query('select 1')).rejects.toThrow(/timeout/);
    await lost.end();
    silent.close();
  });
});

describe('migrations', () => {
  // A server carries out each of them once and then goes by its name. What is changed in one of these afterwards never gets
  // there, and the app looks for columns that its database does not have. Whatever is new belongs into a file of its own.
  it.each([
    ['001_init', '18d0be68d5b8a71aa800c1a7daaae0266d5633de704ba44a85f67b4d4fc0e5a1'],
    ['002_project_docs', 'd198a437677239603aa7a327f50a2ac0bc0b886264082a36137af9a0f8ed84ab'],
    ['003_comments', '04b252c9e004712092e26a5b4b2fb41531a96e5abdb478333d73302e37a58e0f'],
    ['004_snapshots', 'e6f779069c6073bc8600fb386d62ec33af89ff50d3cecc36dc51a9fc53df29ab'],
    ['005_backup_runs', '69fd1b4238e331d531c0b4811a03cc09e58a6ac950620e97fceb1857464c6b56'],
    ['006_script_format', 'eb1885485418578315f76d83eadf5b55f80a67e08fcb30bd03b84130e1acbcea'],
    ['007_accounts', 'ca39b9dbe33b66d7a5a265d9abebc8a7d778e91e9148c16a421e641bfa7e0454'],
  ])('%s is still what servers have carried out', async (name, sum) => {
    expect(createHash('sha256').update(await readFile(path.join(MIGRATIONS_DIR, `${name}.sql`))).digest('hex')).toBe(sum);
  });

  it('apply each file once and leave nothing of a file that fails', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'migrations-'));
    try {
      await writeFile(path.join(dir, '900_good.sql'), 'create table m_good (n int);');
      await writeFile(path.join(dir, '901_bad.sql'), 'create table m_half (n int); select * from nowhere;');
      await expect(migrate(db, dir)).rejects.toThrow(/^Migration 901_bad.sql failed: .*nowhere/);
      const { rows } = await db.query(`select to_regclass('m_good') is not null as good, to_regclass('m_half') is not null as half`);
      expect(rows[0]).toEqual({ good: true, half: false });
      await writeFile(path.join(dir, '901_bad.sql'), 'create table m_half (n int);');
      expect(await migrate(db, dir)).toEqual(['901_bad.sql']);
      expect(await migrate(db, dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true });
      await resetDatabase(db);
    }
  });

  it('007 keeps every invitation, says who starts projects from now on, and has people looked at', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'migrations-'));
    try {
      for (const file of (await readdir(MIGRATIONS_DIR)).filter((name) => name < '007')) await cp(path.join(MIGRATIONS_DIR, file), path.join(dir, file));
      await db.query('drop schema public cascade; create schema public;');
      await migrate(db, dir);
      const add = async (text: string, values: unknown[] = []) => (await db.query<{ id: string }>(`${text} returning id`, values)).rows[0]!.id;
      const user = (email: string) => add(`insert into users (email, name, colour, password_hash) values ($1, $1, '#123456', 'x')`, [email]);
      const [ada, ben, cleo] = [await user('ada@example.com'), await user('ben@example.com'), await user('cleo@example.com')];
      const project = await add(`insert into projects (title, format_profile, created_by) values ('x', 'feature', $1)`, [ada]);
      await db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'writer')`, [project, ada, ben]);
      await db.query(`insert into sessions (id, user_id, expires_at, last_seen_at) values ('a', $1, now() + interval '1 day', '2026-12-01'), ('b', $1, now() + interval '1 day', '2026-12-20')`, [ben]);
      const invite = (email: string, key: string, more = '') =>
        add(`insert into invites (project_id, email, role, token_hash, invited_by, expires_at, accepted_at, revoked_at) values ($1, $2, 'writer', $3, $4, now() + interval '3 days', ${more || 'null, null'})`, [project, email, key, ada]);
      // Two for one address, from a double click.
      const ids = [await invite('cleo@example.com', 'k1'), await invite('cleo@example.com', 'k2'), await invite('ben@example.com', 'k3', 'now(), null'), await invite('dora@example.com', 'k4', 'null, now()')];
      await db.query(`insert into notifications (user_id, type, payload) values ($1, 'invite', '{}'), ($1, 'mention', '{}')`, [cleo]);
      const written = async () => (await db.query('select id, email, name, avatar_url, colour, password_hash from users order by id')).rows.concat((await db.query('select id, email, project_id, role, expires_at, accepted_at, revoked_at from invites order by id')).rows);
      const before = await written();

      await cp(path.join(MIGRATIONS_DIR, '007_accounts.sql'), path.join(dir, '007_accounts.sql'));
      expect(await migrate(db, dir)).toEqual(['007_accounts.sql']);
      // What a restore compares with the backup from before the update is as it was.
      expect(await written()).toEqual(before);
      const { rows: people } = await db.query('select email, standing, email_confirmed_at, closed_at, last_seen_at from users order by email');
      expect(people).toEqual([
        { email: 'ada@example.com', standing: 'team', email_confirmed_at: null, closed_at: null, last_seen_at: null },
        { email: 'ben@example.com', standing: 'guest', email_confirmed_at: null, closed_at: null, last_seen_at: expect.any(Date) },
        { email: 'cleo@example.com', standing: 'guest', email_confirmed_at: null, closed_at: null, last_seen_at: null },
      ]);
      expect(people[1].last_seen_at.toISOString().slice(0, 10)).toBe('2026-12-20');
      const { rows: links } = await db.query('select l.token_hash, l.invite_id, l.by_email, l.created_by, l.expires_at = i.expires_at as same from invite_links l join invites i on i.id = l.invite_id order by token_hash');
      expect(links).toEqual(['k1', 'k2', 'k3', 'k4'].map((key, i) => ({ token_hash: key, invite_id: ids[i], by_email: false, created_by: ada, same: true })));
      expect((await db.query('select accepted_by from invites where accepted_at is not null')).rows).toEqual([{ accepted_by: ben }]);
      expect((await db.query('select type from notifications')).rows).toEqual([{ type: 'mention' }]);
      expect((await db.query('select what from to_check')).rows).toEqual([{ what: 'people' }]);
    } finally {
      await rm(dir, { recursive: true });
      await resetDatabase(db);
    }
  });

  it('a version of the app that does not know all of them does not start', async () => {
    await assertNotNewer(db);
    await db.query(`insert into schema_migrations (name) values ('099_later.sql')`);
    await expect(assertNotNewer(db)).rejects.toThrow(/belongs to a newer version of Writers Room than this one \(099_later.sql\)/);
    await expect(prepareDatabase(db, () => undefined)).rejects.toThrow(/belongs to a newer version/);
    await db.query(`delete from schema_migrations where name = '099_later.sql'`);
  });
});
