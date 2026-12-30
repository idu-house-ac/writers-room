// The version history. Every version is a full copy of the script, never thinned out. Automatic ones
// come from live.ts (every ten minutes of writing, and when the last person leaves); named drafts,
// copies from before a restore and people's own copies come from the API.
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { countedAs, isEmptyTitlePage, titlePageOf, type PageSetup, type SnapshotDetail, type SnapshotKind, type SnapshotList, type SnapshotSummary, type TitlePage, type UserSummary } from '@writers-room/shared';
import { longestRising, newLineId, type ScriptLine } from '@writers-room/shared/script';
import { linesOfOldVersion, type OldNode } from './convert';
import type { Queryable } from './db';
import { blocksOf, pageCountOf } from './docs';
import { userJson } from './users';

/** Lines of versions from before December 2026 have no ids, see `withIds`. */
export type VersionLine = Omit<ScriptLine, 'id'> & { id?: string };

export const packLines = (lines: readonly VersionLine[]): Promise<Buffer> => promisify(gzip)(JSON.stringify(lines));
export const unpackLines = async (packed: Buffer): Promise<VersionLine[]> => JSON.parse((await promisify(gunzip)(packed)).toString()) as VersionLine[];

const lineKey = ({ element, runs }: VersionLine) => JSON.stringify([element, runs.map(({ text, marks = [] }) => [text, ...marks])]);

/** What a version is made of. */
export interface Reading {
  lines: readonly VersionLine[];
  /** Null when nobody had written one by then, and in versions from before there were title pages. */
  titlePage: TitlePage | null;
}

/** The same for two versions that read the same. One without a title page has the same as before there were any. */
export const hashOf = ({ lines, titlePage }: Reading): string =>
  createHash('sha256')
    .update(lines.map(lineKey).join('\n'))
    .update(isEmptyTitlePage(titlePage) ? '' : `\n${JSON.stringify(titlePageOf(titlePage))}`)
    .digest('hex');

export interface VersionOptions {
  kind: SnapshotKind;
  name?: string;
  createdBy?: string;
  authors?: readonly string[];
  setup: PageSetup;
  /** Do nothing when it reads like the latest version, or like any version there is. */
  unlessSameAs?: 'latest' | 'any';
}

interface Contents {
  lines: Promise<Buffer>;
  titlePage: TitlePage | null;
  hash: string;
  pages: number;
  countedAs: string;
}

/** Those who wrote the version that reads like this, for one that is made when nobody has written since. */
async function authorsOf(db: Queryable, projectId: string, hash: string): Promise<readonly string[]> {
  const { rows } = await db.query<{ authors: string[] }>(
    `select authors::text[] from snapshots where project_id = $1 and content_hash = $2 and authors <> '{}' order by created_at desc limit 1`,
    [projectId, hash],
  );
  return rows[0]?.authors ?? [];
}

/** Everything that is stored of it, worked out at once: the lines can be those of a script that goes on changing. */
const contentsOf = (reading: Reading, setup: PageSetup): Contents => ({
  lines: packLines(reading.lines),
  titlePage: reading.titlePage,
  hash: hashOf(reading),
  pages: pageCountOf(reading.lines, setup),
  countedAs: countedAs(setup),
});

/** Says null when there was no need for it. */
export async function takeSnapshot(db: Queryable, projectId: string, reading: Reading, opts: VersionOptions): Promise<string | null> {
  const contents = contentsOf(reading, opts.setup);
  if (opts.unlessSameAs) {
    const { rows } = await db.query<{ content_hash: string }>(
      `select content_hash from snapshots where project_id = $1 order by created_at desc ${opts.unlessSameAs === 'latest' ? 'limit 1' : ''}`,
      [projectId],
    );
    if (rows.some((row) => row.content_hash === contents.hash)) return null;
  }
  const authors = opts.authors?.length ? opts.authors : await authorsOf(db, projectId, contents.hash);
  const { rows } = await db.query<{ id: string }>(
    `insert into snapshots (project_id, lines, content_hash, page_count, name, kind, authors, created_by, title_page, counted_as)
     values ($1, $2, $3, $4, $5, $6, $7::uuid[], $8, $9, $10) returning id`,
    [projectId, await contents.lines, contents.hash, contents.pages, opts.name ?? null, opts.kind, authors, opts.createdBy ?? null, contents.titlePage, contents.countedAs],
  );
  return rows[0]!.id;
}

/** Correct a version that was only just taken. */
export async function correctSnapshot(db: Queryable, id: string, reading: Reading, setup: PageSetup): Promise<void> {
  const contents = contentsOf(reading, setup);
  await db.query('update snapshots set lines = $2, content_hash = $3, page_count = $4, title_page = $5, counted_as = $6 where id = $1', [
    id,
    await contents.lines,
    contents.hash,
    contents.pages,
    contents.titlePage,
    contents.countedAs,
  ]);
}

