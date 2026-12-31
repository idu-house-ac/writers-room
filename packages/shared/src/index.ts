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

/** What somebody with this role can do today. Shown where a role is chosen and in invitations. */
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Can write, invite people, change their roles and archive the project.',
  writer: 'Can write and comment, name drafts and go back to earlier versions.',
  commenter: 'Can read the script and its earlier versions, comment, and download the script. Cannot write.',
  reader: 'Can read the script and its comments, and download the script.',
};

// Every row of the "Who can do what" table in BRIEF.md.
export const ACTIONS = [
  'read',
  'read_history',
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
  read_history: ['owner', 'writer', 'commenter'],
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

// ---- Accounts ----

/**
 * What an account is on this server, apart from the projects it is in. Only the team starts projects and
 * invites people, so only the team can be Owners; guests see what they are invited to. Administrators are
 * on the team and look after the accounts.
 */
export const STANDINGS = ['guest', 'team', 'admin'] as const;
export type Standing = (typeof STANDINGS)[number];

export const STANDING_LABELS: Record<Standing, string> = { guest: 'Guest', team: 'Our team', admin: 'Administrator' };
export const STANDING_DESCRIPTIONS: Record<Standing, string> = {
  guest: 'Sees only the projects they are invited to.',
  team: 'Can also start projects, be an Owner and invite people.',
  admin: 'Is on the team, and looks after the accounts on this page.',
};

export const onTeam = (standing: Standing | null | undefined): boolean => standing === 'team' || standing === 'admin';

/** A name that the first account got when nobody had set one. */
export const NO_NAME = 'Owner';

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

/** How others see somebody. Without the email address: only Owners get those of their members. */
export interface UserSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
  colour: string;
}

export interface CurrentUser extends UserSummary {
  email: string;
  createdAt: string;
  standing: Standing;
  /** Somebody has shown that the address is theirs, or an administrator knows that it is. Only then links for a new password go there. */
  emailConfirmed: boolean;
  /** The address is not confirmed, and it could be: this server sends emails. */
  askToConfirm: boolean;
}

export interface MemberSummary extends UserSummary {
  role: Role;
  addedAt: string;
  /** Only for Owners. */
  email?: string;
  standing?: Standing;
  /** The account is closed: they cannot sign in. */
  closed?: boolean;
}

/**
 * What became of an email. `off`: this server has no mail server. `failed`: the mail server does not work.
 * `refused`: it knows of no such mailbox. `limit`: too many in a short time, against misuse.
 */
export type MailResult = 'sent' | 'off' | 'failed' | 'refused' | 'limit';

/** As in "Written by", "Dana Reed & Ben Adams". The names can stand in several lines. */
export interface WrittenBy {
  credit: string;
  authors: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  formatProfile: FormatProfileId;
  headingSpace: HeadingSpace;
  myRole: Role;
  pageCount: number; // 0 as long as nothing is written
  /** What the title page says. Null when it names nobody. */
  writtenBy: WrittenBy | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  lastEditedBy: UserSummary | null;
  members: MemberSummary[];
  /** Only for Owners: for whom there are reading links that have not ended. They open nothing as long as the project is archived. */
  readers?: string[];
}

export interface InviteSummary {
  id: string;
  email: string;
  role: Role;
  /** Whoever invited last. */
  invitedBy: UserSummary;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
  /** The account that has this address already. */
  account: { name: string; emailConfirmed: boolean } | null;
  /** The ids of those whose links are still good. When all of them have to go, the invitation goes with them. */
  linksBy: string[];
}

export interface ProjectDetail extends ProjectSummary {
  invites: InviteSummary[]; // only filled for owners
  links: ReadLink[]; // only filled for owners
  /** False as long as the server still has the example value for SESSION_SECRET, with which anybody could make a link. */
  canMakeLinks: boolean;
  /** Whether this server sends emails. Without that, links have to be passed on by hand. */
  sendsEmail: boolean;
  /** Changes when a backup is put back. Copies that browsers keep of another edition must not be mixed in. */
  edition: string;
}

/**
 * A link with which somebody can read a script without an account, as Owners see it in the list. `broken`: SESSION_SECRET is
 * another one now. `over`: its time is over. `stopped`: by an Owner. `maker`: whoever made it is no Owner any more. `backup`: a
 * backup was put back.
 */
