export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

/** Said when there is no answer from the app itself: it is away, or this computer is offline. */
const AWAY = 'Writers Room cannot be reached right now.';

/** Happens on the window when an answer shows that nobody is signed in here any more. */
export const SIGNED_OUT = 'wr:signed-out';

const away = (): never => {
  throw new ApiError(0, 'away', AWAY);
};

/** What went wrong, in the words of the server. */
async function refused(path: string, res: Response): Promise<ApiError> {
  const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string; details?: unknown } } | null;
  const error = new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? AWAY, data?.error?.details);
  if (isSignedOut(error) && !path.startsWith('/auth/')) globalThis.dispatchEvent?.(new Event(SIGNED_OUT));
  return error;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? 'GET',
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  }).catch(away);
  if (res.status === 204) return undefined as T;
  if (!res.ok) throw await refused(path, res);
  // Some answers have nothing in them. One that broke off, or that somebody else has given, is none.
  const text = await res.text().catch(away);
  try {
    return (text ? JSON.parse(text) : null) as T;
  } catch {
    return away();
  }
}

/** A file that the server makes, and the name that it gives it. */
export async function apiFile(path: string, signal: AbortSignal): Promise<{ blob: Blob; name: string | null }> {
  const res = await fetch(`/api${path}`, { credentials: 'same-origin', signal }).catch(away);
  if (!res.ok) throw await refused(path, res);
  const name = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('content-disposition') ?? '')?.[1];
  return { blob: await res.blob().catch(away), name: name ? decodeURIComponent(name) : null };
}

/** Whether this went wrong because nobody is signed in. */
export const isSignedOut = (err: unknown): boolean => err instanceof ApiError && err.status === 401 && err.code === 'unauthorized';

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong.';
}
