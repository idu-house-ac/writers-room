import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CurrentUser } from '@writers-room/shared';
import type { Config } from '../config';
import type { Queryable } from '../db';
import { randomToken } from './password';

const SESSION_DAYS = 30;
const TOUCH_AFTER_MS = 60 * 60 * 1000; // extend the session at most once an hour

export interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  colour: string;
  created_at: Date;
}

const PLAIN_COOKIE = 'wr_session';

/**
 * Browsers only take a cookie with this prefix from this very address over HTTPS, so that no other
 * site under the same domain can put its own in the place of somebody's session.
 */
export const sessionCookie = (config: Config): string => (config.cookieSecure ? `__Host-${PLAIN_COOKIE}` : PLAIN_COOKIE);

export function toCurrentUser(row: UserRow): CurrentUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    colour: row.colour,
    createdAt: row.created_at.toISOString(),
  };
}

export async function createSession(db: Queryable, userId: string): Promise<string> {
  const id = randomToken(32);
  await db.query(
    `insert into sessions (id, user_id, expires_at) values ($1, $2, now() + ($3 || ' days')::interval)`,
    [id, userId, String(SESSION_DAYS)],
  );
  return id;
}

export async function loadSession(db: Queryable, sessionId: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow & { last_seen_at: Date }>(
    `select u.id, u.email, u.name, u.avatar_url, u.colour, u.created_at, s.last_seen_at
       from sessions s join users u on u.id = s.user_id
      where s.id = $1 and s.expires_at > now()`,
    [sessionId],
  );
  const row = rows[0];
  if (!row) return null;
  if (Date.now() - row.last_seen_at.getTime() > TOUCH_AFTER_MS) {
    await db.query(
      `update sessions set last_seen_at = now(), expires_at = now() + ($2 || ' days')::interval where id = $1`,
      [sessionId, String(SESSION_DAYS)],
    );
  }
  return row;
}

export async function deleteSession(db: Queryable, sessionId: string): Promise<void> {
  await db.query('delete from sessions where id = $1', [sessionId]);
}

export async function deleteAllSessions(db: Queryable, userId: string): Promise<void> {
  await db.query('delete from sessions where user_id = $1', [userId]);
}

const cookieOptions = (config: Config) => ({ httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/' }) as const;

export function setSessionCookie(reply: FastifyReply, config: Config, sessionId: string): void {
  reply.setCookie(sessionCookie(config), sessionId, { ...cookieOptions(config), maxAge: SESSION_DAYS * 24 * 60 * 60, signed: true });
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
