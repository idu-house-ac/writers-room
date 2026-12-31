// One small module in front of the email provider so it can be swapped (see BRIEF.md).
import nodemailer, { type NodemailerError, type Transporter } from 'nodemailer';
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
  /** Whether there is a mail server at all. Without one, `send` only writes something into the log. */
  readonly on: boolean;
  send(message: MailMessage): Promise<void>;
  /** Connect and sign in, without sending anything. Fails with a `MailError`. */
  check(): Promise<void>;
}

/** For tests. */
export class MemoryMailer implements Mailer {
  on = true;
  messages: MailMessage[] = [];
  /** What is wrong with the mail server. */
  trouble: Error | null = null;
  async send(message: MailMessage): Promise<void> {
    if (!this.on) return;
    await this.check();
    this.messages.push(message);
  }
  async check(): Promise<void> {
    if (this.trouble) throw this.trouble;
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
  readonly on = false;
  constructor(private log: (msg: string) => void) {}
  async check(): Promise<void> {}
  async send(message: MailMessage): Promise<void> {
    this.log(`\n===== EMAIL (not sent: no SMTP_HOST configured) =====\nTo: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n=====================================================\n`);
  }
}

/** Production without a mail server: only that an email was not sent, and what to do instead. */
class UnsentMailer implements Mailer {
  readonly on = false;
  constructor(private log: (msg: string) => void) {}
  async check(): Promise<void> {}
  async send(message: MailMessage): Promise<void> {
    this.log(`Email to ${message.to} not sent, because no mail server is set (SMTP_HOST). ${message.unsent ?? ''}`.trim());
  }
}

/**
 * The digits after "550" say what it is about; 5.1.x is the address of the person it is for (RFC 3463). Some mail servers leave them
 * out. Then only their words tell that from "550 relay not permitted", which is about the settings and not about one address.
 */
const meansNoMailbox = (response: string): boolean =>
  /^5\d\d[ -]5\.\d+\.\d/.test(response)
    ? /^5\d\d[ -]5\.1\.\d/.test(response)
    : /^5/.test(response) && /no such|unknown|unrouteable|does not exist|not found|invalid (recipient|mailbox)/i.test(response);

/** What is wrong with the mail server, in words for the person who runs this server. */
export class MailError extends Error {
  /** It is not the mail server that is at fault: there is no mailbox with this address. */
  readonly noSuchMailbox: boolean;
  constructor(cause: unknown, config: Config) {
    const { code, message, response, command, timeoutType } = cause as NodemailerError;
    const noSuchMailbox = command === 'RCPT TO' && meansNoMailbox(response ?? '');
    const server = `The mail server ${config.SMTP_HOST}:${config.SMTP_PORT}`;
    const said = `It says: ${(response ?? message).replace(/\s+/g, ' ').trim().slice(0, 300)}`;
    const words = () => {
      if (noSuchMailbox) return `${server} knows of no mailbox with this address. ${said}`;
      if (code === 'EAUTH') return `${server} does not accept SMTP_USER and SMTP_PASS. ${said}`;
      if (code === 'EENVELOPE' || code === 'EMESSAGE') return `${server} does not take the email. Most of them want one of their own addresses in MAIL_FROM. ${said}`;
      if (code === 'EDNS') return `There is no server with the name ${config.SMTP_HOST} (SMTP_HOST), or this server has no connection to the internet.`;
      if (/ssl|tls|certificate/i.test(message)) return `No encrypted connection to ${config.SMTP_HOST}:${config.SMTP_PORT} is possible. Port 587 needs SMTP_SECURE=false, port 465 needs SMTP_SECURE=true. ${said}`;
      if (timeoutType === 'SOCKET_TIMEOUT') return `${server} answered at first, and then not any more. If that stays like this, ask whoever runs it.`;
      if (code === 'ESOCKET' || code === 'ETIMEDOUT' || code === 'ECONNECTION')
        return `${server} does not answer. Either SMTP_HOST or SMTP_PORT is wrong, or your hosting company blocks this port; 587 is the one most of them leave open.`;
      return `${server} cannot be used. ${said}`;
    };
    super(words(), { cause });
    this.name = 'MailError';
    this.noSuchMailbox = noSuchMailbox;
  }
}

export class SmtpMailer implements Mailer {
  readonly on = true;
  private transport: Transporter;
  /** `silence`: how long it may say nothing in the middle of an email. */
  constructor(private config: Config, silence = 30_000) {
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
      socketTimeout: silence,
    });
  }
  async send({ to, subject, text, html }: MailMessage): Promise<void> {
    await this.plainly(this.transport.sendMail({ from: this.config.MAIL_FROM, to, subject, text, html }));
  }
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

const small = (html: string) => `<p style="font-size:13px;color:#a39c93">${html}</p>`;

/** Mail programs make a link of it. */
export const WEB_ADDRESS = /:\/\/|\bwww\.|\.\p{L}{2,}\//iu;
/** What somebody has written, without the line breaks with which it could look like a paragraph of ours. */
export const oneLine = (text: string): string => text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').replace(TURNS, '');
/** Signs that turn round the direction of everything that comes behind them, in the words around a name too. */
export const TURNS = /[\u202a-\u202e\u2066-\u2069]/g;

/**
 * The title is not in the subject: it is somebody's own words, and this goes to people who do not know them. Every Writer can change
 * it, so it must not lead anywhere either.
 */
