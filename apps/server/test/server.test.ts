import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cookieFrom, createProject, createTestApp, makeUser, refuseQueries, tokenFromMail, type TestContext, type TestUser } from './helpers';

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

  it('keeps no keys in its log, and does not note down every time that somebody asks how it is', async () => {
    const project = await createProject(ctx, ann.cookie, 'With a guest');
    const { json } = await ctx.app.inject({ method: 'POST', url: `/api/projects/${project.id}/invites`, headers: { cookie: ann.cookie }, payload: { email: 'guest@example.com', role: 'reader' } });
    const key = tokenFromMail(ctx, 'invite');
    expect(json().link).toMatch(new RegExp(`/invite/${key}$`));
    await ctx.app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: ann.email } });
    const reset = tokenFromMail(ctx, 'reset-password');
    log = '';
    for (const url of [`/invite/${key}`, `/api/auth/invites/${key}`, `/reset-password/${reset}?from=mail`, '/api/health', '/api/nothing']) await ctx.app.inject(url);
    await ctx.app.inject({ method: 'POST', url: `/api/auth/invites/${key}/accept`, payload: {} });
    expect(log).not.toContain(key);
    expect(log).not.toContain(reset);
    const asked = log.trim().split('\n').flatMap((line) => (JSON.parse(line) as { req?: { method: string; url: string } }).req ?? []);
    expect(asked.map(({ method, url }) => `${method} ${url}`)).toEqual(['GET /invite/…', 'GET /api/auth/invites/…', 'GET /reset-password/…?from=mail', 'GET /api/nothing', 'POST /api/auth/invites/…/accept']);
  });

  it('counts what an address asks for, except the files of the app', async () => {
    const ask = async (url: string) => (await ctx.app.inject({ url, remoteAddress: '203.0.113.9' })).statusCode;
    for (let i = 0; i < 700; i++) if ((await ask('/assets/app-123.js')) !== 200) throw new Error(`refused after ${i}`);
    expect(await ask('/')).toBe(200);
    expect(await ask('/api/auth/me')).toBe(401);
    for (let i = 0; i < 599; i++) await ask('/api/health');
    expect(await ask('/api/auth/me')).toBe(429);
    expect(await ask('/')).toBe(200);
  });

  describe('the session cookie', () => {
    const signIn = () => ctx.app.inject({ method: 'POST', url: '/api/auth/sign-in', payload: { email: ann.email, password: PASSWORD } });
    const me = (cookie: string) => ctx.app.inject({ url: '/api/auth/me', headers: { cookie } });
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
      expect(cookies(res)).toEqual([expect.stringMatching(/^__Host-wr_session=/)]);
      expect(cookies(res)[0]!.split(';')[0]).toBe(cookie);
    });

    it('with the old name does not count in any other case', async () => {
      const [before, other] = [cookieFrom(await signIn()), cookieFrom(await signIn())];
      // Next to a new one, even if that is not valid: somebody could have put it there.
      await updatedAgo('0 minutes');
      expect((await me(`__Host-wr_session=nonsense; ${plain(before)}`)).statusCode).toBe(401);
      expect((await me(`${other}; ${plain(before)}`)).statusCode).toBe(200);
      expect(cookies(await me(`${other}; ${plain(before)}`))).toEqual([]);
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
      expect(cookies(res).map((text) => text.split(';')[0])).toEqual(['__Host-wr_session=', 'wr_session=']);
      expect(cookies(res).every((text) => /Secure/.test(text) && /Path=\//.test(text) && /Expires=Thu, 01 Jan 1970/.test(text))).toBe(true);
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

  it('says whether it is well', async () => {
    expect((await health()).json()).toEqual({ ok: true });
    const repair = refuseQueries(ctx, /./);
    const res = await health();
    expect([res.statusCode, res.json()]).toEqual([503, { ok: false, problems: ['The database cannot be reached.'] }]);
    repair();
  });

  describe('tells Owners', () => {
    const run = (kind: string, ok: boolean, hoursAgo: number, message = '') =>
      ctx.db.query(`insert into backup_runs (finished_at, ok, kind, message) values (now() - make_interval(hours => $1), $2, $3, $4)`, [hoursAgo, ok, kind, message]);
    const installed = (hoursAgo: number) => ctx.db.query(`update schema_migrations set applied_at = now() - make_interval(hours => $1) where name = '005_backup_runs.sql'`, [hoursAgo]);

    beforeAll(() => createProject(ctx, ann.cookie, 'Hers'));

    it('and nobody else', async () => {
      const ben = await makeUser(ctx, 'ben@example.com', 'Ben');
      expect(await status(ben)).toBeNull();
      expect((await ctx.app.inject('/api/status')).statusCode).toBe(401);
      expect(await status()).toEqual({ lastBackup: null, lastCopy: null, problems: [] });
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

    it('when copies do not reach the second place', async () => {
      await run('copy', false, 2, 'The password is wrong.');
      expect(await status()).toMatchObject({ lastCopy: null, problems: [] });
      await run('copy', false, 40, 'The password is wrong.');
      expect((await status()).problems).toEqual(['There is no good copy of a backup in the second place yet. The last problem was: The password is wrong.']);
      await run('copy', true, 41);
      expect((await status()).problems).toEqual(['The last good copy of a backup in the second place is from 41 hours ago. The last problem was: The password is wrong.']);
      await run('copy', true, 0);
      expect((await status()).problems).toEqual([]);
      expect((await status()).lastCopy).toBeTruthy();
    });
  });
});
