import { z } from 'zod';

/** Values that only stand in .env.example as an example. Everybody can read them there. */
export const EXAMPLE_VALUES = {
  SESSION_SECRET: 'change-me-to-a-long-random-string-please',
  BOOTSTRAP_OWNER_PASSWORD: 'change-me-please',
} as const;

/** Something in the settings makes it impossible to run. The message is for the person who runs the server. */
export class SettingsError extends Error {
  constructor(problems: string[]) {
    super(problems.map((p) => `Settings problem: ${p}`).join('\n'));
    this.name = 'SettingsError';
  }
}

/** While starting: say what is wrong, without a stack trace around it, and stop. */
export function refuseToStart(err: SettingsError): never {
  console.error(err.message);
  process.exit(1);
}

const WORDS: Record<string, boolean> = { '1': true, true: true, yes: true, on: true, '0': false, false: false, no: false, off: false };

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production'], 'NODE_ENV must be production, development or test.').default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number('PORT must be a number, for example 3000.').int('PORT must be a whole number, for example 3000.').min(0).max(65535).default(3000),
  DATABASE_URL: z.string(),
  SESSION_SECRET: z
    .string('SESSION_SECRET is missing. Put a long random text there; this makes one: openssl rand -hex 32')
    .min(16, 'SESSION_SECRET is too short: it needs at least 16 characters. This makes a good one: openssl rand -hex 32'),
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: z.boolean().optional(),

  // Mail. SMTP when SMTP_HOST is set; without it a note in the log says that an email was not sent
  // (in development the log shows the whole email).
  MAIL_TRANSPORT: z.enum(['smtp', 'console', 'memory'], 'MAIL_TRANSPORT must be smtp or console.').optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.number().default(587),
  SMTP_SECURE: z.boolean().default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('Writers Room <writers-room@localhost>'),

  // First account, created on start if missing. Accounts are invite-only otherwise.
  BOOTSTRAP_OWNER_EMAIL: z.string().optional(),
  BOOTSTRAP_OWNER_NAME: z.string().optional(),
  BOOTSTRAP_OWNER_PASSWORD: z.string().optional(),

  // Serve a built web app from this folder (production). Unset in development.
  WEB_DIST: z.string().optional(),
});

export type Config = z.infer<typeof schema> & { cookieSecure: boolean; mailTransport: 'smtp' | 'console' | 'memory' };

type Env = Record<string, string | undefined>;

/**
 * Where the database is. DATABASE_URL wins; otherwise the usual PGHOST, PGPORT, PGUSER, PGPASSWORD and
 * PGDATABASE are put together, each part encoded, so that a password may contain any character.
 */
export function databaseUrl(env: Env): string {
  if (env.DATABASE_URL) {
    // The folder of a socket is fine too. An address that cannot be read must not be quoted: it contains the password.
    if (/^(\/|socket:)/.test(env.DATABASE_URL) || URL.canParse(env.DATABASE_URL.replace('@/', '@socket/'))) return env.DATABASE_URL;
    throw new SettingsError([
      'DATABASE_URL cannot be read. It must look like postgres://user:password@host:5432/name, with special characters in the password written as %XX. Setting PGHOST, PGUSER, PGPASSWORD and PGDATABASE instead takes every password as it is.',
    ]);
  }
  const missing = ['PGHOST', 'PGUSER', 'PGDATABASE'].filter((name) => !env[name]);
  if (missing.length === 3) {
    throw new SettingsError(['The database is not set. Set PGHOST, PGPORT, PGUSER, PGPASSWORD and PGDATABASE, or DATABASE_URL.']);
  }
  if (missing.length) throw new SettingsError([`The database is not set completely: ${missing.join(' and ')} is missing.`]);
  const port = env.PGPORT ?? '5432';
  if (!/^\d+$/.test(port)) throw new SettingsError(['PGPORT must be a number, for example 5432.']);
  const part = (name: string) => encodeURIComponent(env[name] ?? '');
  // A socket folder or an IPv6 address does not fit between "@" and ":"; as a parameter anything does.
  const [host, more] = /^[\w.-]+$/.test(env.PGHOST!) ? [env.PGHOST, ''] : ['socket', `?host=${part('PGHOST')}`];
  return `postgres://${part('PGUSER')}:${part('PGPASSWORD')}@${host}:${port}/${part('PGDATABASE')}${more}`;
}

