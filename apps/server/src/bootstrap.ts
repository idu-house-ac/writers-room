import { z } from 'zod';
import { MIN_PASSWORD_LENGTH, verifyPassword } from './auth/password';
import { EXAMPLE_VALUES, refuseToStart, SettingsError, type Config } from './config';
import type { Db } from './db';
import { createUser, normaliseEmail } from './users';

/**
 * Accounts are invite-only, so the very first Owner is created from the settings on start. Once that
 * account exists its settings are not used any more, and the log says so. If there is no account at
 * all and none can be created, nobody could ever sign in: then the server does not start.
 */
export async function bootstrapOwner(
  db: Db,
  config: Config,
  log: (msg: string) => void,
  refuse: (err: SettingsError) => never = refuseToStart,
): Promise<void> {
  const production = config.NODE_ENV === 'production';
  const email = normaliseEmail(config.BOOTSTRAP_OWNER_EMAIL ?? '');
  const password = config.BOOTSTRAP_OWNER_PASSWORD ?? '';

  const { rows } = await db.query<{ password_hash: string }>('select password_hash from users where email = $1', [email]);
  if (rows[0]) {
    if (!production) return;
    log(
      `The account ${email} exists, so BOOTSTRAP_OWNER_NAME and BOOTSTRAP_OWNER_PASSWORD are not used: changing them changes nothing. ` +
        'A forgotten password is replaced with "Forgot your password?" on the sign-in page, or on the server with the set-password command.',
    );
    if (await verifyPassword(EXAMPLE_VALUES.BOOTSTRAP_OWNER_PASSWORD, rows[0].password_hash)) {
      log(`Settings: The account ${email} has the example password from .env.example, which anybody can read. Change it now.`);
    }
    return;
  }

  let problem = '';
  if (!email || !password) problem = 'Set BOOTSTRAP_OWNER_EMAIL and BOOTSTRAP_OWNER_PASSWORD for the first one.';
  else if (!z.email().safeParse(email).success) problem = `BOOTSTRAP_OWNER_EMAIL is not an email address: "${email}".`;
  else if (password.length < MIN_PASSWORD_LENGTH) problem = `BOOTSTRAP_OWNER_PASSWORD needs at least ${MIN_PASSWORD_LENGTH} characters.`;

  if (!problem) {
    await createUser(db, { email, name: config.BOOTSTRAP_OWNER_NAME ?? 'Owner', password });
    log(`Created the account ${email}. Sign in and invite the rest of the team from a project's Share dialog.`);
    return;
  }
  const { rows: anybody } = await db.query('select 1 from users limit 1');
  if (anybody.length) {
    if (email && password) log(`Settings: ${problem} No account was created for it.`);
    return;
  }
  problem = `There is no account yet, so nobody can sign in. ${problem}`;
  if (production) refuse(new SettingsError([problem]));
  log(problem);
}
