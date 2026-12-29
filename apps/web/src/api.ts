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

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? 'GET',
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  }).catch(() => {
    throw new ApiError(0, 'away', AWAY);
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string; details?: unknown } } | null;
  if (!res.ok) {
    const error = new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? AWAY, data?.error?.details);
    if (isSignedOut(error) && !path.startsWith('/auth/')) globalThis.dispatchEvent?.(new Event(SIGNED_OUT));
    throw error;
  }
  return data as T;
}

/** Whether this went wrong because nobody is signed in. */
export const isSignedOut = (err: unknown): boolean => err instanceof ApiError && err.status === 401 && err.code === 'unauthorized';

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong.';
}
