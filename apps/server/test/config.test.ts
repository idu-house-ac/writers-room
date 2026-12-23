import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { databaseUrl, EXAMPLE_VALUES, loadConfig, SettingsError } from '../src/config';

const base = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db/x', SESSION_SECRET: 'a-secret-that-is-long-enough', APP_ORIGIN: 'https://writers.example.com' };

/** loadConfig with the warnings collected, and problems returned instead of thrown. */
function read(env: Record<string, string | undefined>) {
  const warnings: string[] = [];
  try {
    return { config: loadConfig(env as NodeJS.ProcessEnv, (w) => warnings.push(w)), warnings, problems: '' };
  } catch (err) {
    expect(err).toBeInstanceOf(SettingsError);
    return { config: null, warnings, problems: (err as Error).message };
  }
}

/** What the pg driver makes of an address. */
function understood(url: string) {
  const { user, password, host, port, database } = new pg.Client(url);
  return { user, password, host, port, database };
}

describe('the database settings', () => {
  it.each(['simple', 'a@b:c/d?e#f', '100% & $HOME "x" \'y\' `z`', '%41%zz', 'pässwörd 🎬', '\\back\\slash+plus=equals&'])('takes the password %s as it is', (password) => {
    const url = databaseUrl({ PGHOST: 'db', PGPORT: '5433', PGUSER: 'writers_room', PGPASSWORD: password, PGDATABASE: 'writers_room' });
    expect(understood(url)).toEqual({ user: 'writers_room', password, host: 'db', port: 5433, database: 'writers_room' });
  });

  it('takes a socket folder, an IPv6 address, no password and the usual port', () => {
    const socket = databaseUrl({ PGHOST: '/var/run/postgresql', PGUSER: 'me', PGDATABASE: 'x' });
    expect(understood(socket)).toMatchObject({ host: '/var/run/postgresql', port: 5432, user: 'me' });
    expect(understood(databaseUrl({ PGHOST: '::1', PGUSER: 'me', PGDATABASE: 'x', PGPASSWORD: 'p' })).host).toBe('::1');
  });

  it('uses DATABASE_URL as it is when it is set, and ignores it when it is empty', () => {
    const pgVars = { PGHOST: 'db', PGUSER: 'u', PGDATABASE: 'x', PGPASSWORD: 'p' };
    expect(read({ ...base, ...pgVars }).config!.DATABASE_URL).toBe('postgres://u:p@db/x');
    expect(read({ ...base, ...pgVars, DATABASE_URL: '' }).config!.DATABASE_URL).toBe('postgres://u:p@db:5432/x');
  });

  it('says what is missing, and never quotes an address that contains a password', () => {
    expect(read({ ...base, DATABASE_URL: undefined }).problems).toContain('The database is not set.');
    expect(read({ ...base, DATABASE_URL: undefined, PGHOST: 'db', PGUSER: 'u' }).problems).toContain('PGDATABASE is missing');
    const { problems } = read({ ...base, DATABASE_URL: 'postgres://u:hunter#2/x@db/y' });
    expect(problems).toContain('DATABASE_URL cannot be read');
    expect(problems).not.toContain('hunter');
  });
});

describe('the other settings', () => {
  it('names every problem in one go, as sentences', () => {
    const { problems } = read({ NODE_ENV: 'production', SESSION_SECRET: 'short', APP_ORIGIN: 'https://', PORT: 'x' });
    expect(problems.split('\n')).toHaveLength(4);
    for (const line of problems.split('\n')) expect(line).toMatch(/^Settings problem: [A-Z].*/);
    expect(problems).toContain('SESSION_SECRET is too short');
    expect(problems).toContain('APP_ORIGIN is not a web address');
    expect(problems).toContain('PORT must be a number');
    expect(read({ ...base, SESSION_SECRET: '' }).problems).toContain('SESSION_SECRET is missing');
  });

  it.each([
    ['https://writers.example.com/', false],
    ['https://Writers.Example.com', false],
    ['https://writers.example.com:443', false],
    ['writers.example.com', true],
    ['https://writers.example.com/app', true],
  ])('reads the address %s as https://writers.example.com', (value, warned) => {
    const { config, warnings } = read({ ...base, APP_ORIGIN: value });
    expect(config!.APP_ORIGIN).toBe('https://writers.example.com');
    expect(config!.cookieSecure).toBe(true);
    expect(warnings.length > 0).toBe(warned);
  });

  it('starts in spite of example values, a local address or mistakes in the mail settings, and says so', () => {
    const { config, warnings } = read({
      ...base,
      SESSION_SECRET: EXAMPLE_VALUES.SESSION_SECRET,
      APP_ORIGIN: 'http://localhost:5173',
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: 'five',
      SMTP_SECURE: 'maybe',
    });
    expect(config).toMatchObject({ SMTP_PORT: 587, SMTP_SECURE: false, mailTransport: 'smtp' });
    for (const name of ['SESSION_SECRET', 'APP_ORIGIN', 'SMTP_PORT', 'SMTP_SECURE']) expect(warnings.join('\n')).toContain(name);
  });

  it('says nothing about good settings', () => {
    const { warnings } = read({ ...base, SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465', SMTP_SECURE: 'false', SMTP_USER: '' });
    expect(warnings).toEqual([]);
  });

  it('uses TLS from the start on port 465, and otherwise when it is asked to', () => {
    expect(read({ ...base, SMTP_PORT: '465', SMTP_SECURE: 'false' }).config!.SMTP_SECURE).toBe(true);
    expect(read({ ...base, SMTP_PORT: '587', SMTP_SECURE: 'Yes' }).config!.SMTP_SECURE).toBe(true);
    expect(read({ ...base, SMTP_PORT: '' }).config).toMatchObject({ SMTP_PORT: 587, SMTP_SECURE: false });
  });

  it('knows the example values that .env.example really has', async () => {
    const example = await readFile(new URL('../../../.env.example', import.meta.url), 'utf8');
    for (const [name, value] of Object.entries(EXAMPLE_VALUES)) expect(example).toMatch(new RegExp(`^${name}=["']?${value}["']?$`, 'm'));
  });
});
