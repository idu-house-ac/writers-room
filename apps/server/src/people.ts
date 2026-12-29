// The accounts on this server, for administrators: who is on the team, whose account is closed, whose address is known to be theirs.
import { onTeam, type PeopleList, type Person, type Standing } from '@writers-room/shared';
import type { AppContext } from './app';
import { hashToken, randomToken } from './auth/password';
import { deleteSessions } from './auth/session';
import { withTransaction, type Queryable } from './db';
import { badRequest, conflict, HttpError, notFound } from './errors';
import { holdMembers, withdrawInvites } from './invites';
import { notify, notifyProject } from './notify';
import { holdPeople, OPEN_ADMIN, userColumns, type UserRow } from './users';

/** A link that an administrator passes on may take a while to get there. */
const LINK_HOURS = 24;

export const requireAdmin = (user: UserRow): void => {
  if (user.standing !== 'admin') throw new HttpError(403, 'admins_only', 'Only an administrator can do that.');
};

/** Nobody whose account is open is an Owner of it. */
const WITHOUT_OWNER = (project: string) =>
  `not exists (select from project_members om join users ou on ou.id = om.user_id where om.project_id = ${project} and om.role = 'owner' and ou.closed_at is null)`;

export async function listPeople(ctx: AppContext): Promise<PeopleList> {
  const { rows } = await ctx.db.query<UserRow & { last_seen_at: Date | null; projects: number; only_owner_of: number }>(
    `select ${userColumns('u')}, u.last_seen_at,
            (select count(*)::int from project_members m where m.user_id = u.id) as projects,
            (select count(*)::int from project_members m where m.user_id = u.id and m.role = 'owner' and u.closed_at is null
                and not exists (select from project_members o join users ou on ou.id = o.user_id
                                 where o.project_id = m.project_id and o.role = 'owner' and o.user_id <> u.id and ou.closed_at is null)) as only_owner_of
       from users u order by u.closed_at is not null, lower(u.name), u.created_at`,
  );
  const { rows: left } = await ctx.db.query<{ id: string; title: string; members: number }>(
    `select p.id, p.title, (select count(*)::int from project_members m where m.project_id = p.id) as members from projects p where ${WITHOUT_OWNER('p.id')} order by lower(p.title)`,
  );
  const { rowCount: toCheck } = await ctx.db.query(`select from to_check where what = 'people'`);
  return {
    people: rows.map(
      (r): Person => ({
        id: r.id,
        name: r.name,
        avatarUrl: r.avatar_url,
        colour: r.colour,
        email: r.email,
        emailConfirmed: r.email_confirmed_at !== null,
        standing: r.standing,
        closedAt: r.closed_at?.toISOString() ?? null,
        createdAt: r.created_at.toISOString(),
        lastSeenAt: r.last_seen_at?.toISOString() ?? null,
        projects: r.projects,
        onlyOwnerOf: r.only_owner_of,
      }),
    ),
    withoutOwner: left,
    sendsEmail: ctx.post.on,
    toCheck: Boolean(toCheck),
  };
}

/** Links that were sent to an address or for an account end with what they were for. */
export async function endLinks(tx: Queryable, userId: string): Promise<void> {
  await tx.query('delete from password_resets where user_id = $1', [userId]);
  await tx.query('delete from email_links where user_id = $1', [userId]);
}

/** One administrator at a time changes something, and only while they are one. */
async function asAdmin<T>(ctx: AppContext, admin: UserRow, userId: string, work: (tx: Queryable, person: UserRow) => Promise<T>): Promise<T> {
  return withTransaction(ctx.db, async (tx) => {
    await holdPeople(tx, 'change');
    const { rowCount } = await tx.query(`select from users where id = $1 and ${OPEN_ADMIN}`, [admin.id]);
    if (!rowCount) throw new HttpError(403, 'admins_only', 'Only an administrator can do that.');
    const { rows } = await tx.query<UserRow>(`select ${userColumns()} from users where id = $1`, [userId]);
    if (!rows[0]) throw notFound('There is no such account any more. Load the page again.');
    return work(tx, rows[0]);
  });
}

