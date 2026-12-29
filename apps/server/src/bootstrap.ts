import { z } from 'zod';
import { NO_NAME, passwordProblem } from '@writers-room/shared';
import { verifyPassword } from './auth/password';
import { EXAMPLE_VALUES, refuseToStart, SettingsError, type Config } from './config';
import type { Db } from './db';
import { createUser, normaliseEmail, OPEN_ADMIN } from './users';

/**
 * Accounts are invite-only, so the very first one is created from the settings on start. Once there is any
 * account these settings are not used any more, and the log says so. If there is none and none can be
 * created, nobody could ever sign in: then the server does not start.
 */
export async function bootstrapOwner(
  db: Db,
  config: Config,
  log: (msg: string) => void,
  refuse: (err: SettingsError) => never = refuseToStart,
): Promise<void> {
  const production = config.NODE_ENV === 'production';
  const email = normaliseEmail(config.BOOTSTRAP_OWNER_EMAIL ?? '');
  const name = config.BOOTSTRAP_OWNER_NAME?.trim() || NO_NAME;
  const password = config.BOOTSTRAP_OWNER_PASSWORD ?? '';

  const { rows } = await db.query<{ password_hash: string | null }>('select (select password_hash from users where email = $1) from users limit 1', [email]);
  if (rows[0]) {
    if (production && (email || password)) {
      log(
        'There are accounts already, so BOOTSTRAP_OWNER_EMAIL, BOOTSTRAP_OWNER_NAME and BOOTSTRAP_OWNER_PASSWORD are not used: changing them changes nothing. ' +
          'A forgotten password is replaced with "Forgot your password?" on the sign-in page, by an administrator on the People page, or on the server with the set-password command.',
      );
    }
    if (production && rows[0].password_hash && (await verifyPassword(EXAMPLE_VALUES.BOOTSTRAP_OWNER_PASSWORD, rows[0].password_hash))) {
      log(`Settings: The account ${email} has the example password from .env.example, which anybody can read. Change it now.`);
    }
    return assureAdmin(db, email, log);
  }

  let problem = '';
  // On somebody's own computer the example from .env.example is good enough.
  const badPassword = password && production && passwordProblem(password, { email, name });
  if (!email || !password) problem = 'Set BOOTSTRAP_OWNER_EMAIL and BOOTSTRAP_OWNER_PASSWORD for the first one.';
  else if (!z.email().safeParse(email).success) problem = `BOOTSTRAP_OWNER_EMAIL is not an email address: "${email}".`;
  else if (badPassword) problem = `BOOTSTRAP_OWNER_PASSWORD cannot be used. ${badPassword}`;

  if (!problem) {
    await createUser(db, { email, name, password, standing: 'admin' });
    log(`Created the account ${email}. Sign in and invite the rest of the team from a project's Share dialog.`);
    return;
  }
  problem = `There is no account yet, so nobody can sign in. ${problem}`;
  if (production) refuse(new SettingsError([problem]));
  log(problem);
}

/**
 * Somebody has to look after the accounts. After an update from before December 2026, or when an old backup was put back, nobody does:
 * then it is whoever has the account from the settings, or else whoever has been an Owner here for the longest time.
 */
async function assureAdmin(db: Db, email: string, log: (msg: string) => void): Promise<void> {
  const { rows } = await db.query<{ email: string }>(
    `update users set standing = 'admin'
      where not exists (select from users where ${OPEN_ADMIN})
        and id = (select id from users u where closed_at is null
                   order by email = $1 desc, exists (select from project_members m where m.user_id = u.id and m.role = 'owner') desc, created_at limit 1)
      returning email`,
    [email],
  );
  if (rows[0]) log(`${rows[0].email} is the administrator now, because nobody else was: they see everybody with an account on the People page.`);
  const { rowCount } = await db.query(`select from users where ${OPEN_ADMIN}`);
  if (!rowCount) log('All accounts are closed, so nobody can sign in. The command open-account opens one again.');
}
