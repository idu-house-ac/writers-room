// Types and rules shared by the server and the web app.
// The server is the source of truth for permissions; the web only hides what a role cannot do.

export const ROLES = ['owner', 'writer', 'commenter', 'reader'] as const;
export type Role = (typeof ROLES)[number];

export const FORMAT_PROFILES = ['feature', 'tv_single', 'tv_multi'] as const;
export type FormatProfileId = (typeof FORMAT_PROFILES)[number];

export const FORMAT_LABELS: Record<FormatProfileId, string> = {
  feature: 'Feature',
  tv_single: 'Single-camera TV',
  tv_multi: 'Multi-camera TV',
};

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  writer: 'Writer',
  commenter: 'Commenter',
  reader: 'Reader',
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Everything, including inviting people, changing roles and archiving the project.',
  writer: 'Edit the script, cards, title page and notes. Comment, name drafts, restore versions.',
  commenter: 'Read and comment. Cannot change the script.',
  reader: 'Read and export only.',
};

// Every row of the "Who can do what" table in BRIEF.md.
export const ACTIONS = [
  'read',
  'export',
  'comment',
  'edit',
  'name_draft',
  'restore_version',
  'duplicate',
  'manage_members',
  'archive',
] as const;
export type Action = (typeof ACTIONS)[number];

export const PERMISSIONS: Record<Action, readonly Role[]> = {
  read: ['owner', 'writer', 'commenter', 'reader'],
  export: ['owner', 'writer', 'commenter', 'reader'],
  comment: ['owner', 'writer', 'commenter'],
  edit: ['owner', 'writer'],
  name_draft: ['owner', 'writer'],
  restore_version: ['owner', 'writer'],
  duplicate: ['owner', 'writer'],
  manage_members: ['owner'],
  archive: ['owner'],
};

export function can(role: Role | null | undefined, action: Action): boolean {
  if (!role) return false;
  return PERMISSIONS[action].includes(role);
}

// Fixed presence colours, assigned round-robin when an account is created.
// Chosen to read on the dark chrome and to be distinct from the gold accent.
export const PRESENCE_COLOURS = [
  '#5BA8F5', // blue
  '#F26B8A', // rose
  '#4FC48B', // green
  '#B785F2', // violet
  '#F08A4B', // orange
  '#3FC7C4', // teal
  '#E85DBF', // magenta
  '#9BC53D', // lime
] as const;

// ---- API payload shapes ----

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  colour: string;
}

export interface CurrentUser extends UserSummary {
  createdAt: string;
}

export interface MemberSummary extends UserSummary {
  role: Role;
  addedAt: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  formatProfile: FormatProfileId;
  myRole: Role;
  pageCount: number; // 0 as long as nothing is written
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  lastEditedBy: UserSummary | null;
  members: MemberSummary[];
}

export interface InviteSummary {
  id: string;
  email: string;
  role: Role;
  invitedBy: UserSummary;
  createdAt: string;
  expiresAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  invites: InviteSummary[]; // only filled for owners
  /** Changes when a backup is put back. Copies that browsers keep of another edition must not be mixed in. */
  edition: string;
}

export interface InvitePreview {
  email: string;
  role: Role;
  project: { id: string; title: string };
  invitedBy: { name: string };
  accountExists: boolean;
  expired: boolean;
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}

import type { ScriptBlock } from './format/pagination';

export * from './format/elements';
export * from './format/feature';
export * from './format/profiles';
export * from './format/wrap';
export * from './format/pagination';
export * from './format/script';

// ---- Comments and notifications (M3) ----

export type ThreadStatus = 'open' | 'resolved';

export interface Comment {
  id: string;
  threadId: string;
  author: UserSummary;
  body: string;
  mentions: string[]; // user ids
  createdAt: string;
  editedAt: string | null;
}

export interface CommentThread {
  id: string;
  projectId: string;
  /** The first and the last character it is about, by their permanent numbers (`idToText`). */
  anchorStart: string;
  anchorEnd: string;
  quotedText: string;
  status: ThreadStatus;
  createdBy: UserSummary;
  createdAt: string;
  resolvedBy: UserSummary | null;
  resolvedAt: string | null;
  comments: Comment[];
}

export type NotificationType = 'mention' | 'reply' | 'invite';

export interface NotificationPayload {
  projectId: string;
  projectTitle: string;
  threadId?: string;
  actor: { id: string; name: string };
  excerpt?: string;
}

export interface Notification {
  id: string;
  type: NotificationType;
  payload: NotificationPayload;
  readAt: string | null;
  createdAt: string;
}

// ---- Version history (M4) ----

/** `offline`: what one person had written, kept because it could not simply go into the script. */
export type SnapshotKind = 'auto' | 'named' | 'pre_restore' | 'offline';

export interface SnapshotSummary {
  id: string;
  kind: SnapshotKind;
  name: string | null;
  pageCount: number;
  authors: UserSummary[];
  createdBy: UserSummary | null;
  createdAt: string;
}

export interface SnapshotDetail extends SnapshotSummary {
  blocks: ScriptBlock[];
}

// ---- The server ----

/** How the server is doing, for Owners. */
export interface ServerStatus {
  /** When the latest good backup was made, and when it last went to a second place. */
  lastBackup: string | null;
  lastCopy: string | null;
  /** What somebody has to look after. */
  problems: string[];
}

// ---- The live connection of a script that is open ----

/** Why a browser is not let in, or not any more. */
export type LiveRefusal =
  /** The page is from before an update. */
  | 'update-required'
  /** A backup was put back since the page was opened. */
  | 'other-edition'
  /** The same, and in that backup there is no such project, or this person is not in it. */
  | 'not-in-backup'
  /** The script could not be converted to the present version. It is tried again when the server starts. */
  | 'not-converted'
  | 'signed-out'
  | 'no-access';

/** What a browser says about itself when it connects: JSON, as the token of the connection. */
export interface LiveHello {
  /** `SCRIPT_FORMAT` that the page works with. */
  v: number;
  edition: string;
}

/** What the server tells the browsers that have a script open. */
export type LiveMessage =
  /** Everything that this browser had sent up to its mark `upTo` is stored. */
  | { type: 'saved'; upTo: number }
  /** Storing failed. The server keeps trying, and says `saved` when it has worked. */
  | { type: 'store-failed' }
  | { type: 'ended'; reason: LiveRefusal }
  /** What this person may do, when they connect and when it changes. */
  | { type: 'role'; role: Role }
  /** Somebody made the script read like one of its versions again. */
  | { type: 'restore'; by: string; version: SnapshotSummary }
  | { type: 'comments' };

/**
 * What a browser says to the server: "this is where I am, tell me when everything up to here is stored".
 * A browser numbers its own changes. Messages arrive in the order in which they were sent, so when a
 * mark arrives, all changes up to its number are there.
 */
export interface LiveMark {
  mark: number;
  /** How far it has written, for each of the numbers that it writes under. The server looks whether all of that has arrived. */
  written: [client: number, clock: number][];
}
