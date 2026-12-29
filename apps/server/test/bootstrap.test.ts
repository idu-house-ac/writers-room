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
    expect((await db.query('select standing, email_confirmed_at from users')).rows).toEqual([{ standing: 'admin', email_confirmed_at: null }]);
    const second = await start({ ...owner, BOOTSTRAP_OWNER_PASSWORD: 'another password' });
    expect(second.accounts).toEqual(['boss@example.com']);
    expect(second.log).toContain('are not used');
    expect(second.log).not.toContain('Settings:');
    expect(second.log).not.toContain('password from .env.example');
  });

  it.each([
    [{}, 'Set BOOTSTRAP_OWNER_EMAIL and BOOTSTRAP_OWNER_PASSWORD'],
    [{ ...owner, BOOTSTRAP_OWNER_EMAIL: 'boss' }, 'not an email address'],
    [{ ...owner, BOOTSTRAP_OWNER_PASSWORD: 'short' }, 'BOOTSTRAP_OWNER_PASSWORD cannot be used.'],
    [{ ...owner, BOOTSTRAP_OWNER_PASSWORD: 'password' }, 'BOOTSTRAP_OWNER_PASSWORD cannot be used.'],
  ])('refuses to start when nobody could ever sign in (%#)', async (env, reason) => {
    const { refused, accounts } = await start(env);
    expect(refused).toMatch(/^Settings problem: There is no account yet, so nobody can sign in\./);
    expect(refused).toContain(reason);
    expect(accounts).toEqual([]);
    // Outside production it only says so, and takes any password.
    const dev = await start(env, 'development');
    expect(dev.refused).toBe('');
    if (reason.includes('cannot be used')) expect(dev.accounts).toEqual(['boss@example.com']);
    else expect(dev.log).toContain(reason);
  });

  it('is not made when there are others, whatever the settings say: their owner may have another address now', async () => {
    await createUser(db, { email: 'ada@example.com', name: 'Ada', password: 'password123', standing: 'admin' });
    expect(await start({})).toEqual({ log: '', refused: '', accounts: ['ada@example.com'] });
    for (const email of ['Boss@example.com', 'boss']) {
      const { refused, accounts, log } = await start({ ...owner, BOOTSTRAP_OWNER_EMAIL: email });
      expect([refused, accounts]).toEqual(['', ['ada@example.com']]);
      expect(log).toContain('are not used');
    }
  });

  describe('without an administrator, as after an update from before there were any', () => {
    const admins = async () => (await db.query<{ email: string }>(`select email from users where standing = 'admin' order by email`)).rows.map(({ email }) => email);
    const add = async (email: string, owns = false) => {
      const { id } = await createUser(db, { email, name: email, password: 'password123' });
      if (!owns) return;
      const { rows } = await db.query<{ id: string }>(`insert into projects (title, format_profile, created_by) values ('x', 'feature', $1) returning id`, [id]);
      await db.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [rows[0]!.id, id]);
    };

    it('it is whoever has the account from the settings', async () => {
      await add('ada@example.com', true);
      await add('boss@example.com');
      expect((await start(owner)).log).toContain('boss@example.com is the administrator now');
      expect(await admins()).toEqual(['boss@example.com']);
      expect((await start(owner)).log).not.toContain('is the administrator now');
    });

    it('or else whoever has been an Owner for the longest time', async () => {
      await add('reader@example.com');
      await add('ada@example.com', true);
      await add('ben@example.com', true);
      await start({});
      expect(await admins()).toEqual(['ada@example.com']);
      // Somebody whose account is closed looks after nothing.
      await db.query(`update users set closed_at = now() where email = 'ada@example.com'`);
      await start({});
      expect(await admins()).toEqual(['ada@example.com', 'ben@example.com']);
    });

    it('and when all accounts are closed, the log says what to do', async () => {
      await add('ada@example.com');
      await db.query('update users set closed_at = now()');
      expect((await start({})).log).toContain('open-account');
    });
  });

  it('says so at every start while that account has the example password', async () => {
    await createUser(db, { email: 'boss@example.com', name: 'Boss', password: EXAMPLE_VALUES.BOOTSTRAP_OWNER_PASSWORD, standing: 'admin' });
    expect((await start(owner)).log).toContain('Settings: The account boss@example.com has the example password');
  });
});
