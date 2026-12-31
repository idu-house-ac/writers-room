import { z } from 'zod';
import { MAX_PASSWORD_LENGTH, onTeam, passwordProblem, PRESENCE_COLOURS, type Standing } from '@writers-room/shared';
import type { Queryable } from './db';
import { hashPassword } from './auth/password';
import { badRequest, conflict } from './errors';
import { TURNS, WEB_ADDRESS } from './mail';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  colour: string;
  created_at: Date;
  standing: Standing;
  email_confirmed_at: Date | null;
  closed_at: Date | null;
}

export const userColumns = (alias = 'users') =>
  ['id', 'email', 'name', 'avatar_url', 'colour', 'created_at', 'standing', 'email_confirmed_at', 'closed_at'].map((column) => `${alias}.${column}`).join(', ');

/** Somebody as others see them (`UserSummary`), in a query. */
export const userJson = (alias: string) => `json_build_object('id', ${alias}.id, 'name', ${alias}.name, 'avatarUrl', ${alias}.avatar_url, 'colour', ${alias}.colour)`;

export const emailSchema = z.string('Enter an email address.').trim().toLowerCase().max(254, 'This email address is too long.').pipe(z.email('Enter a valid email address.'));

/** Names stand in invitations. They must not lead anywhere, or be more than one line. */
export const nameSchema = z
  .string('Enter your name.')
  .overwrite((name) => name.replace(TURNS, ''))
  .trim()
  .min(1, 'Enter your name.')
  .max(100, 'Use at most 100 characters for your name.')
  .refine((name) => !/[\p{Cc}\u2028\u2029]/u.test(name), 'A name is one line of text.')
  .refine((name) => !WEB_ADDRESS.test(name), 'A name cannot be a web address.');

/** A password for somebody to choose. */
export function newPassword(password: unknown, who: { email: string; name: string }): string {
  const problem = typeof password === 'string' ? passwordProblem(password, who) : 'Choose a password.';
  if (problem) throw badRequest(problem);
  return password as string;
}

/** One that somebody types to show who they are. */
export const typedPassword = z.string('Enter your password.').min(1, 'Enter your password.').max(MAX_PASSWORD_LENGTH, 'This password is too long.');

export const normaliseEmail = (email: string): string => email.trim().toLowerCase();

export async function findUserByEmail(db: Queryable, email: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(`select ${userColumns()} from users where email = $1`, [normaliseEmail(email)]);
  return rows[0] ?? null;
}

export async function createUser(db: Queryable, input: { email: string; name: string; password: string; standing?: Standing }): Promise<UserRow> {
  const { rows: countRows } = await db.query<{ n: string }>('select count(*)::text as n from users');
  const n = Number(countRows[0]?.n ?? 0);
  const colour = PRESENCE_COLOURS[n % PRESENCE_COLOURS.length]!;
  const passwordHash = await hashPassword(input.password);
  const { rows } = await db.query<UserRow>(
    `insert into users (email, name, colour, password_hash, standing) values ($1, $2, $3, $4, $5) on conflict (email) do nothing returning ${userColumns()}`,
    [normaliseEmail(input.email), input.name.trim(), colour, passwordHash, input.standing ?? 'guest'],
  );
  if (!rows[0]) throw conflict('Somebody has just made an account with this address. Load the page again.', 'taken');
  return rows[0];
}

/**
 * Who is on the team and whose account is open. Whoever relies on it (`steady`) holds this until their transaction is over, and
 * whoever changes it waits for all of them. It is always the first thing that a transaction waits for. After it come the
 * projects in the order of their ids, then invitations, then accounts.
 */
export const holdPeople = (tx: Queryable, how: 'steady' | 'change') =>
  tx.query(`select pg_advisory_xact_lock${how === 'steady' ? '_shared' : ''}(hashtext('writers-room: people'))`);

/** Whether somebody is on the team now, and until the transaction is over (after `holdPeople`). */
export async function isOnTeam(tx: Queryable, userId: string): Promise<boolean> {
  const { rows } = await tx.query<{ standing: Standing }>('select standing from users where id = $1 and closed_at is null', [userId]);
  return onTeam(rows[0]?.standing);
}

export const OPEN_ADMIN = `standing = 'admin' and closed_at is null`;