export interface ReadLink {
  id: string;
  state: 'works' | 'broken' | 'over' | 'stopped' | 'maker' | 'backup';
  /** For whom it is, as the Owners call them. */
  reader: string;
  /** The draft that it shows. Null: always the newest script. */
  draft: { name: string; createdAt: string } | null;
  /** The name that stands across every page. */
  watermark: string | null;
  titlePage: boolean;
  buttons: boolean;
  /** Only they can copy it again. */
  createdBy: UserSummary;
  createdAt: string;
  /** Null: until somebody stops it. */
  expiresAt: string | null;
  /** Its time is over, and whoever made it can have it work again. */
  canRenew: boolean;
  endedAt: string | null;
  stoppedBy: { name: string } | null;
  opened: number;
  openedAt: string | null;
}

export const LINK_READS = ['now', 'draft', 'newest'] as const;
/** `now`: a new draft of the script as it is. `newest`: whatever the script is when it is opened. */
export type LinkReads = (typeof LINK_READS)[number];
export const LINK_LASTS = ['week', 'month', 'always'] as const;
export type LinkLasts = (typeof LINK_LASTS)[number];
export const MOST_READER = 100;

const SENT_TO = 'Sent to ';
/** What the draft is called that is made for a link. Whoever reads it does not see that name: it says for whom it was, perhaps not for them. */
export const sentTo = (reader: string): string => SENT_TO + reader;
export const isSentTo = (draft: string): boolean => draft.startsWith(SENT_TO);

/** What somebody gets who opens a reading link. Nothing else about the project goes out: no ids, no people but the sender, no comments. */
export interface ReadingScript {
  title: string;
  /** The name of whoever made the link. */
  from: string;
  /** The name of the draft. */
  draft: string | null;
  /** It is the script as it is now, and can be another one the next time. */
  newest: boolean;
  changedAt: string;
  lines: Pick<ScriptLine, 'element' | 'runs'>[];
  /** Null: there is none, or whoever made the link has left it out. */
  titlePage: TitlePage | null;
  setup: PageSetup;
  watermark: string | null;
  /** Whether there are buttons for the PDF and for printing. */
  buttons: boolean;
}

/** What somebody sees who opens the link of an invitation. */
export interface InvitePreview {
  /** `used`: somebody has joined with it. `ended`: withdrawn or declined, or whoever joined with it is not in the project any more. */
  state: 'open' | 'expired' | 'used' | 'ended';
  email: string;
  role: Role;
  /** Null when it has ended, except for whoever is in the project. */
  project: { id: string; title: string } | null;
  invitedBy: { name: string };
  /** There is an account with this address already. */
  accountExists: boolean;
  /** Somebody has joined with an account under another address; that one, not in full. */
  joinedAs: string | null;
  /** Whoever is looking is in the project already. */
  member: boolean;
}

/** An open invitation for whoever is signed in. */
export interface MyInvitation {
  id: string;
  role: Role;
  project: { title: string };
  invitedBy: { name: string };
  expiresAt: string;
}

export interface MyInvitations {
  invitations: MyInvitation[];
  /** So many more are shown once the address is confirmed. */
  hidden: number;
}

/** Everybody with an account, for administrators. */
export interface Person extends UserSummary {
  email: string;
  emailConfirmed: boolean;
  standing: Standing;
  closedAt: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  projects: number;
  /** In so many of them they are the only Owner whose account is open. */
  onlyOwnerOf: number;
}

export interface PeopleList {
  people: Person[];
  /** Projects of which every Owner is gone, for example because their account was closed. */
  withoutOwner: { id: string; title: string; members: number }[];
  sendsEmail: boolean;
  /** An update has divided everybody into team and guests, and no administrator has said yet that this is right. */
  toCheck: boolean;
}

/** What the account page needs besides `CurrentUser`. */
export interface AccountDetails {
  /** In how many other browsers this person is signed in. */
  otherSessions: number;
  /** The new address that still has to be confirmed. */
  newEmail: string | null;
  sendsEmail: boolean;
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}

