// A script as a file. Every member may take one along, and versions go to those who may see the history. Whoever has the
// script open gets all but the PDF without the server; these are for the list of projects and for versions.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { FILE_KINDS, fileName, MOST_WATERMARK, runsText, titleOf, type FileKind, type ScriptFile } from '@writers-room/shared';
import type { AppContext } from '../app';
import { notFound, parseBody } from '../errors';
import { isId } from '../live';
import { checkWatermark, makePdf } from '../pdf';
import { requireAction } from '../permissions';
import { requireUser } from '../plugins/auth';
import { getSnapshot } from '../snapshots';

/** Until `toFdx`, `toFountain` and `toText` of the shared package are there: only the words, one line below the other. */
const placeholder = ({ lines }: ScriptFile): string => `${lines.map(({ runs }) => runsText(runs)).join('\n')}\n`;

const MAKERS: Record<Exclude<FileKind, 'pdf'>, { type: string; make: (script: ScriptFile) => string }> = {
  fdx: { type: 'application/octet-stream', make: placeholder },
  fountain: { type: 'application/octet-stream', make: placeholder },
  txt: { type: 'text/plain; charset=utf-8', make: placeholder },
};

const yes = z
  .enum(['0', '1'])
  .optional()
  .transform((value) => value === '1');
export const watermarkSchema = z
  .string()
  .transform((text) => text.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim())
  .refine((text) => Array.from(text).length <= MOST_WATERMARK, `Use at most ${MOST_WATERMARK} characters for the name across the pages.`);
const choicesSchema = z.object({
  format: z.enum(FILE_KINDS),
  titlePage: yes,
  sceneNumbers: yes,
  watermark: watermarkSchema.optional(),
  version: z.string().optional(),
});

/** Until whoever asked for something is gone. */
export function goneSignal(request: FastifyRequest, reply: FastifyReply): AbortSignal {
  const gone = new AbortController();
  reply.raw.on('close', () => !reply.raw.writableFinished && gone.abort());
  if (request.raw.destroyed) gone.abort();
  return gone.signal;
}

/** A name with any signs in it, for every browser (RFC 6266 and RFC 8187). */
export function named(kind: 'attachment' | 'inline', name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  return `${kind}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

const sendFile = (reply: FastifyReply, type: string, file: Buffer | string, disposition: string) =>
  reply.header('content-type', type).header('content-disposition', disposition).header('cache-control', 'no-store').send(file);
export const sendPdf = (reply: FastifyReply, pdf: Buffer, disposition: string) => sendFile(reply, 'application/pdf', pdf, disposition);

export async function exportRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Params: { id: string } }>('/projects/:id/export', { exposeHeadRoute: false }, async (request, reply) => {
    const user = requireUser(request);
    const { id } = request.params;
    /** Somebody may be removed while they wait for their turn. */
    const mayThey = async (isVersion: boolean) => {
      await requireAction(ctx.db, id, user.id, 'export');
      if (isVersion) await requireAction(ctx.db, id, user.id, 'read_history');
    };
    await mayThey(false);
    const { format, version, watermark, sceneNumbers, titlePage } = parseBody(choicesSchema, request.query);
    if (version !== undefined) {
      await mayThey(true);
      if (!isId(version)) throw notFound('Version not found.');
    }
    if (format === 'pdf') checkWatermark(watermark);

    const read = async (): Promise<{ script: ScriptFile; name: string }> => {
      await mayThey(version !== undefined);
      const { rows } = await ctx.db.query<{ title: string }>('select title from projects where id = $1', [id]);
      const now = await ctx.live.read(id);
      const snapshot = version === undefined ? null : await getSnapshot(ctx.db, id, version);
      if (!rows[0] || (version !== undefined && !snapshot)) throw notFound('Version not found.');
      const { lines, titlePage: page } = snapshot ?? now;
      const whole = { title: rows[0].title, titlePage: page };
      const versionName = snapshot && (snapshot.detail.name ?? snapshot.detail.createdAt.slice(0, 10));
      return {
        // It has its own title without the title page as well: the name of the project is perhaps only meant for those who write.
        script: { title: titleOf(whole), lines, titlePage: titlePage ? page : null, setup: now.setup },
        name: named('attachment', fileName(whole, format, new Date().toISOString().slice(0, 10), versionName)),
      };
    };

    if (format !== 'pdf') {
      const { script, name } = await read();
      const { type, make } = MAKERS[format];
      return sendFile(reply, type, make(script), name);
    }
    const { pdf, name } = await ctx.press.run({ kind: 'member', id: user.id }, goneSignal(request, reply), async () => {
      const { script, name } = await read();
      return { pdf: await makePdf(script, { sceneNumbers, watermark }), name };
    });
    return sendPdf(reply, pdf, name);
  });
}
