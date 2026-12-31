import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { countedAs, FORMAT_PROFILES, HEADING_SPACES, onTeam, ROLES, runsText, SCRIPT_LIMITS, type FormatProfileId, type HeadingSpace, type MemberSummary, type PageSetup, type ProjectDetail, type ProjectSummary, type Role, USUAL_HEADING_SPACE, type UserSummary, type WrittenBy } from '@writers-room/shared';
import type { AppContext } from '../app';
import type { Config } from '../config';
import { withTransaction, type Queryable } from '../db';
import { badRequest, conflict, HttpError, notFound, parseBody } from '../errors';
import { newScript, pageCountOf, stateOf, writtenBy } from '../docs';
import { decline, holdMembers, invite, loadInvites, myInvitations, accept, requireMine, withdraw, withdrawInvites } from '../invites';
import { canMakeLinks, fingerprintOf, loadLinks, WORKS } from '../links';
import { oneLine } from '../mail';
import { notify, notifyProject } from '../notify';
import { requireUser } from '../plugins/auth';
import { getRole, requireAction } from '../permissions';
import { emailSchema, holdPeople, isOnTeam, OPEN_ADMIN, userColumns, userJson, type UserRow } from '../users';
import type { Reading } from '../snapshots';
import { LARGE, linesSchema, titlePageSchema } from './snapshots';

const roleSchema = z.enum(ROLES, 'Choose a role.');
const invitedRoleSchema = z.enum(['writer', 'commenter', 'reader'], 'Invite them as Writer, Commenter or Reader. To make somebody an Owner, change their role once they have joined.');
/** A title stands in invitations. With a line break in it, it is made one line and not refused: a script that only a browser still has must get in. */
const titleSchema = z.string('Give the project a title.').overwrite(oneLine).trim().min(1, 'Give the project a title.').max(200, 'Use at most 200 characters for the title.');

const headingSpaceSchema = z.literal(HEADING_SPACES);
const newProjectSchema = z.object({
  title: titleSchema,
  formatProfile: z.enum(FORMAT_PROFILES),
  headingSpace: headingSpaceSchema.default(USUAL_HEADING_SPACE),
  /** `file`: they were in a file that somebody has brought. Without it, a page saves a script that nobody else has any more. */
  from: z.literal('file').optional(),
  lines: linesSchema.optional(),
  titlePage: titlePageSchema.nullish(),
});

/** So many scripts a guest can save on one day. Each of them lands with an administrator. */
const SAVES_A_DAY = 10;

const teamOnly = (message: string) => new HttpError(403, 'team_only', message);
const NO_NEW_ONES = 'New projects are started by the team. Ask whoever invited you, if you need one.';

interface ProjectRow {
  id: string;
  title: string;
  format_profile: FormatProfileId;
  heading_space: HeadingSpace;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
  my_role: Role;
  last_editor: UserSummary | null;
  page_count: number;
  written_by: WrittenBy | null;
  edition: string;
  members: Required<MemberSummary>[];
  links: { id: string; reader: string; fingerprint: string }[] | null;
}

const PROJECT_SELECT = `
  select p.id, p.title, p.format_profile, p.heading_space, p.created_at, p.updated_at, p.archived_at,
         me.role as my_role,
         d.page_count, d.written_by, d.edition,
         case when ue.id is null then null else ${userJson('ue')} end as last_editor,
         coalesce((
           select json_agg(${userJson('u')}::jsonb || jsonb_build_object(
                    'role', m.role, 'addedAt', m.added_at, 'closed', u.closed_at is not null, 'email', u.email, 'standing', u.standing) order by m.added_at)
             from project_members m join users u on u.id = m.user_id
            where m.project_id = p.id), '[]'::json) as members,
         case when me.role = 'owner' then (select json_agg(json_build_object('id', l.id, 'reader', l.reader, 'fingerprint', l.fingerprint) order by l.created_at)
             from read_links l where l.project_id = p.id and ${WORKS('l')}) end as links
    from projects p
    join project_members me on me.project_id = p.id and me.user_id = $1
    join project_docs d on d.project_id = p.id
    left join users ue on ue.id = coalesce(p.updated_by, p.created_by)`;

