// Links with which somebody without an account can read a script. An Owner makes one for each person or company that the script is
// sent to. The address itself is not stored: it is made from the id of the link and from SESSION_SECRET, so whoever gets hold of a
// backup can open nothing with it. As with an invitation, a link belongs to whoever made it, and ends when they are no Owner any more.
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { isEmptyTitlePage, isSentTo, titleOf, type PageSetup, type ReadingScript, type ReadLink, type UserSummary } from '@writers-room/shared';
import { hashToken } from './auth/password';
import { EXAMPLE_VALUES, type Config } from './config';
import type { Queryable } from './db';
import { HttpError } from './errors';
import type { LiveScripts } from './live';
import { notifyProject } from './notify';
import { getSnapshot } from './snapshots';
import { userJson } from './users';

// ---- The key in the address ----

/** As long as the secret can be read by anybody, anybody could make a key. */
export const canMakeLinks = ({ SESSION_SECRET }: Config): boolean => SESSION_SECRET !== EXAMPLE_VALUES.SESSION_SECRET;

const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';
/** 128 bits as 26 letters and digits. Nothing in them gets lost at the end of a sentence, or when a program changes capitals. */
function inLetters(bytes: Buffer): string {
  const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  return bits.replace(/.{1,5}/g, (five) => LETTERS[parseInt(five.padEnd(5, '0'), 2)]!);
}

/** The last part of the address. Signed with a key of its own, so nothing that is signed anywhere else can be taken for one of these. */
export function keyOf({ SESSION_SECRET }: Config, id: string): string {
  const secret = Buffer.from(hkdfSync('sha256', SESSION_SECRET, '', 'writers-room: reading links', 32));
  return id.replaceAll('-', '') + inLetters(createHmac('sha256', secret).update(id).digest().subarray(0, 16));
}

/** The id of the link, if this server has made this key for it. Whether there is such a link, or still is, is another question. */
export function idOf(config: Config, key: string): string | null {
  const said = key.toLowerCase();
  if (!canMakeLinks(config) || !/^[0-9a-f]{32}[a-z2-7]{26}$/.test(said)) return null;
  const id = said.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  return timingSafeEqual(Buffer.from(said), Buffer.from(keyOf(config, id))) ? id : null;
}

/** Stored with the link. It tells whether the address that was sent out is still the one that this server would make. */
export const fingerprintOf = (config: Config, id: string): string => hashToken(keyOf(config, id));

export const addressOf = (config: Config, id: string): string => `${config.APP_ORIGIN}/read/${keyOf(config, id)}`;

// ---- For Owners ----

/** Nobody has ended it, and its time is not over. */
export const WORKS = (alias: string) => `${alias}.revoked_at is null and (${alias}.expires_at is null or ${alias}.expires_at > now())`;

export async function loadLinks(db: Queryable, config: Config, projectId: string): Promise<ReadLink[]> {
  const { rows } = await db.query<{
    id: string;
    reader: string;
    draft: string | null;
    draft_at: Date | null;
    watermark: string | null;
    title_page: boolean;
    buttons: boolean;
    fingerprint: string;
    maker: UserSummary;
    created_at: Date;
    expires_at: Date | null;
    revoked_at: Date | null;
    over: boolean;
    ended: 'stopped' | 'maker' | 'backup' | null;
    stopped_by: string | null;
    opened: number;
    opened_at: Date | null;
  }>(
    `select l.*, s.name as draft, s.created_at as draft_at, ${userJson('u')} as maker, o.name as stopped_by,
            coalesce(l.expires_at <= coalesce(l.revoked_at, now()), false) as over
       from read_links l join users u on u.id = l.created_by left join users o on o.id = l.revoked_by left join snapshots s on s.id = l.snapshot_id
      where l.project_id = $1 order by l.created_at desc`,
    [projectId],
  );
  return rows.map((r) => ({
    id: r.id,
    // Its time was over before somebody or something ended it for good.
    state: r.over ? 'over' : (r.ended ?? (r.fingerprint !== fingerprintOf(config, r.id) ? 'broken' : 'works')),
    canRenew: r.over && !r.ended && r.fingerprint === fingerprintOf(config, r.id),
    reader: r.reader,
    draft: r.draft_at && { name: r.draft ?? '', createdAt: r.draft_at.toISOString() },
    watermark: r.watermark,
    titlePage: r.title_page,
    buttons: r.buttons,
    createdBy: r.maker,
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at?.toISOString() ?? null,
    endedAt: (r.over ? r.expires_at : r.revoked_at)?.toISOString() ?? null,
    stoppedBy: r.stopped_by === null ? null : { name: r.stopped_by },
    opened: r.opened,
    openedAt: r.opened_at?.toISOString() ?? null,
  }));
}

/**
 * Whoever is no Owner any more must not let others read on. The other Owners hear of it, or they would hear it from those who
 * cannot open the script: all but `by`, who has just been told. Call this after `holdMembers`.
 */
