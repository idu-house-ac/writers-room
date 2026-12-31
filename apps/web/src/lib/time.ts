export function timeAgo(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  const s = Math.round(diff / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} d ago`;
  return shortDay(iso, now);
}

/** "Dec 30", and "Dec 30, 2025" when that is not this year. */
export function shortDay(iso: string | number, now = Date.now()): string {
  const day = new Date(iso);
  return day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(day.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
}

export const DAY_MS = 86_400_000;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** "21 December", and "21 December 2025" when that is not this year. */
function dateOf(date: Date, now: number): string {
  const year = date.getFullYear();
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year === new Date(now).getFullYear() ? '' : ` ${year}`}`;
}

/** The day by the clock of whoever is reading: "Today", "Yesterday" or "Monday 21 December". */
export function dayOf(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  // A day on which the clocks change is an hour longer or shorter.
  const ago = Math.round((midnight(new Date(now)) - midnight(date)) / DAY_MS);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return `${DAYS[date.getDay()]} ${dateOf(date, now)}`;
}

// Made once, because that takes long. History can show thousands of times.
const clocks = { short: new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }), medium: new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' }) };

/** "2026-12-30", by the clock of whoever is here, for the name of a file. `withTime`: "2026-12-30 16.21". */
export function fileDay(iso: string | number = Date.now(), withTime = false): string {
  const at = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}${withTime ? ` ${two(at.getHours())}.${two(at.getMinutes())}` : ''}`;
}

/** "14:05" or "2:05 PM", the way it is written in the language of the browser. */
export const clockOf = (iso: string, seconds = false): string => clocks[seconds ? 'medium' : 'short'].format(new Date(iso));

/** The day and the time in the middle of a sentence: "today, 14:05" or "21 December, 14:05". */
export function whenOf(iso: string, seconds = false, now = Date.now()): string {
  const day = dayOf(iso, now);
  const isNear = day === 'Today' || day === 'Yesterday';
  return `${isNear ? day.toLowerCase() : dateOf(new Date(iso), now)}, ${clockOf(iso, seconds)}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '';
  return (first + last).toUpperCase();
}