function toSummary(row: ProjectRow, config: Config): ProjectSummary {
  return {
    id: row.id,
    title: row.title,
    formatProfile: row.format_profile,
    headingSpace: row.heading_space,
    myRole: row.my_role,
    pageCount: row.page_count,
    writtenBy: row.written_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    archivedAt: row.archived_at ? row.archived_at.toISOString() : null,
    lastEditedBy: row.last_editor,
    // Addresses, and what somebody is on this server, are only for Owners.
    members: row.members.map(({ email, standing, closed, ...m }): MemberSummary => ({
      ...m,
      addedAt: new Date(m.addedAt).toISOString(),
      ...(closed && { closed }),
      ...(row.my_role === 'owner' && { email, standing }),
    })),
    ...(row.my_role === 'owner' && { readers: (row.links ?? []).filter(({ id, fingerprint }) => fingerprint === fingerprintOf(config, id)).map(({ reader }) => reader) }),
  };
}

async function loadProject(ctx: AppContext, projectId: string, userId: string, db: Queryable = ctx.db): Promise<ProjectDetail> {
  const { rows } = await db.query<ProjectRow>(`${PROJECT_SELECT} where p.id = $2`, [userId, projectId]);
  const row = rows[0];
  if (!row) throw notFound('Project not found.');
  const owner = row.my_role === 'owner';
  return {
    ...toSummary(row, ctx.config),
    edition: row.edition,
    invites: owner ? await loadInvites(db, projectId) : [],
    links: owner ? await loadLinks(db, ctx.config, projectId) : [],
    canMakeLinks: canMakeLinks(ctx.config),
    sendsEmail: ctx.post.on,
  };
}

/**
 * A new project belongs to whoever makes it, and that is somebody on the team. It has a script from the beginning. A guest can only save one
 * that nobody else has any more: then it belongs to an administrator, and the guest is a Writer in it.
 */
