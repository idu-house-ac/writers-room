import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Person } from '@writers-room/shared';
import { api, SIGNED_OUT } from '../src/api';
import { capital, closing, confirmAnswer, inOrder, inviterName, standingChange, whereTo } from '../src/lib/accountWords';
import { whatIsBehind, type Behind } from '../src/lib/signOut';

afterEach(() => vi.unstubAllGlobals());

const person = (over: Partial<Person>): Person => ({
  id: over.name ?? 'x',
  name: 'Ben',
  avatarUrl: null,
  colour: '#fff',
  email: 'ben@example.com',
  emailConfirmed: true,
  standing: 'guest',
  closedAt: null,
  createdAt: '2026-12-01T00:00:00Z',
  lastSeenAt: null,
  projects: 0,
  onlyOwnerOf: 0,
  ...over,
});

describe('an answer that says that nobody is signed in', () => {
  const signedOut = async (path: string, status: number, code: string) => {
    const heard = vi.fn();
    vi.stubGlobal('dispatchEvent', (e: Event) => heard(e.type));
    vi.stubGlobal('fetch', async () => Response.json({ error: { code, message: 'Sign in to continue.' } }, { status }));
    await api(path).catch(() => undefined);
    return heard.mock.calls.flat();
  };

  it('is told to the page, once', async () => {
    expect(await signedOut('/projects', 401, 'unauthorized')).toEqual([SIGNED_OUT]);
  });

  it('is not mistaken for a wrong password, or for something that is not allowed', async () => {
    expect(await signedOut('/auth/sign-in', 401, 'invalid_credentials')).toEqual([]);
    expect(await signedOut('/auth/me', 401, 'unauthorized')).toEqual([]);
    expect(await signedOut('/account/password', 403, 'wrong_password')).toEqual([]);
  });
});

describe('after signing in', () => {
  it('somebody goes on where they were', () => {
    expect(whereTo({ from: '/projects/1?thread=2', of: 'aaron' }, { id: 'aaron' })).toBe('/projects/1?thread=2');
  });
  it('an address that nobody had open here yet is followed', () => {
    expect(whereTo({ from: '/projects/1', of: null }, { id: 'ben' })).toBe('/projects/1');
  });
  it('the next person on a computer does not get the page of the last one', () => {
    expect(whereTo({ from: '/projects/1', of: 'aaron' }, { id: 'ben' })).toBe('/');
  });
  it('somebody who has signed out before starts with the projects', () => {
    expect(whereTo({}, { id: 'aaron' })).toBe('/');
  });
});

describe('words that are behind when somebody signs out', () => {
  const nothing: Behind = { titles: [], inPage: false };
  const some: Behind = { titles: ['Night Bus'], inPage: false };
  /** Each look finds the next of these, and the last one from then on. */
  const looks = (...found: Behind[]) => {
    const look = vi.fn(async () => (found.length > 1 ? found.shift()! : found[0]!));
    return look;
  };
  const wait = async () => undefined;

  it('are not mentioned when there are none', async () => {
    const look = looks(nothing);
    expect(await whatIsBehind(look, { online: () => true, wait })).toBeNull();
    expect(look).toHaveBeenCalledTimes(1);
  });
  it('get a moment to arrive', async () => {
    expect(await whatIsBehind(looks(some, some, nothing), { online: () => true, wait })).toBeNull();
  });
  it('are mentioned when they do not arrive', async () => {
    expect(await whatIsBehind(looks(some), { online: () => true, wait })).toEqual(some);
  });
  it('are mentioned at once when there is no connection', async () => {
    const look = looks({ titles: [], inPage: true });
    expect(await whatIsBehind(look, { online: () => false, wait })).toEqual({ titles: [], inPage: true });
    expect(look).toHaveBeenCalledTimes(1);
  });
  it('do not wait for a comment that is still being written', async () => {
    const half = { ...nothing, comment: 'How many boxes?' };
    const look = looks(half);
    expect(await whatIsBehind(look, { online: () => true, wait })).toEqual(half);
    expect(look).toHaveBeenCalledTimes(1);
    expect(await whatIsBehind(looks({ ...nothing, comment: '' }), { online: () => true, wait })).toBeNull();
  });
  it('give a comment that has been sent the same moment to arrive', async () => {
    const sent = { ...nothing, comment: 'How many boxes?', sending: true };
    expect(await whatIsBehind(looks(sent, sent, { ...nothing, comment: '', sending: true }), { online: () => true, wait })).toBeNull();
    expect(await whatIsBehind(looks(sent), { online: () => true, wait })).toEqual(sent);
    const failed = { ...sent, sending: false };
    expect(await whatIsBehind(looks(sent, failed), { online: () => true, wait })).toEqual(failed);
  });
});

describe('what an administrator reads before a change', () => {
  it('names the projects that would have no Owner', () => {
    expect(standingChange(person({ standing: 'team', onlyOwnerOf: 2 }), 'guest', false)).toBe(
      'Ben then only sees the projects they are invited to. Where they are an Owner, they become a Writer, and the open invitations and reading links from them end. 2 projects then have no Owner, and you can take that over on this page.',
    );
    expect(closing(person({ onlyOwnerOf: 1 }))).toContain('One project then has no Owner. You can take that over on this page.');
    expect(closing(person({})).join(' ')).not.toContain('no Owner');
  });
  it('says so when it is about their own account', () => {
    expect(standingChange(person({ standing: 'admin' }), 'team', true)).toBe('You stay on the team. You can no longer open this page.');
    expect(standingChange(person({ standing: 'admin' }), 'team', false)).toBe('Ben stays on the team. They can no longer open this page.');
  });
});

it('the limit for emails that confirm an address is explained with what is true for both: for one person and for one address', () => {
  expect(confirmAnswer('limit', 'ben@example.com').text).toBe(
    'Too many of these emails have gone out today, from you or to ben@example.com. Look for them first, also in the folder for spam, or try again tomorrow.',
  );
});

it('only an email that has gone out counts as good news', () => {
  expect((['sent', 'off', 'failed', 'refused', 'limit'] as const).filter((mail) => confirmAnswer(mail, 'ben@example.com').ok)).toEqual(['sent']);
});

it('an account without a name does not invite anybody as "Owner"', () => {
  expect(inviterName('Aaron')).toBe('Aaron');
  expect(capital(inviterName('Owner'))).toBe('The person who invited you');
});

it('people stand in the order in which somebody looks for them', () => {
  const list = [person({ name: 'Zoe' }), person({ name: 'Ben', standing: 'team' }), person({ name: 'Ada' }), person({ name: 'Yusuf', standing: 'admin' })];
  expect(inOrder(list).map(({ name }) => name)).toEqual(['Yusuf', 'Ben', 'Ada', 'Zoe']);
});