export function inviteEmail(opts: { to: string; inviterName: string; projectTitle: string; roleLabel: string; link: string; expiresInDays: number }): MailMessage {
  const { inviterName, roleLabel, link } = opts;
  const title = WEB_ADDRESS.test(opts.projectTitle) ? null : oneLine(opts.projectTitle);
  const role = `as ${/^[AEIOU]/.test(roleLabel) ? 'an' : 'a'} ${roleLabel}`;
  const about = `Use this link within ${opts.expiresInDays} days. After that it still brings you to the sign-in page. Scripts are best read on a computer; the same link works there.`;
  const unexpected = `If you do not know ${inviterName}, ignore this email.`;
  const text = `${inviterName} invited you to ${title === null ? 'a script' : `the script "${title}"`} in Writers Room, ${role}.

Accept the invitation: ${link}

${about}

${unexpected}`;
  const html = layout(
    'You are invited to a script',
    `<p>${escapeHtml(inviterName)} invited you to ${title === null ? 'a script' : `<strong>${escapeHtml(title)}</strong>`}, ${escapeHtml(role)}.</p>${button(link, 'Accept the invitation')}${small(escapeHtml(about))}${small(escapeHtml(unexpected))}`,
  );
  return { to: opts.to, subject: `${inviterName} invited you to Writers Room`, text, html, unsent: 'It was an invitation: whoever sent it can copy the link in the Share dialog.' };
}

export function testEmail(to: string): MailMessage {
  const text = 'This is a test. Writers Room can send emails: invitations and links for new passwords arrive like this one.';
  return { to, subject: 'Writers Room can send emails', text, html: layout('Emails work', `<p>${text}</p>`) };
}

/** What to do when somebody has forgotten their password and the server sends no emails. */
const SET_PASSWORD =
  'An administrator can make a link for a new password on the People page. Without one, set a password on the server, in the folder writers-room: ' +
  "docker compose exec app node --import tsx src/cli.ts set-password --email THE-ADDRESS --password 'THE-NEW-PASSWORD'";

export function passwordResetEmail(opts: { to: string; name: string; link: string; expiresInMinutes: number }): MailMessage {
  const about = `The link works for ${opts.expiresInMinutes} minutes. If you did not ask for it, ignore this email: nothing changes.`;
  const text = `Hello ${opts.name},

Somebody asked for a new password for your account in Writers Room. If that was you, open this link:

${opts.link}

${about}`;
  const html = layout(
    'Choose a new password',
    `<p>Hello ${escapeHtml(opts.name)}, somebody asked for a new password for your account. If that was you, use the button below.</p>${button(opts.link, 'Choose a new password')}${small(escapeHtml(about))}`,
  );
  return { to: opts.to, subject: 'A new password for Writers Room', text, html, unsent: `It was a link for a new password. ${SET_PASSWORD}` };
}

/**
 * For an account whose address nobody has confirmed. Whoever reads this could be a stranger, because somebody mistyped
 * their own address. So there is no link in it, and no name.
 */
export function notConfirmedEmail(to: string): MailMessage {
  const paragraphs = [
    'Somebody asked for a new password for an account in Writers Room that has this email address. It was never confirmed that the address belongs to the account, so there is no link in this email.',
    'If the account is yours, ask an administrator of Writers Room: they know about it now, and can make you a link for a new password. If you do not know who that is, ask the person who invited you to pass it on.',
    'If you know nothing of this, ignore this email.',
  ];
  return { to, subject: 'Your account in Writers Room', text: paragraphs.join('\n\n'), html: layout('Your account in Writers Room', paragraphs.map((p) => `<p>${p}</p>`).join('')) };
}

export function confirmEmail(opts: { to: string; name: string; link: string; expiresInDays: number }): MailMessage {
  const about = `The link works for ${opts.expiresInDays} days. If you know nothing of this, ignore this email.`;
  const text = `Hello ${opts.name},

Please confirm that this is your email address in Writers Room. From then on, links for a new password come here:

${opts.link}

${about}`;
  const html = layout(
    'Is this your address?',
    `<p>Hello ${escapeHtml(opts.name)}, please confirm that this is your email address in Writers Room. From then on, links for a new password come here.</p>${button(opts.link, 'Confirm this address')}${small(escapeHtml(about))}`,
  );
  return { to: opts.to, subject: 'Confirm your email address for Writers Room', text, html, unsent: 'It was a link to confirm the address.' };
}

/**
 * For an address that somebody wants to change to. It may be mistyped, or a stranger's on purpose. So there is no name in it, and not the
 * address that the account has until then.
 */
export function newAddressEmail(opts: { to: string; link: string; expiresInDays: number }): MailMessage {
  const what = 'Somebody with an account in Writers Room wants to use this email address from now on. If that is you, open this link, and sign in with the address that you have had until now. The new one counts after that.';
  const about = `The link works for ${opts.expiresInDays} days. If you know nothing of this, ignore this email: nothing changes.`;
  const html = layout('Your new address?', `<p>${what}</p>${button(opts.link, 'Use this address')}${small(escapeHtml(about))}`);
  return { to: opts.to, subject: 'Confirm your new email address for Writers Room', text: `${what}\n\n${opts.link}\n\n${about}`, html };
}

export function addressChangedEmail(opts: { to: string; name: string; newEmail: string }): MailMessage {
  const paragraphs = [
    `Hello ${opts.name},`,
    `Your account in Writers Room now has the email address ${opts.newEmail}. You sign in with it from now on.`,
    'If that was not you, write to whoever looks after Writers Room for your team at once.',
  ];
  return { to: opts.to, subject: 'Your address in Writers Room has changed', text: paragraphs.join('\n\n'), html: layout('Your address has changed', paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')) };
}
