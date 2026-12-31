// Invitations. One can have several links, each good for a week, and whoever has an account with the address that was
// invited also finds it under the bell. A link belongs to whoever made it: when they have to go, it goes with them.
import { onTeam, ROLE_LABELS, type InvitePreview, type InviteSummary, type MailResult, type MyInvitations, type Role, type Standing, type UserSummary } from '@writers-room/shared';
import type { AppContext } from './app';
import { hashToken, randomToken } from './auth/password';
import { withTransaction, type Queryable } from './db';
import { conflict, forbidden, gone, HttpError, notFound } from './errors';
import { endReadLinks } from './links';
import { inviteEmail } from './mail';
import { notifyProject } from './notify';
import { requireAction } from './permissions';
import { holdPeople, userColumns, userJson, type UserRow } from './users';

export const INVITE_DAYS = 7;

/** Nobody has answered it yet. It can be too old all the same. */
const OPEN = (alias: string) => `${alias}.accepted_at is null and ${alias}.revoked_at is null and ${alias}.declined_at is null`;

const NOT_OPEN = 'This invitation is not open any more.';
export const NOT_VALID = 'This invitation link is not valid any more.';
const EXPIRED = 'This invitation is more than a week old. Ask for a new one.';
export const accountClosed = (words = 'This account is closed. An administrator of Writers Room can open it again.') => new HttpError(403, 'account_closed', words);

/** Until the transaction is over nobody has to leave the project or gets another role. */
export const holdMembers = (tx: Queryable, projectId: string) => tx.query('select 1 from projects where id = $1 for update', [projectId]);

/** Only somebody on the team can be an Owner. In invitations from before December 2026 it can still be anybody. */
const roleFor = (role: Role, standing: Standing | null | undefined): Role => (role === 'owner' && !onTeam(standing) ? 'writer' : role);
/** What the account with the invited address is, if there is one; in a query about the invitation `i`. */
const THEIR_STANDING = '(select standing from users where email = i.email)';

// ---- For Owners ----

export async function loadInvites(db: Queryable, projectId: string): Promise<InviteSummary[]> {
  const { rows } = await db.query<{
    id: string;
    email: string;
    role: Role;
    created_at: Date;
    expires_at: Date;
    expired: boolean;
    inviter: UserSummary;
    account: InviteSummary['account'];
    standing: Standing | null;
    links_by: string[];
  }>(
    `select i.id, i.email, i.role, i.created_at, i.expires_at, i.expires_at <= now() as expired, ${userJson('u')} as inviter,
            (select json_build_object('name', a.name, 'emailConfirmed', a.email_confirmed_at is not null) from users a where a.email = i.email) as account,
            ${THEIR_STANDING} as standing,
            coalesce((select json_agg(distinct l.created_by) from invite_links l where l.invite_id = i.id and l.expires_at > now()), '[]'::json) as links_by
       from invites i join users u on u.id = i.invited_by
      where i.project_id = $1 and ${OPEN('i')}
      order by i.created_at`,
    [projectId],
  );
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: roleFor(r.role, r.standing),
    invitedBy: r.inviter,
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at.toISOString(),
    expired: r.expired,
    account: r.account,
    linksBy: r.links_by,
  }));
}

export interface Invited {
  link: string;
  /** Null when no email was asked for. */
  mail: MailResult | null;
  /** The address had an open invitation to this project already. */
  again: boolean;
}

/**
 * Make an invitation, or a new link for one. The link in the answer is for passing on by hand. An email has another one, which
 * nobody else ever sees: whoever joins with it has shown that the address is theirs.
 */
export async function invite(
  ctx: AppContext,
  project: { id: string; title: string },
  sender: { id: string; name: string },
  what: { email: string; role: Role } | { inviteId: string },
  byEmail: boolean,
): Promise<Invited> {
  const linkTo = (token: string) => `${ctx.config.APP_ORIGIN}/invite/${token}`;
  const byHand = randomToken();
  const emailed = byEmail && ctx.post.on ? randomToken() : null;
  const { email, role, again } = await withTransaction(ctx.db, async (tx) => {
    await holdPeople(tx, 'steady');
    // Somebody who is being removed at this very moment must not leave one behind.
    await holdMembers(tx, project.id);
    await requireAction(tx, project.id, sender.id, 'manage_members');
    const { invite, again } = await ('email' in what ? forAddress(tx, project.id, sender.id, what) : existing(tx, project.id, what.inviteId));
    const { rows } = await tx.query<{ expires_at: Date }>(`update invites set invited_by = $2, expires_at = now() + make_interval(days => $3) where id = $1 returning expires_at`, [invite.id, sender.id, INVITE_DAYS]);
    for (const token of [byHand, emailed]) {
      if (!token) continue;
      await tx.query('insert into invite_links (token_hash, invite_id, by_email, created_by, expires_at) values ($1, $2, $3, $4, $5)', [hashToken(token), invite.id, token === emailed, sender.id, rows[0]!.expires_at]);
    }
    return { ...invite, again };
  });
  if (!byEmail) return { link: linkTo(byHand), mail: null, again };
  const message = inviteEmail({ to: email, inviterName: sender.name, projectTitle: project.title, roleLabel: ROLE_LABELS[role], link: linkTo(emailed ?? byHand), expiresInDays: INVITE_DAYS });
  return { link: linkTo(byHand), mail: await ctx.post.send('invite', message, sender.id), again };
}

