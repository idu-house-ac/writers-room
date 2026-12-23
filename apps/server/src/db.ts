import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient;

/** How long to wait for a connection, and for the answer to a query. One that has died without a word must not hold up the others. */
const LIMITS = { connectionTimeoutMillis: 10_000, query_timeout: 20_000 };

/** For what may take longer: changing the tables, and waiting for another server that does it. */
export const patiently = (text: string) => ({ text, query_timeout: 3_600_000 }) as pg.QueryConfig;

/**
 * The connections to the database. When the database restarts or drops a connection, that is logged
 * and the next query opens a new one: a broken connection never ends the program, whether it was idle
 * or in use at that moment (whoever was using it gets the error from their query).
 */
export function createDb(connectionString: string, log: (msg: string) => void = console.warn, limits = LIMITS): Db {
  const pool = new pg.Pool({ connectionString, max: 10, keepAlive: true, ...limits });
  let told = 0;
  pool.on('connect', (client) => {
    client.on('error', (err) => {
      // A restart of the database breaks all connections at once: one line is enough.
      if (Date.now() - told < 1000) return;
      told = Date.now();
      log(`Lost a connection to the database (${err.message}). It is opened again when it is needed.`);
    });
  });
  // The pool reports idle connections once more; without a listener that would end the program.
  pool.on('error', () => {});
  return pool;
}

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Apply every .sql file in the migrations folder that has not been applied yet, in name order. */
export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.query(`create table if not exists schema_migrations (
    name text primary key,
    applied_at timestamptz not null default now()
  )`);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const { rows } = await db.query<{ name: string }>('select name from schema_migrations');
  const done = new Set(rows.map((r) => r.name));
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
    await withTransaction(db, async (tx) => {
      await tx.query(patiently(sql));
      await tx.query('insert into schema_migrations (name) values ($1)', [file]);
    }).catch((err: Error) => {
      throw new Error(`Migration ${file} failed: ${err.message}`);
    });
    applied.push(file);
  }
  return applied;
}

/** Test helper: drop everything and re-run migrations. Never called in production code paths. */
export async function resetDatabase(db: Db): Promise<void> {
  await db.query('drop schema public cascade; create schema public;');
  await migrate(db);
}

export async function withTransaction<T>(db: Db, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let broken = false;
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    // On a connection that is broken, or does not answer, there is nothing left to undo. Nobody may get it again.
    await client.query({ text: 'rollback', query_timeout: 2000 } as pg.QueryConfig).catch(() => {
      broken = true;
    });
    throw err;
  } finally {
    client.release(broken);
  }
}
