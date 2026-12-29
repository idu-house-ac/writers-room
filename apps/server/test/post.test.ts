import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, resetDatabase } from '../src/db';
import { loadConfig } from '../src/config';
import { MailError, MemoryMailer } from '../src/mail';
import { MAIL_LIMITS, Post } from '../src/post';
import { createUser } from '../src/users';
import { TEST_DATABASE_URL } from './helpers';

const db = createDb(TEST_DATABASE_URL);
const log: string[] = [];
const mailer = new MemoryMailer();
const post = new Post(db, mailer, (line) => log.push(line));
const message = { to: 'nadia@example.com', subject: 'Hello', text: 'Hello' };
let sender: string;

beforeAll(async () => {
  await resetDatabase(db);
  sender = (await createUser(db, { email: 'olive@example.com', name: 'Olive', password: 'password123' })).id;
});
beforeEach(async () => {
  Object.assign(mailer, { on: true, trouble: null, messages: [] });
  log.length = 0;
  await db.query('delete from sent_mail');
});
afterAll(() => db.end());

const noted = async () => (await db.query('select kind, recipient, result, problem from sent_mail order by sent_at')).rows;

describe('an email', () => {
  it('is noted with what became of it', async () => {
    expect(await post.send('invite', message, sender)).toBe('sent');
    mailer.trouble = new Error('The mail server does not answer.');
    expect(await post.send('invite', message, sender)).toBe('failed');
    expect(await noted()).toEqual([
      { kind: 'invite', recipient: message.to, result: 'sent', problem: null },
      { kind: 'invite', recipient: message.to, result: 'failed', problem: 'The mail server does not answer.' },
    ]);
    expect(log.join()).toContain('could not be sent');
    expect(log.join()).not.toContain(message.to);
  });

  it('is given up when the mail server is silent for too long', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const send = vi.spyOn(mailer, 'send').mockReturnValue(new Promise(() => undefined));
    const sending = post.send('invite', message, sender);
    await vi.waitFor(() => expect(send).toHaveBeenCalled(), { timeout: 2_000 }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await sending).toBe('failed');
    send.mockRestore();
    vi.useRealTimers();
  });

  it('counts when the mail server takes it after all, but later than anybody waits: otherwise a slow one would have no limits', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let end!: { take: () => void; refuse: (error: Error) => void };
    const slow = () => new Promise<void>((take, refuse) => (end = { take, refuse }));
    const send = vi.spyOn(mailer, 'send');
    const late = async () => {
      send.mockImplementationOnce(slow);
      const calls = send.mock.calls.length;
      const sending = post.send('password', message);
      while (send.mock.calls.length === calls) await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await sending).toBe('failed');
    };
    const { toAddress } = MAIL_LIMITS.password;
    try {
      for (let i = 0; i < toAddress!; i++) {
        await late();
        // Nobody knows yet.
        expect((await noted()).at(-1)).toMatchObject({ result: null });
        expect(await post.trouble()).toBe('The mail server has not taken the email within 15 seconds.');
        end.take();
        // The clock must not jump again before this is written.
        await expect.poll(async () => (await noted()).at(-1)!.result).toBe('sent');
      }
      expect((await noted()).map(({ result }) => result)).toEqual(Array(toAddress).fill('sent'));
      expect(await post.send('password', message)).toBe('limit');
      // Whoever caused it has read that an administrator can see why. It is over with the next one that goes out in time.
      expect(await post.trouble()).toBe('The mail server has not taken the email within 15 seconds.');
      await post.send('invite', message, sender);
      expect(await post.trouble()).toBeNull();

      await db.query('delete from sent_mail');
      await late();
      end.refuse(new Error('Too busy.'));
      await expect.poll(noted).toMatchObject([{ result: 'failed', problem: 'Too busy.' }]);
    } finally {
      send.mockRestore();
      vi.useRealTimers();
    }
  });

  it('is not sent without a mail server, and that is no trouble', async () => {
    mailer.on = false;
    expect(await post.send('password', message)).toBe('off');
    expect(await noted()).toEqual([]);
    expect(await post.trouble()).toBeNull();
  });
});

