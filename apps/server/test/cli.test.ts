import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb, resetDatabase } from '../src/db';
import { createUser } from '../src/users';
import { TEST_DATABASE_URL } from './helpers';

const db = createDb(TEST_DATABASE_URL);
beforeAll(async () => {
  await resetDatabase(db);
  await createUser(db, { email: 'boss@example.com', name: 'Boss', password: 'password123', standing: 'admin' });
});
afterAll(() => db.end());

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = async (...args: string[]): Promise<string> => {
  const env = { ...process.env, DATABASE_URL: TEST_DATABASE_URL, SESSION_SECRET: 'test-secret-test-secret-test-secret', NODE_ENV: 'test' };
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: root, env }).catch((error: { stdout: string; stderr: string }) => error);
  return (stdout + stderr).trim();
};

// Each call starts a program of its own, so those that do not depend on each other run at the same time.
it('accounts can be looked after from the server’s own command line', async () => {
  expect(await cli('create-user', '--email', 'Ada@Example.com', '--name', 'Ada', '--password', 'blue teapot')).toBe('Created the account ada@example.com (Our team).');
  const refusals = await Promise.all([
    cli('create-user', '--email', 'ada@example.com', '--name', 'Ada', '--password', 'blue teapot'),
    cli('create-user', '--email', 'ben@example.com', '--name', 'Ben', '--password', 'password1'),
    cli('create-user', '--email', 'ben@example.com', '--name', 'Ben', '--password', 'blue teapot', '--standing', 'king'),
    cli('set-standing', '--email', 'boss@example.com', '--standing', 'guest'),
    cli('open-account', '--email', 'nobody@example.com'),
    cli('dance'),
    // As on the pages. Nobody could sign in with such an address.
    cli('create-user', '--email', 'ben', '--name', 'Ben', '--password', 'blue teapot'),
    cli('create-user', '--email', 'ben@example.com', '--name', 'https://evil.example/x', '--password', 'blue teapot'),
  ]);
  expect(refusals).toEqual([
    'There is already an account for ada@example.com.',
    expect.stringMatching(/^This is one of the first passwords/),
    '--standing is one of guest, team, admin.',
    'There has to be an administrator. Make somebody else one first.',
    'There is no account for nobody@example.com. The command list-users shows all of them.',
    expect.stringMatching(/^Commands: list-users/),
    'Enter a valid email address.',
    'A name cannot be a web address.',
  ]);
  await db.query(`update users set closed_at = now(), email_confirmed_at = now() where email = 'ada@example.com'`);
  expect(await cli('list-users')).toMatch(/^boss@example.com\tBoss\tAdministrator\taddress not confirmed\t\S+\nada@example.com\tAda\tOur team\tclosed\t\S+$/);
  await db.query(`insert into sessions (id, user_id, expires_at) select 'hers', id, now() + interval '1 day' from users where email = 'ada@example.com'`);
  expect(await cli('set-password', '--email', 'ada@example.com', '--password', 'red teapot')).toContain('But the account is closed. The command open-account opens it again.');
  expect((await db.query('select from sessions')).rowCount).toBe(0);
  expect(await cli('set-standing', '--email', 'ada@example.com', '--standing', 'guest')).toBe('ada@example.com: Guest. But the account is closed. The command open-account opens it again.');
  expect(await cli('open-account', '--email', 'ada@example.com')).toBe('The account ada@example.com is open.');
  expect(await cli('set-standing', '--email', 'ada@example.com', '--standing', 'admin')).toBe('ada@example.com: Administrator.');
  expect(await cli('set-standing', '--email', 'ada@example.com', '--standing', 'admin')).toBe('ada@example.com: Administrator.');
  expect((await db.query(`select standing, closed_at from users where email = 'ada@example.com'`)).rows).toEqual([{ standing: 'admin', closed_at: null }]);
  // She hears of it each time that something has changed.
  expect((await db.query('select type, payload from notifications order by created_at')).rows).toEqual(
    ['guest', 'admin'].map((standing) => ({ type: 'standing', payload: { actor: { id: '', name: 'Somebody with access to the server' }, standing } })),
  );
}, 60_000);
