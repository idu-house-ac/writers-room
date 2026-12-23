import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  FORMAT_PROFILES,
  ROLE_LABELS,
  ROLES,
  type FormatProfileId,
  type InviteSummary,
  type MemberSummary,
  type ProjectDetail,
  type ProjectSummary,
  type Role,
  type UserSummary,
} from '@writers-room/shared';
import type { ScriptLine } from '@writers-room/shared/script';
import type { AppContext } from '../app';
import { hashToken, randomToken } from '../auth/password';
import { withTransaction, type Queryable } from '../db';
import { badRequest, conflict, notFound, parseBody } from '../errors';
import { inviteEmail } from '../mail';
import { newScript, pageCountOf, stateOf } from '../docs';
import { requireUser } from '../plugins/auth';
import { getRole, requireAction } from '../permissions';
import { findUserByEmail, normaliseEmail } from '../users';
import { notify } from './comments';
import { LARGE, linesSchema } from './snapshots';

const INVITE_DAYS = 7;

const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'));
const roleSchema = z.enum(ROLES);
const titleSchema = z.string().trim().min(1, 'Give the project a title.').max(200);

interface ProjectRow {
  id: string;
  title: string;
  format_profile: FormatProfileId;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
  my_role: Role;
  last_editor: UserSummary | null;
  page_count: number;
  edition: string;
  members: (UserSummary & { role: Role; addedAt: string })[];
}

const PROJECT_SELECT = `
  select p.id, p.title, p.format_profile, p.created_at, p.updated_at, p.archived_at,
         me.role as my_role,
         d.page_count, d.edition,
         case when ue.id is null then null else
           json_build_object('id', ue.id, 'name', ue.name, 'email', ue.email, 'avatarUrl', ue.avatar_url, 'colour', ue.colour)
         end as last_editor,
         coalesce((
           select json_agg(json_build_object(
                    'id', u.id, 'name', u.name, 'email', u.email, 'avatarUrl', u.avatar_url, 'colour', u.colour,
                    'role', m.role, 'addedAt', m.added_at) order by m.added_at)
             from project_members m join users u on u.id = m.user_id
            where m.project_id = p.id), '[]'::json) as members
    from projects p
    join project_members me on me.project_id = p.id and me.user_id = $1
    join project_docs d on d.project_id = p.id
    left join users ue on ue.id = coalesce(p.updated_by, p.created_by)`;

function toSummary(row: ProjectRow): ProjectSummary {
  return {
    id: row.id,
    title: row.title,
    formatProfile: row.format_profile,
    myRole: row.my_role,
    pageCount: row.page_count,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    archivedAt: row.archived_at ? row.archived_at.toISOString() : null,
    lastEditedBy: row.last_editor,
    members: row.members.map((m): MemberSummary => ({ ...m, addedAt: new Date(m.addedAt).toISOString() })),
  };
}

async function loadProject(db: Queryable, projectId: string, userId: string): Promise<ProjectDetail> {
  const { rows } = await db.query<ProjectRow>(`${PROJECT_SELECT} where p.id = $2`, [userId, projectId]);
  const row = rows[0];
  if (!row) throw notFound('Project not found.');
  return { ...toSummary(row), edition: row.edition, invites: row.my_role === 'owner' ? await loadPendingInvites(db, projectId) : [] };
}

/** A new project belongs to whoever makes it. It has a script from the beginning. */
function createProject(ctx: AppContext, userId: string, project: { title: string; formatProfile: FormatProfileId }, lines: readonly ScriptLine[] = []): Promise<ProjectDetail> {
  return withTransaction(ctx.db, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(`insert into projects (title, format_profile, created_by, updated_by) values ($1, $2, $3, $3) returning id`, [
      project.title,
      project.formatProfile,
      userId,
    ]);
    const { id } = rows[0]!;
    await tx.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, userId]);
    await tx.query('insert into project_docs (project_id, state, page_count) values ($1, $2, $3)', [id, Buffer.from(stateOf(newScript(lines))), pageCountOf(lines, project.formatProfile)]);
    return loadProject(tx, id, userId);
  });
}

interface InviteRow {
  id: string;
  email: string;
  role: Role;
  created_at: Date;
  expires_at: Date;
  inviter: UserSummary;
}

async function loadPendingInvites(db: Queryable, projectId: string): Promise<InviteSummary[]> {
  const { rows } = await db.query<InviteRow>(
    `select i.id, i.email, i.role, i.created_at, i.expires_at,
            json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'avatarUrl', u.avatar_url, 'colour', u.colour) as inviter
       from invites i join users u on u.id = i.invited_by
      where i.project_id = $1 and i.accepted_at is null and i.revoked_at is null
      order by i.created_at`,
    [projectId],
  );
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    invitedBy: r.inviter,
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at.toISOString(),
  }));
}

/** Until the transaction is over nobody has to leave the project or gets another role. */
const holdMembers = (tx: Queryable, projectId: string) => tx.query('select 1 from projects where id = $1 for update', [projectId]);

