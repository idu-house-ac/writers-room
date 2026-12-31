import { describe, expect, it } from 'vitest';
import type { InviteSummary, MemberSummary, Notification, NotificationPayload, NotificationType, ReadLink, Role } from '@writers-room/shared';
import { newsLine, newsPlace } from '../src/components/news';
import { archiveQuestion, endingWith, hereText, inviteAnswer, leaveQuestion, listOf, mayBecomeOwner, ownersOf, removeQuestion, roleLine, roleQuestion } from '../src/components/sharing';
import { firstZoom, nextZoom } from '../src/editor/zoom';

const person = (id: string, role: Role, more: Partial<MemberSummary> = {}): MemberSummary => ({ id, name: id[0]!.toUpperCase() + id.slice(1), avatarUrl: null, colour: '#fff', role, addedAt: '', standing: 'team', ...more });
const [olive, ben, cleo] = [person('olive', 'owner'), person('ben', 'owner'), person('cleo', 'reader', { standing: 'guest' })];
const invitation = (email: string, linksBy: string[]) => ({ email, linksBy }) as InviteSummary;

const link = (reader: string, by: string, state: ReadLink['state'] = 'works') => ({ reader, createdBy: { id: by }, state }) as ReadLink;
const nothing = { invites: [], links: [] };

describe('invitations and reading links that end with somebody', () => {
  const invites = [invitation('a@x.org', ['ben']), invitation('b@x.org', ['ben', 'olive']), invitation('old@x.org', [])];

  it('are those for which nobody else has sent a link that is still good', () => {
    expect(endingWith(invites, 'ben')).toEqual(['a@x.org']);
    expect(endingWith(invites, 'olive')).toEqual([]);
  });

  it('are named when somebody is removed, stops being an Owner or leaves', () => {
    expect(removeQuestion(ben, 'Night Shift', { invites, links: [] })).toBe('Remove Ben from Night Shift? They can no longer open it, and they are told. Their open invitation to a@x.org ends too.');
    expect(removeQuestion(cleo, 'Night Shift', { invites, links: [] })).toBe('Remove Cleo from Night Shift? They can no longer open it, and they are told.');
    expect(roleQuestion(ben, 'writer', 'olive', { invites, links: [] }).text).toContain('Their open invitation to a@x.org ends too.');
    expect(leaveQuestion('Night Shift', 'owner', 'ben', { links: [], invites: [...invites, invitation('c@x.org', ['ben'])] })).toContain('Your open invitations to a@x.org and c@x.org end too.');
    expect(leaveQuestion('Night Shift', 'owner', 'ben', null)).toContain('Invitations and reading links that only you have made end too.');
    expect(leaveQuestion('Night Shift', 'reader', 'cleo', null)).toBe('Leave Night Shift? You can then no longer open it. Only an Owner can invite you again.');
  });
});

describe('reading links that end with somebody', () => {
  const links = [link('Dana Reed', 'ben'), link('Kite Films', 'olive'), link('Long ago', 'ben', 'over')];

  it('are named in the same questions, those that still open something', () => {
    expect(removeQuestion(ben, 'Night Shift', { invites: [], links })).toBe('Remove Ben from Night Shift? They can no longer open it, and they are told. Their reading link for Dana Reed stops too.');
    expect(roleQuestion(ben, 'writer', 'olive', { invites: [], links }).text).toMatch(/Their reading link for Dana Reed stops too\.$/);
    expect(leaveQuestion('Night Shift', 'owner', 'ben', { invites: [invitation('a@x.org', ['ben'])], links: [...links, link('The network', 'ben')] })).toMatch(/Your open invitation to a@x\.org ends too\. Your reading links for Dana Reed and The network stop too\.$/);
  });

  it('open nothing while the project is archived', () => {
    expect(archiveQuestion(1, ['Dana Reed'])).toMatch(/ The reading link for Dana Reed opens nothing as long as it is archived\.$/);
    expect(archiveQuestion(3, ['Dana Reed', 'Kite Films'])).toMatch(/ The reading links for Dana Reed and Kite Films open nothing as long as it is archived\.$/);
    expect(archiveQuestion(3)).not.toContain('reading');
  });
});

describe('roles', () => {
  it('only lets people on the team become Owners, unless an administrator puts them there', () => {
    expect([ben, cleo].map((m) => mayBecomeOwner(m, false))).toEqual([true, false]);
    expect(mayBecomeOwner(cleo, true)).toBe(true);
    expect(mayBecomeOwner({ ...cleo, closed: true }, true)).toBe(false);
  });

  it('says what a role means before it is given', () => {
    expect(roleQuestion(cleo, 'owner', 'olive', nothing)).toEqual({
      text: 'Owner: Can write, invite people, change their roles and archive the project. An Owner can also remove you. This also puts Cleo on your team: they can start projects and invite people.',
      button: 'Make Cleo an Owner',
    });
    expect(roleQuestion({ ...cleo, role: 'writer' }, 'reader', 'olive', nothing)).toEqual({ text: 'Reader: Can read the script and its comments, and download the script.', button: 'Change to Reader' });
    expect(roleQuestion(olive, 'writer', 'olive', nothing).text).toContain('Only another Owner can give you that back.');
  });

  it('tells those who may not write what they can do and whom to ask', () => {
    expect(roleLine('writer', ['Olive'])).toBeNull();
    expect(roleLine('reader', ['Olive', 'Ben'])).toBe('You are a Reader: you can read the script and its comments, and download it. Olive or Ben can change that.');
    expect(roleLine('commenter', [])).toBe('You are a Commenter: you can read the script, comment on it, and download it.');
    expect(ownersOf([olive, { ...ben, closed: true }, cleo])).toEqual(['Olive']);
  });
});

