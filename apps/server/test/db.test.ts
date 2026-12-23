import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
});
