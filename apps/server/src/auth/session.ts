import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CurrentUser } from '@writers-room/shared';
import type { AppContext } from '../app';
import type { Config } from '../config';
import type { Queryable } from '../db';
import { userColumns, type UserRow } from '../users';
import { randomToken } from './password';

const SESSION_DAYS = 30;
const TOUCH_AFTER_MS = 60 * 60 * 1000; // extend the session at most once an hour

const PLAIN_COOKIE = 'wr_session';
const KNOWN_COOKIE = 'wr_known';
const KNOWN_DAYS = 365;
/** So many people can use one browser without anybody being forgotten. */
const KNOWN_PEOPLE = 10;

/**
 * Browsers only take a cookie with this prefix from this very address over HTTPS, so that no other
 * site under the same domain can put its own in the place of somebody's session.
 */
const cookieName = (config: Config, plain: string): string => (config.cookieSecure ? `__Host-${plain}` : plain);
export const sessionCookie = (config: Config): string => cookieName(config, PLAIN_COOKIE);

/** What somebody is told about their own account. */
export function toCurrentUser(ctx: AppContext, row: UserRow): CurrentUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    colour: row.colour,
    createdAt: row.created_at.toISOString(),
    standing: row.standing,
    emailConfirmed: row.email_confirmed_at !== null,
    askToConfirm: ctx.post.on && row.email_confirmed_at === null,
  };
}

/**
 * Null when the account is closed, or when the password is not `passwordHash` any more: it may have been changed while
 * somebody was signing in with the old one. Then the changes come first, and end all sessions after this.
 */
export async function createSession(db: Queryable, userId: string, passwordHash: string | null = null): Promise<string | null> {
  const id = randomToken(32);
  const { rowCount } = await db.query(
    `insert into sessions (id, user_id, expires_at)
     select $1, id, now() + ($3 || ' days')::interval from users where id = $2 and closed_at is null and ($4::text is null or password_hash = $4) for no key update`,
    [id, userId, String(SESSION_DAYS), passwordHash],
  );
  if (!rowCount) return null;
  await db.query('update users set last_seen_at = now() where id = $1', [userId]);
  return id;
}

/** `extended`: its end was put off, so the browser should keep its cookie longer, too. */
export async function loadSession(db: Queryable, sessionId: string): Promise<{ user: UserRow; extended: boolean } | null> {
  const { rows } = await db.query<UserRow & { last_seen_at: Date }>(
    `select ${userColumns('u')}, s.last_seen_at
       from sessions s join users u on u.id = s.user_id
      where s.id = $1 and s.expires_at > now() and u.closed_at is null`,
    [sessionId],
  );
  if (!rows[0]) return null;
  const { last_seen_at: seen, ...user } = rows[0];
  const extended = Date.now() - seen.getTime() > TOUCH_AFTER_MS;
  if (extended) {
    await db.query(`update sessions set last_seen_at = now(), expires_at = now() + ($2 || ' days')::interval where id = $1`, [sessionId, String(SESSION_DAYS)]);
    await db.query('update users set last_seen_at = now() where id = $1', [user.id]);
  }
  return { user, extended };
}

export async function deleteSession(db: Queryable, sessionId: string): Promise<void> {
  await db.query('delete from sessions where id = $1', [sessionId]);
}

/** Sign somebody out everywhere, or everywhere else. */
export async function deleteSessions(db: Queryable, userId: string, except: string | null = null): Promise<void> {
  await db.query('delete from sessions where user_id = $1 and id is distinct from $2', [userId, except]);
}

const cookieOptions = (config: Config) => ({ httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/' }) as const;
const days = (n: number) => n * 24 * 60 * 60;

export function setSessionCookie(reply: FastifyReply, config: Config, sessionId: string): void {
  reply.setCookie(sessionCookie(config), sessionId, { ...cookieOptions(config), maxAge: days(SESSION_DAYS), signed: true });
}

export function clearSessionCookie(reply: FastifyReply, config: Config): void {
  for (const name of new Set([sessionCookie(config), PLAIN_COOKIE])) reply.clearCookie(name, cookieOptions(config));
}

function readCookie(request: FastifyRequest, name: string): string | null {
  const raw = request.cookies[name];
  const unsigned = raw ? request.unsignCookie(raw) : null;
  return unsigned?.valid ? unsigned.value : null;
}

export const readSessionId = (request: FastifyRequest, config: Config): string | null => readCookie(request, sessionCookie(config));

/** Who has been signed in in this browser. It opens nothing; it only keeps strangers who guess from locking somebody out, see `Door`. */
const knownPeople = (request: FastifyRequest, config: Config): string[] => readCookie(request, cookieName(config, KNOWN_COOKIE))?.split('.') ?? [];
export const isKnown = (request: FastifyRequest, config: Config, userId: string): boolean => knownPeople(request, config).includes(userId);
export function rememberPerson(request: FastifyRequest, reply: FastifyReply, config: Config, userId: string): void {
  const people = [userId, ...knownPeople(request, config).filter((id) => id !== userId)].slice(0, KNOWN_PEOPLE);
  reply.setCookie(cookieName(config, KNOWN_COOKIE), people.join('.'), { ...cookieOptions(config), maxAge: days(KNOWN_DAYS), signed: true });
}

/**
 * Until December 2026 the cookie had its plain name everywhere. Whoever was signed in then stays
 * signed in: their cookie counts for as long as a session can have lasted, and gets its new name.
 */
export async function readEarlierSessionId(db: Queryable, request: FastifyRequest, config: Config): Promise<string | null> {
  if (sessionCookie(config) === PLAIN_COOKIE || request.cookies[sessionCookie(config)]) return null;
  const id = readCookie(request, PLAIN_COOKIE);
  if (!id) return null;
  const { rows } = await db.query<{ id: string }>(
    `select s.id from sessions s, schema_migrations m
      where s.id = $1 and m.name = '006_script_format.sql' and s.created_at < m.applied_at and now() < m.applied_at + ($2 || ' days')::interval`,
    [id, String(SESSION_DAYS)],
  );
  return rows[0]?.id ?? null;
}
