import { statfs } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import type { ServerStatus } from '@writers-room/shared';
import { SCRIPT_FORMAT } from '@writers-room/shared/script';
import type { AppContext } from '../app';
import { findScript } from '../docs';
import { requireUser } from '../plugins/auth';

const HOUR = 60 * 60_000;
/** Backups are made every night, so after this long one is missing. */
const BACKUP_LATE = 36 * HOUR;
const DISK_FULL = 0.8;
/** Whoever asks whether the server is well does not wait for long. */
const HEALTH_MS = 5_000;

/** Nobody's script. Looking for it shows whether any can be found: it fails when the tables are not the ones that this version needs. */
const NO_SCRIPT = '00000000-0000-0000-0000-000000000000';
const whyNot = ({ code = '' }: { code?: string }) =>
  ['42P01', '42703'].includes(code) ? 'The database does not fit this version of the app, so scripts cannot be opened.' : 'The database cannot be reached.';

const ago = (then: Date) => {
  const hours = Math.round((Date.now() - then.getTime()) / HOUR);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

export async function statusRoutes(app: FastifyInstance, ctx: AppContext) {
  /**
   * What keeps scripts from being opened or stored. Somebody who asks for themselves hears the names of theirs, and also
   * about those that are known since a backup was put back (`skipUnconverted`).
   */
  const troubles = async (userId: string | null = null): Promise<string[]> => {
    const { rows: left } = await ctx.db.query<{ title: string | null }>(
      `select case when m.user_id is not null then p.title end as title
         from project_docs d join projects p on p.id = d.project_id
         left join project_members m on m.project_id = p.id and m.user_id = $2
        where d.format <> $1 and (d.format > 0 or $2::uuid is not null) order by p.title`,
      [SCRIPT_FORMAT, userId],
    );
    const names = left.flatMap(({ title }) => (title === null ? [] : `“${title}”`));
    const others = left.length - names.length;
    if (others) names.push(`${others === 1 ? 'one' : others}${names.length ? ' more' : ''} script${others === 1 ? '' : 's'}`);
    const which = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]?.replace(/^one/, 'One');
    return [
      ...(ctx.live.failing ? ['Scripts cannot be stored right now. Everybody should keep their pages open.'] : []),
      ...(which ? [`${which} could not be converted to the present version and cannot be opened. Nothing in ${left.length === 1 ? 'it' : 'them'} is lost.`] : []),
    ];
  };

  // For a host that starts the server again when this does not answer. Whatever `health` below complains
  // about does not get better by that, but everybody would lose their connection.
  app.get('/alive', { logLevel: 'warn', config: { open: true } }, async () => ({ ok: true }));

  // For whoever watches over the server: Docker, which asks all the time, and the update, which goes back when this does not turn out well.
  app.get('/health', { logLevel: 'warn', config: { open: true } }, async (_request, reply) => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<string[]>((resolve) => {
      timer = setTimeout(resolve, HEALTH_MS, ['The database does not answer.']);
    });
    const now = Promise.all([troubles(), findScript(ctx.db, NO_SCRIPT)]).then(([found]) => found);
    const problems = await Promise.race([now.catch((error) => [whyNot(error)]), late]);
    clearTimeout(timer);
    return problems.length ? reply.code(503).send({ ok: false, problems }) : { ok: true };
  });

  /** For the projects page of administrators. Nobody else can do anything about it. */
  app.get('/status', async (request): Promise<{ status: ServerStatus | null }> => {
    const user = requireUser(request);
    if (user.standing !== 'admin') return { status: null };

    const problems = await troubles(user.id);
    const post = await ctx.post.trouble();
    if (post) problems.push(`The last email could not be sent. ${post}`);
    const { blocks, bfree, bavail } = await statfs('/');
    const full = 1 - bavail / (blocks - bfree + bavail);
    if (full > DISK_FULL) problems.push(`The disk of the server is ${Math.round(full * 100)}% full. Once it is full, nothing can be stored any more.`);

    // What was made while the clock of the server was wrong says nothing about today.
    const { rows } = await ctx.db.query<{ what: string; good: Date | null; failure: string | null; since: Date }>(
      `select case when kind in ('copy', 'check') then kind else 'backup' end as what,
              max(finished_at) filter (where ok) as good, min(finished_at) as since,
              (array_agg(case when not ok then message end order by finished_at desc))[1] as failure
         from backup_runs where finished_at < now() + interval '1 day' group by 1`,
    );
    const [backup, copy, check] = ['backup', 'copy', 'check'].map((what) => rows.find((row) => row.what === what));
    const since = async () => (await ctx.db.query<{ applied_at: Date }>(`select applied_at from schema_migrations where name = '005_backup_runs.sql'`)).rows[0]!.applied_at;
    const late = (what: string, good: Date | null, from: Date, failure?: string | null) => {
      if (Date.now() - (good ?? from).getTime() < BACKUP_LATE) return;
      problems.push(`${good ? `The last good ${what} is from ${ago(good)}.` : `There is no good ${what} yet.`}${failure ? ` The last problem was: ${failure}` : ''}`);
    };
    if (ctx.config.NODE_ENV !== 'development') late('backup', backup?.good ?? null, backup?.since ?? (await since()), backup?.failure);
    if (copy) late('copy of a backup in the second place', copy.good, copy.since, copy.failure);
    if (check?.failure) problems.push(check.failure); // once a week everything in the second place is looked through
    return { status: { lastBackup: backup?.good?.toISOString() ?? null, lastCopy: copy?.good?.toISOString() ?? null, problems } };
  });
}