interface Row {
  id: string;
  kind: SnapshotKind;
  name: string | null;
  page_count: number;
  created_at: Date;
  same_minute: boolean;
  creator: UserSummary | null;
  author_list: UserSummary[];
  lines?: Buffer | null;
  /** In versions that could not be converted yet. */
  content?: OldNode | null;
  title_page?: TitlePage | null;
}

const SELECT = (withLines: boolean) => `
  select s.id, s.kind, s.name, s.page_count, s.created_at, ${withLines ? 's.lines, s.content, s.title_page,' : ''}
         exists(select from snapshots o
                 where o.project_id = s.project_id and o.id <> s.id and o.kind = s.kind and o.name is not distinct from s.name
                   and o.created_at >= date_trunc('minute', s.created_at) and o.created_at < date_trunc('minute', s.created_at) + interval '1 minute') as same_minute,
         case when cu.id is null then null else ${userJson('cu')} end as creator,
         coalesce((select json_agg(${userJson('au')}) from users au where au.id = any(s.authors)), '[]'::json) as author_list
    from snapshots s left join users cu on cu.id = s.created_by`;

function toSummary(r: Row): SnapshotSummary {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    pageCount: r.page_count,
    authors: r.author_list,
    createdBy: r.creator,
    createdAt: r.created_at.toISOString(),
    ...(r.same_minute && { sameMinute: true }),
  };
}

/** The latest first. All of them, or only so many, or only those of one of the two lists in History. */
export async function listSnapshots(db: Queryable, projectId: string, { list, limit }: { list?: SnapshotList; limit?: number } = {}): Promise<SnapshotSummary[]> {
  const { rows } = await db.query<Row>(`${SELECT(false)} where s.project_id = $1 and ($2::boolean is null or (s.kind = 'named') = $2) order by s.created_at desc limit $3`, [
    projectId,
    list ? list === 'named' : null,
    limit ?? null,
  ]);
  return rows.map(toSummary);
}

export async function snapshotSummary(db: Queryable, id: string): Promise<SnapshotSummary | null> {
  const { rows } = await db.query<Row>(`${SELECT(false)} where s.id = $1`, [id]);
  return rows[0] ? toSummary(rows[0]) : null;
}

export interface Version extends Reading {
  detail: SnapshotDetail;
  lines: VersionLine[];
}

export async function getSnapshot(db: Queryable, projectId: string, id: string): Promise<Version | null> {
  const { rows } = await db.query<Row>(`${SELECT(true)} where s.project_id = $1 and s.id = $2`, [projectId, id]);
  const row = rows[0];
  if (!row) return null;
  const lines = row.lines ? await unpackLines(row.lines) : linesOfOldVersion(row.content!);
  const titlePage = row.title_page ? titlePageOf(row.title_page) : null;
  // Pages from before December 2026 know only `blocks`.
  return { detail: { ...toSummary(row), blocks: blocksOf(lines), lines: lines.map(({ element, runs }) => ({ element, runs })), titlePage }, lines, titlePage };
}

/**
 * Lines of an old version have no ids. One that reads the same as a line of the script, in the same
 * surroundings, is taken to be that line; then what was not changed since stays untouched.
 */
export function withIds(version: readonly VersionLine[], now: readonly ScriptLine[]): ScriptLine[] {
  const [then, current] = [version.map(lineKey), now.map(lineKey)];
  const rows = (keys: readonly string[]) => {
    const found = new Map<string, number>();
    // -1: there are several of them.
    keys.forEach((key, i) => found.set(key, found.has(key) ? -1 : i));
    return found;
  };
  const [thenRows, nowRows] = [rows(then), rows(current)];
  const pairs = then.flatMap((key, i) => (thenRows.get(key)! >= 0 && (nowRows.get(key) ?? -1) >= 0 ? [[i, nowRows.get(key)!] as const] : []));
  const sure = [[-1, -1] as const, ...longestRising(pairs.map(([, j]) => j)).map((k) => pairs[k]!), [then.length, current.length] as const];
  const match = new Map<number, number>(sure);
  sure.slice(1).forEach(([toThen, toNow], k) => {
    const [fromThen, fromNow] = sure[k]!;
    // From both sides towards the middle, for as long as the lines are the same.
    let [i, j] = [fromThen + 1, fromNow + 1];
    for (; i < toThen && j < toNow && then[i] === current[j]; i++, j++) match.set(i, j);
    for (let [m, n] = [toThen - 1, toNow - 1]; m >= i && n >= j && then[m] === current[n]; m--, n--) match.set(m, n);
  });
  return version.map((line, i) => ({ ...line, id: line.id || (now[match.get(i) ?? -1]?.id ?? newLineId()) }));
}