/**
 * Emails an invitation and returns the link, so an Owner can also copy it by hand (no email set up, or a
 * stuck inbox). It is a new link every time, and the invitation belongs to whoever has it: it is
 * withdrawn when they have to go. `find` says which invitation it is.
 */
async function sendInvite(ctx: AppContext, project: ProjectDetail, sender: { id: string; name: string }, find: (tx: Queryable) => Promise<{ id: string; email: string; role: Role }>): Promise<string> {
  const token = randomToken();
  const { email, role } = await withTransaction(ctx.db, async (tx) => {
    // Somebody who is being removed at this very moment must not leave one behind.
    await holdMembers(tx, project.id);
    await requireAction(tx, project.id, sender.id, 'manage_members');
    const invite = await find(tx);
    await tx.query(`update invites set token_hash = $2, invited_by = $3, expires_at = now() + ($4 || ' days')::interval where id = $1`, [invite.id, hashToken(token), sender.id, String(INVITE_DAYS)]);
    return invite;
  });
  const link = `${ctx.config.APP_ORIGIN}/invite/${token}`;
  await ctx.mailer.send(inviteEmail({ to: email, inviterName: sender.name, projectTitle: project.title, roleLabel: ROLE_LABELS[role], link, expiresInDays: INVITE_DAYS }));
  return link;
}

/** The role somebody has now, and until the transaction is over. */
async function memberRole(tx: Queryable, projectId: string, userId: string): Promise<Role> {
  await holdMembers(tx, projectId);
  const role = await getRole(tx, projectId, userId);
  if (!role) throw notFound('That person is not a member of this project.');
  return role;
}

/** Whoever has to go, or is no longer an Owner, must not come back in through an invitation that is still open. */
async function withdrawInvites(tx: Queryable, projectId: string, userId: string, sentByThem: boolean): Promise<void> {
  await tx.query(
    `update invites set revoked_at = now()
      where project_id = $1 and accepted_at is null and revoked_at is null
        and (email = (select email from users where id = $2) or ($3 and invited_by = $2))`,
    [projectId, userId, sentByThem],
  );
}

async function assertNotLastOwner(db: Queryable, projectId: string, userId: string) {
  const { rows } = await db.query<{ n: string }>(
    `select count(*)::text as n from project_members where project_id = $1 and role = 'owner' and user_id <> $2`,
    [projectId, userId],
  );
  if (Number(rows[0]?.n ?? 0) === 0) throw badRequest('A project needs at least one Owner. Make someone else an Owner first.');
}

type IdParams = { Params: { id: string } };

