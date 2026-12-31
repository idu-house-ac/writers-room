import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { placeOf } from './auth/attempts';
import { Door } from './auth/door';
import type { Config } from './config';
import type { Db } from './db';
import { badRequest, HttpError, notFound, sendError } from './errors';
import { protectiveHeaders } from './headers';
import type { LiveScripts } from './live';
import type { Mailer } from './mail';
import { isService, refuseOtherSites, requireUser, setupAuth } from './plugins/auth';
import { Press } from './pdf';
import { Post } from './post';
import { Recounter } from './recount';
import { accountRoutes } from './routes/account';
import { authRoutes } from './routes/auth';
import { commentRoutes } from './routes/comments';
import { exportRoutes } from './routes/export';
import { linkRoutes, readRoutes } from './routes/links';
import { peopleRoutes } from './routes/people';
import { projectRoutes } from './routes/projects';
import { snapshotRoutes } from './routes/snapshots';
import { statusRoutes } from './routes/status';

export interface AppParts {
  config: Config;
  db: Db;
  mailer: Mailer;
  /** Rate limiting is on everywhere except in automated tests. */
  rateLimit: boolean;
  /** The scripts that are open; WebSocket connections at /collab go there. */
  live: LiveScripts;
}

export interface AppContext extends Omit<AppParts, 'mailer'> {
  /** Sends emails, and says what became of them. */
  post: Post;
  /** Checks passwords. */
  door: Door;
  /** Counts pages anew when they were counted in another way. */
  recounter: Recounter;
  /** Makes PDFs, one at a time. */
  press: Press;
}

/** The longest message a browser may send at once. A long script that was written without a connection is far shorter. */
const MAX_MESSAGE = 32 * 1024 * 1024;
/** How long pages have to answer the server's goodbye when it stops, and how long the last answers may take. */
const GOODBYE_MS = 500;
const LAST_ANSWERS_MS = 2_000;

/**
 * What the log says about a request. In a link to an invitation, to a new password, to confirm an address or for reading, the last
 * part is a key, which must not be kept, in whatever way somebody has written it. In the address of a PDF there is the name that
 * stands across its pages. The Caddyfile does the same for the log of the web server.
 */
