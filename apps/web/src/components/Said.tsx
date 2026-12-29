import type { ReactNode } from 'react';

/** What came of something that a person has asked for. It is read out to those who cannot see it. */
export function Said({ error, done }: { error?: string | null; done?: ReactNode }) {
  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="said" role="status">{done && <p className="notice notice-ok">{done}</p>}</div>
    </>
  );
}