describe('trouble', () => {
  it('is what the last email says, unless that was the fault of its address, or long ago', async () => {
    expect(await post.trouble()).toBeNull();
    mailer.trouble = new Error('Wrong password.');
    await post.send('invite', message, sender);
    expect(await post.trouble()).toBe('Wrong password.');
    await db.query(`update sent_mail set sent_at = now() - interval '25 hours'`);
    expect(await post.trouble()).toBeNull();
    await post.send('invite', message, sender);
    mailer.trouble = null;
    await post.send('invite', message, sender);
    expect(await post.trouble()).toBeNull();
  });

  it('can be asked for without one kind of emails', async () => {
    mailer.trouble = new Error('down');
    await post.send('password', message);
    expect([await post.trouble(), await post.trouble('password')]).toEqual(['down', null]);
    await post.send('note', message);
    mailer.trouble = null;
    await post.send('password', message);
    expect([await post.trouble(), await post.trouble('password')]).toEqual([null, 'down']);
  });

  it('can be asked for the last hour alone: one full mailbox yesterday says nothing about now', async () => {
    mailer.trouble = new Error('Mailbox full.');
    await post.send('invite', message, sender);
    expect(await post.trouble('password', 1)).toBe('Mailbox full.');
    await db.query(`update sent_mail set sent_at = now() - interval '2 hours'`);
    expect([await post.trouble('password', 1), await post.trouble('password')]).toEqual([null, 'Mailbox full.']);
  });
});

describe('whether the mail server lets us in', () => {
  const fresh = () => new Post(db, mailer, () => undefined);

  it('is asked once a minute, however many want to know', async () => {
    const [post, check] = [fresh(), vi.spyOn(mailer, 'check')];
    expect(await Promise.all([post.works(), post.works()])).toEqual([true, true]);
    mailer.trouble = new Error('down');
    expect(await post.works()).toBe(true);
    expect(check).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    expect([await post.works(), await post.works()]).toEqual([false, false]);
    expect(check).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
    check.mockRestore();
  });

  it('is a no when it is silent for too long', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const check = vi.spyOn(mailer, 'check').mockReturnValue(new Promise(() => undefined));
    const works = fresh().works();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await works).toBe(false);
    check.mockRestore();
    vi.useRealTimers();
  });
});

describe('too many', () => {
  it('for one address: anybody can ask for a new password for somebody else', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => post.send('password', message)));
    expect(results.toSorted()).toEqual(['limit', 'limit', 'limit', ...Array<string>(MAIL_LIMITS.password.toAddress!).fill('sent')]);
    expect(await post.send('password', { ...message, to: 'other@example.com' })).toBe('sent');
    await db.query(`update sent_mail set sent_at = now() - interval '61 minutes'`);
    expect(await post.send('password', message)).toBe('sent');
  });

  it('are never those that did not get out: once the mail server works again, so do emails', async () => {
    mailer.trouble = new Error('down');
    for (const kind of ['password', 'confirm', 'invite'] as const) {
      for (let i = 0; i < 12; i++) expect(await post.send(kind, message, sender)).toBe('failed');
    }
    mailer.trouble = null;
    for (const kind of ['password', 'confirm', 'invite'] as const) expect(await post.send(kind, message, sender)).toBe('sent');
  });

  it('are also those to addresses that do not exist, or somebody could try out one after the other', async () => {
    const settings = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, SESSION_SECRET: 'a-secret-only-for-this-test-0123456789', SMTP_HOST: 'mail.example.com' });
    mailer.trouble = new MailError({ message: 'no', command: 'RCPT TO', response: '550 5.1.1 no such user' }, settings);
    const results = [];
    for (let i = 0; i < 11; i++) results.push(await post.send('confirm', { ...message, to: `x${i}@example.com` }, sender));
    expect(results).toEqual([...Array<string>(10).fill('refused'), 'limit']);
  });

  it('what is older than a month is forgotten', async () => {
    await post.send('note', message);
    await db.query(`update sent_mail set sent_at = now() - interval '31 days'`);
    await post.send('note', message);
    expect(await noted()).toHaveLength(1);
  });
});

describe('what nobody waits for', () => {
  it('is waited for when the server stops, and a mistake in it does no harm', async () => {
    let done = false;
    post.later(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      done = true;
    });
    post.later(() => Promise.reject(new Error('the database is away')));
    await post.settled();
    expect(done).toBe(true);
    expect(log.join()).toContain('the database is away');
  });
});
