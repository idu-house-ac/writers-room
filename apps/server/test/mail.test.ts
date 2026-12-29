import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { createMailer, inviteEmail, MailError, passwordResetEmail, SmtpMailer } from '../src/mail';

const settings = (env: Record<string, string>) =>
  loadConfig({ DATABASE_URL: 'postgres://unused', SESSION_SECRET: 'a-secret-that-is-long-enough', APP_ORIGIN: 'https://w.example', ...env });

const invite = inviteEmail({ to: 'ben@example.com', inviterName: 'Ada Lovelace', projectTitle: 'Night Shift', roleLabel: 'Writer', link: 'https://w.example/invite/TOKEN-1', expiresInDays: 7 });
const reset = passwordResetEmail({ to: 'ada@example.com', name: 'Ada Lovelace', link: 'https://w.example/reset-password/TOKEN-2', expiresInMinutes: 60 });

describe('an invitation', () => {
  const inviting = (projectTitle: string, roleLabel = 'Writer') => inviteEmail({ to: 'ben@example.com', inviterName: 'Ada', projectTitle, roleLabel, link: 'https://w.example/invite/T', expiresInDays: 7 });

  it('has nothing in it that a title can pass off as ours', () => {
    const [text] = inviting('Harbour"\r\n\nYour account was locked.\u2028Write to us.').text.split('\n');
    expect(text).toBe('Ada invited you to the script "Harbour" Your account was locked. Write to us." in Writers Room, as a Writer.');
    for (const title of ['Unlock it: https://evil.example/x', 'WWW.evil.example', 'evil-parcel.com/pay']) {
      const { text, html } = inviting(title);
      expect(text).toMatch(/^Ada invited you to a script in Writers Room, as a Writer\.\n/);
      expect(html).toContain('Ada invited you to a script, as a Writer.');
      expect(text + html).not.toContain('evil');
    }
  });

  it('names the role in good English', () => {
    expect(inviting('Night Shift', 'Owner').text).toContain('to the script "Night Shift" in Writers Room, as an Owner.');
  });
});

describe('whose fault it is', () => {
  const answers = (response: string, command = 'RCPT TO') => new MailError({ message: 'no', code: 'EENVELOPE', command, response }, settings({ SMTP_HOST: 'mail.example.com' })).noSuchMailbox;

  it.each(['550 5.1.1 The email account that you tried to reach does not exist', '550 No such user here', '550 User unknown', '550-Verification failed for <x@y.example>\n550 Unrouteable address', '553 Invalid recipient', '550 Mailbox not found'])(
    'the address, when the mail server says: %s',
    (response) => expect(answers(response)).toBe(true),
  );

  it.each(['550 relay not permitted', '550 5.7.1 Unknown sender', '554 5.7.1 Relay access denied', '451 User unknown, try again later', '550 Administrative prohibition'])(
    'not the address, when it says: %s',
    (response) => expect(answers(response)).toBe(false),
  );

  it('not the address, when it does not take the sender', () => expect(answers('550 No such user here', 'MAIL FROM')).toBe(false));
});

describe('without a mail server', () => {
  async function logged(mode: string) {
    const log: string[] = [];
    const mailer = createMailer(settings({ NODE_ENV: mode }), (m) => log.push(m));
    await mailer.send(invite);
    await mailer.send(reset);
    return log.join('\n');
  }

  it('says in production that an email was not sent and what to do, without links, names or titles', async () => {
    const log = await logged('production');
    expect(log).toContain('Email to ben@example.com not sent');
    expect(log).toContain('copy the link in the Share dialog');
    expect(log).toContain('set-password');
    expect(log).not.toMatch(/TOKEN|https?:|Lovelace|Night Shift/);
  });

  it('shows the whole email in development', async () => {
    expect(await logged('development')).toMatch(/TOKEN-1[^]*TOKEN-2/);
  });
});

