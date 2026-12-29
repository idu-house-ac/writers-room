import type { ReactNode } from 'react';
import { Wordmark } from './Wordmark';

/** The pages that somebody sees who is not signed in yet. */
export function AuthCard({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="card auth-card stack" style={{ gap: 16 }}>
        <Wordmark to="/sign-in" />
        {title && <h1>{title}</h1>}
        {children}
      </div>
    </main>
  );
}
