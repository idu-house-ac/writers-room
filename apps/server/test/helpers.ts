import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { AddressInfo } from 'node:net';
import type { ProjectDetail, Standing } from '@writers-room/shared';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb, resetDatabase, type Db, type Queryable } from '../src/db';
import { LiveScripts, type LiveOptions } from '../src/live';
import { MemoryMailer } from '../src/mail';
import { createUser } from '../src/users';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5433/writers_room_test';

export interface TestContext {
  app: FastifyInstance;
  live: LiveScripts;
  db: Db;
  mailer: MemoryMailer;
  appOrigin: string;
  /** What the live part had to complain about. A test that expects this takes it out again. */
  complaints: string[];
  /** The port that WebSockets connect to. */
  port(): Promise<number>;
  close(): Promise<void>;
}

export interface TestAppOptions {
  live?: Partial<LiveOptions>;
  env?: Record<string, string>;
  /** Do not empty the database first. For an app next to another one that is still running. */
  keepData?: boolean;
  /** Count requests, as in real life. */
  rateLimit?: boolean;
  log?: { write(line: string): void };
}

/** How many apps are using the test database now. */
let running = 0;

export async function createTestApp({ live: liveOptions, env, keepData = false, rateLimit = false, log }: TestAppOptions = {}): Promise<TestContext> {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DATABASE_URL,
    SESSION_SECRET: 'test-secret-test-secret-test-secret',
    APP_ORIGIN: 'http://localhost:5173',
    MAIL_TRANSPORT: 'memory',
    ...env,
  });
  // An app can still be busy with its last script after everybody has left it.
  if (!keepData && running) throw new Error('Another app is still using the test database. Start this one with keepData.');
  running++;
  const db = createDb(config.DATABASE_URL);
  if (!keepData) await resetDatabase(db);
  const mailer = new MemoryMailer();
  const complaints: string[] = [];
  const live = new LiveScripts(db, {
    debounce: 50,
    maxDebounce: 100,
    retries: [50],
    log: (message, error) => complaints.push(error instanceof Error ? `${message}: ${error.message}` : message),
    ...liveOptions,
  });
  const app = await buildApp({ config, db, mailer, rateLimit, live }, { log: log ?? null });
  await app.ready();
  let listening: Promise<unknown> | null = null;
  return {
    app,
    db,
    mailer,
    live,
    complaints,
    appOrigin: config.APP_ORIGIN,
    port: async () => {
      await (listening ??= app.listen({ port: 0, host: '127.0.0.1' }));
      return (app.server.address() as AddressInfo).port;
    },
    close: async () => {
      await live.stop(1_000);
      await app.close();
      await db.end();
      running--;
      if (complaints.length) throw new Error(`Unexpected complaints:\n${complaints.join('\n')}`);
    },
  };
}

/** The session cookie from a response, ready to send back in a `cookie` header. */
export function cookieFrom(res: LightMyRequestResponse): string {
  const header = res.headers['set-cookie'];
  const list = Array.isArray(header) ? header : header ? [header] : [];
  const session = list.find((c) => /^(__Host-)?wr_session=[^;]/.test(c));
  if (!session) throw new Error('No session cookie in response');
  return session.split(';')[0]!;
}

export type TestUser = Awaited<ReturnType<typeof makeUser>>;

export async function signIn(ctx: TestContext, email: string, password = 'password123'): Promise<string> {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`sign-in failed: ${res.body}`);
  return cookieFrom(res);
}

/** On the team, unless something else is said. */
export async function makeUser(ctx: TestContext, email: string, name = email.split('@')[0]!, standing: Standing = 'team', password = 'password123') {
  const user = await createUser(ctx.db, { email, name, password, standing });
  return { ...user, password, cookie: await signIn(ctx, email, password) };
}

export async function createProject(ctx: TestContext, cookie: string, title = 'Untitled', formatProfile = 'feature') {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: { title, formatProfile } });
  if (res.statusCode !== 201) throw new Error(`create project failed: ${res.body}`);
  return res.json().project as ProjectDetail;
}

export const addMember = (ctx: TestContext, projectId: string, userId: string, role: string) =>
  ctx.db.query('insert into project_members (project_id, user_id, role) values ($1, $2, $3)', [projectId, userId, role]);

/** An address that is known to be theirs. */
export const confirmAddress = (ctx: TestContext, email: string) => ctx.db.query('update users set email_confirmed_at = now() where email = $1', [email]);

/** Ask for a new password, and take the key out of the email. */
export async function forgotPassword(ctx: TestContext, email: string): Promise<string> {
  ctx.mailer.clear();
  const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email } });
  if (res.statusCode !== 200) throw new Error(`forgot-password failed: ${res.body}`);
  // Nobody waits for the email.
  await until('the email is there', () => ctx.mailer.last());
  return tokenFromMail(ctx, 'reset-password');
}

/** Pull the token out of the last emailed link, e.g. .../invite/<token> or .../reset-password/<token>. */
export function tokenFromMail(ctx: TestContext, pathPart: 'invite' | 'reset-password' | 'confirm-email'): string {
  const mail = ctx.mailer.last();
  if (!mail) throw new Error('No mail was sent');
  const match = mail.text.match(new RegExp(`${ctx.appOrigin}/${pathPart}/([A-Za-z0-9_-]+)`));
  if (!match) throw new Error(`No ${pathPart} link in mail:\n${mail.text}`);
  return match[1]!;
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until(what: string, condition: () => unknown, ms = 5_000): Promise<void> {
  const start = Date.now();
  while (!(await condition())) {
    if (Date.now() - start > ms) throw new Error(`Waited in vain until ${what}`);
    await wait(10);
  }
}

/** The next time that the database is asked something like this, `work` is done before its answer is handed on. */
export function afterQuery(ctx: TestContext, like: RegExp, work: () => Promise<unknown>): void {
  const { query } = ctx.db;
  const asked = async (...args: Parameters<typeof query>) => {
    const answer = (await query.apply(ctx.db, args)) as unknown;
    if (!like.test(String(args[0]))) return answer;
    ctx.db.query = query;
    await work();
    return answer;
  };
  ctx.db.query = asked as unknown as typeof query;
}

/** Two people do something at the same moment: `change` is not over before `meanwhile` waits for it. */
export async function whileChanging<T>(ctx: TestContext, change: (tx: Queryable) => Promise<unknown>, meanwhile: () => PromiseLike<T>): Promise<T> {
  const tx = await ctx.db.connect();
  try {
    await tx.query('begin');
    await change(tx);
    const answer = Promise.resolve(meanwhile());
    await until('that waits', async () => (await ctx.db.query(`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)).rowCount);
    await tx.query('commit');
    return await answer;
  } finally {
    tx.release(true);
  }
}

/** The database refuses statements like this until the returned function is called. */
export function refuseQueries(ctx: TestContext, like: RegExp): () => void {
  const { query } = ctx.db;
  const refusing = (...args: Parameters<typeof query>) => (like.test(String(args[0])) ? Promise.reject(new Error('no space left on device')) : query.apply(ctx.db, args));
  ctx.db.query = refusing as unknown as typeof query;
  return () => void (ctx.db.query = query);
}
