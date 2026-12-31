import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ELEMENT_TYPES, SCRIPT_LIMITS, SNAPSHOT_LISTS, titlePageOf, type SnapshotPage, type SnapshotSummary, type TitlePage } from '@writers-room/shared';
import { MARKS, type ScriptLine } from '@writers-room/shared/script';
import type { AppContext } from '../app';
import { unsentLinesOf } from '../convert';
import { badRequest, notFound, parseBody } from '../errors';
import { requireAction } from '../permissions';
import { requireUser } from '../plugins/auth';
import { getSnapshot, hashOf, listSnapshots, takeSnapshot, type VersionLine } from '../snapshots';

type P = { Params: { id: string } };
type PS = { Params: { id: string; snapshotId: string } };
/** A page that shows its lists piece by piece has no use for all versions as an answer. One from before that waits for them. */
type Brief = { Querystring: { brief?: string } };

const count = z.int().nonnegative();
const lineSchema = z.object({
  id: z.string().min(1).max(64),
  element: z.enum(ELEMENT_TYPES),
  runs: z.array(z.object({ text: z.string().min(1), marks: z.array(z.enum(MARKS)).optional() })),
  ids: z.array(z.tuple([count, count, count])).optional(),
}) satisfies z.ZodType<ScriptLine>;
export const linesSchema = z.array(lineSchema).max(100_000);
/** Whatever is in it, a title page is what comes out. */
export const titlePageSchema = z.record(z.string(), z.unknown()).transform(titlePageOf);

const pageSchema = z.object({ list: z.enum(SNAPSHOT_LISTS).optional(), limit: z.coerce.number().int().positive().optional() });

/** What a browser had without a connection, or somebody has in a file, can be a whole script: about 1 MB for a feature. */
export const LARGE = { bodyLimit: SCRIPT_LIMITS.bytes };

export async function snapshotRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Keep what somebody had written as a version of its own. Says whether it is not the script as it is now anyway. */
  const keepOwn = async (projectId: string, userId: string, lines: readonly VersionLine[], theirs?: TitlePage | null): Promise<boolean> => {
    const now = await ctx.live.read(projectId);
    // A page from before an update says nothing about it, and one on which nobody has written a title page has none.
    const reading = { lines, titlePage: theirs ?? now.titlePage };
    if (hashOf(reading) === hashOf(now)) return false;
    // Others can have had the same. Then it is in History already.
    await takeSnapshot(ctx.db, projectId, reading, { kind: 'offline', createdBy: userId, authors: [userId], setup: now.setup, unlessSameAs: 'any' });
    return true;
  };

  /** What a page gets back that has changed something in the history. */
  const listFor = async (projectId: string, { brief }: Brief['Querystring']): Promise<{ snapshots?: SnapshotSummary[] }> =>
    brief ? {} : { snapshots: await listSnapshots(ctx.db, projectId) };

  // The latest of one list, as many as asked for. Pages from before there were two lists ask for everything at once.
  app.get<P>('/projects/:id/snapshots', async (request): Promise<SnapshotPage | { snapshots: SnapshotSummary[] }> => {
    const user = requireUser(request);
    const { id } = request.params;
    await requireAction(ctx.db, id, user.id, 'read_history');
    const { list, limit } = parseBody(pageSchema, request.query);
    if (limit === undefined) return { snapshots: await listSnapshots(ctx.db, id, { list }) };
    const found = await listSnapshots(ctx.db, id, { list, limit: limit + 1 });
    return { snapshots: found.slice(0, limit), more: found.length > limit };
  });

  app.get<PS>('/projects/:id/snapshots/:snapshotId', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'read_history');
    const snapshot = await getSnapshot(ctx.db, request.params.id, request.params.snapshotId);
    if (!snapshot) throw notFound('Version not found.');
    return { snapshot: snapshot.detail };
  });

  // Name the current state as a draft.
  app.post<P & Brief>('/projects/:id/snapshots', async (request, reply) => {
    const user = requireUser(request);
    const { id } = request.params;
    await requireAction(ctx.db, id, user.id, 'name_draft');
    const { name } = parseBody(z.object({ name: z.string('Give the draft a name.').trim().min(1, 'Give the draft a name.').max(120, 'Use at most 120 characters for the name.') }), request.body);
    await ctx.live.nameDraft(id, name, user.id);
    reply.code(201);
    return listFor(id, request.query);
  });

  // Somebody wrote without a connection, and it could not simply go into the script: they get their own copy.
  app.post<P>('/projects/:id/snapshots/own', LARGE, async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'edit');
    const { lines, titlePage } = parseBody(z.object({ lines: linesSchema, titlePage: titlePageSchema.nullish() }), request.body);
    return { kept: await keepOwn(request.params.id, user.id, lines, titlePage) };
  });

  // The same from a browser that was last used before scripts were stored the way they are now.
  app.post<P>('/projects/:id/snapshots/old-copy', LARGE, async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'edit');
    const { update } = parseBody(z.object({ update: z.base64() }), request.body);
    let lines: VersionLine[] | null;
    try {
      lines = await unsentLinesOf(ctx.db, request.params.id, Buffer.from(update, 'base64'));
    } catch {
      throw badRequest('This is not a copy of a script.');
    }
    return { kept: Boolean(lines && (await keepOwn(request.params.id, user.id, lines))) };
  });

  // Going back to a version is one ordinary edit for everybody, and the script as it was is kept as a version.
  app.post<PS & Brief>('/projects/:id/snapshots/:snapshotId/restore', async (request) => {
    const user = requireUser(request);
    const { id, snapshotId } = request.params;
    await requireAction(ctx.db, id, user.id, 'restore_version');
    const snapshot = await getSnapshot(ctx.db, id, snapshotId);
    if (!snapshot) throw notFound('Version not found.');
    await ctx.live.restore(id, { id: user.id, name: user.name, avatarUrl: user.avatar_url, colour: user.colour }, snapshot);
    return listFor(id, request.query);
  });
}
