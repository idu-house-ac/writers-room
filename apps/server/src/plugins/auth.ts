import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../config';
import type { Db } from '../db';
import { HttpError, unauthorized } from '../errors';
import { isKnown, loadSession, readEarlierSessionId, readSessionId, rememberPerson, setSessionCookie } from '../auth/session';
import type { UserRow } from '../users';

declare module 'fastify' {
  interface FastifyRequest {
    user: UserRow | null;
    sessionId: string | null;
  }
  interface FastifyContextConfig {
    /** Answers everybody, also while the database is away. */
    open?: true;
  }
}

/**
 * Everything else is a file of the app itself, which everybody may have. What counts is where a request
 * leads to, not how its address is written: `/%61pi/...` is the same as `/api/...`.
 */
export const isService = ({ routeOptions, url }: FastifyRequest): boolean => /^\/(api|collab)\b/.test(routeOptions.url ?? url);

/**
 * Browsers say which site a page is from that writes something or opens a WebSocket. They send the
 * session cookie along for pages of other sites under the same domain too, so that alone is not enough.
 * A request without an Origin does not come from a page.
 */
export function refuseOtherSites(request: FastifyRequest, config: Config): void {
  const { origin } = request.headers;
  if (origin && origin !== config.APP_ORIGIN && origin !== `${request.protocol}://${request.host}`) {
    throw new HttpError(403, 'bad_origin', 'Cross-site request blocked.');
  }
}

/** Loads the signed-in user from the session cookie on every request that needs it, and blocks cross-site writes.
 *  Applied to the root instance (not as an encapsulated plugin) so every route context inherits it. */
export function setupAuth(app: FastifyInstance, opts: { config: Config; db: Db }): void {
  const { config, db } = opts;
  app.decorateRequest('user', null);
  app.decorateRequest('sessionId', null);

  app.addHook('onRequest', async (request, reply) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) refuseOtherSites(request, config);
    if (!isService(request) || request.routeOptions.config.open) return;
    let sessionId = readSessionId(request, config);
    const earlier = sessionId ? null : await readEarlierSessionId(db, request, config);
    sessionId ??= earlier;
    if (!sessionId) return;
    const session = await loadSession(db, sessionId);
    if (!session) return;
    const { user, extended } = session;
    request.user = user;
    request.sessionId = sessionId;
    if (earlier || extended) setSessionCookie(reply, config, sessionId);
    if (!isKnown(request, config, user.id)) rememberPerson(request, reply, config, user.id);
  });
}

export function requireUser(request: FastifyRequest): UserRow {
  if (!request.user) throw unauthorized();
  return request.user;
}
