// Every email that the app sends goes through here. Whoever caused it is told what became of it: an
// invitation or a new password must never seem to be on its way when it is not.
import type { MailResult } from '@writers-room/shared';
import { withTransaction, type Db } from './db';
import { MailError, type Mailer, type MailMessage } from './mail';

/** Somebody is waiting for the answer. */
const PATIENCE_MS = 15_000;
/** So long the mail server is taken to be as well as when it was last asked. */
const WELL_MS = 60_000;
/** What it is about: `note` tells somebody that something has changed. */
export type MailKind = 'invite' | 'password' | 'confirm' | 'note';

/**
 * Against misuse: nobody can send junk to strangers with this server, or fill somebody's mailbox. Far
 * more than people need. The invitation or the change itself is not kept back, only the email.
 */
export const MAIL_LIMITS: Record<MailKind, { bySender?: number; toAddress?: number; hours: number }> = {
  invite: { bySender: 40, toAddress: 10, hours: 24 },
  password: { toAddress: 5, hours: 1 },
  // Guests can send these as well, to any address.
  confirm: { bySender: 10, toAddress: 5, hours: 24 },
  note: { hours: 1 },
};

/** It was we who did not want to wait any longer. The mail server may well take the email after all. */
class Late extends Error {}

const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Late(`The mail server has not taken the email within ${PATIENCE_MS / 1000} seconds.`)), PATIENCE_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

export class Post {
  private readonly underWay = new Set<Promise<void>>();
  private asked: { at: number; answer: Promise<boolean> } | null = null;

  constructor(
    private readonly db: Db,
    private readonly mailer: Mailer,
    private readonly log: (message: string) => void,
  ) {}

  /** Whether there is a mail server at all. */
  get on(): boolean {
    return this.mailer.on;
  }

  /** Work that nobody waits for, so that the time it takes gives nothing away. */
  later(work: () => Promise<void>): void {
    const doing = work()
      .catch((error: unknown) => this.log(`Something went wrong around an email. ${(error as Error).message}`))
      .finally(() => this.underWay.delete(doing));
    this.underWay.add(doing);
  }

  /** When all of that is done. */
  async settled(): Promise<void> {
    while (this.underWay.size) await Promise.all(this.underWay);
  }

  /** Never fails: says what became of it. `sender`: whoever caused it, if they are signed in. */
  async send(kind: MailKind, message: MailMessage, sender: string | null = null): Promise<MailResult> {
    if (!this.on) {
      await this.mailer.send(message); // into the log
      return 'off';
    }
    const id = await this.note(kind, message.to, sender);
    if (id === null) return 'limit';
    const became = async <Result extends MailResult | null>(result: Result, problem: string | null = null): Promise<Result> => {
      await this.db.query('update sent_mail set result = $2, problem = $3 where id = $1', [id, result, problem]).catch(() => undefined);
      return result;
    };
    const failed = (error: unknown) => became(error instanceof MailError && error.noSuchMailbox ? 'refused' : 'failed', (error as Error).message);
    const sending = this.mailer.send(message);
    try {
      await inTime(sending);
      return await became('sent');
    } catch (error) {
      this.log(`An email (${kind}) could not be sent. ${(error as Error).message}`);
      if (!(error instanceof Late)) return failed(error);
      // It counts until we know: an email that arrives late is one, too. And whoever looks for the reason finds it all the time.
      const { message: late } = error;
      await became(null, late);
      void sending.then(() => became('sent', late), failed);
      return 'failed';
    }
  }

  /** The number under which this one is noted; null when there have been too many. One that failed because of the mail server does not count. One to an address that does not exist does. */
  private note(kind: MailKind, to: string, sender: string | null): Promise<string | null> {
    const { bySender = null, toAddress = null, hours } = MAIL_LIMITS[kind];
    return withTransaction(this.db, async (tx) => {
      // One at a time, or many requests at once would all count the same.
      await tx.query(`select pg_advisory_xact_lock(hashtext('sent_mail'))`);
      await tx.query(`delete from sent_mail where sent_at < now() - interval '30 days'`);
      const { rows } = await tx.query<{ id: string }>(
        `insert into sent_mail (kind, recipient, caused_by)
         select $1, $2, $3::uuid
          where ($4::int is null or $3::uuid is null or (select count(*) from sent_mail where kind = $1 and caused_by = $3 and result is distinct from 'failed' and sent_at > now() - make_interval(hours => $6)) < $4)
            and ($5::int is null or (select count(*) from sent_mail where kind = $1 and recipient = $2 and result is distinct from 'failed' and sent_at > now() - make_interval(hours => $6)) < $5)
         returning id`,
        [kind, to, sender, bySender, toAddress, hours],
      );
      return rows[0]?.id ?? null;
    });
  }

  /** Why the last email of these hours did not go out in time, when that was not the fault of its address; null when it did. `besides`: not one of these. */
  async trouble(besides: MailKind | null = null, hours = 24): Promise<string | null> {
    if (!this.on) return null;
    const { rows } = await this.db.query<{ problem: string | null }>(
      `select problem from sent_mail where (result in ('sent', 'failed') or (result is null and problem is not null)) and kind is distinct from $1 and sent_at > now() - make_interval(hours => $2) order by sent_at desc limit 1`,
      [besides, hours],
    );
    return rows[0]?.problem ?? null;
  }

  /** Whether the mail server lets us in now. It is asked once a minute at most, however many people want to know. */
  works(): Promise<boolean> {
    const now = Date.now();
    if (!this.asked || now - this.asked.at >= WELL_MS) {
      const answer = inTime(this.mailer.check()).then(
        () => true,
        () => false,
      );
      this.asked = { at: now, answer };
    }
    return this.asked.answer;
  }
}
