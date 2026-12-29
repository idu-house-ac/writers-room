import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { STANDINGS } from '@writers-room/shared';
import type { AppContext } from '../app';
import { parseBody } from '../errors';
import { closeAccount, listPeople, makePasswordLink, ownProject, reopenAccount, requireAdmin, setAddress, setStanding } from '../people';
import { requireUser } from '../plugins/auth';
import { emailSchema } from '../users';

/** Everything here is for administrators only. */
export async function peopleRoutes(app: FastifyInstance, ctx: AppContext) {
  type P = { Params: { id: string } };

  app.addHook('preHandler', async (request) => requireAdmin(requireUser(request)));

  app.get('/people', () => listPeople(ctx));

  app.patch<P>('/people/:id', async (request) => {
    const change = parseBody(z.object({ standing: z.enum(STANDINGS).optional(), email: emailSchema.optional(), emailConfirmed: z.literal(true).optional() }), request.body);
    const [admin, { id }] = [requireUser(request), request.params];
    if (change.standing) await setStanding(ctx, admin, id, change.standing);
    if (change.email) await setAddress(ctx, admin, id, { email: change.email });
    if (change.emailConfirmed) await setAddress(ctx, admin, id, 'confirm');
    return listPeople(ctx);
  });

  app.post<P>('/people/:id/close', async (request) => {
    await closeAccount(ctx, requireUser(request), request.params.id);
    return listPeople(ctx);
  });

  app.post<P>('/people/:id/open', async (request) => {
    await reopenAccount(ctx, requireUser(request), request.params.id);
    return listPeople(ctx);
  });

  app.post<P>('/people/:id/password-link', async (request) => ({ link: await makePasswordLink(ctx, requireUser(request), request.params.id) }));

  app.post('/people/checked', async () => {
    await ctx.db.query(`delete from to_check where what = 'people'`);
    return listPeople(ctx);
  });

  app.post<{ Params: { projectId: string } }>('/people/projects/:projectId/own', async (request) => {
    await ownProject(ctx, requireUser(request), request.params.projectId);
    return listPeople(ctx);
  });
}