/** https://writers.example.com, however it was written: without a slash at the end, in lower case. */
function origin(value: string, warn: (problem: string) => void): string {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  const url = URL.canParse(withScheme) ? new URL(withScheme) : null;
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname) {
    throw new SettingsError([`APP_ORIGIN is not a web address: "${value}". Write the whole address people open, for example https://writers.example.com`]);
  }
  if (withScheme !== value) warn(`APP_ORIGIN has no https:// in front. Using ${url.origin}`);
  if (url.pathname !== '/' || url.search || url.hash) warn(`APP_ORIGIN must be the address alone, without anything after it. Using ${url.origin}`);
  return url.origin;
}

function readConfig(raw: NodeJS.ProcessEnv, warn: (problem: string) => void): Config {
  // Docker Compose passes a setting that is not set as an empty one: the same thing.
  const env: Env = {};
  for (const [name, value] of Object.entries(raw)) if (value?.trim()) env[name] = value;

  // A mistake in the mail settings must not keep the whole site down: say so and use the usual value.
  const word = (name: string): boolean | undefined => {
    const text = env[name]?.trim().toLowerCase();
    if (text === undefined) return undefined;
    if (WORDS[text] === undefined) warn(`${name} must be true or false, not "${env[name]}". It is ignored.`);
    return WORDS[text];
  };
  let smtpPort: number | undefined;
  if (env.SMTP_PORT) {
    if (/^\d{1,5}$/.test(env.SMTP_PORT.trim())) smtpPort = Number(env.SMTP_PORT);
    else warn(`SMTP_PORT must be a number, not "${env.SMTP_PORT}". Using 587.`);
  }

  const problems: string[] = [];
  let database = '';
  let appOrigin: string | undefined;
  for (const read of [() => (database = databaseUrl(env)), () => (appOrigin = env.APP_ORIGIN && origin(env.APP_ORIGIN.trim(), warn))]) {
    try {
      read();
    } catch (err) {
      if (!(err instanceof SettingsError)) throw err;
      problems.push(err.message.replace(/^Settings problem: /, ''));
    }
  }
  const parsed = schema.safeParse({
    ...env,
    DATABASE_URL: database,
    APP_ORIGIN: appOrigin,
    COOKIE_SECURE: word('COOKIE_SECURE'),
    SMTP_PORT: smtpPort,
    // Port 465 always speaks TLS from the first byte.
    SMTP_SECURE: smtpPort === 465 ? true : word('SMTP_SECURE'),
  });
  if (!parsed.success) problems.push(...parsed.error.issues.map((i) => i.message));
  if (problems.length || !parsed.success) throw new SettingsError(problems);

  const c = parsed.data;
  if (c.NODE_ENV === 'production') {
    if (c.SESSION_SECRET === EXAMPLE_VALUES.SESSION_SECRET) {
      warn('SESSION_SECRET still has the example value, which anybody can read. Replace it with the output of: openssl rand -hex 32 (everyone signs in once more). Until then nobody can make reading links.');
    }
    if (/^https?:\/\/(localhost|127\.|\[::1\])/.test(c.APP_ORIGIN)) {
      warn(`APP_ORIGIN is ${c.APP_ORIGIN}, so links in invitations only work on this computer. Set it to the address people open, for example https://writers.example.com`);
    }
  }
  return {
    ...c,
    cookieSecure: c.COOKIE_SECURE ?? c.APP_ORIGIN.startsWith('https://'),
    mailTransport: c.MAIL_TRANSPORT ?? (c.SMTP_HOST ? 'smtp' : 'console'),
  };
}

/**
 * The settings, checked. Things the site can live with are reported through `warn`; anything that makes
 * it unusable throws a SettingsError. For the program's own environment (no argument) that error is
 * printed as it is and the program stops, so that the log ends with a sentence somebody can act on.
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  warn: (problem: string) => void = (problem) => console.warn(`Settings: ${problem}`),
): Config {
  try {
    return readConfig(env, warn);
  } catch (err) {
    if (env === process.env && err instanceof SettingsError) refuseToStart(err);
    throw err;
  }
}
