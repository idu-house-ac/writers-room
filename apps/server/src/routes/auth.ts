import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app';
import { hashPassword, hashToken, randomToken } from '../auth/password';
import { clearSessionCookie, createSession, deleteSession, deleteSessions, rememberPerson, setSessionCookie, toCurrentUser } from '../auth/session';
import { withTransaction } from '../db';
import { badRequest, gone, HttpError, notFound, parseBody, unauthorized } from '../errors';
import { accept, accountClosed, findByLink, preview } from '../invites';
import { notConfirmedEmail, passwordResetEmail } from '../mail';
import { notifyAdmins } from '../notify';
import { endLinks, passwordLinkWorks } from '../people';
import { requireUser } from '../plugins/auth';
import { createUser, emailSchema, findUserByEmail, nameSchema, newPassword, typedPassword, userColumns, type UserRow } from '../users';

const RESET_MINUTES = 60;

type WithHash = UserRow & { password_hash: string };

const WRONG = 'Incorrect email or password.';
const wrong = (message = WRONG) => unauthorized(message, 'invalid_credentials');
const NO_RESET = 'This link for a new password is not valid any more. Perhaps it has been used, or your password was changed in another way since.';

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  // Passwords are counted apart from this, see `Door`.
  const strictLimit = ctx.rateLimit ? { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } } : {};

  const withPassword = async (email: string): Promise<WithHash | null> => (await ctx.db.query<WithHash>(`select ${userColumns()}, password_hash from users where email = $1`, [email])).rows[0] ?? null;

  /** From now on this browser belongs to this session. */
  const letIn = async (request: FastifyRequest, reply: FastifyReply, userId: string, sessionId: string): Promise<void> => {
    setSessionCookie(reply, ctx.config, sessionId);
    rememberPerson(request, reply, ctx.config, userId);
    if (!request.sessionId) return;
    // Whoever was signed in here before is not any more, whether it was the same person or somebody else.
    await deleteSession(ctx.db, request.sessionId);
    await ctx.live.recheck({ sessionId: request.sessionId });
  };

  app.post('/auth/sign-in', strictLimit, async (request, reply) => {
    const { email, password } = parseBody(z.object({ email: emailSchema, password: typedPassword }), request.body);
    const user = await withPassword(email);
    if (!(await ctx.door.check(request, email, password, user)) || !user) throw wrong();
    if (user.closed_at) throw accountClosed();
    const sessionId = await createSession(ctx.db, user.id, user.password_hash);
    if (!sessionId) throw wrong();
    await letIn(request, reply, user.id, sessionId);
    return { user: toCurrentUser(ctx, user) };
  });

  app.post('/auth/sign-out', async (request, reply) => {
    clearSessionCookie(reply, ctx.config);
    if (request.sessionId) {
      await deleteSession(ctx.db, request.sessionId);
      await ctx.live.recheck({ sessionId: request.sessionId });
    }
    return { ok: true };
  });

  app.get('/auth/me', async (request) => ({ user: toCurrentUser(ctx, requireUser(request)) }));

  // ---- A forgotten password ----

  /** Nobody waits for this, and nobody hears what came of it: neither the answer nor how long it takes may say whether there is an account. */
  const helpWithPassword = async (email: string): Promise<void> => {
    const user = await findUserByEmail(ctx.db, email);
    if (!user || user.closed_at) return;
    // Without a mail server this goes into the log, and only while developing.
    const withLink = user.email_confirmed_at !== null || !ctx.post.on;
    const token = randomToken();
    if (withLink) await ctx.db.query('insert into password_resets (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(mins => $3))', [hashToken(token), user.id, RESET_MINUTES]);
    const link = `${ctx.config.APP_ORIGIN}/reset-password/${token}`;
    const result = await ctx.post.send('password', withLink ? passwordResetEmail({ to: user.email, name: user.name, link, expiresInMinutes: RESET_MINUTES }) : notConfirmedEmail(user.email));
    if (result === 'limit' || (withLink && result === 'sent')) return;
    // They cannot go on by themselves. An administrator can make a link for them.
    const { rowCount: told } = await ctx.db.query(`select from notifications where type = 'stuck' and payload->'actor'->>'id' = $1 and created_at > now() - interval '1 day' limit 1`, [user.id]);
    // The address is only named when it is the reason.
    if (!told) await notifyAdmins(ctx.db, 'stuck', { actor: { id: user.id, name: user.name }, ...(!user.email_confirmed_at && { email: user.email }) });
  };

  app.post('/auth/forgot-password', strictLimit, async (request) => {
    const { email } = parseBody(z.object({ email: emailSchema }), request.body);
    // Asked for every address, and nothing that these emails themselves have led to counts: only addresses with an account cause one.
    const mail = !ctx.post.on ? 'off' : (await ctx.post.works()) && (await ctx.post.trouble('password')) === null ? 'on' : 'trouble';
    ctx.post.later(() => helpWithPassword(email));
    return { mail };
  });

  const findReset = async (token: string): Promise<UserRow> => {
    const { rows } = await ctx.db.query<UserRow & { over: boolean }>(
      `select ${userColumns('u')}, password_resets.expires_at <= now() as over
         from password_resets join users u on u.id = password_resets.user_id
        where token_hash = $1 and used_at is null and ${passwordLinkWorks}`,
      [hashToken(token)],
    );
    if (!rows[0]) throw notFound(NO_RESET);
    const { over, ...user } = rows[0];
    if (user.closed_at) throw accountClosed();
    if (over) throw gone('This link for a new password is too old. Ask for a new one.');
    return user;
  };

  app.get<{ Params: { token: string } }>('/auth/reset-password/:token', strictLimit, async (request) => {
    const { name, email } = await findReset(request.params.token);
    return { name, email };
  });

  app.post('/auth/reset-password', strictLimit, async (request, reply) => {
    const { token, password } = parseBody(z.object({ token: z.string().min(1).max(200), password: z.unknown().optional() }), request.body);
    const user = await findReset(token);
    const hash = await hashPassword(newPassword(password, user));
    const sessionId = await withTransaction(ctx.db, async (tx) => {
      await tx.query('select 1 from users where id = $1 for update', [user.id]);
      const { rowCount } = await tx.query(`delete from password_resets where token_hash = $1 and used_at is null and ${passwordLinkWorks}`, [hashToken(token)]);
      if (!rowCount) throw notFound(NO_RESET);
      await tx.query('update users set password_hash = $2 where id = $1', [user.id, hash]);
      await deleteSessions(tx, user.id);
      await endLinks(tx, user.id);
      const id = await createSession(tx, user.id);
      if (!id) throw accountClosed();
      return id;
    });
    // The wrong passwords were for the one before.
    ctx.door.forget(user);
    await ctx.live.recheck({ userId: user.id });
    await letIn(request, reply, user.id, sessionId);
    return { user: toCurrentUser(ctx, user) };
  });

  // ---- Invitations ----

  app.get<{ Params: { token: string } }>('/auth/invites/:token', async (request) => ({ invite: await preview(ctx.db, request.params.token, request.user) }));

  /**
   * Who joins is said on purpose, so that nobody uses up somebody else's invitation by accident:
   *  - `as`: whoever is signed in, with whatever address;
   *  - `password` alone: the account with the address that was invited;
   *  - `name` and `password`: a new account with that address.
   */
  app.post<{ Params: { token: string } }>('/auth/invites/:token/accept', strictLimit, async (request, reply) => {
    const said = parseBody(z.object({ as: z.uuid().optional(), name: nameSchema.optional(), password: z.unknown().optional() }), request.body);
    const link = await findByLink(ctx.db, request.params.token);
    if (link.state === 'expired') throw gone('This invitation is more than a week old. Ask for a new one.');

    const join = async (): Promise<Parameters<typeof accept<{ user: UserRow; sessionId: string | null }>>[3]> => {
      if (said.as) {
        const user = requireUser(request);
        if (user.id !== said.as) throw new HttpError(409, 'other_person', `You are signed in as ${user.email} now. Load the page again.`);
        return async () => ({ user, sessionId: null });
      }
      const account = await withPassword(link.email);
      if (account) {
        const password = parseBody(typedPassword, said.password);
        if (!(await ctx.door.check(request, link.email, password, account))) throw wrong('Incorrect password.');
        if (account.closed_at) throw accountClosed();
        return async (tx) => {
          const sessionId = await createSession(tx, account.id, account.password_hash);
          if (!sessionId) throw wrong('Incorrect password.');
          return { user: account, sessionId };
        };
      }
      const { name } = said;
      if (!name) throw badRequest('Enter your name.');
      const password = newPassword(said.password, { email: link.email, name });
      return async (tx) => {
        const user = await createUser(tx, { email: link.email, name, password });
        return { user, sessionId: await createSession(tx, user.id) };
      };
    };

    // An invitation that is over says so before anybody types a password in vain.
    const { user, sessionId, projectId, role } = await accept(ctx, link.id, link, link.state === 'open' ? await join() : async () => Promise.reject(notFound()));
    if (sessionId) await letIn(request, reply, user.id, sessionId);
    return { user: toCurrentUser(ctx, user), projectId, role };
  });
}
