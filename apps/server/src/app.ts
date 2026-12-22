import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import path from 'node:path';
import type { Config } from './config';
import type { Db } from './db';
import { HttpError, notFound, sendError } from './errors';
import { protectiveHeaders } from './headers';
import type { LiveScripts } from './live';
import type { Mailer } from './mail';
import { refuseOtherSites, requireUser, setupAuth } from './plugins/auth';
import { authRoutes } from './routes/auth';
import { commentRoutes } from './routes/comments';
import { projectRoutes } from './routes/projects';
import { snapshotRoutes } from './routes/snapshots';
import { statusRoutes } from './routes/status';

export interface AppContext {
  config: Config;
  db: Db;
  mailer: Mailer;
  /** Rate limiting is on everywhere except in automated tests. */
  rateLimit: boolean;
  /** The scripts that are open; WebSocket connections at /collab go there. */
  live: LiveScripts;
}

/** The longest message a browser may send at once. A long script that was written without a connection is far shorter. */
const MAX_MESSAGE = 32 * 1024 * 1024;

/** What the log says about a request. In a link to an invitation or a new password the last part is a key, which must not be kept. */
const logged = ({ method, url, ip }: FastifyRequest) => ({ method, url: url.replace(/(\/(?:invites?|reset-password)\/)[^/?#]+/g, '$1…'), remoteAddress: ip });

/** `log`: where to write the log instead of to the terminal; null = nowhere. */
export async function buildApp(ctx: AppContext, { log }: { log?: { write(line: string): void } | null } = {}): Promise<FastifyInstance> {
  const dev = ctx.config.NODE_ENV === 'development';
  const app = Fastify({
    logger: log !== null && {
      level: 'info',
      serializers: { req: logged as never },
      ...(log ? { stream: log } : dev && { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }),
    },
    trustProxy: true,
  });

  const headers = protectiveHeaders(ctx.config.APP_ORIGIN);
  app.addHook('onRequest', async (_request, reply) => void reply.headers(headers));
  await app.register(cookie, { secret: ctx.config.SESSION_SECRET });
  await app.register(cors, { origin: ctx.config.APP_ORIGIN, credentials: true });
  if (ctx.rateLimit) {
    await app.register(rateLimit, {
      global: true,
      max: 600,
      timeWindow: '1 minute',
      // A whole office can have one address. The files of the app are more than half of what it asks for, and cost nothing.
      allowList: ({ url }) => !/^\/(api|collab)\b/.test(url),
    });
  }
  setupAuth(app, { config: ctx.config, db: ctx.db });

  app.setErrorHandler((err: unknown, _request, reply) => {
    if (err instanceof HttpError) return sendError(reply, err);
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: { code: e.code ?? 'error', message: e.message ?? 'Request failed.' } });
    }
    app.log.error(err);
    return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong on the server.' } });
  });

  // Writing together. Who somebody is and what they may do is decided in live.ts.
  await app.register(websocket, { options: { maxPayload: MAX_MESSAGE } });
  app.get('/collab', { websocket: true, onRequest: async (request) => refuseOtherSites(request, ctx.config) }, (socket, request) => ctx.live.connect(socket, request.sessionId));

  await app.register(
    async (api) => {
      // The database takes an id in capitals for the same one, the scripts that are open would not.
      api.addHook('preValidation', async (request) => {
        const params = request.params as Record<string, string>;
        for (const [name, value] of Object.entries(params)) {
          if (!/id$/i.test(name)) continue;
          params[name] = value.toLowerCase();
          if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(params[name])) throw notFound();
        }
      });
      await statusRoutes(api, ctx);
      await authRoutes(api, ctx);
      await projectRoutes(api, ctx);
      await commentRoutes(api, ctx);
      await snapshotRoutes(api, ctx);
      api.get('/presence', async (request) => {
        const user = requireUser(request);
        const { rows } = await ctx.db.query<{ project_id: string }>('select project_id from project_members where user_id = $1', [user.id]);
        return { presence: ctx.live.presence(rows.map((r) => r.project_id)) };
      });
    },
    { prefix: '/api' },
  );

  // Production: serve the built web app and let the client router handle unknown paths.
  if (ctx.config.WEB_DIST) {
    const root = path.resolve(ctx.config.WEB_DIST);
    await app.register(fastifyStatic, { root, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      // A page from before an update may ask for a file that is not there any more.
      if (/^\/(api|assets)\//.test(request.url)) return sendError(reply, notFound());
      return reply.sendFile('index.html', root);
    });
  }

  return app;
}
