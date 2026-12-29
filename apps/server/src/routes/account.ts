import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AccountDetails, MailResult } from '@writers-room/shared';
import type { AppContext } from '../app';
import { hashPassword, hashToken, randomToken } from '../auth/password';
import { deleteSessions, toCurrentUser } from '../auth/session';
import { withTransaction } from '../db';
import { badRequest, conflict, gone, HttpError, notFound, parseBody } from '../errors';
import { addressChangedEmail, confirmEmail, newAddressEmail } from '../mail';
import { assertFree, endLinks, unlessTaken } from '../people';
import { requireUser } from '../plugins/auth';
import { emailSchema, nameSchema, newPassword, typedPassword, userColumns, type UserRow } from '../users';

const CONFIRM_DAYS = 7;

export async function accountRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Somebody else may be sitting at a computer where they are signed in. */
  const requirePassword = async (request: Parameters<typeof requireUser>[0], password: string): Promise<string> => {
    const user = requireUser(request);
    const { rows } = await ctx.db.query<{ password_hash: string }>('select password_hash from users where id = $1', [user.id]);
    const { password_hash } = rows[0]!;
    if (!(await ctx.door.check(request, user.email, password, { id: user.id, password_hash }))) throw new HttpError(403, 'wrong_password', 'This is not your present password.');
    return password_hash;
  };

  const sendConfirmation = async (user: UserRow, email: string): Promise<MailResult> => {
    const token = randomToken();
    await ctx.db.query('insert into email_links (token_hash, user_id, email, expires_at) values ($1, $2, $3, now() + make_interval(days => $4))', [hashToken(token), user.id, email, CONFIRM_DAYS]);
    const parts = { to: email, link: `${ctx.config.APP_ORIGIN}/confirm-email/${token}`, expiresInDays: CONFIRM_DAYS };
    const mail = await ctx.post.send('confirm', email === user.email ? confirmEmail({ ...parts, name: user.name }) : newAddressEmail(parts), user.id);
    // The account page says where a link went, so one that went nowhere must not stay. While developing it is in the terminal (`off`).
    if (mail !== 'sent' && mail !== 'off') await ctx.db.query('delete from email_links where token_hash = $1', [hashToken(token)]);
    return mail;
  };

  app.get('/account', async (request): Promise<{ account: AccountDetails }> => {
    const user = requireUser(request);
    const { rows } = await ctx.db.query<{ others: number; new_email: string | null }>(
      `select (select count(*)::int from sessions where user_id = $1 and id <> $2 and expires_at > now()) as others,
              (select email from email_links where user_id = $1 and email <> $3 and expires_at > now() order by created_at desc limit 1) as new_email`,
      [user.id, request.sessionId, user.email],
    );
    return { account: { otherSessions: rows[0]!.others, newEmail: rows[0]!.new_email, sendsEmail: ctx.post.on } };
  });

  app.patch('/account', async (request) => {
    const user = requireUser(request);
    const { name } = parseBody(z.object({ name: nameSchema }), request.body);
    await ctx.db.query('update users set name = $2 where id = $1', [user.id, name]);
    ctx.live.rename(user.id, name);
    const { rows } = await ctx.db.query<{ project_id: string }>('select project_id from project_members where user_id = $1', [user.id]);
    for (const { project_id: id } of rows) ctx.live.tell(id, { type: 'project' });
    return { user: toCurrentUser(ctx, { ...user, name }) };
  });

  app.post('/account/password', async (request) => {
    const user = requireUser(request);
    const { current, password } = parseBody(z.object({ current: typedPassword, password: z.unknown().optional() }), request.body);
    const chosen = newPassword(password, user);
    const before = await requirePassword(request, current);
    const hash = await hashPassword(chosen);
    await withTransaction(ctx.db, async (tx) => {
      const { rowCount } = await tx.query('update users set password_hash = $2 where id = $1 and password_hash = $3', [user.id, hash, before]);
      if (!rowCount) throw conflict('Your password has just been changed somewhere else. Load the page again.');
      await deleteSessions(tx, user.id, request.sessionId);
      await endLinks(tx, user.id);
    });
    await ctx.live.recheck({ userId: user.id });
    return { user: toCurrentUser(ctx, user) };
  });

  app.post('/account/sign-out-others', async (request) => {
    const user = requireUser(request);
    await deleteSessions(ctx.db, user.id, request.sessionId);
    await ctx.live.recheck({ userId: user.id });
    return { ok: true };
  });

  // ---- The address ----

  // The new one counts once the link that is sent to it has been opened.
  app.post('/account/email', async (request) => {
    const user = requireUser(request);
    const { email, password } = parseBody(z.object({ email: emailSchema, password: typedPassword }), request.body);
    if (!ctx.post.on) throw conflict('This server sends no emails yet, so a new address cannot be confirmed. An administrator can correct yours on the People page as long as it is not confirmed.', 'no_email');
    await requirePassword(request, password);
    if (email === user.email) throw badRequest('This is your address already.');
    await assertFree(ctx.db, email);
    return { mail: await sendConfirmation(user, email) };
  });

  app.post('/account/confirm-email', async (request) => {
    const user = requireUser(request);
    return { mail: await sendConfirmation(user, user.email) };
  });

  app.post('/auth/confirm-email', async (request) => {
    const user = requireUser(request);
    const { token } = parseBody(z.object({ token: z.string().min(1).max(200) }), request.body);
    const { rows } = await ctx.db.query<{ user_id: string; email: string; expired: boolean }>('select user_id, email, expires_at <= now() as expired from email_links where token_hash = $1', [hashToken(token)]);
    const link = rows[0];
    if (!link) throw notFound('This link is not valid any more. Perhaps the address is confirmed already: your account page says so.');
    if (link.user_id !== user.id) throw new HttpError(409, 'other_person', `This link is for the account of ${link.email}. You are signed in as ${user.email}.`, { email: link.email });
    if (link.expired) throw gone('This link is too old. Ask for a new one on your account page.');
    const changed = await withTransaction(ctx.db, async (tx) => {
      const { rows: before } = await tx.query<UserRow>(`select ${userColumns()} from users where id = $1 for update`, [user.id]);
      // Used in another window, or an administrator has corrected the address.
      if (!(await tx.query('select from email_links where token_hash = $1', [hashToken(token)])).rowCount) throw notFound('This link is not valid any more.');
      await unlessTaken(link.email, tx.query('update users set email = $2, email_confirmed_at = now() where id = $1', [user.id, link.email]));
      await endLinks(tx, user.id);
      return before[0]!;
    });
    if (changed.email !== link.email && changed.email_confirmed_at) {
      ctx.post.later(async () => void (await ctx.post.send('note', addressChangedEmail({ to: changed.email, name: changed.name, newEmail: link.email }), user.id)));
    }
    return { user: toCurrentUser(ctx, { ...changed, email: link.email, email_confirmed_at: new Date() }) };
  });
}
