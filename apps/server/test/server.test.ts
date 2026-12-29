import { once } from 'node:events';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { confirmAddress, cookieFrom, createProject, createTestApp, forgotPassword, makeUser, refuseQueries, tokenFromMail, wait, type TestContext, type TestUser } from './helpers';

const PASSWORD = 'password123';

describe('the server as it runs on the internet', () => {
  let ctx: TestContext;
  let dir: string;
  let ann: TestUser;
  let log = '';

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'writers-room-'));
    await mkdir(path.join(dir, 'assets'));
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>Writers Room</title>');
    await writeFile(path.join(dir, 'assets', 'app-123.js'), 'console.log(1)');
    ctx = await createTestApp({ env: { APP_ORIGIN: 'https://writers.example.com', WEB_DIST: dir }, rateLimit: true, log: { write: (line) => void (log += line) } });
    ann = await makeUser(ctx, 'ann@example.com', 'Ann');
  });
  afterAll(async () => {
    await ctx.close();
    await rm(dir, { recursive: true });
  });

  it('tells browsers what they must not allow its pages', async () => {
    for (const url of ['/', '/projects/x', '/assets/app-123.js', '/api/health', '/api/projects', '/api/nothing']) {
      const { headers } = await ctx.app.inject(url);
      expect(headers['content-security-policy'], url).toBe(
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' wss://writers.example.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
      );
      expect(headers).toMatchObject({
        'x-frame-options': 'SAMEORIGIN',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'same-origin',
        'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        'strict-transport-security': 'max-age=31536000',
      });
    }
  });

  it('serves the app for every page, but no page in the place of a file that is gone', async () => {
    // Browsers ask every time whether there is a newer one.
    const fresh = 'public, max-age=0';
    for (const url of ['/', '/projects/123']) {
      const { statusCode, headers, body } = await ctx.app.inject(url);
      expect([statusCode, headers['content-type'], headers['cache-control']]).toEqual([200, 'text/html; charset=utf-8', fresh]);
      expect(body).toContain('Writers Room');
    }
    const file = await ctx.app.inject('/assets/app-123.js');
    expect([file.statusCode, file.headers['cache-control']]).toEqual([200, fresh]);
    expect((await ctx.app.inject('/assets/app-122.js')).statusCode).toBe(404);
    expect((await ctx.app.inject('/api/nothing')).json()).toEqual({ error: { code: 'not_found', message: 'Not found.' } });
  });

  it('does the same for a link that was cut off in the middle of a sign', async () => {
    for (const url of ['/invite/abc%', '/reset-password/%E0%A4%A']) {
      const { statusCode, headers, body } = await ctx.app.inject(url);
      expect([statusCode, headers['content-type'], headers['x-content-type-options']]).toEqual([200, 'text/html; charset=utf-8', 'nosniff']);
      expect(body).toContain('Writers Room');
    }
    const res = await ctx.app.inject('/api/auth/invites/abc%');
    expect([res.statusCode, res.json().error.message]).toEqual([400, 'This request is not one that Writers Room knows. Load the page again.']);
    expect(res.headers).toHaveProperty('content-security-policy');
  });

  it('gives out the app also while the database is away, so that the page can say what is going on', async () => {
    const { cookie } = await makeUser(ctx, 'away@example.com', 'Away');
    const get = async (url: string) => (await ctx.app.inject({ url, headers: { cookie } })).statusCode;
    const repair = refuseQueries(ctx, /./);
    expect(await Promise.all(['/', '/projects/x', '/assets/app-123.js', '/api/alive', '/api/health', '/api/projects'].map(get))).toEqual([200, 200, 200, 200, 503, 500]);
    repair();
    expect(await Promise.all(['/', '/api/health', '/api/projects'].map(get))).toEqual([200, 200, 200]);
  });
  it('keeps no keys in its log, and does not note down every time that somebody asks how it is', async () => {
    const project = await createProject(ctx, ann.cookie, 'With a guest');
    const { json } = await ctx.app.inject({ method: 'POST', url: `/api/projects/${project.id}/invites`, headers: { cookie: ann.cookie }, payload: { email: 'guest@example.com', role: 'reader' } });
    const key = tokenFromMail(ctx, 'invite');
    expect(json().link).toMatch(/^https:\/\/writers.example.com\/invite\/[\w-]{40,}$/);
    await confirmAddress(ctx, ann.email);
    const reset = await forgotPassword(ctx, ann.email);
    await ctx.app.inject({ method: 'POST', url: '/api/account/confirm-email', headers: { cookie: ann.cookie } });
    const confirm = tokenFromMail(ctx, 'confirm-email');
    log = '';
    for (const url of [`/invite/${key}`, `/api/auth/invites/${key}`, `/reset-password/${reset}?from=mail`, `/confirm-email/${confirm}`, '/api/health', '/api/nothing']) await ctx.app.inject(url);
    await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${key}/accept`, payload: {} });
    for (const secret of [key, reset, confirm]) expect(log).not.toContain(secret);
    const asked = log.trim().split('\n').flatMap((line) => (JSON.parse(line) as { req?: { method: string; url: string } }).req ?? []);
    expect(asked.map(({ method, url }) => `${method} ${url}`)).toEqual(['GET /invite/…', 'GET /api/auth/invites/…', 'GET /reset-password/…?from=mail', 'GET /confirm-email/…', 'GET /api/nothing', 'POST /api/auth/invites/…/accept']);
  });

  it('counts what an address asks for, except the files of the app', async () => {
    const ask = async (url: string) => (await ctx.app.inject({ url, remoteAddress: '203.0.113.9' })).statusCode;
    for (let i = 0; i < 1600; i++) if ((await ask('/assets/app-123.js')) !== 200) throw new Error(`refused after ${i}`);
    expect(await ask('/')).toBe(200);
    expect(await ask('/api/auth/me')).toBe(401);
    for (let i = 0; i < 1499; i++) await ask('/api/health');
    expect(await ask('/api/auth/me')).toBe(429);
    expect(await ask('/')).toBe(200);
  });

  it('counts by the address that the web server in front has seen, not by one that a visitor claims', async () => {
    const ask = async (claimed: string) => {
      const headers = { 'x-forwarded-for': `${claimed}, 203.0.113.10` };
      return (await ctx.app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { token: 'x', password: 'wrong' }, remoteAddress: '172.20.0.3', headers })).statusCode;
    };
    for (let i = 1; i <= 30; i++) expect(await ask(`198.51.100.${i}`)).toBe(404);
    expect(await ask('198.51.100.99')).toBe(429);
  });

  it('counts the same thing asked for in another spelling', async () => {
    const tryLink = async (url: string, remoteAddress: string) => await ctx.app.inject({ method: 'POST', url, payload: { token: 'x', password: 'wrong' }, remoteAddress });
    for (let i = 1; i <= 30; i++) expect((await tryLink('/%61pi/auth/reset-password', '203.0.113.11')).statusCode).toBe(404);
    expect((await tryLink('/%61pi/auth/reset-password', '203.0.113.11')).statusCode).toBe(429);
    expect((await tryLink('/api/%61uth/reset-password', '203.0.113.11')).statusCode).toBe(429);
    const refused = await tryLink('/api/auth/reset-password', '203.0.113.11');
    expect([refused.statusCode, refused.json().error.message]).toEqual([429, 'There have been too many requests from your connection. Wait a minute and try again.']);
    const ask = async (url: string) => (await ctx.app.inject({ url, headers: { cookie: ann.cookie }, remoteAddress: '203.0.113.12' })).statusCode;
    for (let i = 0; i < 1500; i++) if ((await ask('/%61pi/auth/me')) !== 200) throw new Error(`refused after ${i}`);
    expect(await ask('/%61pi/auth/me')).toBe(429);
    expect(await ask('/api/auth/me')).toBe(429);
    expect(await ask('/assets/%61pp-123.js')).toBe(200);
  });

  it('answers odd requests in plain words', async () => {
    const send = async (payload: string, type = 'application/json') =>
      (await ctx.app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: ann.cookie, 'content-type': type }, payload })).json().error.message as string;
    expect(await send('{"title": ')).toBe('This request is not one that Writers Room knows. Load the page again.');
    expect(await send('<x/>', 'text/xml')).toBe('This request is not one that Writers Room knows. Load the page again.');
    expect(await send(JSON.stringify({ title: 'x'.repeat(17 * 1024 * 1024), formatProfile: 'feature' }))).toBe('This is too large to be sent at once.');
    expect(await send(JSON.stringify({ title: 'x'.repeat(201), formatProfile: 'feature' }))).toBe('Use at most 200 characters for the title.');
    expect(await send('null')).toBe('Give the project a title.');
  });

  it('says so when a text has a character that the database does not take', async () => {
    const { id } = await createProject(ctx, ann.cookie, 'With a draft');
    const res = await ctx.app.inject({ method: 'POST', url: `/api/projects/${id}/snapshots`, headers: { cookie: ann.cookie }, payload: { name: 'Zero\u0000' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('This text has a character in it that cannot be stored.');
  });

  describe('the session cookie', () => {
    const signIn = () => ctx.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: ann.email, password: PASSWORD } });
    const me = (cookie: string) => ctx.app.inject({ url: '/api/auth/me', headers: { cookie } });
    /** This browser has not been told anything yet, so it is also told whom it knows. */
    const cookies = (res: Awaited<ReturnType<typeof me>>) => [res.headers['set-cookie'] ?? []].flat();
    /** What the version before had set. */
    const plain = (cookie: string) => cookie.replace('__Host-', '');
    const updatedAgo = (interval: string) => ctx.db.query(`update schema_migrations set applied_at = now() - $1::interval where name = '006_script_format.sql'`, [interval]);

    it('can only come from this very address', async () => {
      const [cookie] = cookies(await signIn());
      expect(cookie).toMatch(/^__Host-wr_session=[^;]+; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    });

    it('from before the update still counts, and gets its new name', async () => {
      const cookie = cookieFrom(await signIn());
      await updatedAgo('0 minutes');
      const res = await me(plain(cookie));
      expect(res.statusCode).toBe(200);
      expect(cookies(res)).toEqual([expect.stringMatching(/^__Host-wr_session=/), expect.stringMatching(/^__Host-wr_known=/)]);
      expect(cookies(res)[0]!.split(';')[0]).toBe(cookie);
    });

    it('with the old name does not count in any other case', async () => {
      const [before, other] = [cookieFrom(await signIn()), cookieFrom(await signIn())];
      // Next to a new one, even if that is not valid: somebody could have put it there.
      await updatedAgo('0 minutes');
      expect((await me(`__Host-wr_session=nonsense; ${plain(before)}`)).statusCode).toBe(401);
      expect((await me(`${other}; ${plain(before)}`)).statusCode).toBe(200);
      expect(cookies(await me(`${other}; ${plain(before)}`))).toEqual([expect.stringMatching(/^__Host-wr_known=/)]);
      // From a session that began after the update.
      await updatedAgo('1 hour');
      expect((await me(plain(before))).statusCode).toBe(401);
      // Longer after the update than any session from before it can have lasted.
      await ctx.db.query(`update sessions set created_at = now() - interval '40 days'`);
      await updatedAgo('31 days');
      expect((await me(plain(before))).statusCode).toBe(401);
      await updatedAgo('29 days');
      expect((await me(plain(before))).statusCode).toBe(200);
      // Not signed by this server.
      expect((await me('wr_session=abc.def')).statusCode).toBe(401);
    });

    it('is gone under both names after signing out', async () => {
      const cookie = cookieFrom(await signIn());
      const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/sign-out', headers: { cookie } });
      const ended = cookies(res).filter((text) => text.includes('wr_session'));
      expect(ended.map((text) => text.split(';')[0])).toEqual(['__Host-wr_session=', 'wr_session=']);
      expect(ended.every((text) => /Secure/.test(text) && /Path=\//.test(text) && /Expires=Thu, 01 Jan 1970/.test(text))).toBe(true);
      expect((await me(cookie)).statusCode).toBe(401);
    });
  });
});

describe('the server on somebody’s own computer', () => {
  let ctx: TestContext;
  let ann: TestUser;
  beforeAll(async () => {
    ctx = await createTestApp();
    ann = await makeUser(ctx, 'ann@example.com', 'Ann');
  });
  afterAll(() => ctx.close());

  const health = () => ctx.app.inject('/api/health');
  const status = async (user = ann) => (await ctx.app.inject({ url: '/api/status', headers: { cookie: user.cookie } })).json().status;

  it('works without HTTPS', async () => {
    const { headers } = await health();
    expect(headers['strict-transport-security']).toBeUndefined();
    expect(headers['content-security-policy']).toContain("connect-src 'self' ws://localhost:5173;");
    expect(ann.cookie).toMatch(/^wr_session=/);
  });

  it('is not well when the tables are not the ones that this version needs', async () => {
    await ctx.db.query('alter table project_docs rename column revision to other');
    const res = await health();
    await ctx.db.query('alter table project_docs rename column other to revision');
    expect([res.statusCode, res.json()]).toEqual([503, { ok: false, problems: ['The database does not fit this version of the app, so scripts cannot be opened.'] }]);
    expect((await health()).statusCode).toBe(200);
  });

  it('says whether it is well', async () => {
    expect((await health()).json()).toEqual({ ok: true });
    const repair = refuseQueries(ctx, /./);
    const res = await health();
    expect([res.statusCode, res.json()]).toEqual([503, { ok: false, problems: ['The database cannot be reached.'] }]);
    // To start again would not help with that, and would end everybody's connection.
    expect([(await ctx.app.inject('/api/alive')).statusCode, (await ctx.app.inject('/api/alive')).json()]).toEqual([200, { ok: true }]);
    repair();
  });

  describe('tells administrators', () => {
    const run = (kind: string, ok: boolean, hoursAgo: number, message = '') =>
      ctx.db.query(`insert into backup_runs (finished_at, ok, kind, message) values (now() - make_interval(hours => $1), $2, $3, $4)`, [hoursAgo, ok, kind, message]);
    const installed = (hoursAgo: number) => ctx.db.query(`update schema_migrations set applied_at = now() - make_interval(hours => $1) where name = '005_backup_runs.sql'`, [hoursAgo]);

    beforeAll(() => ctx.db.query(`update users set standing = 'admin' where id = $1`, [ann.id]));

    it('and nobody else', async () => {
      const ben = await makeUser(ctx, 'ben@example.com', 'Ben');
      await createProject(ctx, ben.cookie, 'His');
      expect(await status(ben)).toBeNull();
      expect((await ctx.app.inject('/api/status')).statusCode).toBe(401);
      expect(await status()).toEqual({ lastBackup: null, lastCopy: null, problems: [] });
    });

    it('when emails do not go out', async () => {
      ctx.mailer.trouble = new Error('The password is wrong.');
      const project = await createProject(ctx, ann.cookie, 'With a guest');
      const invite = () => ctx.app.inject({ method: 'POST', url: `/api/projects/${project.id}/invites`, headers: { cookie: ann.cookie }, payload: { email: 'guest@example.com', role: 'reader' } });
      await invite();
      expect((await status()).problems).toEqual(['The last email could not be sent. The password is wrong.']);
      ctx.mailer.trouble = null;
      await invite();
      expect((await status()).problems).toEqual([]);
    });

    it('when a backup is missing', async () => {
      await installed(100);
      expect((await status()).problems).toEqual(['There is no good backup yet.']);
      await run('nightly', false, 50, 'The disk is full.');
      expect((await status()).problems).toEqual(['There is no good backup yet. The last problem was: The disk is full.']);
      await run('nightly', true, 60);
      expect((await status()).problems).toEqual(['The last good backup is from 3 days ago. The last problem was: The disk is full.']);
      await run('manual', true, 1);
      const now = await status();
      expect(now.problems).toEqual([]);
      expect(Date.now() - Date.parse(now.lastBackup)).toBeGreaterThan(59 * 60_000);
      expect(Date.now() - Date.parse(now.lastBackup)).toBeLessThan(61 * 60_000);
    });

    it('when a backup is missing, also after one that was made while the clock was ahead', async () => {
      await run('nightly', true, -9_000);
      expect(Date.parse((await status()).lastBackup)).toBeLessThan(Date.now());
      await ctx.db.query(`delete from backup_runs where kind = 'manual'`);
      expect((await status()).problems).toEqual(['The last good backup is from 3 days ago. The last problem was: The disk is full.']);
      await run('manual', true, 1);
    });

    it('when copies do not reach the second place', async () => {
      await run('copy', false, 2, 'The password is wrong.');
      expect(await status()).toMatchObject({ lastCopy: null, problems: [] });
      await run('copy', false, 40, 'The password is wrong.');
      expect((await status()).problems).toEqual(['There is no good copy of a backup in the second place yet. The last problem was: The password is wrong.']);
      await run('copy', true, 41);
      expect((await status()).problems).toEqual(['The last good copy of a backup in the second place is from 41 hours ago. The last problem was: The password is wrong.']);
      // A problem from before the last good one has been dealt with.
      await ctx.db.query(`delete from backup_runs where kind = 'copy' and finished_at > now() - interval '41 hours'`);
      expect((await status()).problems).toEqual(['The last good copy of a backup in the second place is from 41 hours ago.']);
      await run('copy', true, 0);
      expect((await status()).problems).toEqual([]);
      expect((await status()).lastCopy).toBeTruthy();
    });

    it('when the second place is not in order, at once', async () => {
      const problem = 'The weekly check of the second place did not succeed. Something in it is damaged.';
      const { lastBackup } = await status();
      await run('check', false, 1, problem);
      expect((await status()).problems).toEqual([problem]);
      await run('copy', true, 0);
      expect((await status()).problems).toEqual([problem]);
      await run('check', true, 0);
      // A check says nothing about when the last backup was made.
      expect(await status()).toMatchObject({ lastBackup, problems: [] });
    });
  });
});

describe('stopping', () => {
  it('does not wait for a page that does not answer any more, and still answers others', async () => {
    const ctx = await createTestApp();
    const [port, answers] = [await ctx.port(), async (socket: Socket) => String(((await once(socket, 'data')) as [Buffer])[0])];
    const [silent, late] = [connect(port, '127.0.0.1'), connect(port, '127.0.0.1')];
    silent.write('GET /collab HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==\r\n\r\n');
    expect(await answers(silent)).toMatch(/^HTTP\/1.1 101 /);
    late.write('GET /api/health HTTP/1.1\r\n');
    await wait(50);
    const start = Date.now();
    const closed = ctx.close();
    await wait(100);
    late.write('Host: localhost\r\n\r\n');
    expect(await answers(late)).toMatch(/^HTTP\/1.1 200 /);
    await closed;
    expect(Date.now() - start).toBeLessThan(2_000);
    silent.destroy();
  });

  it('does not wait for a connection that a browser has opened and not used', async () => {
    const ctx = await createTestApp();
    const unused = connect(await ctx.port(), '127.0.0.1');
    await once(unused, 'connect');
    await wait(50);
    const start = Date.now();
    await ctx.close();
    expect(Date.now() - start).toBeLessThan(4_000);
  });
});