/** Everything of this person that depends on them being an Owner or having an open account, in all of their projects. */
async function takeBackInvites(tx: Queryable, person: UserRow, forThem: boolean): Promise<string[]> {
  const { rows } = await tx.query<{ project_id: string }>(
    `select project_id from project_members where user_id = $1
      union select i.project_id from invites i where i.email = $2 or exists (select from invite_links l where l.invite_id = i.id and l.created_by = $1)
      order by project_id`,
    [person.id, person.email],
  );
  for (const { project_id: projectId } of rows) {
    await holdMembers(tx, projectId);
    await withdrawInvites(tx, projectId, person.id, forThem);
  }
  return rows.map((row) => row.project_id);
}

const actor = ({ id, name }: UserRow) => ({ id, name });

/** After `holdPeople(tx, 'change')`. Says in which projects something has changed with it. */
export async function changeStanding(tx: Queryable, person: UserRow, standing: Standing): Promise<string[]> {
  if (person.standing === 'admin' && standing !== 'admin' && !person.closed_at) await assertNotLastAdmin(tx, person.id);
  // Guests are not Owners, and their links let nobody in.
  const projects = onTeam(standing) ? [] : await takeBackInvites(tx, person, false);
  if (!onTeam(standing)) await tx.query(`update project_members set role = 'writer' where user_id = $1 and role = 'owner'`, [person.id]);
  await tx.query('update users set standing = $2 where id = $1', [person.id, standing]);
  return projects;
}

/** With the name: the page can stand somewhere else by the time this is read. */
const accountIsClosed = ({ name }: UserRow) => conflict(`The account of ${name} is closed. Open it first.`, 'account_closed');

export async function setStanding(ctx: AppContext, admin: UserRow, userId: string, standing: Standing): Promise<void> {
  const projects = await asAdmin(ctx, admin, userId, async (tx, person) => {
    if (person.standing === standing) return [];
    if (person.closed_at) throw accountIsClosed(person);
    if (userId !== admin.id) await notify(tx, [userId], 'standing', { actor: actor(admin), standing });
    return changeStanding(tx, person, standing);
  });
  if (projects.length) await ctx.live.recheck({ userId });
  for (const id of projects) ctx.live.tell(id, { type: 'project' });
}

async function assertNotLastAdmin(tx: Queryable, userId: string): Promise<void> {
  const { rowCount } = await tx.query(`select from users where ${OPEN_ADMIN} and id <> $1`, [userId]);
  if (!rowCount) throw badRequest('There has to be an administrator. Make somebody else one first.');
}

/** An administrator corrects an address that was mistyped. */
export async function setAddress(ctx: AppContext, admin: UserRow, userId: string, email: string): Promise<void> {
  await asAdmin(ctx, admin, userId, async (tx, person) => {
    if (person.email === email) return;
    // Asked in the same breath: they may be opening the link to confirm the old one right now.
    const { rowCount } = await unlessTaken(email, tx.query('update users set email = $2 where id = $1 and email_confirmed_at is null', [userId, email]));
    if (!rowCount) throw conflict('This address is confirmed. Only they can change it, on their account page.', 'confirmed');
    await endLinks(tx, userId);
    if (userId !== admin.id) await notify(tx, [userId], 'address', { actor: actor(admin), email });
  });
}

/** An administrator knows that an address is theirs: the one that the page showed, and no other. */
export async function confirmAddress(ctx: AppContext, admin: UserRow, userId: string, shown: string): Promise<void> {
  await asAdmin(ctx, admin, userId, async (tx) => {
    const { rows } = await tx.query<{ email: string }>('update users set email_confirmed_at = case when email = $2 then coalesce(email_confirmed_at, now()) else email_confirmed_at end where id = $1 returning email', [userId, shown]);
    if (rows[0]!.email !== shown) throw conflict(`The address has been changed to ${rows[0]!.email} in the meantime. Look at it again.`, 'address_changed');
  });
}

