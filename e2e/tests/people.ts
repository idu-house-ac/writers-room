// Talking to the server the way the app does it, to get people and projects ready for a test.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { APIRequestContext, PlaywrightWorkerArgs } from '@playwright/test';
import config from '../playwright.config';

export type Role = 'owner' | 'writer' | 'commenter' | 'reader';
export interface Project {
  id: string;
  title: string;
}
interface SessionCookie {
  name: string;
  value: string;
}

export const PASSWORD = 'a password for tests';
export const OLIVE = 'olive';
export const BEN = 'ben';

export const address = config.use!.baseURL!;

const file = (person: string) => fileURLToPath(new URL(`../results/people/${person}.json`, import.meta.url));

/** Several processes run tests at the same time, and in more than one of them there can be a Cleo. The files are for those whom the setup has made. */
const kept = new Map<string, SessionCookie[]>();

/** Remember who somebody is signed in as, for the tests that follow. */
export async function keep(api: APIRequestContext, person: string): Promise<void> {
  const cookies = (await api.storageState()).cookies.map(({ name, value }) => ({ name, value }));
  kept.set(person, cookies);
  mkdirSync(dirname(file(person)), { recursive: true });
  writeFileSync(file(person), JSON.stringify(cookies));
}

/** The session cookie of a person. It is given to a browser by address, because it belongs to exactly one host. */
export const cookiesOf = (person: string) =>
  (kept.get(person) ?? (JSON.parse(readFileSync(file(person), 'utf8')) as SessionCookie[])).map((cookie) => ({
    ...cookie,
    url: address,
    httpOnly: true,
    secure: address.startsWith('https:'),
    sameSite: 'Lax' as const,
  }));

/** Somebody without a browser. */
export function connect({ request }: PlaywrightWorkerArgs['playwright'], person?: string): Promise<APIRequestContext> {
  const cookie = person && cookiesOf(person).map(({ name, value }) => `${name}=${value}`).join('; ');
  return request.newContext({ baseURL: address, ignoreHTTPSErrors: true, extraHTTPHeaders: cookie ? { cookie } : {} });
}

export async function post<T = unknown>(api: APIRequestContext, path: string, data?: unknown): Promise<T> {
  for (;;) {
    const response = await api.post(`/api${path}`, { data });
    if (response.ok()) return (await response.json().catch(() => null)) as T;
    // Signing in and joining is limited to so many times a minute.
    if (response.status() !== 429) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
    await new Promise((resolve) => setTimeout(resolve, 1000 * Number(response.headers()['retry-after'] ?? 5)));
  }
}

export const newProject = async (api: APIRequestContext, title: string) =>
  (await post<{ project: Project }>(api, '/projects', { title, formatProfile: 'feature' })).project;

export const archive = (api: APIRequestContext, id: string) => post(api, `/projects/${id}/archive`);

let addresses = 0;
/** One that nobody has had yet, in this run or an earlier one. */
export const newAddress = (name: string) => `${name.toLowerCase().replaceAll(' ', '.')}-${Date.now().toString(36)}-${process.pid}-${++addresses}@example.com`;

/** Returns the link that goes to the person who is invited. */
export const invite = async (api: APIRequestContext, project: string, email: string, role: Role) =>
  (await post<{ link: string }>(api, `/projects/${project}/invites`, { email, role })).link;

/** With a new account, or with the one that is signed in. */
export const join = (api: APIRequestContext, link: string, as: { name: string; password: string } | { as: string }) =>
  post<{ user: { id: string; email: string } }>(api, `/auth/invites/${link.split('/').pop()}/accept`, as);

/** What an administrator can change on the page People. */
export async function changePerson(admin: APIRequestContext, person: string, change: { standing?: 'guest' | 'team' | 'admin'; email?: string; confirm?: string }): Promise<void> {
  const response = await admin.patch(`/api/people/${person}`, { data: change });
  if (!response.ok()) throw new Error(`${response.status()} ${await response.text()}`);
}
