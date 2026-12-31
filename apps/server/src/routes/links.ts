// Reading links: making and ending them, for Owners, and what somebody gets who opens one.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fileName, LINK_LASTS, LINK_READS, MOST_READER, sentTo, type LinkLasts, type ReadingScript, type ReadLink } from '@writers-room/shared';
import type { AppContext } from '../app';
import { readEarlierSessionId, readSessionId } from '../auth/session';
import { withTransaction, type Queryable } from '../db';
import { badRequest, conflict, forbidden, HttpError, notFound, parseBody } from '../errors';
import { holdMembers } from '../invites';
import { addressOf, canMakeLinks, countOpened, fingerprintOf, idOf, loadLinks, markOf, openLink, readingOf, type OpenLink } from '../links';
import { isId } from '../live';
import { oneLine } from '../mail';
import { checkWatermark, makePdf } from '../pdf';
import { requireAction } from '../permissions';
import { requireUser } from '../plugins/auth';
import { Shelf, Together } from '../shelf';
import { holdPeople } from '../users';
import { daySchema, goneSignal, named, sendPdf, watermarkSchema } from './export';

const newLinkSchema = z.object({
  reader: z
    .string('Say for whom the link is.')
    .overwrite((name) => oneLine(name).replace(/ +/g, ' '))
    .trim()
    .min(1, 'Say for whom the link is.')
    .refine((name) => Array.from(name).length <= MOST_READER, `Use at most ${MOST_READER} characters for whom the link is.`),
  reads: z.enum(LINK_READS),
  /** The id of the version, when they read a draft from History. */
  draft: z.string().optional(),
  titlePage: z.boolean(),
  watermark: watermarkSchema.nullish().transform((name) => name || null),
  buttons: z.boolean(),
  lasts: z.enum(LINK_LASTS),
});

/**
 * A day longer than somebody chooses. The list says until when a link works, and that is the day before its end: a whole day, for
 * whoever reads it wherever they are.
 */
const LASTS: Record<LinkLasts, string | null> = { week: '1 week 2 days', month: '1 month 2 days', always: null };
/** So often a minute one place may ask with a genuine key, where a whole company can sit behind one address, and with any other. */
const ASKS = { genuine: 120, other: 30 };

type P = { Params: { id: string } };
type PL = { Params: { id: string; linkId: string } };

