import type { SnapshotSummary } from '@writers-room/shared';
import { timeAgo } from '../lib/time';

/** What a version is called in the list and at the top of its window. */
export function snapshotTitle(s: SnapshotSummary, withTime = false): string {
  if (s.name) return s.name;
  const title = s.kind === 'pre_restore' ? 'Before restore' : s.kind === 'offline' ? `Own copy of ${s.createdBy?.name ?? 'somebody'}` : 'Automatic';
  return withTime ? `${title} · ${timeAgo(s.createdAt)}` : title;
}

/** The same in the middle of a sentence. */
export function snapshotLabel(s: SnapshotSummary): string {
  if (s.name) return s.name;
  const label = s.kind === 'pre_restore' ? 'the copy from before a restore' : s.kind === 'offline' ? `${s.createdBy?.name ?? 'somebody'}\u2019s own copy` : 'the automatic version';
  return `${label} (${timeAgo(s.createdAt)})`;
}
