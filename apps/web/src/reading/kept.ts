// What the reading page keeps in this browser: how far somebody has read, and how large they want the letters. Nothing of it goes
// to the server. A script is told by the first part of its address, with which nobody can open it.

export interface Place {
  /** Counted as the sheets lie there, with the title page. */
  sheet: number;
  /** How much of that sheet is above the window, from 0 to 1. */
  part: number;
}

const ID_LENGTH = 32;

/** What the address says, without what a message has added at its end. Nothing in a key is in capitals. */
export const keyIn = (path: string): string => (/^\/read\/([0-9a-z]+)/i.exec(path)?.[1] ?? '').toLowerCase();
export const isReadingPath = (path: string): boolean => /^\/read(?![^/])/i.test(path);

const placeName = (key: string) => `wr-read:${key.slice(0, ID_LENGTH)}`;
const visitName = (key: string) => `wr-opened:${key.slice(0, ID_LENGTH)}`;
const SIZE = 'wr-read-size';

function stored<T>(where: () => Storage, name: string, good: (value: unknown) => value is T): T | null {
  try {
    const value: unknown = JSON.parse(where().getItem(name) ?? 'null');
    return good(value) ? value : null;
  } catch {
    return null;
  }
}
function store(where: () => Storage, name: string, value: unknown): void {
  try {
    where().setItem(name, JSON.stringify(value));
  } catch {
    /* This browser keeps nothing. */
  }
}
const isShare = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;
const isPlace = (value: unknown): value is Place => {
  const { sheet, part } = (value ?? {}) as Partial<Place>;
  return Number.isInteger(sheet) && sheet! >= 0 && isShare(part);
};
const isNumber = (value: unknown): value is number => typeof value === 'number' && value > 0;

export const loadPlace = (key: string): Place | null => stored(() => localStorage, placeName(key), isPlace);
export const storePlace = (key: string, place: Place): void => store(() => localStorage, placeName(key), place);
export const loadSize = (): number | null => stored(() => localStorage, SIZE, isNumber);
export const storeSize = (size: number): void => store(() => localStorage, SIZE, size);

/** A phone keeps a page for weeks. Whoever comes back to it after so long opens the script once more. */
const VISIT_MS = 6 * 60 * 60 * 1000;
export const isNewVisit = (key: string, now = Date.now()): boolean => now - (stored(() => sessionStorage, visitName(key), isNumber) ?? 0) > VISIT_MS;
export const storeVisit = (key: string, now = Date.now()): void => store(() => sessionStorage, visitName(key), now);