it('says what became of an invitation', () => {
  expect(inviteAnswer('sent', 'a@x.org', null, false)).toBe('Email sent to a@x.org. If it does not arrive, send them this link.');
  expect(inviteAnswer('off', 'a@x.org', null, false)).toBe('Writers Room does not send emails yet. Send this link to a@x.org yourself.');
  expect(inviteAnswer('off', 'a@x.org', { name: 'Ada', emailConfirmed: false }, true)).toBe(
    'Writers Room does not send emails yet. Send this link to a@x.org yourself. How to switch emails on is in the guide for the server, under \u201cSending emails\u201d. Ada has an account with this address already, and also finds the invitation under the bell.',
  );
  expect(inviteAnswer('sent', 'a@x.org', { name: 'Ada', emailConfirmed: false }, false)).toContain('under the bell, once they have confirmed their address.');
  // Whoever has invited somebody must not wait for an email that never went out, and always has the link.
  expect(inviteAnswer('failed', 'a@x.org', null, false)).toBe('The email could not be sent. Send a@x.org this link yourself.');
  expect(inviteAnswer('refused', 'a@x.org', null, false)).toBe('The mail server knows of no mailbox a@x.org. Look for a typing mistake. If the address is right, send them this link.');
  // True for both limits: the one for each person who invites and the one for each address.
  expect(inviteAnswer('limit', 'a@x.org', null, false)).toBe(
    'This email was not sent, because too many invitations have gone out today, from you or to this address. That keeps others from sending junk with this server. Send a@x.org this link yourself.',
  );
});

it('counts and lists people', () => {
  expect([[], ['A'], ['A', 'B'], ['A', 'B', 'C']].map((names) => listOf(names))).toEqual(['', 'A', 'A and B', 'A, B and C']);
  expect(hereText([{ name: 'Ben Ode' }])).toBe('Ben is here');
  expect(hereText([{ name: 'Ben' }, { name: 'Cleo' }, { name: 'Dan' }])).toBe('3 people here');
  expect(archiveQuestion(4)).toContain('all 4 members');
  expect(archiveQuestion(1)).toMatch(/^It leaves your list/);
});

describe('the bell', () => {
  const news = (type: NotificationType, payload: Partial<NotificationPayload> = {}): Notification => ({
    id: '1',
    type,
    payload: { actor: { id: 'ben', name: 'Ben' }, projectId: 'p1', projectTitle: 'Night Shift', ...payload },
    readAt: null,
    createdAt: '',
  });

  it('says who joined, and how', () => {
    expect(newsLine(news('joined', { role: 'writer' }))).toBe('Ben joined Night Shift as a Writer');
    expect(newsLine(news('joined', { role: 'reader', otherAddress: true, email: 'b@x.org' }))).toBe('Ben joined Night Shift as a Reader, with another address than the one you invited (b@x.org)');
    expect(newsLine(news('joined', { role: 'writer', unconfirmed: true }))).toBe('Ben joined Night Shift as a Writer, through a link that was passed on by hand');
  });

  it('says why somebody cannot get a new password alone', () => {
    expect(newsLine(news('stuck', { email: 'b@x.org' }))).toBe('Ben cannot get a new password alone, because b@x.org is not confirmed. You can make a link for them');
    expect(newsLine(news('stuck'))).toBe('Ben cannot get a new password alone, because the email could not be sent. You can make a link for them');
  });

  it('leads to what it is about', () => {
    expect(newsPlace(news('mention', { threadId: 't1' }))).toBe('/projects/p1?thread=t1');
    expect(newsPlace(news('archived'))).toBe('/projects/p1');
    expect(newsPlace(news('removed'))).toBeNull();
    expect(newsPlace(news('stuck', { projectId: undefined }))).toBe('/people');
    expect(newsPlace(news('kept'))).toBe('/projects/p1');
    expect(newsPlace(news('standing', { projectId: undefined, standing: 'team' }))).toBe('/');
  });

  it('has a line for everything, also for what this page does not know yet', () => {
    const types: NotificationType[] = ['mention', 'reply', 'joined', 'declined', 'role', 'removed', 'archived', 'unarchived', 'owner', 'standing', 'address', 'password_link', 'stuck', 'kept', 'invite'];
    for (const type of [...types, 'from the future' as NotificationType]) {
      for (const payload of [news(type).payload, {} as NotificationPayload]) {
        const line = newsLine({ ...news(type), payload });
        expect(line).not.toMatch(/undefined|null/);
        expect(line.length).toBeGreaterThan(10);
        expect(() => newsPlace({ ...news(type), payload })).not.toThrow();
      }
    }
  });
});

describe('zoom', () => {
  it('lets a whole page fit into a narrow window', () => {
    expect(firstZoom(8.5, 1360)).toBe(1);
    expect(firstZoom(8.5, 800)).toBe(0.95);
    expect(firstZoom(8.5, 390)).toBe(0.44);
    expect(firstZoom(8.5, 200)).toBe(0.4);
  });

  it('goes in tenths from wherever it is', () => {
    expect([1, 1.1, 0.44, 1.6].map((zoom) => nextZoom(zoom, 1))).toEqual([1.1, 1.2, 0.5, 1.6]);
    expect([1, 1.1, 0.44, 0.4].map((zoom) => nextZoom(zoom, -1))).toEqual([0.9, 1, 0.4, 0.4]);
  });
});
