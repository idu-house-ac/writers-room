import { useEffect, useState } from 'react';
import type { ServerStatus } from '@writers-room/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { timeAgo } from '../lib/time';

/** How the server is doing. Only administrators are told, because only they can do something about it. */
export function useServerStatus(): ServerStatus | null {
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const forMe = useAuth().user?.standing === 'admin';

  useEffect(() => {
    if (!forMe) return setStatus(null);
    let stopped = false;
    const ask = () =>
      api<{ status: ServerStatus | null }>('/status')
        .then((answer) => !stopped && setStatus(answer.status))
        .catch(() => undefined);
    void ask();
    const timer = setInterval(ask, 5 * 60_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [forMe]);

  return status;
}

/** What somebody has to look after on the server. */
export function ServerProblems({ status }: { status: ServerStatus | null }) {
  if (!status?.problems.length) return null;
  return (
    <div className="server-problems">
      {status.problems.map((problem) => (
        <p key={problem} className="notice notice-error" role="alert">
          {problem}
        </p>
      ))}
    </div>
  );
}

export function LastBackup({ status }: { status: ServerStatus | null }) {
  if (!status?.lastBackup) return null;
  return (
    <p className="small muted last-backup">
      Last backup: {timeAgo(status.lastBackup)}
      {status.lastCopy && `. Last copy in the second place: ${timeAgo(status.lastCopy)}`}
    </p>
  );
}