import type { ScriptBlock } from './format/pagination';
import type { HeadingSpace, PageSetup } from './format/profiles';
import type { TitlePage } from './format/titlePage';
import type { ScriptLine } from './script/model';

export * from './password';
export * from './format/elements';
export * from './format/feature';
export * from './format/profiles';
export * from './format/wrap';
export * from './format/pagination';
export * from './format/script';
export * from './format/titlePage';
export * from './format/sheets';
export * from './files/index';
export { pastedText, type PastedText } from './files/pasted';
export type { Recognised } from './files/plainText';
export { nameOf, type FileLine } from './files/script';
export { MARKS, runsText, type MarkName, type TextRun } from './script/runs';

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

/**
 * mention, reply: in a comment. joined, declined: an invitation, for Owners. role, removed, archived, unarchived, owner
 * (somebody made themselves Owner of a project that had none): for those it is about. standing, address, password_link:
 * what an administrator did to an account. stuck (cannot get a new password alone; `email`: because this one is not confirmed), kept (a script that only a browser still
 * had): for administrators. links_ended (the reading links of `actor`, who is no Owner any more): for the other Owners. invite: until December 2026.
 */
export type NotificationType =
  | 'mention' | 'reply' | 'joined' | 'declined' | 'role' | 'removed' | 'archived' | 'unarchived' | 'owner' | 'standing' | 'address' | 'password_link' | 'stuck' | 'kept' | 'links_ended' | 'invite';

export interface NotificationPayload {
  projectId?: string;
  projectTitle?: string;
  threadId?: string;
  /** Whoever did it, or whom it is about. */
  actor: { id: string; name: string };
  excerpt?: string;
  role?: Role;
  standing?: Standing;
  email?: string;
  /** joined: they use another address than the one that was invited, which is in `email`. */
  otherAddress?: boolean;
  /** joined: through a link that was passed on by hand, so nobody knows whether the address is theirs. */
  unconfirmed?: boolean;
  /** links_ended: for whom they were. */
  readers?: string[];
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
  /** Who has changed the script since the version before. */
  authors: UserSummary[];
  /** Who has named it, or gone back to another one. Null when it was made by itself. */
  createdBy: UserSummary | null;
  createdAt: string;
  /** There is another one with the same name from the same minute. Only the seconds tell them apart. */
  sameMinute?: boolean;
}

/** History shows named drafts and all other versions in two lists. */
export const SNAPSHOT_LISTS = ['named', 'others'] as const;
export type SnapshotList = (typeof SNAPSHOT_LISTS)[number];

/** The latest versions in one of the lists. */
export interface SnapshotPage {
  snapshots: SnapshotSummary[];
  /** There are older ones. */
  more: boolean;
}

export interface SnapshotDetail extends SnapshotSummary {
  blocks: ScriptBlock[];
  lines: Pick<ScriptLine, 'element' | 'runs'>[];
  /** Null when nobody had written one by then, and in versions from before there were title pages. Going back leaves the title page alone then. */
  titlePage: TitlePage | null;
}

// ---- The server ----

/** How the server is doing, for administrators. */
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
  /** Somebody else is signed in in this browser now. */
  | 'other-person'
  /** An administrator has closed the account. */
  | 'account-closed'
  | 'no-access';

/** What a browser says about itself when it connects: JSON, as the token of the connection. */
export interface LiveHello {
  /** `SCRIPT_FORMAT` that the page works with. */
  v: number;
  /** `PAGE_RULES` by which it breaks pages. Otherwise its page numbers would not be those that everybody else sees. */
  rules?: number;
  edition: string;
  /** The id of the person whose page this is. The session can be somebody else's by now. */
  user?: string;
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
  /**
   * Somebody made the script read like one of its versions again. Which one is only said to those who may see versions.
   * `before` is the id of the copy from before. Only whoever went back gets it, to take that back.
   */
  | { type: 'restore'; by: string; version: SnapshotSummary | null; before?: string }
  /** The title, the page setup, the members or their roles have changed. `pagesBy` is the name of whoever has just changed the page setup. */
  | { type: 'project'; pagesBy?: string }
  /** The numbers of pages in History have been counted anew. */
  | { type: 'counted' }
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
