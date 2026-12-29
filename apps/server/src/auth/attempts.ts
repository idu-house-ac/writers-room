/**
 * Counts how often somebody tried in vain, so that nobody can guess for long. Only in memory: a restart
 * forgets it. Every try counts from the moment it begins, or many at once would all get through.
 */
export class Attempts {
  private readonly tries = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly ms: number,
  ) {}

  private recent(key: string): number[] {
    return (this.tries.get(key) ?? []).filter((at) => at > Date.now() - this.ms);
  }

  /** How many seconds to wait before the next try; 0 when it may be now. */
  wait(key: string): number {
    const recent = this.recent(key);
    return recent.length < this.max ? 0 : Math.max(1, Math.ceil((recent.at(-this.max)! + this.ms - Date.now()) / 1000));
  }

  begin(key: string): void {
    if (this.tries.size > 20_000) for (const other of this.tries.keys()) if (!this.recent(other).length) this.tries.delete(other);
    this.tries.set(key, [...this.recent(key), Date.now()].slice(-this.max));
  }

  /** The last one was not in vain. */
  takeBack(key: string): void {
    const recent = this.recent(key).slice(0, -1);
    if (recent.length) this.tries.set(key, recent);
    else this.tries.delete(key);
  }

  forget(key: string): void {
    this.tries.delete(key);
  }
}

/** Where a request comes from. One connection to the internet has at least 2^64 addresses of the newer kind (IPv6), so there the first half counts. */
export function placeOf(ip: string): string {
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (v4) return v4[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.split('::');
  const parts = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    while (parts.length + end.length < 8) parts.push('0');
    parts.push(...end);
  }
  return parts.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':');
}

export const inWords = (seconds: number): string => {
  if (seconds < 60) return seconds === 1 ? 'one second' : `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? 'one minute' : `${minutes} minutes`;
};
