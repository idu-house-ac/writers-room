// One small module in front of the email provider so it can be swapped (see BRIEF.md).
import nodemailer, { type Transporter } from 'nodemailer';
import type { Config } from './config';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** What the log says about it in production when no mail server is set. Never names, titles or links. */
  unsent?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export class MemoryMailer implements Mailer {
  messages: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.messages.push(message);
  }
  last(): MailMessage | undefined {
    return this.messages[this.messages.length - 1];
  }
  clear(): void {
    this.messages = [];
  }
}

/** Development without a mail server: the whole email, links included, goes to the terminal. */
class ConsoleMailer implements Mailer {
  constructor(private log: (msg: string) => void) {}
  async send(message: MailMessage): Promise<void> {
    this.log(`\n===== EMAIL (not sent: no SMTP_HOST configured) =====\nTo: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n=====================================================\n`);
  }
}

/** Production without a mail server: only that an email was not sent, and what to do instead. */
class UnsentMailer implements Mailer {
  constructor(private log: (msg: string) => void) {}
  async send(message: MailMessage): Promise<void> {
    this.log(`Email to ${message.to} not sent, because no mail server is set (SMTP_HOST). ${message.unsent ?? ''}`.trim());
  }
}

/** What is wrong with the mail server, in words for the person who runs this server. */
export class MailError extends Error {
  constructor(cause: unknown, config: Config) {
    const { code, message, response } = cause as { code?: string; message: string; response?: string };
    const server = `The mail server ${config.SMTP_HOST}:${config.SMTP_PORT}`;
    const said = `It says: ${(response ?? message).replace(/\s+/g, ' ').trim().slice(0, 300)}`;
    const words = () => {
      if (code === 'EAUTH') return `${server} does not accept SMTP_USER and SMTP_PASS. ${said}`;
      if (code === 'EENVELOPE' || code === 'EMESSAGE') return `${server} does not take the email. Most of them want one of their own addresses in MAIL_FROM. ${said}`;
      if (code === 'EDNS') return `There is no server with the name ${config.SMTP_HOST} (SMTP_HOST), or this server has no connection to the internet.`;
      if (/ssl|tls|certificate/i.test(message)) return `No encrypted connection to ${config.SMTP_HOST}:${config.SMTP_PORT} is possible. Port 587 needs SMTP_SECURE=false, port 465 needs SMTP_SECURE=true. ${said}`;
      if (code === 'ESOCKET' || code === 'ETIMEDOUT' || code === 'ECONNECTION')
        return `${server} does not answer. Either SMTP_HOST or SMTP_PORT is wrong, or your hosting company blocks this port; 587 is the one most of them leave open.`;
      return `${server} cannot be used. ${said}`;
    };
    super(words(), { cause });
    this.name = 'MailError';
  }
}

export class SmtpMailer implements Mailer {
  private transport: Transporter;
  constructor(private config: Config) {
    const { hostname } = new URL(config.APP_ORIGIN);
    this.transport = nodemailer.createTransport({
      // How this server introduces itself. A container has no full name, and [127.0.0.1], the default then, is refused by
      // some, such as Google's SMTP relay.
      name: /\.[a-z][a-z0-9-]*$/.test(hostname) ? hostname : undefined,
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS ?? '' } : undefined,
      // Somebody is waiting for the answer: a mail server that cannot be reached must fail soon.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
  }
  async send({ to, subject, text, html }: MailMessage): Promise<void> {
    await this.plainly(this.transport.sendMail({ from: this.config.MAIL_FROM, to, subject, text, html }));
  }
  /** Connect and sign in, without sending anything. */
  async check(): Promise<void> {
    await this.plainly(this.transport.verify());
  }
  private async plainly(work: Promise<unknown>): Promise<void> {
    try {
      await work;
    } catch (err) {
      throw new MailError(err, this.config);
    }
  }
}

export function createMailer(config: Config, log: (msg: string) => void = console.log): Mailer {
  switch (config.mailTransport) {
    case 'smtp':
      return new SmtpMailer(config);
    case 'memory':
      return new MemoryMailer();
    default:
      return config.NODE_ENV === 'production' ? new UnsentMailer(log) : new ConsoleMailer(log);
  }
}

// ---- Templates ----

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#121110;color:#f2eee8;font-family:Inter,Helvetica,Arial,sans-serif;padding:32px">
<div style="max-width:520px;margin:0 auto;background:#1b1917;border:1px solid #2e2a27;border-radius:12px;padding:28px">
<p style="margin:0 0 16px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#a39c93">Writers Room</p>
<h1 style="margin:0 0 16px;font-size:22px">${escapeHtml(title)}</h1>
${bodyHtml}
</div></body></html>`;
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="background:#E0B04A;color:#1a1408;text-decoration:none;font-weight:600;padding:12px 18px;border-radius:8px;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:13px;color:#a39c93">Or paste this link into your browser:<br><span style="word-break:break-all">${escapeHtml(href)}</span></p>`;
}

export function inviteEmail(opts: {
  to: string;
  inviterName: string;
  projectTitle: string;
  roleLabel: string;
  link: string;
  expiresInDays: number;
}): MailMessage {
  const subject = `${opts.inviterName} invited you to "${opts.projectTitle}" on Writers Room`;
  const text = `${opts.inviterName} invited you to join the project "${opts.projectTitle}" as ${opts.roleLabel}.

Accept the invitation: ${opts.link}

This link works once and expires in ${opts.expiresInDays} days.`;
  const html = layout(
    `You're invited to "${opts.projectTitle}"`,
    `<p>${escapeHtml(opts.inviterName)} invited you to join as <strong>${escapeHtml(opts.roleLabel)}</strong>.</p>${button(opts.link, 'Accept invitation')}<p style="font-size:13px;color:#a39c93">This link works once and expires in ${opts.expiresInDays} days.</p>`,
  );
  return { to: opts.to, subject, text, html, unsent: 'It was an invitation: whoever sent it can copy the link in the Share dialog.' };
}

export function testEmail(to: string): MailMessage {
  const text = 'This is a test. Writers Room can send emails: invitations and links for new passwords arrive like this one.';
  return { to, subject: 'Writers Room can send emails', text, html: layout('Emails work', `<p>${text}</p>`) };
}

export function passwordResetEmail(opts: { to: string; name: string; link: string; expiresInMinutes: number }): MailMessage {
  const subject = 'Reset your Writers Room password';
  const text = `Hi ${opts.name},

Someone asked to reset the password for this Writers Room account. If that was you, open this link:

${opts.link}

The link expires in ${opts.expiresInMinutes} minutes. If you did not ask for this, you can ignore this email.`;
  const html = layout(
    'Reset your password',
    `<p>Hi ${escapeHtml(opts.name)}, someone asked to reset the password for this account. If that was you, use the button below.</p>${button(opts.link, 'Choose a new password')}<p style="font-size:13px;color:#a39c93">The link expires in ${opts.expiresInMinutes} minutes. If you did not ask for this, ignore this email.</p>`,
  );
  const unsent =
    'It was a link for a new password. Set one on the server instead, in the folder writers-room: ' +
    "docker compose exec app node --import tsx src/cli.ts set-password --email THE-ADDRESS --password 'THE-NEW-PASSWORD'";
  return { to: opts.to, subject, text, html, unsent };
}
