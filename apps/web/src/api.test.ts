import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, errorMessage } from './api';

afterEach(() => vi.unstubAllGlobals());

/** What a page says when the request ends like this. */
async function said(answer: () => Promise<Response>): Promise<string> {
  vi.stubGlobal('fetch', answer);
  return api('/projects').then(() => 'nothing', errorMessage);
}

describe('a request that fails', () => {
  it('says what the app says', async () => {
    expect(await said(async () => Response.json({ error: { code: 'forbidden', message: 'Only owners can do that.' } }, { status: 403 }))).toBe('Only owners can do that.');
  });

  it('says that the app is away when somebody else answers for it, or nobody', async () => {
    // Over HTTP/2 there are no words with the number.
    expect(await said(async () => new Response(null, { status: 502 }))).toBe('Writers Room cannot be reached right now.');
    expect(await said(async () => new Response('<h1>Bad gateway</h1>', { status: 502, statusText: 'Bad Gateway' }))).toBe('Writers Room cannot be reached right now.');
    expect(await said(() => Promise.reject(new TypeError('Failed to fetch')))).toBe('Writers Room cannot be reached right now.');
  });
});