export async function linkRoutes(app: FastifyInstance, ctx: AppContext) {
  /** What an Owner does with the links of a project, one Owner at a time and only for as long as they are one. */
  const asOwner = <T>(projectId: string, userId: string, work: (tx: Queryable) => Promise<T>): Promise<T> =>
    withTransaction(ctx.db, async (tx) => {
      await holdPeople(tx, 'steady');
      // Somebody who is being removed at this very moment must not leave one behind.
      await holdMembers(tx, projectId);
      await requireAction(tx, projectId, userId, 'manage_members');
      return work(tx);
    });
  const listFor = async (projectId: string): Promise<{ links: ReadLink[] }> => ({ links: await loadLinks(ctx.db, ctx.config, projectId) });
  const changed = (projectId: string) => {
    ctx.live.tell(projectId, { type: 'project' });
    return listFor(projectId);
  };

  app.get<P>('/projects/:id/links', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'manage_members');
    return listFor(request.params.id);
  });

  app.post<P>('/projects/:id/links', async (request, reply) => {
    const user = requireUser(request);
    const { id } = request.params;
    await requireAction(ctx.db, id, user.id, 'manage_members');
    if (!canMakeLinks(ctx.config)) throw conflict('Reading links cannot be made yet, because the server still has the example value for SESSION_SECRET. Whoever looks after the server can change that.', 'example_secret');
    const { reader, reads, draft, titlePage, watermark, buttons, lasts } = parseBody(newLinkSchema, request.body);
    if (reads === 'draft' && !(draft && isId(draft))) throw badRequest('Choose the draft that they read.');
    if (buttons) checkWatermark(watermark);
    const snapshotId = reads === 'now' ? await ctx.live.nameDraft(id, sentTo(reader), user.id) : reads === 'draft' ? draft! : null;
    const linkId = randomUUID();
    await asOwner(id, user.id, async (tx) => {
      const { rowCount } = await tx.query(`select from snapshots where id = $1 and project_id = $2 and kind = 'named'`, [snapshotId, id]);
      if (snapshotId && !rowCount) throw notFound('This draft is not there any more. Choose another one.');
      await tx.query(
        `insert into read_links (id, project_id, snapshot_id, reader, watermark, title_page, buttons, fingerprint, created_by, expires_at, project_title, format_profile, heading_space)
         select $1, p.id, $3::uuid, $4, $5, $6, $7, $8, $9, now() + $10::interval, (case when $3::uuid is not null then p.title end), (case when $3::uuid is not null then p.format_profile end), (case when $3::uuid is not null then p.heading_space end)
           from projects p where p.id = $2`,
        [linkId, id, snapshotId, reader, watermark, titlePage, buttons, fingerprintOf(ctx.config, linkId), user.id, LASTS[lasts]],
      );
    });
    reply.code(201);
    return { ...(await changed(id)), link: { id: linkId, address: addressOf(ctx.config, linkId) } };
  });

  /** Only whoever has made a link gives it to somebody: then nobody who had to leave can still have it. */
  const mine = async (db: Queryable, { id, linkId }: PL['Params'], userId: string): Promise<{ working: boolean }> => {
    const { rows } = await db.query<{ created_by: string; maker: string; ended: string | null; fingerprint: string; working: boolean }>(
      `select l.created_by, u.name as maker, l.ended, l.fingerprint, l.expires_at is null or l.expires_at > now() as working
         from read_links l join users u on u.id = l.created_by where l.id = $1 and l.project_id = $2`,
      [linkId, id],
    );
    const link = rows[0];
    if (!link) throw notFound('There is no such link in this project.');
    if (link.created_by !== userId) throw forbidden(`Only ${link.maker}, who has made this link, can do that. Make one of your own.`);
    if (link.ended) throw conflict('This link has ended. Make a new one.', 'ended');
    if (link.fingerprint !== fingerprintOf(ctx.config, linkId)) throw conflict('This link does not work any more. Make a new one.', 'broken');
    return { working: link.working };
  };

  app.get<PL>('/projects/:id/links/:linkId/address', async (request) => {
    const user = requireUser(request);
    const { id, linkId } = request.params;
    await requireAction(ctx.db, id, user.id, 'manage_members');
    const { working } = await mine(ctx.db, request.params, user.id);
    if (!working) throw conflict('The time of this link is over. You can make it work for another month.', 'over');
    return { address: addressOf(ctx.config, linkId) };
  });

  app.post<PL>('/projects/:id/links/:linkId/renew', async (request) => {
    const user = requireUser(request);
    const { id, linkId } = request.params;
    await asOwner(id, user.id, async (tx) => {
      await mine(tx, request.params, user.id);
      await tx.query(`update read_links set expires_at = case when expires_at > now() then expires_at + interval '1 month' else now() + $2::interval end where id = $1 and expires_at is not null`, [linkId, LASTS.month]);
    });
    return changed(id);
  });

  app.delete<PL>('/projects/:id/links/:linkId', async (request) => {
    const user = requireUser(request);
    const { id, linkId } = request.params;
    await asOwner(id, user.id, async (tx) => {
      const { rowCount } = await tx.query(
        `update read_links set revoked_at = coalesce(revoked_at, now()), revoked_by = case when revoked_at is null then $3::uuid else revoked_by end, ended = coalesce(ended, 'stopped')
          where id = $1 and project_id = $2`,
        [linkId, id, user.id],
      );
      if (!rowCount) throw notFound('There is no such link in this project.');
    });
    return changed(id);
  });
}

// ---- For whoever has a link ----

type K = { Params: { key: string } };