describe('with a mail server', () => {
  // A mail server with just enough manners to take one message, from its own addresses and with its own password.
  let server: Server;
  const received: string[] = [];
  beforeAll(async () => {
    server = createServer((socket) => {
      let data = false;
      socket.write('220 test\r\n');
      socket.on('data', (chunk) => {
        for (const line of chunk.toString().split('\r\n')) {
          received.push(line);
          if (data) {
            if (line === '.') {
              data = false;
              socket.write('250 stored\r\n');
            }
          } else if (/^DATA/i.test(line)) {
            data = true;
            socket.write('354 go on\r\n');
          } else if (/^EHLO/i.test(line)) socket.write('250-test\r\n250 AUTH PLAIN\r\n');
          else if (/^AUTH/i.test(line)) socket.write(line.endsWith(` ${btoa('\0room\0right')}`) ? '235 welcome\r\n' : '535-5.7.8 Username and Password\r\n535 5.7.8 not accepted\r\n');
          else if (/^MAIL/i.test(line)) socket.write(line.includes('@w.example') ? '250 ok\r\n' : '553 5.7.1 Sender address rejected\r\n');
          else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
          else if (line) socket.write('250 ok\r\n');
        }
      });
      socket.on('error', () => {});
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });
  afterAll(() => new Promise((done) => server.close(done)));
  const port = () => String((server.address() as { port: number }).port);
  const mailer = (env: Record<string, string> = {}) =>
    new SmtpMailer(settings({ SMTP_HOST: '127.0.0.1', SMTP_PORT: port(), SMTP_USER: 'room', SMTP_PASS: 'right', MAIL_FROM: 'Writers Room <room@w.example>', ...env }));

  it('finds out whether it lets us in, without sending anything', async () => {
    received.length = 0;
    await mailer().check();
    expect(received[0]).toBe('EHLO w.example');
    expect(received.join('\n')).toMatch(/AUTH PLAIN/);
    expect(received.join('\n')).not.toMatch(/MAIL|DATA/);
  });

  it.each([
    ['the password is wrong', { SMTP_PASS: 'wrong-secret' }, /^The mail server 127\.0\.0\.1:\d+ does not accept SMTP_USER and SMTP_PASS\. It says: 535-5\.7\.8 Username and Password 535 5\.7\.8 not accepted$/],
    ['nobody answers', { SMTP_PORT: '9' }, /^The mail server 127\.0\.0\.1:9 does not answer\. .* 587 /],
    ['the name is wrong', { SMTP_HOST: 'mail.no-such-name.invalid' }, /^There is no server with the name mail\.no-such-name\.invalid \(SMTP_HOST\)/],
    ['the encryption does not fit', { SMTP_SECURE: 'true' }, /^No encrypted connection to .* SMTP_SECURE=false/],
  ])('says in plain words that %s, and never the password', async (_what, env, words) => {
    const problem = await mailer(env).check().catch((err: Error) => err);
    expect((problem as Error).message).toMatch(words);
    expect(JSON.stringify([problem, (problem as Error).message])).not.toContain('wrong-secret');
  });

  it('does not call the settings wrong when it falls silent in the middle of an email', async () => {
    const silent = createServer((socket) => void socket.on('error', () => {}).write('220 test\r\n'));
    await new Promise<void>((done) => silent.listen(0, '127.0.0.1', done));
    try {
      const mailer = new SmtpMailer(settings({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String((silent.address() as { port: number }).port) }), 200);
      const problem = await mailer.send(invite).catch((err: Error) => err);
      expect((problem as Error).message).toMatch(/^The mail server 127\.0\.0\.1:\d+ answered at first, and then not any more\./);
    } finally {
      silent.close();
    }
  });

  it('says so when it does not take emails from the address in MAIL_FROM', async () => {
    await expect(mailer({ MAIL_FROM: 'room@elsewhere.example' }).send(invite)).rejects.toThrow(/does not take the email.*MAIL_FROM.*553 5\.7\.1 Sender address rejected/);
  });

  it('sends the email, and nothing of the text meant for the log', async () => {
    received.length = 0;
    const mailer = createMailer(settings({ NODE_ENV: 'production', SMTP_HOST: '127.0.0.1', SMTP_PORT: port(), MAIL_FROM: 'Writers Room <room@w.example>' }));
    await mailer.send(invite);
    const mail = received.join('\n');
    expect(mail).toContain('RCPT TO:<ben@example.com>');
    expect(mail).toContain('TOKEN-1');
    expect(mail).not.toContain('copy the link in the Share dialog');
  });
});