const taken = (email: string) => conflict(`There is an account with the address ${email} already.`, 'taken');

/** An address belongs to one account. */
export async function assertFree(db: Queryable, email: string): Promise<void> {
  const { rowCount } = await db.query('select from users where email = $1', [email]);
  if (rowCount) throw taken(email);
}

/** Every change of an address goes through here: only the database knows for sure when two people get the same one at the same moment. */
export const unlessTaken = <T>(email: string, change: Promise<T>): Promise<T> =>
  change.catch((error: { code?: string; constraint?: string }) => {
    throw error.code === '23505' && error.constraint === 'users_email_key' ? taken(email) : error;
  });

export async function closeAccount(ctx: AppContext, admin: UserRow, userId: string): Promise<void> {
  if (userId === admin.id) throw badRequest('You cannot close your own account. Another administrator can.');
  const projects = await asAdmin(ctx, admin, userId, async (tx, person) => {
    if (person.closed_at) return [];
    const theirs = await takeBackInvites(tx, person, true);
    await tx.query('update users set closed_at = now() where id = $1', [userId]);
    await deleteSessions(tx, userId);
    await endLinks(tx, userId);
    return theirs;
  });
  await ctx.live.recheck({ userId });
  for (const id of projects) ctx.live.tell(id, { type: 'project' });
}

export async function openAccount(db: Queryable, userId: string): Promise<void> {
  await db.query('update users set closed_at = null where id = $1', [userId]);
  // One that was made while it was being closed.
  await deleteSessions(db, userId);
}

export async function reopenAccount(ctx: AppContext, admin: UserRow, userId: string): Promise<void> {
  const projects = await asAdmin(ctx, admin, userId, async (tx) => {
    await openAccount(tx, userId);
    return (await tx.query<{ project_id: string }>('select project_id from project_members where user_id = $1', [userId])).rows;
  });
  for (const { project_id: id } of projects) ctx.live.tell(id, { type: 'project' });
}

/** It works for as long as the administrator who made it is one. */
export const passwordLinkWorks = `(password_resets.made_by is null or exists (select from users a where a.id = password_resets.made_by and a.standing = 'admin' and a.closed_at is null))`;

export async function makePasswordLink(ctx: AppContext, admin: UserRow, userId: string): Promise<string> {
  const token = randomToken();
  await asAdmin(ctx, admin, userId, async (tx, person) => {
    if (person.closed_at) throw accountIsClosed(person);
    await tx.query('insert into password_resets (token_hash, user_id, made_by, expires_at) values ($1, $2, $3, now() + make_interval(hours => $4))', [hashToken(token), userId, admin.id, LINK_HOURS]);
    if (userId !== admin.id) await notify(tx, [userId], 'password_link', { actor: actor(admin) });
  });
  return `${ctx.config.APP_ORIGIN}/reset-password/${token}`;
}

/** Somebody has to look after a project whose Owners are all gone. Everybody in it hears who. */
export async function ownProject(ctx: AppContext, admin: UserRow, projectId: string): Promise<void> {
  await asAdmin(ctx, admin, admin.id, async (tx) => {
    await holdMembers(tx, projectId);
    const { rows } = await tx.query<{ title: string; free: boolean }>(`select title, ${WITHOUT_OWNER('p.id')} as free from projects p where id = $1`, [projectId]);
    if (!rows[0]) throw notFound('There is no such project.');
    if (!rows[0].free) throw conflict(`“${rows[0].title}” has an Owner. Ask them to invite you.`, 'has_owner');
    await tx.query(`insert into project_members (project_id, user_id, role) values ($1, $2, 'owner') on conflict (project_id, user_id) do update set role = 'owner'`, [projectId, admin.id]);
    await notifyProject(tx, projectId, 'everybody', 'owner', { projectId, projectTitle: rows[0].title, actor: actor(admin) });
  });
  await ctx.live.recheck({ projectId, userId: admin.id });
  ctx.live.tell(projectId, { type: 'project' });
}
