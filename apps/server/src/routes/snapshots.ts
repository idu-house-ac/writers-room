import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ELEMENT_TYPES } from '@writers-room/shared';
import { MARKS, type ScriptLine } from '@writers-room/shared/script';
import type { AppContext } from '../app';
import { unsentLinesOf } from '../convert';
import { badRequest, notFound, parseBody } from '../errors';
import { requireAction } from '../permissions';
import { requireUser } from '../plugins/auth';
import { getSnapshot, hashOf, listSnapshots, takeSnapshot, type VersionLine } from '../snapshots';

type P = { Params: { id: string } };
type PS = { Params: { id: string; snapshotId: string } };

const count = z.int().nonnegative();
const lineSchema = z.object({
  id: z.string().min(1).max(64),
  element: z.enum(ELEMENT_TYPES),
  runs: z.array(z.object({ text: z.string().min(1), marks: z.array(z.enum(MARKS)).optional() })),
  ids: z.array(z.tuple([count, count, count])).optional(),
}) satisfies z.ZodType<ScriptLine>;
export const linesSchema = z.array(lineSchema).max(100_000);

/** What a browser had without a connection can be a whole script: about 1 MB for a feature. */
export const LARGE = { bodyLimit: 16 * 1024 * 1024 };

export async function snapshotRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Keep what somebody had written as a version of its own. Says whether it is not the script as it is now anyway. */
  const keepOwn = async (projectId: string, userId: string, lines: readonly VersionLine[]): Promise<boolean> => {
    const now = await ctx.live.read(projectId);
    if (hashOf(lines) === hashOf(now.lines)) return false;
    // Others can have had the same. Then it is in History already.
    await takeSnapshot(ctx.db, projectId, lines, { kind: 'offline', createdBy: userId, authors: [userId], profile: now.profile, unlessSameAs: 'any' });
    return true;
  };

  app.get<P>('/projects/:id/snapshots', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'read_history');
    return { snapshots: await listSnapshots(ctx.db, request.params.id) };
  });

  app.get<PS>('/projects/:id/snapshots/:snapshotId', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'read_history');
    const snapshot = await getSnapshot(ctx.db, request.params.id, request.params.snapshotId);
    if (!snapshot) throw notFound('Version not found.');
    return { snapshot: snapshot.detail };
  });

  // Name the current state as a draft.
  app.post<P>('/projects/:id/snapshots', async (request, reply) => {
    const user = requireUser(request);
    const { id } = request.params;
    await requireAction(ctx.db, id, user.id, 'name_draft');
    const { name } = parseBody(z.object({ name: z.string('Give the draft a name.').trim().min(1, 'Give the draft a name.').max(120, 'Use at most 120 characters for the name.') }), request.body);
    const { lines, profile } = await ctx.live.readStored(id);
    await takeSnapshot(ctx.db, id, lines, { kind: 'named', name, createdBy: user.id, authors: [user.id], profile });
    reply.code(201);
    return { snapshots: await listSnapshots(ctx.db, id) };
  });

  // Somebody wrote without a connection, and it could not simply go into the script: they get their own copy.
  app.post<P>('/projects/:id/snapshots/own', LARGE, async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'edit');
    const { lines } = parseBody(z.object({ lines: linesSchema }), request.body);
    return { kept: await keepOwn(request.params.id, user.id, lines) };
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
  app.post<PS>('/projects/:id/snapshots/:snapshotId/restore', async (request) => {
    const user = requireUser(request);
    const { id, snapshotId } = request.params;
    await requireAction(ctx.db, id, user.id, 'restore_version');
    const snapshot = await getSnapshot(ctx.db, id, snapshotId);
    if (!snapshot) throw notFound('Version not found.');
    await ctx.live.restore(id, { id: user.id, name: user.name, avatarUrl: user.avatar_url, colour: user.colour }, snapshot);
    return { snapshots: await listSnapshots(ctx.db, id) };
  });
}