type Found = Promise<{ invite: { id: string; email: string; role: Role }; again: boolean }>;

/** There is one open invitation for an address in a project. Inviting it again can change the role. */
async function forAddress(tx: Queryable, projectId: string, senderId: string, { email, role }: { email: string; role: Role }): Found {
  const { rows: account } = await tx.query<{ name: string; closed: boolean; member: boolean }>(
    `select name, closed_at is not null as closed, exists (select from project_members where project_id = $2 and user_id = users.id) as member from users where email = $1`,
    [email, projectId],
  );
  if (account[0]?.member) throw conflict(`${account[0].name} (${email}) is in this project already.`, 'already_member');
  if (account[0]?.closed) throw conflict(`The account of ${account[0].name} (${email}) is closed. An administrator can open it again.`, 'account_closed');
  const { rows: open } = await tx.query<{ id: string }>(`update invites i set role = $3 where project_id = $1 and email = $2 and ${OPEN('i')} returning id`, [projectId, email, role]);
  if (open[0]) return { invite: { id: open[0].id, email, role }, again: true };
  const { rows } = await tx.query<{ id: string }>('insert into invites (project_id, email, role, invited_by, expires_at) values ($1, $2, $3, $4, now()) returning id', [projectId, email, role, senderId]);
  return { invite: { id: rows[0]!.id, email, role }, again: false };
}

async function existing(tx: Queryable, projectId: string, inviteId: string): Found {
  const { rows } = await tx.query<{ id: string; email: string; role: Role; standing: Standing | null }>(
    `select id, email, role, ${THEIR_STANDING} as standing from invites i where id = $1 and project_id = $2 and ${OPEN('i')} for update`,
    [inviteId, projectId],
  );
  if (!rows[0]) throw notFound(NOT_OPEN);
  const { id, email, role, standing } = rows[0];
  return { invite: { id, email, role: roleFor(role, standing) }, again: true };
}

/**
 * One answer, or one withdrawal, is for the address: a double click long ago made two invitations for one. Null when the one that is
 * named is not open any more. Call this after `holdMembers`.
 */
async function endInvite(tx: Queryable, projectId: string, inviteId: string, how: 'declined_at' | 'revoked_at'): Promise<Role | null> {
  const { rows } = await tx.query<{ role: Role }>(
    `update invites i set ${how} = now() from invites named
      where named.id = $1 and named.project_id = $2 and ${OPEN('named')} and i.project_id = named.project_id and i.email = named.email and ${OPEN('i')}
      returning named.role`,
    [inviteId, projectId],
  );
  return rows[0]?.role ?? null;
}

export async function withdraw(ctx: AppContext, projectId: string, inviteId: string): Promise<void> {
  await withTransaction(ctx.db, async (tx) => {
    await holdMembers(tx, projectId);
    if (await endInvite(tx, projectId, inviteId, 'revoked_at')) return;
    // Whoever withdraws it believes that this person does not get in, with this invitation or with another one.
    const { rows } = await tx.query<{ name: string }>(
      `select u.name from invites i join users u on u.id = i.accepted_by or u.email = i.email join project_members m on m.project_id = i.project_id and m.user_id = u.id
        where i.id = $1 and i.project_id = $2 limit 1`,
      [inviteId, projectId],
    );
    if (rows[0]) throw conflict(`${rows[0].name} is in this project already. To take that back, remove them from the project.`, 'already_joined');
  });
  ctx.live.tell(projectId, { type: 'project' });
}

/**
 * Whoever has to go, or cannot be an Owner any more, must not come back in through an invitation, or let others in: the ones for
 * their own address end when `forThem`, and so do all links that they made, those for reading as well. What was invited by
 * somebody else as well stays. `by`: whoever does this and knows it. Call this after `holdMembers`.
 */