/** For a page that a browser shows as it is: nobody should have to read what is meant for programs. */
const sorryPage = (title: string, text: string, back: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>Writers Room</title>
<style>
  body { font: 16px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; max-width: 34em; margin: 18vh auto 0; padding: 0 24px; }
  h1 { font-size: 22px; }
</style>
<h1>${title}</h1>
<p>${text}</p>
<p><a href="${back}">Back to the script</a></p>
</html>
`;

export async function readRoutes(app: FastifyInstance, ctx: AppContext) {
  // Nobody signs in for these, so they do not look who it is and set no cookie.
  const max = ({ params }: FastifyRequest) => (idOf(ctx.config, (params as K['Params']).key) ? ASKS.genuine : ASKS.other);
  const config = { open: true as const, ...(ctx.rateLimit && { rateLimit: { max, timeWindow: '1 minute' } }) };
  app.addHook('onRequest', async (_request, reply) => void reply.headers({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow, noarchive' }));

  // A script that is sent to a whole company is opened by many people in the same minute, and nobody who is writing must notice.
  const answers = new Shelf<Buffer>((answer) => answer.length);
  /** Its name has the day in it, by the clock of the reader. */
  type ReaderPdf = { pdf: Buffer; name: (day?: string) => string };
  const pdfs = new Shelf<ReaderPdf>(({ pdf }) => pdf.length);
  const [reading, making] = [new Together<Buffer>(), new Together<ReaderPdf>()];
  const answerTo = async (link: OpenLink): Promise<Buffer> => {
    const mark = markOf(ctx.live, link);
    return (
      answers.find(link.id, mark) ??
      reading.run(link.id, mark, null, async (takes) => {
        takes(mark);
        return answers.put(link.id, mark, Buffer.from(JSON.stringify(await readingOf(ctx.db, ctx.live, link))));
      })
    );
  };

  app.get<K>('/read/:key', { exposeHeadRoute: false, config }, async (request, reply) => reply.type('application/json; charset=utf-8').send(await answerTo(await openLink(ctx.db, ctx.config, request.params.key))));

  // The browser opens this by itself and shows whatever comes back.
  const errorHandler = (error: { statusCode?: number; message: string }, request: FastifyRequest, reply: FastifyReply) => {
    const ours = error instanceof HttpError ? error : null;
    const status = ours?.status ?? error.statusCode ?? 500;
    if (!ours && status >= 500) request.log.error(error);
    const text = ours?.message ?? (status === 429 ? 'There have been too many requests from your connection. Wait a minute and try again.' : 'Something went wrong on the server. Try again in a minute.');
    const { key } = request.params as K['Params'];
    reply.code(status).type('text/html; charset=utf-8').send(sorryPage(status === 404 || status === 410 ? 'This link does not open anything' : 'There is no PDF right now', text, `/read/${/^\w+$/.test(key) ? key : ''}`));
  };
  app.get<K>('/read/:key/pdf', { exposeHeadRoute: false, config, errorHandler }, async (request, reply) => {
    const open = async () => {
      const link = await openLink(ctx.db, ctx.config, request.params.key);
      if (!link.buttons) throw forbidden('Whoever sent you the script has not added a PDF to it. Ask them for one.');
      return link;
    };
    const make = async (link: OpenLink) => {
      const mark = markOf(ctx.live, link);
      const script = JSON.parse((await answerTo(link)).toString()) as ReadingScript;
      const pdf = await makePdf(script, { watermark: script.watermark });
      return pdfs.put(link.id, mark, { pdf, name: (day = script.changedAt.slice(0, 10)) => fileName(script, 'pdf', day, script.draft) });
    };
    const ready = (link: OpenLink) => pdfs.find(link.id, markOf(ctx.live, link));
    const link = await open();
    const { pdf, name } =
      ready(link) ??
      (await making.run(link.id, markOf(ctx.live, link), goneSignal(request, reply), (takes, nobody) =>
        ctx.press.run({ kind: 'reader', id: link.id }, nobody, async () => {
          // By the time it is their turn, the script can be another one, or the link can have ended.
          const now = await open();
          takes(markOf(ctx.live, now));
          return ready(now) ?? make(now);
        }),
      ));
    return sendPdf(reply, pdf, named('inline', name(daySchema.parse((request.query as { day?: unknown }).day))));
  });

  // The page says so itself, once somebody has had it before their eyes for a while. A program that only looks at links does not count.
  app.post<K>('/read/:key/opened', { config }, async (request, reply) => {
    const { id } = await openLink(ctx.db, ctx.config, request.params.key);
    await countOpened(ctx.db, id, readSessionId(request, ctx.config) ?? (await readEarlierSessionId(ctx.db, request, ctx.config)));
    return reply.code(204).send();
  });
}
