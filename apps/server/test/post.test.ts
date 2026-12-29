import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, resetDatabase } from '../src/db';
import { MemoryMailer } from '../src/mail';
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
});

describe('too many', () => {
  it('for one address: anybody can ask for a new password for somebody else', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => post.send('password', message)));
    expect(results.toSorted()).toEqual(['limit', 'limit', 'limit', ...Array<string>(MAIL_LIMITS.password.toAddress!).fill('sent')]);
    expect(await post.send('password', { ...message, to: 'other@example.com' })).toBe('sent');
    await db.query(`update sent_mail set sent_at = now() - interval '61 minutes'`);
    expect(await post.send('password', message)).toBe('sent');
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