export async function withdrawInvites(tx: Queryable, projectId: string, userId: string, forThem: boolean, by: string | null = null): Promise<void> {
  await endReadLinks(tx, projectId, userId, by);
  const { rows } = await tx.query<{ invite_id: string }>(
    `delete from invite_links l using invites i where i.id = l.invite_id and i.project_id = $1 and l.created_by = $2 and ${OPEN('i')} returning l.invite_id`,
    [projectId, userId],
  );
  await tx.query(
    `update invites i set revoked_at = now()
      where project_id = $1 and ${OPEN('i')}
        and (($3 and email = (select email from users where id = $2)) or not exists (select from invite_links l where l.invite_id = i.id))`,
    [projectId, userId, forThem],
  );
  // What is left counts from the last link that is left.
  await tx.query(
    `update invites i set invited_by = l.created_by, expires_at = l.expires_at
       from (select distinct on (invite_id) invite_id, created_by, expires_at from invite_links where invite_id = any($1::uuid[]) order by invite_id, expires_at desc) l
      where l.invite_id = i.id and ${OPEN('i')}`,
    [rows.map((row) => row.invite_id)],
  );
}

// ---- For whoever is invited ----

interface FoundInvite {
  id: string;
  email: string;
  role: Role;
  project_id: string;
  project_title: string;
  inviter_name: string;
  state: InvitePreview['state'];
  by_email: boolean;
}

/** One that was used says so for as long as whoever joined can get in. After that it is over, and nobody learns the title from it any more. */
export async function findByLink(db: Queryable, token: string): Promise<FoundInvite> {
  const { rows } = await db.query<FoundInvite>(
    `select i.id, i.email, i.role, i.project_id, p.title as project_title, u.name as inviter_name, l.by_email,
            case when exists (select from project_members m join users j on j.id = m.user_id and j.closed_at is null where m.project_id = i.project_id and j.id = i.accepted_by) then 'used'
                 when not (${OPEN('i')}) then 'ended' when l.expires_at <= now() then 'expired' else 'open' end as state
       from invite_links l join invites i on i.id = l.invite_id
       join projects p on p.id = i.project_id join users u on u.id = l.created_by
      where l.token_hash = $1`,
    [hashToken(token)],
  );
  if (!rows[0]) throw notFound(NOT_VALID);
  return rows[0];
}

/** `n…@gmail.com`: enough to recognise one's own address, too little to learn that of somebody else. */
const hidden = (email: string) => email.replace(/^(.).*@/u, '$1…@');

export async function preview(db: Queryable, token: string, viewer: UserRow | null): Promise<InvitePreview> {
  const found = await findByLink(db, token);
  const { rows } = await db.query<{ account: Standing | null; joined_as: string | null; member: boolean }>(
    `select (select standing from users where email = i.email) as account,
            (select email from users where id = i.accepted_by) as joined_as,
            exists (select from project_members where project_id = i.project_id and user_id = $2) as member
       from invites i where i.id = $1`,
    [found.id, viewer?.id ?? null],
  );
  const { account, joined_as, member } = rows[0]!;
  return {
    state: found.state,
    email: found.email,
    role: roleFor(found.role, account),
    project: found.state === 'ended' && !member ? null : { id: found.project_id, title: found.project_title },
    invitedBy: { name: found.inviter_name },
    accountExists: account !== null,
    joinedAs: joined_as && joined_as !== found.email ? hidden(joined_as) : null,
    member,
  };
}

/**
 * Let somebody into the project. `who` finds or makes the account, in the same transaction: when that fails, or the
 * invitation has ended in the meantime, nothing has happened.
 */