export async function endReadLinks(tx: Queryable, projectId: string, userId: string, by: string | null): Promise<void> {
  const { rows } = await tx.query<{ reader: string; worked: boolean; maker: string; title: string }>(
    `update read_links l set revoked_at = now(), ended = 'maker' from projects p, users u
      where l.project_id = $1 and l.created_by = $2 and l.revoked_at is null and p.id = l.project_id and u.id = l.created_by
      returning l.reader, l.expires_at is null or l.expires_at > now() as worked, u.name as maker, p.title`,
    [projectId, userId],
  );
  const worked = rows.filter((row) => row.worked);
  if (!worked[0]) return;
  const { maker, title } = worked[0];
  await notifyProject(tx, projectId, 'owners', 'links_ended', { projectId, projectTitle: title, actor: { id: userId, name: maker }, readers: worked.map(({ reader }) => reader) }, by);
}

// ---- For readers ----

/** A link that somebody has opened. */
export interface OpenLink {
  id: string;
  projectId: string;
  snapshotId: string | null;
  /** With a draft, its title and its pages are what they were when the link was made. */
  projectTitle: string;
  from: string;
  titlePage: boolean;
  watermark: string | null;
  buttons: boolean;
  setup: PageSetup;
  edition: string;
  revision: number;
  /** When the script was last changed. */
  changedAt: string;
}

export const UNKNOWN = new HttpError(404, 'unknown', 'This link leads to no script. Perhaps a part of it got lost on the way. Open it once more from the message in which you got it, or copy all of it.');
export const ENDED = new HttpError(410, 'ended', 'This link has ended. Whoever sent it to you has stopped it, or its time is over. Ask them for a new one.');

/** Whether the link `l` opens something. That its maker is still an Owner is looked up once more, although it ends together with that. */
const OPENS = `${WORKS('l')} and exists (select from projects p where p.id = l.project_id and p.archived_at is null)
   and exists (select from project_members m join users u on u.id = m.user_id where m.project_id = l.project_id and m.user_id = l.created_by and m.role = 'owner' and u.closed_at is null)`;

/** Only whoever has a real key learns that a link has ended. It may not even be there any more, when an older backup was put back. */
export async function openLink(db: Queryable, config: Config, key: string): Promise<OpenLink> {
  const id = idOf(config, key);
  if (!id) throw UNKNOWN;
  const { rows } = await db.query<{ opens: boolean; project_id: string; snapshot_id: string | null; project_title: string; sender: string; title_page: boolean; watermark: string | null; buttons: boolean; setup: PageSetup; edition: string; revision: number; changed_at: Date }>(
    `select ${OPENS} as opens, l.project_id, l.snapshot_id, l.title_page, l.watermark, l.buttons, u.name as sender, coalesce(l.project_title, p.title) as project_title,
            json_build_object('formatProfile', coalesce(l.format_profile, p.format_profile), 'headingSpace', coalesce(l.heading_space, p.heading_space)) as setup, d.edition, d.revision, d.updated_at as changed_at
       from read_links l join projects p on p.id = l.project_id join project_docs d on d.project_id = p.id join users u on u.id = l.created_by
      where l.id = $1 and l.fingerprint = $2`,
    [id, fingerprintOf(config, id)],
  );
  const row = rows[0];
  if (!row?.opens) throw ENDED;
  return {
    id,
    projectId: row.project_id,
    snapshotId: row.snapshot_id,
    projectTitle: row.project_title,
    from: row.sender,
    titlePage: row.title_page,
    watermark: row.watermark,
    buttons: row.buttons,
    setup: row.setup,
    edition: row.edition,
    revision: row.revision,
    changedAt: row.changed_at.toISOString(),
  };
}

/** The same text as long as `readingOf` gives the same answer. */
export function markOf(live: LiveScripts, link: OpenLink): string {
  const { edition, revision, changedAt, ...settings } = link;
  return JSON.stringify([settings, link.snapshotId ? null : [live.markOf(link.projectId) ?? [edition, revision], changedAt]]);
}

/** What goes out. Everything in it is named here, so that nothing else can get into it one day. */
export async function readingOf(db: Queryable, live: LiveScripts, link: OpenLink): Promise<ReadingScript> {
  const version = link.snapshotId ? await getSnapshot(db, link.projectId, link.snapshotId) : null;
  if (link.snapshotId && !version) throw ENDED;
  const { lines, titlePage } = version ?? (await live.read(link.projectId));
  const name = version?.detail.name;
  return {
    title: titleOf({ title: link.projectTitle, titlePage }),
    from: link.from,
    draft: name && !isSentTo(name) ? name : null,
    newest: !version,
    changedAt: version?.detail.createdAt ?? link.changedAt,
    lines: lines.map(({ element, runs }) => ({ element, runs: runs.map(({ text, marks }) => (marks?.length ? { text, marks: [...marks] } : { text })) })),
    titlePage: link.titlePage && !isEmptyTitlePage(titlePage) ? titlePage : null,
    setup: { formatProfile: link.setup.formatProfile, headingSpace: link.setup.headingSpace },
    watermark: link.watermark,
    buttons: link.buttons,
  };
}

/**
 * Somebody has looked at the script for a while. It does not count when it was a member of the project, who is signed in in the
 * same browser: that is an Owner who looks what the others get to see. Asking does not put off the end of their session.
 */
export async function countOpened(db: Queryable, id: string, sessionId: string | null): Promise<void> {
  await db.query(
    `update read_links l set opened = opened + 1, opened_at = now()
      where l.id = $1 and ${OPENS}
        and not exists (select from sessions s join project_members m on m.user_id = s.user_id where s.id = $2 and s.expires_at > now() and m.project_id = l.project_id)`,
    [id, sessionId],
  );
}
