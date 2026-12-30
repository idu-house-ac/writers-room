// What people find under the bell.
import type { NotificationPayload, NotificationType } from '@writers-room/shared';
import type { Queryable } from './db';
import { OPEN_ADMIN } from './users';

/** What is said in comments is only for those who are in the project, right now. */
const FOR_MEMBERS: readonly NotificationType[] = ['mention', 'reply'];
/** The same for those that nobody has looked at yet, in a query for the ones of `$1`. */
export const MAY_READ = `(type not in ('mention', 'reply') or exists (select from project_members m where m.project_id = (payload->>'projectId')::uuid and m.user_id = $1))`;

export async function notify(db: Queryable, userIds: readonly string[], type: NotificationType, payload: NotificationPayload): Promise<void> {
  if (!userIds.length) return;
  await db.query(
    `insert into notifications (user_id, type, payload)
     select distinct person, $2::notification_type, $3::jsonb from unnest($1::uuid[]) as person
      where not $5 or exists (select 1 from project_members where project_id = $4 and user_id = person)`,
    [userIds, type, JSON.stringify(payload), payload.projectId ?? null, FOR_MEMBERS.includes(type)],
  );
}

/** Everybody in a project, or its Owners, apart from whoever did it, or whom it is about, and from `but`. */
export async function notifyProject(db: Queryable, projectId: string, who: 'everybody' | 'owners', type: NotificationType, payload: NotificationPayload, but: string | null = null): Promise<void> {
  const { rows } = await db.query<{ user_id: string }>(
    `select m.user_id from project_members m join users u on u.id = m.user_id
      where m.project_id = $1 and m.user_id <> $2 and m.user_id is distinct from $4 and u.closed_at is null and ($3 or m.role = 'owner')`,
    [projectId, payload.actor.id, who === 'everybody', but],
  );
  await notify(db, rows.map((row) => row.user_id), type, payload);
}

export async function notifyAdmins(db: Queryable, type: NotificationType, payload: NotificationPayload): Promise<void> {
  const { rows } = await db.query<{ id: string }>(`select id from users where ${OPEN_ADMIN}`);
  await notify(db, rows.map((row) => row.id), type, payload);
}
