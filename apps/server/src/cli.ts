// Small admin CLI. Usage:
//   pnpm cli create-user --email a@b.c --name "Ada" --password secret123
//   pnpm cli set-password --email a@b.c --password newsecret
//   pnpm cli list-users
//   pnpm cli check-mail                    does the mail server let us in?
//   pnpm cli check-mail --email a@b.c      send a test email
//   pnpm cli skip-unconverted              for ./writers-room restore, see skipUnconverted; prints their titles
import { parseArgs } from 'node:util';
import { hashPassword, MIN_PASSWORD_LENGTH } from './auth/password';
import { loadConfig, type Config } from './config';
import { skipUnconverted } from './convert';
import { createDb, migrate, type Db } from './db';
import { MailError, SmtpMailer, testEmail } from './mail';
import { createUser, findUserByEmail, normaliseEmail } from './users';

/** Something that the person who typed the command can put right. */
class Refusal extends Error {}

async function run(db: Db, command: string | undefined, { email, name, password }: { email?: string; name?: string; password?: string }): Promise<string> {
  const longEnough = (text: string) => {
    if (text.length < MIN_PASSWORD_LENGTH) throw new Refusal(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
    return text;
  };
  switch (command) {
    case 'create-user': {
      if (!email || !name || !password) throw new Refusal('create-user needs --email, --name and --password.');
      if (await findUserByEmail(db, email)) throw new Refusal(`There is already an account for ${email}.`);
      const user = await createUser(db, { email, name, password: longEnough(password) });
      return `Created the account ${user.email}.`;
    }
    case 'set-password': {
      if (!email || !password) throw new Refusal('set-password needs --email and --password.');
      const { rows } = await db.query<{ id: string }>('update users set password_hash = $2 where email = $1 returning id', [
        normaliseEmail(email),
        await hashPassword(longEnough(password)),
      ]);
      if (!rows[0]) throw new Refusal(`There is no account for ${email}. The command list-users shows all of them.`);
      await db.query('delete from sessions where user_id = $1', [rows[0].id]);
      return `${email} has a new password and is signed out everywhere within a minute.`;
    }
    case 'list-users': {
      const { rows } = await db.query<{ email: string; name: string; created_at: Date }>('select email, name, created_at from users order by created_at');
      return rows.map((r) => `${r.email}\t${r.name}\t${r.created_at.toISOString()}`).join('\n') || 'There are no accounts yet.';
    }
    case 'skip-unconverted':
      return (await skipUnconverted(db)).join('\n');
    default:
      throw new Refusal('Commands: create-user, set-password, list-users, check-mail.');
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
    options: { email: { type: 'string' }, name: { type: 'string' }, password: { type: 'string' } },
  });
  const config = loadConfig();
  if (positionals[0] === 'check-mail') console.log(await checkMail(config, values.email));
  else {
    db = createDb(config.DATABASE_URL);
    await migrate(db);
    console.log(await run(db, positionals[0], values));
  }
} catch (err) {
  // An option that does not exist, or one without its value.
  const typed = err instanceof Refusal || err instanceof MailError || (err as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  console.error(typed ? (err as Error).message : err);
  process.exitCode = 1;
} finally {
  await db?.end();
}
