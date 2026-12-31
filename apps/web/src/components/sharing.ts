// The words around roles, members and invitations. What is allowed, the server decides.
import { can, ROLE_DESCRIPTIONS, ROLE_LABELS, type InviteSummary, type MailResult, type MemberSummary, type ReadLink, type Role } from '@writers-room/shared';
import { ApiError } from '../api';

/** The roles that an invitation can have. An Owner is made afterwards. */
export const INVITED_AS = ['writer', 'commenter', 'reader'] as const satisfies readonly Role[];

/** "Ben", "Ben and Cleo", "Ben, Cleo and Dan" */
export function listOf(names: readonly string[], or = false): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} ${or ? 'or' : 'and'} ${names.at(-1)}`;
}

/** "an Owner", "a Writer" */
export const aRole = (role: Role) => `${role === 'owner' ? 'an' : 'a'} ${ROLE_LABELS[role]}`;

/** The names of those who can change something in a project. */
export const ownersOf = (members: readonly MemberSummary[], besides?: string): string[] =>
  members.filter((m) => m.role === 'owner' && !m.closed && m.id !== besides).map((m) => m.name);

/** The addresses whose invitations end when this person goes or stops being an Owner: nobody else has sent them a link that is still good. */
export const endingWith = (invites: readonly InviteSummary[], userId: string): string[] =>
  invites.filter(({ linksBy }) => linksBy.length > 0 && linksBy.every((id) => id === userId)).map(({ email }) => email);

const invitesEnd = (whose: 'Their' | 'Your', emails: readonly string[]) =>
  !emails.length ? [] : [emails.length === 1 ? `${whose} open invitation to ${emails[0]} ends too.` : `${whose} open invitations to ${listOf(emails)} end too.`];

/** What ends when somebody goes or stops being an Owner: they must not let others in, or let them read on. */
export interface Ending {
  invites: readonly InviteSummary[];
  links: readonly ReadLink[];
}

const linksEnd = (whose: 'Their' | 'Your', links: readonly ReadLink[], userId: string) => {
  const readers = links.filter(({ state, createdBy }) => state === 'works' && createdBy.id === userId).map(({ reader }) => reader);
  return !readers.length ? [] : [readers.length === 1 ? `${whose} reading link for ${readers[0]} stops too.` : `${whose} reading links for ${listOf(readers)} stop too.`];
};
const allEnd = (whose: 'Their' | 'Your', { invites, links }: Ending, userId: string) => [...invitesEnd(whose, endingWith(invites, userId)), ...linksEnd(whose, links, userId)];

/** Only people on the team can be Owners, and only administrators put somebody there. */
export const mayBecomeOwner = (member: MemberSummary, iAmAdmin: boolean): boolean => member.role === 'owner' || (!member.closed && (member.standing !== 'guest' || iAmAdmin));

/** What to know before somebody gets another role. */
export function roleQuestion(member: MemberSummary, to: Role, me: string, ending: Ending): { text: string; button: string } {
  const mine = member.id === me;
  const sentences = [`${ROLE_LABELS[to]}: ${ROLE_DESCRIPTIONS[to]}`];
  if (to === 'owner') {
    sentences.push('An Owner can also remove you.');
    if (member.standing === 'guest') sentences.push(`This also puts ${member.name} on your team: they can start projects and invite people.`);
  }
  if (member.role === 'owner' && to !== 'owner') {
    if (mine) sentences.push('You can then no longer invite people, change roles or archive the project. Only another Owner can give you that back.');
    sentences.push(...allEnd(mine ? 'Your' : 'Their', ending, member.id));
  }
  return { text: sentences.join(' '), button: to === 'owner' ? `Make ${member.name} an Owner` : `Change to ${ROLE_LABELS[to]}` };
}

export const removeQuestion = (member: MemberSummary, title: string, ending: Ending): string =>
  [`Remove ${member.name} from ${title}? They can no longer open it, and they are told.`, ...allEnd('Their', ending, member.id)].join(' ');

/** Without the lists (null) it is not known whether there are any. */
export const leaveQuestion = (title: string, role: Role, me: string, ending: Ending | null): string =>
  [
    `Leave ${title}? You can then no longer open it. Only an Owner can invite you again.`,
    ...(role !== 'owner' ? [] : ending ? allEnd('Your', ending, me) : ['Invitations and reading links that only you have made end too.']),
  ].join(' ');

/** `readers`: for whom there are reading links. */
export function archiveQuestion(members: number, readers: readonly string[] = []): string {
  const links = !readers.length ? '' : ` The reading ${readers.length === 1 ? `link for ${readers[0]} opens` : `links for ${listOf(readers)} open`} nothing as long as it is archived.`;
  const back = 'can still open it under \u201cShow archived\u201d, and an Owner can bring it back at any time.';
  if (members < 2) return 'It leaves your list of projects. You can still open it under \u201cShow archived\u201d, and bring it back at any time.' + links;
  return `It leaves the lists of all ${members} members, and they are told. Everybody ${back}${links}`;
}

/** The answer to a question about a project itself, when somebody has been removed from it. */
export const notInIt = (err: unknown): boolean => err instanceof ApiError && err.status === 404;
export const NOT_IN_IT = 'You are not in this project any more.';

/** What became of an invitation, and what to do with its link. */
export function inviteAnswer(mail: MailResult, email: string, account: InviteSummary['account'], iAmAdmin: boolean): string {
  const said: Record<MailResult, string> = {
    sent: `Email sent to ${email}. If it does not arrive, send them this link.`,
    off: `Writers Room does not send emails yet. Send this link to ${email} yourself.${iAmAdmin ? ' How to switch emails on is in the guide for the server, under \u201cSending emails\u201d.' : ''}`,
    failed: `The email could not be sent. Send ${email} this link yourself.`,
    refused: `The mail server knows of no mailbox ${email}. Look for a typing mistake. If the address is right, send them this link.`,
    // There is a limit for whoever invites and one for each address.
    limit: `This email was not sent, because too many invitations have gone out today, from you or to this address. That keeps others from sending junk with this server. Send ${email} this link yourself.`,
  };
  if (!account) return said[mail];
  // Without emails nobody can confirm an address, and nobody is asked to.
  const first = mail !== 'off' && !account.emailConfirmed ? ', once they have confirmed their address' : '';
  return `${said[mail]} ${account.name} has an account with this address already, and also finds the invitation under the bell${first}.`;
}

/** What somebody can do who may not write, and whom to ask. */
export function roleLine(role: Role, owners: readonly string[]): string | null {
  if (can(role, 'edit')) return null;
  const what = can(role, 'comment') ? 'you can read the script, comment on it, and download it.' : 'you can read the script and its comments, and download it.';
  return `You are ${aRole(role)}: ${what}${owners.length ? ` ${listOf(owners, true)} can change that.` : ''}`;
}

/** Who has the script open right now. */
export const hereText = (here: readonly { name: string }[]): string => (here.length === 1 ? `${here[0]!.name.split(' ')[0]} is here` : `${here.length} people here`);
