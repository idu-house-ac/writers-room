// Small admin CLI. Usage:
//   pnpm cli list-users
//   pnpm cli create-user --email a@b.c --name "Ada" --password 'three blue teapots'      on the team; --standing guest or admin for another place
//   pnpm cli set-password --email a@b.c --password newsecret
//   pnpm cli set-standing --email a@b.c --standing admin                      or team, or guest
//   pnpm cli open-account --email a@b.c                                       after it was closed
//   pnpm cli check-mail                    does the mail server let us in?
//   pnpm cli check-mail --email a@b.c      send a test email
//   pnpm cli skip-unconverted              for ./writers-room restore, see skipUnconverted; prints their titles
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { passwordProblem, STANDING_LABELS, STANDINGS, type Standing } from '@writers-room/shared';
import { hashPassword } from './auth/password';
import { loadConfig, SettingsError, type Config } from './config';
import { assertNotNewer, skipUnconverted } from './convert';
import { createDb, migrate, withTransaction, type Db } from './db';
import { MailError, SmtpMailer, testEmail } from './mail';
import { HttpError, parseBody } from './errors';
import { notify } from './notify';
import { changeStanding, endLinks, openAccount } from './people';
import { createUser, emailSchema, findUserByEmail, holdPeople, nameSchema, type UserRow } from './users';

/** Something that the person who typed the command can put right. */
class Refusal extends Error {}

interface Said {
  email?: string;
  name?: string;
  password?: string;
  standing?: string;
}

async function run(db: Db, command: string | undefined, { email, name, password, standing }: Said): Promise<string> {
  const good = (text: string, who: { email: string; name: string }) => {
    const problem = passwordProblem(text, who);
    if (problem) throw new Refusal(problem);
    return text;
  };
  const place = (text: string): Standing => {
    if (!(STANDINGS as readonly string[]).includes(text)) throw new Refusal(`--standing is one of ${STANDINGS.join(', ')}.`);
    return text as Standing;
  };
  const account = async (): Promise<UserRow> => {
    if (!email) throw new Refusal(`${command} needs --email.`);
    const user = await findUserByEmail(db, email);
    if (!user) throw new Refusal(`There is no account for ${email}. The command list-users shows all of them.`);
    return user;
  };
  const stillClosed = (user: UserRow) => (user.closed_at ? ' But the account is closed. The command open-account opens it again.' : '');
  switch (command) {
    case 'create-user': {
      if (!email || !name || !password) throw new Refusal('create-user needs --email, --name and --password.');
      // As on the pages: nobody can sign in with something that is no address.
      const who = parseBody(z.object({ email: emailSchema, name: nameSchema }), { email, name });
      if (await findUserByEmail(db, who.email)) throw new Refusal(`There is already an account for ${who.email}.`);
      const user = await createUser(db, { ...who, password: good(password, who), standing: place(standing ?? 'team') });
      return `Created the account ${user.email} (${STANDING_LABELS[user.standing]}).`;
    }
    case 'set-password': {
      if (!password) throw new Refusal('set-password needs --email and --password.');
      const user = await account();
      const hash = await hashPassword(good(password, user));
      await withTransaction(db, async (tx) => {
        await tx.query('update users set password_hash = $2 where id = $1', [user.id, hash]);
        await tx.query('delete from sessions where user_id = $1', [user.id]);
        await endLinks(tx, user.id);
      });
      return `${user.email} has a new password and is signed out everywhere within a minute.${stillClosed(user)}`;
    }
    case 'set-standing': {
      if (!standing) throw new Refusal('set-standing needs --email and --standing.');
      const user = await account();
      const to = place(standing);
      await withTransaction(db, async (tx) => {
        await holdPeople(tx, 'change');
        await changeStanding(tx, user, to);
        // They hear of it, as they do when it is done on the page. And taking back an update that was cut off sees by it that something was changed.
        if (user.standing !== to) await notify(tx, [user.id], 'standing', { actor: { id: '', name: 'Somebody with access to the server' }, standing: to });
      });
      return `${user.email}: ${STANDING_LABELS[to]}.${stillClosed(user)}`;
    }
    case 'open-account': {
      const user = await account();
      await openAccount(db, user.id);
      return `The account ${user.email} is open.`;
    }
    case 'list-users': {
      const { rows } = await db.query<UserRow>('select * from users order by created_at');
      const line = (r: UserRow) => [r.email, r.name, STANDING_LABELS[r.standing], r.closed_at ? 'closed' : r.email_confirmed_at ? 'address confirmed' : 'address not confirmed', r.created_at.toISOString()].join('\t');
      return rows.map(line).join('\n') || 'There are no accounts yet.';
    }
    case 'skip-unconverted':
      return (await skipUnconverted(db)).join('\n');
    default:
      throw new Refusal('Commands: list-users, create-user, set-password, set-standing, open-account, check-mail.');
  }
}

async function checkMail(config: Config, email?: string): Promise<string> {
  if (config.mailTransport !== 'smtp') throw new Refusal('No mail server is set (SMTP_HOST), so no emails are sent.');
  const mailer = new SmtpMailer(config);
  const server = `The mail server ${config.SMTP_HOST}:${config.SMTP_PORT}`;
  if (!email) {
    await mailer.check();
    return `${server} ${config.SMTP_USER ? 'accepts SMTP_USER and SMTP_PASS' : 'answers'}.`;
  }
  await mailer.send(testEmail(email));
  return `${server} has taken a test email for ${email}. If it is not there in a few minutes, look into the folder for spam.`;
}

let db: Db | undefined;
try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { email: { type: 'string' }, name: { type: 'string' }, password: { type: 'string' }, standing: { type: 'string' } },
  });
  const config = loadConfig();
  if (positionals[0] === 'check-mail') console.log(await checkMail(config, values.email));
  else {
    db = createDb(config.DATABASE_URL);
    await assertNotNewer(db);
    await migrate(db);
    console.log(await run(db, positionals[0], values));
  }
} catch (err) {
  // An option that does not exist, or one without its value.
  const typed = err instanceof Refusal || err instanceof HttpError || err instanceof MailError || err instanceof SettingsError || (err as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  console.error(typed ? (err as Error).message : err);
  process.exitCode = 1;
} finally {
  await db?.end();
}