export async function projectRoutes(app: FastifyInstance, ctx: AppContext) {
  // Dashboard list: only projects the caller belongs to.
  app.get<{ Querystring: { archived?: string } }>('/projects', async (request) => {
    const user = requireUser(request);
    const includeArchived = request.query.archived === '1' || request.query.archived === 'true';
    const { rows } = await ctx.db.query<ProjectRow>(
      `${PROJECT_SELECT} where ($2::boolean or p.archived_at is null) order by p.updated_at desc`,
      [user.id, includeArchived],
    );
    return { projects: rows.map(toSummary) };
  });

  // With a script that somebody still has in their browser and a backup that was put back does not have.
  app.post('/projects', LARGE, async (request, reply) => {
    const user = requireUser(request);
    const { lines, ...project } = parseBody(z.object({ title: titleSchema, formatProfile: z.enum(FORMAT_PROFILES), lines: linesSchema.optional() }), request.body);
    reply.code(201);
    return { project: await createProject(ctx, user.id, project, lines) };
  });

  app.get<IdParams>('/projects/:id', async (request) => {
    const user = requireUser(request);
    return { project: await loadProject(ctx.db, request.params.id, user.id) };
  });

  // For a browser that has a copy of a script and hears that there is no such project: was somebody removed, or was
  // a backup put back that does not have it? Only members ever learn an edition, so this gives nothing away.
  app.get<{ Params: { id: string; editionId: string } }>('/projects/:id/editions/:editionId', async (request) => {
    requireUser(request);
    const { id, editionId } = request.params;
    const { rowCount } = await ctx.db.query('select from project_docs where project_id = $1 and edition = $2', [id, editionId]);
    return { current: Boolean(rowCount) };
  });

  app.patch<IdParams>('/projects/:id', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'edit');
    const body = parseBody(z.object({ title: titleSchema }), request.body);
    await ctx.db.query(`update projects set title = $2, updated_by = $3, updated_at = now() where id = $1`, [
      request.params.id,
      body.title,
      user.id,
    ]);
    return { project: await loadProject(ctx.db, request.params.id, user.id) };
  });

  app.post<IdParams>('/projects/:id/archive', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'archive');
    await ctx.db.query(`update projects set archived_at = now() where id = $1 and archived_at is null`, [request.params.id]);
    return { project: await loadProject(ctx.db, request.params.id, user.id) };
  });

  app.post<IdParams>('/projects/:id/unarchive', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'archive');
    await ctx.db.query(`update projects set archived_at = null where id = $1`, [request.params.id]);
    return { project: await loadProject(ctx.db, request.params.id, user.id) };
  });

  // A copy has the script as it reads now, not its history or what was taken out of it. It belongs to whoever makes it.
  app.post<IdParams>('/projects/:id/duplicate', async (request, reply) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'duplicate');
    const source = await loadProject(ctx.db, request.params.id, user.id);
    const { lines } = await ctx.live.read(source.id);
    reply.code(201);
    return { project: await createProject(ctx, user.id, { title: `${source.title} (copy)`, formatProfile: source.formatProfile }, lines) };
  });

  // ---- Members ----

  app.patch<{ Params: { id: string; userId: string } }>('/projects/:id/members/:userId', async (request) => {
    const user = requireUser(request);
    const { id, userId } = request.params;
    await requireAction(ctx.db, id, user.id, 'manage_members');
    const { role } = parseBody(z.object({ role: roleSchema }), request.body);
    await withTransaction(ctx.db, async (tx) => {
      if ((await memberRole(tx, id, userId)) === 'owner' && role !== 'owner') {
        await assertNotLastOwner(tx, id, userId);
        await withdrawInvites(tx, id, userId, true);
      }
      await tx.query('update project_members set role = $3 where project_id = $1 and user_id = $2', [id, userId, role]);
    });
    await ctx.live.recheck({ projectId: id, userId });
    return { project: await loadProject(ctx.db, id, user.id) };
  });

  // Owners remove anyone; anyone may remove themselves (leave), unless they are the last Owner.
  app.delete<{ Params: { id: string; userId: string } }>('/projects/:id/members/:userId', async (request, reply) => {
    const user = requireUser(request);
    const { id, userId } = request.params;
    const leaving = userId === user.id;
    await requireAction(ctx.db, id, user.id, leaving ? 'read' : 'manage_members');
    await withTransaction(ctx.db, async (tx) => {
      if ((await memberRole(tx, id, userId)) === 'owner') await assertNotLastOwner(tx, id, userId);
      await withdrawInvites(tx, id, userId, !leaving);
      await tx.query('delete from project_members where project_id = $1 and user_id = $2', [id, userId]);
    });
    await ctx.live.recheck({ projectId: id, userId });
    if (leaving) return reply.code(204).send();
    return { project: await loadProject(ctx.db, id, user.id) };
  });

  // ---- Invites (Owner only) ----

  app.get<IdParams>('/projects/:id/invites', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'manage_members');
    return { invites: await loadPendingInvites(ctx.db, request.params.id) };
  });

  app.post<IdParams>('/projects/:id/invites', async (request, reply) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'manage_members');
    const body = parseBody(z.object({ email: emailSchema, role: roleSchema }), request.body);
    const project = await loadProject(ctx.db, request.params.id, user.id);

    const existingUser = await findUserByEmail(ctx.db, body.email);
    if (existingUser && project.members.some((m) => m.id === existingUser.id)) {
      throw conflict('That person is already a member of this project.', 'already_member');
    }

    const link = await sendInvite(ctx, project, user, async (tx) => {
      // One pending invite per email per project: re-inviting refreshes the link and resends the email.
      const pending = await tx.query<{ id: string }>(`update invites set role = $3 where project_id = $1 and email = $2 and accepted_at is null and revoked_at is null returning id`, [project.id, body.email, body.role]);
      if (pending.rows[0]) return { ...body, id: pending.rows[0].id };
      const { rows } = await tx.query<{ id: string }>(`insert into invites (project_id, email, role, token_hash, invited_by, expires_at) values ($1, $2, $3, $4, $5, now()) returning id`, [
        project.id,
        body.email,
        body.role,
        hashToken(randomToken()),
        user.id,
      ]);
      reply.code(201);
      return { ...body, id: rows[0]!.id };
    });
    if (existingUser) {
      await notify(ctx.db, [existingUser.id], 'invite', { projectId: project.id, projectTitle: project.title, actor: { id: user.id, name: user.name } });
    }
    return { invites: await loadPendingInvites(ctx.db, project.id), link };
  });

  app.post<{ Params: { id: string; inviteId: string } }>('/projects/:id/invites/:inviteId/resend', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'manage_members');
    const project = await loadProject(ctx.db, request.params.id, user.id);
    const link = await sendInvite(ctx, project, user, async (tx) => {
      const { rows } = await tx.query<{ id: string; email: string; role: Role }>(
        `select id, email, role from invites where id = $1 and project_id = $2 and accepted_at is null and revoked_at is null for update`,
        [request.params.inviteId, project.id],
      );
      if (!rows[0]) throw notFound('That invitation is no longer pending.');
      return rows[0];
    });
    return { invites: await loadPendingInvites(ctx.db, project.id), link };
  });

  app.delete<{ Params: { id: string; inviteId: string } }>('/projects/:id/invites/:inviteId', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'manage_members');
    await ctx.db.query(
      `update invites set revoked_at = now() where id = $1 and project_id = $2 and accepted_at is null and revoked_at is null`,
      [request.params.inviteId, request.params.id],
    );
    return { invites: await loadPendingInvites(ctx.db, request.params.id) };
  });
}
