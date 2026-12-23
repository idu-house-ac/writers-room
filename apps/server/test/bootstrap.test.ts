import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bootstrapOwner } from '../src/bootstrap';
import { EXAMPLE_VALUES, loadConfig, type SettingsError } from '../src/config';
import { createDb, resetDatabase } from '../src/db';
import { createUser } from '../src/users';
import { TEST_DATABASE_URL } from './helpers';

const db = createDb(TEST_DATABASE_URL);
beforeEach(() => resetDatabase(db));
afterAll(() => db.end());

/** One start of the server: what it logs, or why it refuses. */
async function start(env: Record<string, string>, mode = 'production') {
  const config = loadConfig({ NODE_ENV: mode, DATABASE_URL: TEST_DATABASE_URL, SESSION_SECRET: 'a-secret-that-is-long-enough', APP_ORIGIN: 'https://w.example', ...env });
  const log: string[] = [];
  let refused = '';
  const refuse = (err: SettingsError): never => {
    refused = err.message;
    throw err;
  };
  await bootstrapOwner(db, config, (m) => log.push(m), refuse).catch((err) => {
    if (!refused) throw err;
  });
  const { rows } = await db.query<{ email: string }>('select email from users order by email');
  return { log: log.join('\n'), refused, accounts: rows.map((r) => r.email) };
}

const owner = { BOOTSTRAP_OWNER_EMAIL: 'Boss@Example.com', BOOTSTRAP_OWNER_NAME: 'Boss', BOOTSTRAP_OWNER_PASSWORD: 'a good password' };

describe('the first account', () => {
  it('is created once; after that the log says that its settings are not used', async () => {
    const first = await start(owner);
    expect(first.accounts).toEqual(['boss@example.com']);
    expect(first.log).toContain('Created the account boss@example.com');
    const second = await start({ ...owner, BOOTSTRAP_OWNER_PASSWORD: 'another password' });
    expect(second.accounts).toEqual(['boss@example.com']);
    expect(second.log).toContain('are not used');
    expect(second.log).not.toContain('Settings:');
    expect(second.log).not.toContain('password from .env.example');
  });

  it.each([
    [{}, 'Set BOOTSTRAP_OWNER_EMAIL and BOOTSTRAP_OWNER_PASSWORD'],
    [{ ...owner, BOOTSTRAP_OWNER_EMAIL: 'boss' }, 'not an email address'],
    [{ ...owner, BOOTSTRAP_OWNER_PASSWORD: 'short' }, 'at least 8 characters'],
  ])('refuses to start when nobody could ever sign in (%#)', async (env, reason) => {
    const { refused, accounts } = await start(env);
    expect(refused).toMatch(/^Settings problem: There is no account yet, so nobody can sign in\./);
    expect(refused).toContain(reason);
    expect(accounts).toEqual([]);
    // Outside production it only says so.
    const dev = await start(env, 'development');
    expect(dev.refused).toBe('');
    expect(dev.log).toContain(reason);
  });

  it('starts with useless settings for it when somebody else can sign in', async () => {
    await createUser(db, { email: 'ada@example.com', name: 'Ada', password: 'password123' });
    expect(await start({})).toEqual({ log: '', refused: '', accounts: ['ada@example.com'] });
    const bad = await start({ ...owner, BOOTSTRAP_OWNER_EMAIL: 'boss' });
    expect(bad).toMatchObject({ refused: '', accounts: ['ada@example.com'] });
    expect(bad.log).toContain('No account was created');
  });

  it('says so at every start while that account has the example password', async () => {
    const example = { ...owner, BOOTSTRAP_OWNER_PASSWORD: EXAMPLE_VALUES.BOOTSTRAP_OWNER_PASSWORD };
    await start(example);
    expect((await start(owner)).log).toContain('Settings: The account boss@example.com has the example password');
  });
});