export async function accept<T extends { user: UserRow }>(ctx: AppContext, id: string, link: { by_email: boolean } | null, who: (tx: Queryable) => Promise<T>): Promise<T & { projectId: string; role: Role }> {
  const joined = await withTransaction(ctx.db, async (tx) => {
    await holdPeople(tx, 'steady');
    const { rows: where } = await tx.query<{ project_id: string }>('select project_id from invites where id = $1', [id]);
    if (!where[0]) throw notFound(NOT_VALID);
    const projectId = where[0].project_id;
    await holdMembers(tx, projectId);
    const { rows } = await tx.query<{ email: string; role: Role; accepted: boolean; open: boolean; expired: boolean; title: string }>(
      `select i.email, i.role, i.accepted_at is not null as accepted, ${OPEN('i')} as open, i.expires_at <= now() as expired, p.title
         from invites i join projects p on p.id = i.project_id where i.id = $1 for update of i`,
      [id],
    );
    const { email, title, ...invite } = rows[0]!;
    if (invite.accepted) throw conflict('Somebody has joined with this invitation already.', 'used');
    if (!invite.open) throw notFound('This invitation has been withdrawn.');
    if (invite.expired) throw gone(EXPIRED);
    const found = await who(tx);
    // As they are now: an administrator can have closed the account, or made them a guest, since it was looked up.
    const { rows: now } = await tx.query<UserRow>(`select ${userColumns()} from users where id = $1 and closed_at is null`, [found.user.id]);
    const user = now[0];
    if (!user) throw accountClosed();
    const role = roleFor(invite.role, user.standing);
    const { rowCount } = await tx.query('insert into project_members (project_id, user_id, role) values ($1, $2, $3) on conflict do nothing', [projectId, user.id, role]);
    if (!rowCount) throw conflict(`You are in this project already. This invitation is for ${email}, and it is still open.`, 'already_member');
    await tx.query('update invites set accepted_at = now(), accepted_by = $2 where id = $1', [id, user.id]);
    // Another one for the same address, from a double click long ago.
    await tx.query(`update invites i set revoked_at = now() where project_id = $1 and email = $2 and ${OPEN('i')}`, [projectId, user.email]);
    if (link?.by_email && user.email === email && !user.email_confirmed_at) {
      user.email_confirmed_at = new Date();
      await tx.query('update users set email_confirmed_at = now() where id = $1', [user.id]);
    }
    await notifyProject(tx, projectId, 'owners', 'joined', {
      projectId,
      projectTitle: title,
      actor: { id: user.id, name: user.name },
      role,
      ...(user.email !== email && { otherAddress: true, email }),
      // As long as no emails go out, every link is passed on by hand, and whoever does that knows it.
      ...(user.email === email && ctx.post.on && !user.email_confirmed_at && { unconfirmed: true }),
    });
    return { ...found, user, projectId, role };
  });
  ctx.live.tell(joined.projectId, { type: 'project' });
  return joined;
}

/**
 * Once emails go out, somebody has to show that an address is theirs before they see what is sent to it: an account can have been made
 * with a link that reached the wrong person.
 */
const maySee = (ctx: AppContext, user: UserRow) => !ctx.post.on || user.email_confirmed_at !== null;

export async function myInvitations(ctx: AppContext, user: UserRow): Promise<MyInvitations> {
  const { rows } = await ctx.db.query<{ id: string; role: Role; title: string; inviter: string; expires_at: Date }>(
    `select i.id, i.role, p.title, u.name as inviter, i.expires_at
       from invites i join projects p on p.id = i.project_id join users u on u.id = i.invited_by
      where i.email = $1 and ${OPEN('i')} and i.expires_at > now()
        and not exists (select from project_members m where m.project_id = i.project_id and m.user_id = $2)
      order by i.created_at desc`,
    [user.email, user.id],
  );
  if (!maySee(ctx, user)) return { invitations: [], hidden: rows.length };
  return { invitations: rows.map((r) => ({ id: r.id, role: roleFor(r.role, user.standing), project: { title: r.title }, invitedBy: { name: r.inviter }, expiresAt: r.expires_at.toISOString() })), hidden: 0 };
}

/** That an invitation is for whoever is signed in. */
export async function requireMine(ctx: AppContext, user: UserRow, id: string): Promise<void> {
  const { rowCount } = await ctx.db.query('select from invites where id = $1 and email = $2', [id, user.email]);
  if (!rowCount) throw notFound(NOT_OPEN);
  if (!maySee(ctx, user)) throw forbidden('Confirm your email address first.');
}

export async function decline(ctx: AppContext, user: UserRow, id: string): Promise<void> {
  const projectId = await withTransaction(ctx.db, async (tx) => {
    const { rows } = await tx.query<{ project_id: string; title: string }>('select i.project_id, p.title from invites i join projects p on p.id = i.project_id where i.id = $1 and i.email = $2', [id, user.email]);
    if (!rows[0]) throw notFound(NOT_OPEN);
    const { project_id: projectId, title } = rows[0];
    await holdMembers(tx, projectId);
    const role = await endInvite(tx, projectId, id, 'declined_at');
    if (!role) throw notFound(NOT_OPEN);
    await notifyProject(tx, projectId, 'owners', 'declined', { projectId, projectTitle: title, actor: { id: user.id, name: user.name }, role });
    return projectId;
  });
  ctx.live.tell(projectId, { type: 'project' });
}
