import { useCallback, useRef, useState } from 'react';
import { errorMessage } from '../api';

/** One thing at a time that a person has asked for: whether it is still going on, and what came of it. */
export function useAct() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const running = useRef(false);

  /** `work` can say what to tell the person when it has worked. */
  const act = useCallback(async (what: string, work: () => Promise<string | void>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(what);
    setError(null);
    setDone(null);
    try {
      setDone((await work()) ?? null);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      running.current = false;
      setBusy(null);
    }
  }, []);
  const clear = useCallback(() => {
    setError(null);
    setDone(null);
  }, []);
  return { busy, error, done, act, clear };
}
