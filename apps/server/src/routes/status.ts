import { statfs } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import type { ServerStatus } from '@writers-room/shared';
import { SCRIPT_FORMAT } from '@writers-room/shared/script';
import type { AppContext } from '../app';
import { requireUser } from '../plugins/auth';

const HOUR = 60 * 60_000;
/** Backups are made every night, so after this long one is missing. */
const BACKUP_LATE = 36 * HOUR;
const DISK_FULL = 0.8;
/** Whoever asks whether the server is well does not wait for long. */
const HEALTH_MS = 5_000;

const ago = (then: Date) => {
  const hours = Math.round((Date.now() - then.getTime()) / HOUR);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

export async function statusRoutes(app: FastifyInstance, ctx: AppContext) {
  const unconverted = async () => {
    const { rows } = await ctx.db.query<{ n: number }>('select count(*)::int as n from project_docs where format < $1', [SCRIPT_FORMAT]);
    return rows[0]!.n;
  };

  /** What keeps scripts from being opened or stored. */
  const troubles = async (): Promise<string[]> => {
    const left = await unconverted();
    return [
      ...(ctx.live.failing ? ['Scripts cannot be stored right now. Everybody should keep their pages open.'] : []),
      ...(left ? [`${left === 1 ? 'One script' : `${left} scripts`} could not be converted by the last update and cannot be opened. Nothing in ${left === 1 ? 'it' : 'them'} is lost.`] : []),
    ];
  };

  // For whoever watches over the server: Docker, which asks all the time, and the update, which goes back when this does not turn out well.
  app.get('/health', { logLevel: 'warn' }, async (_request, reply) => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<string[]>((resolve) => {
      timer = setTimeout(resolve, HEALTH_MS, ['The database does not answer.']);
    });
    const problems = await Promise.race([troubles().catch(() => ['The database cannot be reached.']), late]);
    clearTimeout(timer);
    return problems.length ? reply.code(503).send({ ok: false, problems }) : { ok: true };
  });

  /** For the dashboard of Owners. Nobody else can do anything about it. */
  app.get('/status', async (request): Promise<{ status: ServerStatus | null }> => {
    const user = requireUser(request);
    const { rows: owner } = await ctx.db.query(`select 1 from project_members where user_id = $1 and role = 'owner' limit 1`, [user.id]);
    if (!owner.length) return { status: null };

    const problems = await troubles();
    const { blocks, bfree, bavail } = await statfs('/');
    const full = 1 - bavail / (blocks - bfree + bavail);
    if (full > DISK_FULL) problems.push(`The disk of the server is ${Math.round(full * 100)}% full. Once it is full, nothing can be stored any more.`);

    const { rows } = await ctx.db.query<{ copy: boolean; good: Date | null; failure: string | null; since: Date }>(
      `select kind = 'copy' as copy, max(finished_at) filter (where ok) as good, min(finished_at) as since,
              (array_agg(message order by finished_at desc) filter (where not ok))[1] as failure
         from backup_runs group by 1`,
    );
    const [backup, copy] = [false, true].map((kind) => rows.find((row) => row.copy === kind));
    const since = async () => (await ctx.db.query<{ applied_at: Date }>(`select applied_at from schema_migrations where name = '005_backup_runs.sql'`)).rows[0]!.applied_at;
    const late = (what: string, good: Date | null, from: Date, failure?: string | null) => {
      if (Date.now() - (good ?? from).getTime() < BACKUP_LATE) return;
      problems.push(`${good ? `The last good ${what} is from ${ago(good)}.` : `There is no good ${what} yet.`}${failure ? ` The last problem was: ${failure}` : ''}`);
    };
    if (ctx.config.NODE_ENV !== 'development') late('backup', backup?.good ?? null, backup?.since ?? (await since()), backup?.failure);
    if (copy) late('copy of a backup in the second place', copy.good, copy.since, copy.failure);
    return { status: { lastBackup: backup?.good?.toISOString() ?? null, lastCopy: copy?.good?.toISOString() ?? null, problems } };
  });
}
