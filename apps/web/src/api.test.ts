import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, apiFile, errorMessage } from './api';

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

describe('a file from the server', () => {
  const get = (answer: () => Promise<Response>) => {
    vi.stubGlobal('fetch', answer);
    return apiFile('/projects/1/export', new AbortController().signal);
  };

  it('comes with the name that the server gives it', async () => {
    const headers = { 'content-disposition': `attachment; filename="N_chte.pdf"; filename*=UTF-8''N%C3%A4chte%20%28neu%29.pdf` };
    const { blob, name } = await get(async () => new Response('%PDF', { headers }));
    expect([await blob.text(), name]).toEqual(['%PDF', 'Nächte (neu).pdf']);
    expect((await get(async () => new Response('%PDF'))).name).toBeNull();
  });

  it('is never what the server says when there is none', async () => {
    await expect(get(async () => Response.json({ error: { code: 'busy', message: 'Try again in a minute.' } }, { status: 503 }))).rejects.toMatchObject({ code: 'busy', message: 'Try again in a minute.' });
    await expect(get(() => Promise.reject(new TypeError('Failed to fetch')))).rejects.toMatchObject({ code: 'away' });
  });
});