const logged = ({ method, url, ip }: FastifyRequest) => ({ method, url: readable(url).replace(/(\/(?:invites?|reset-password|confirm-email|read)\/+)[^/?#]+/gi, '$1…').replace(/(\/export)\?.*/i, '$1').replace(/[0-9a-f]{32}[0-9a-z]{26}/gi, '…'), remoteAddress: ip });
function readable(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    // Nobody can have got anything with it.
    return url.replace(/%.*/, '…');
  }
}

const REFUSED: Record<number, string> = {
  413: 'This is too large to be sent at once.',
  429: 'There have been too many requests from your connection. Wait a minute and try again.',
};
/** The page of a reading link. If somebody puts the address where everybody can see it, search engines must not list the script: they look at the page, and not at what it asks for afterwards. */
const NOT_LISTED = { 'x-robots-tag': 'noindex, nofollow, noarchive', 'cache-control': 'no-store' };
const isReading = ({ url }: FastifyRequest) => /^\/read(?![^/?#])/i.test(url);

/** Fastify itself did not take a request. Its own words are for programmers. */
const refused = (status: number, code = 'error') => new HttpError(status, code, REFUSED[status] ?? 'This request is not one that Writers Room knows. Load the page again.');

/** `log`: where to write the log instead of to the terminal; null = nowhere. */
export async function buildApp({ mailer, ...parts }: AppParts, { log }: { log?: { write(line: string): void } | null } = {}): Promise<FastifyInstance> {
  const dev = parts.config.NODE_ENV === 'development';
  const headers = protectiveHeaders(parts.config.APP_ORIGIN);
  const root = parts.config.WEB_DIST && path.resolve(parts.config.WEB_DIST);
  // A page from before an update may ask for a file that is not there any more.
  const isPage = ({ url }: FastifyRequest) => !/^\/(api|assets)\//.test(url);
  const app = Fastify({
    logger: log !== null && {
      level: 'info',
      serializers: { req: logged as never },
      ...(log ? { stream: log } : dev && { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }),
    },
    // The web server in front, on this very machine, says where a request comes from. What visitors claim themselves does not count.
    trustProxy: ['loopback', 'linklocal', 'uniquelocal'],
    // Somebody who opens a page while the server is stopping gets it.
    return503OnClosing: false,
    // A link that was cut off in the middle of a sign like %C3. Nothing that is set up below sees it. The app says what is wrong with it.
    frameworkErrors: (error, request, reply: FastifyReply) => {
      reply.headers(headers);
      if (isReading(request)) reply.headers(NOT_LISTED);
      if (root && isPage(request)) reply.type('text/html; charset=utf-8').send(createReadStream(path.join(root, 'index.html')));
      else sendError(reply, refused(error.statusCode ?? 400, error.code));
    },
  });

  const recounter = new Recounter(parts.db, (message, error) => app.log.warn(error, message), (id) => parts.live.tell(id, { type: 'counted' }));
  const ctx: AppContext = { ...parts, post: new Post(parts.db, mailer, (message) => app.log.warn(message)), door: new Door(parts.config), recounter, press: new Press() };
  parts.live.onMiscounted = () => recounter.start();
  app.addHook('onListen', async () => ctx.recounter.start());
  app.addHook('onClose', () => ctx.recounter.stop());
  app.addHook('onClose', () => ctx.post.settled());

  app.addHook('onRequest', async (_request, reply) => void reply.headers(headers));
  await app.register(cookie, { secret: ctx.config.SESSION_SECRET });
  await app.register(cors, { origin: ctx.config.APP_ORIGIN, credentials: true });
  if (ctx.rateLimit) {
    await app.register(rateLimit, {
      global: true,
      max: 1500,
      timeWindow: '1 minute',
      // A whole office can have one address. The files of the app are more than half of what it asks for, and cost nothing.
      allowList: (request) => !isService(request),
      keyGenerator: (request) => placeOf(request.ip),
    });
  }
  setupAuth(app, { config: ctx.config, db: ctx.db });

  app.setErrorHandler((err: unknown, _request, reply) => {
    if (err instanceof HttpError) return sendError(reply, err);
    const e = err as { statusCode?: number; code?: string };
    if (e.statusCode && e.statusCode < 500) return sendError(reply, refused(e.statusCode, e.code));
    // A zero byte, which Postgres has no room for in a text.
    if (e.code === '22021' || e.code === '22P05') return sendError(reply, badRequest('This text has a character in it that cannot be stored.'));
    app.log.error(err);
    return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong on the server.' } });
  });

  // Writing together. Who somebody is and what they may do is decided in live.ts.
  await app.register(websocket, { options: { maxPayload: MAX_MESSAGE } });
  // When the server stops, it says goodbye to every page. One on a computer that sleeps does not answer, and must
  // not keep it from stopping. Nor must a connection that a browser has opened ahead of time and not used yet.
  app.addHook('preClose', async () => {
    setTimeout(() => app.websocketServer.clients.forEach((client) => client.terminate()), GOODBYE_MS).unref();
    setTimeout(() => app.server.closeAllConnections(), LAST_ANSWERS_MS).unref();
  });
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
      await accountRoutes(api, ctx);
      await api.register((people) => peopleRoutes(people, ctx));
      await projectRoutes(api, ctx);
      await commentRoutes(api, ctx);
      await snapshotRoutes(api, ctx);
      await exportRoutes(api, ctx);
      await linkRoutes(api, ctx);
      await api.register((read) => readRoutes(read, ctx));
      api.get('/presence', async (request) => {
        const user = requireUser(request);
        const { rows } = await ctx.db.query<{ project_id: string }>('select project_id from project_members where user_id = $1', [user.id]);
        return { presence: ctx.live.presence(rows.map((r) => r.project_id)) };
      });
    },
    { prefix: '/api' },
  );

  // Production: serve the built web app and let the client router handle unknown paths.
  if (root) {
    await app.register(fastifyStatic, { root, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (!isPage(request)) return sendError(reply, notFound());
      return isReading(request) ? reply.headers(NOT_LISTED).sendFile('index.html', root, { cacheControl: false }) : reply.sendFile('index.html', root);
    });
  }

  return app;
}