function createProject(ctx: AppContext, user: UserRow, project: { title: string } & Required<PageSetup>, script: Reading = { lines: [], titlePage: null }, saving = false): Promise<ProjectDetail> {
  return withTransaction(ctx.db, async (tx) => {
    await holdPeople(tx, 'steady');
    const allowed = await isOnTeam(tx, user.id);
    if (!allowed) {
      if (!saving) throw teamOnly(NO_NEW_ONES);
      await tx.query(`select pg_advisory_xact_lock(hashtext('writers-room: saves of ' || $1))`, [user.id]);
      const { rowCount } = await tx.query(`select from projects where created_by = $1 and created_at > now() - interval '1 day'`, [user.id]);
      if (rowCount! >= SAVES_A_DAY) throw new HttpError(429, 'too_many_saves', `You have saved ${SAVES_A_DAY} scripts since yesterday, and that is the most in one day. Keep this page open, and ask an administrator of Writers Room.`);
    }
    const { rows: admins } = allowed ? { rows: [user] } : await tx.query<UserRow>(`select ${userColumns()} from users where ${OPEN_ADMIN} order by created_at limit 1`);
    const owner = admins[0];
    if (!owner) throw new HttpError(503, 'no_admin', 'There is no administrator to look after this project. Keep this page open, and ask whoever runs the server.');
    const { rows } = await tx.query<{ id: string }>('insert into projects (title, format_profile, heading_space, created_by, updated_by) values ($1, $2, $3, $4, $4) returning id', [project.title, project.formatProfile, project.headingSpace, user.id]);
    const { id } = rows[0]!;
    await tx.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')`, [id, owner.id]);
    if (!allowed) {
      await tx.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'writer')`, [id, user.id]);
      await notify(tx, [owner.id], 'kept', { projectId: id, projectTitle: project.title, actor: { id: user.id, name: user.name } });
    }
    await tx.query('insert into project_docs (project_id, state, page_count, counted_as, written_by) values ($1, $2, $3, $4, $5)', [
      id,
      Buffer.from(stateOf(newScript(script.lines, script.titlePage))),
      pageCountOf(script.lines, project),
      countedAs(project),
      writtenBy(script.titlePage),
    ]);
    return loadProject(ctx, id, user.id, tx);
  });
}

/** The role somebody has now, and until the transaction is over. */
async function memberRole(tx: Queryable, projectId: string, userId: string): Promise<Role> {
  await holdMembers(tx, projectId);
  const role = await getRole(tx, projectId, userId);
  if (!role) throw notFound('That person is not in this project any more.');
  return role;
}

/** Somebody who can sign in has to look after every project. */
async function assertNotLastOwner(tx: Queryable, projectId: string, userId: string) {
  const { rowCount } = await tx.query(`select from project_members m join users u on u.id = m.user_id where m.project_id = $1 and m.role = 'owner' and m.user_id <> $2 and u.closed_at is null limit 1`, [projectId, userId]);
  if (!rowCount) throw badRequest('A project needs at least one Owner. Make someone else an Owner first.');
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
    return { projects: rows.map((row) => toSummary(row, ctx.config)) };
  });

  // Empty, with a script from a file, or with one that somebody still has in their browser and a backup that was put back does not have.
  app.post('/projects', LARGE, async (request, reply) => {
    const user = requireUser(request);
    const { from, lines, titlePage, ...project } = parseBody(newProjectSchema, request.body);
    // The page has looked at this before it showed what is in the file.
    if (from && lines && (lines.length > SCRIPT_LIMITS.lines || lines.some(({ runs }) => runsText(runs).length > SCRIPT_LIMITS.lineChars))) throw badRequest('This file is longer than a script can be here. Divide it, and bring in the parts one after the other.');
    reply.code(201);
    return { project: await createProject(ctx, user, project, { lines: lines ?? [], titlePage: titlePage ?? null }, !from && lines !== undefined) };
  });

  app.get<IdParams>('/projects/:id', async (request) => {
    const user = requireUser(request);
    return { project: await loadProject(ctx, request.params.id, user.id) };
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
    const { title, headingSpace } = parseBody(z.object({ title: titleSchema.optional(), headingSpace: headingSpaceSchema.optional() }), request.body);
    await ctx.db.query('update projects set title = coalesce($2, title), heading_space = coalesce($3, heading_space), updated_by = $4, updated_at = now() where id = $1', [
      request.params.id,
      title ?? null,
      headingSpace ?? null,
      user.id,
    ]);
    const project = await loadProject(ctx, request.params.id, user.id);
    if (headingSpace) {
      ctx.live.setUp(project.id, project);
      ctx.recounter.start();
    }
    ctx.live.tell(project.id, { type: 'project', ...(headingSpace && { pagesBy: user.name }) });
    return { project };
  });

  for (const [path, archived] of [
    ['archive', true],
    ['unarchive', false],
  ] as const) {
    app.post<IdParams>(`/projects/:id/${path}`, async (request) => {
      const user = requireUser(request);
      const { id } = request.params;
      await requireAction(ctx.db, id, user.id, 'archive');
      const { rows } = await ctx.db.query<{ title: string }>(`update projects set archived_at = case when $2 then now() end where id = $1 and (archived_at is null) = $2 returning title`, [id, archived]);
      if (rows[0]) await notifyProject(ctx.db, id, 'everybody', archived ? 'archived' : 'unarchived', { projectId: id, projectTitle: rows[0].title, actor: { id: user.id, name: user.name } });
      ctx.live.tell(id, { type: 'project' });
      return { project: await loadProject(ctx, id, user.id) };
    });
  }

  // A copy has the script as it reads now, not its history or what was taken out of it. It belongs to whoever makes it.
  app.post<IdParams>('/projects/:id/duplicate', async (request, reply) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'duplicate');
    if (!onTeam(user.standing)) throw teamOnly(NO_NEW_ONES);
    const source = await loadProject(ctx, request.params.id, user.id);
    const script = await ctx.live.read(source.id);
    reply.code(201);
    return { project: await createProject(ctx, user, { title: `${source.title.slice(0, 190).replace(/[\uD800-\uDBFF]$/, '')} (copy)`, formatProfile: source.formatProfile, headingSpace: source.headingSpace }, script) };
  });

  // ---- Members ----

  app.patch<{ Params: { id: string; userId: string } }>('/projects/:id/members/:userId', async (request) => {
    const user = requireUser(request);
    const { id, userId } = request.params;
    await requireAction(ctx.db, id, user.id, 'manage_members');
    const { role } = parseBody(z.object({ role: roleSchema }), request.body);
    const actor = { id: user.id, name: user.name };
    await withTransaction(ctx.db, async (tx) => {
      await holdPeople(tx, role === 'owner' ? 'change' : 'steady');
      const before = await memberRole(tx, id, userId);
      await requireAction(tx, id, user.id, 'manage_members');
      if (before === role) return;
      const { rows } = await tx.query<UserRow & { title: string }>(`select ${userColumns()}, (select title from projects where id = $2) as title from users where id = $1`, [userId, id]);
      const { title, ...member } = rows[0]!;
      if (role === 'owner') {
        if (member.closed_at) throw conflict(`The account of ${member.name} is closed.`, 'account_closed');
        if (!onTeam(member.standing)) {
          const { rowCount } = await tx.query(`select from users where id = $1 and ${OPEN_ADMIN}`, [user.id]);
          if (!rowCount) throw teamOnly(`Only people on the team can be Owners. An administrator can put ${member.name} on it.`);
          await tx.query(`update users set standing = 'team' where id = $1`, [userId]);
          await notify(tx, [userId], 'standing', { actor, standing: 'team' });
        }
      }
      if (before === 'owner') {
        await assertNotLastOwner(tx, id, userId);
        await withdrawInvites(tx, id, userId, true, user.id);
      }
      await tx.query('update project_members set role = $3 where project_id = $1 and user_id = $2', [id, userId, role]);
      if (userId !== user.id) await notify(tx, [userId], 'role', { projectId: id, projectTitle: title, actor, role });
    });
    await ctx.live.recheck({ projectId: id, userId });
    ctx.live.tell(id, { type: 'project' });
    return { project: await loadProject(ctx, id, user.id) };
  });

  // Owners remove anyone; anyone may remove themselves (leave), unless they are the last Owner.
  app.delete<{ Params: { id: string; userId: string } }>('/projects/:id/members/:userId', async (request, reply) => {
    const user = requireUser(request);
    const { id, userId } = request.params;
    const leaving = userId === user.id;
    await requireAction(ctx.db, id, user.id, leaving ? 'read' : 'manage_members');
    await withTransaction(ctx.db, async (tx) => {
      await holdPeople(tx, 'steady');
      const role = await memberRole(tx, id, userId);
      await requireAction(tx, id, user.id, leaving ? 'read' : 'manage_members');
      if (role === 'owner') await assertNotLastOwner(tx, id, userId);
      await withdrawInvites(tx, id, userId, true, user.id);
      await tx.query('delete from project_members where project_id = $1 and user_id = $2', [id, userId]);
      if (leaving) return;
      const { rows } = await tx.query<{ title: string }>('select title from projects where id = $1', [id]);
      await notify(tx, [userId], 'removed', { projectTitle: rows[0]!.title, actor: { id: user.id, name: user.name } });
    });
    await ctx.live.recheck({ projectId: id, userId });
    ctx.live.tell(id, { type: 'project' });
    if (leaving) return reply.code(204).send();
    return { project: await loadProject(ctx, id, user.id) };
  });

  // ---- Invitations, for Owners ----

  type InviteParams = { Params: { id: string; inviteId: string } };

  app.get<IdParams>('/projects/:id/invites', async (request) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'manage_members');
    return { invites: await loadInvites(ctx.db, request.params.id) };
  });

  // Inviting an address again that has not answered changes its role and sends another link. Those from before still work.
  app.post<IdParams>('/projects/:id/invites', async (request, reply) => {
    const user = requireUser(request);
    await requireAction(ctx.db, request.params.id, user.id, 'manage_members');
    const body = parseBody(z.object({ email: emailSchema, role: invitedRoleSchema }), request.body);
    const project = await loadProject(ctx, request.params.id, user.id);
    const { link, mail, again } = await invite(ctx, project, user, body, true);
    ctx.live.tell(project.id, { type: 'project' });
    reply.code(again ? 200 : 201);
    return { invites: await loadInvites(ctx.db, project.id), link, mail, again };
  });

  /** Another link for the same invitation, by email or to pass on by hand. */
  const anotherLink = async (user: UserRow, { id, inviteId }: InviteParams['Params'], byEmail: boolean) => {
    await requireAction(ctx.db, id, user.id, 'manage_members');
    const { link, mail } = await invite(ctx, await loadProject(ctx, id, user.id), user, { inviteId }, byEmail);
    return { invites: await loadInvites(ctx.db, id), link, ...(mail && { mail }) };
  };
  app.post<InviteParams>('/projects/:id/invites/:inviteId/resend', (request) => anotherLink(requireUser(request), request.params, true));
  app.post<InviteParams>('/projects/:id/invites/:inviteId/link', (request) => anotherLink(requireUser(request), request.params, false));

  app.delete<InviteParams>('/projects/:id/invites/:inviteId', async (request) => {
    const user = requireUser(request);
    const { id, inviteId } = request.params;
    await requireAction(ctx.db, id, user.id, 'manage_members');
    await withdraw(ctx, id, inviteId);
    return { invites: await loadInvites(ctx.db, id) };
  });

  // ---- Invitations, for whoever is invited ----

  app.get('/invitations', async (request) => myInvitations(ctx, requireUser(request)));

  app.post<IdParams>('/invitations/:id/accept', async (request) => {
    const user = requireUser(request);
    await requireMine(ctx, user, request.params.id);
    const { projectId } = await accept(ctx, request.params.id, null, async () => ({ user }));
    return { projectId };
  });

  app.post<IdParams>('/invitations/:id/decline', async (request) => {
    const user = requireUser(request);
    await requireMine(ctx, user, request.params.id);
    await decline(ctx, user, request.params.id);
    return { ok: true };
  });
}
