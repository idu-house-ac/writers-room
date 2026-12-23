// Small admin CLI. Usage:
//   pnpm cli create-user --email a@b.c --name "Ada" --password secret123
//   pnpm cli set-password --email a@b.c --password newsecret
//   pnpm cli list-users
import { parseArgs } from 'node:util';
import { hashPassword, MIN_PASSWORD_LENGTH } from './auth/password';
import { loadConfig } from './config';
import { createDb, migrate, type Db } from './db';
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
    default:
      throw new Refusal('Commands: create-user, set-password, list-users.');
  }
}

let db: Db | undefined;
try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { email: { type: 'string' }, name: { type: 'string' }, password: { type: 'string' } },
  });
  db = createDb(loadConfig().DATABASE_URL);
  await migrate(db);
  console.log(await run(db, positionals[0], values));
} catch (err) {
  // An option that does not exist, or one without its value.
  const typed = err instanceof Refusal || (err as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  console.error(typed ? (err as Error).message : err);
  process.exitCode = 1;
} finally {
  await db?.end();
}
