import { afterEach, describe, expect, it } from 'vitest';
import { clockOf, dayOf, fileDay, initials, timeAgo, whenOf } from './time';

describe('timeAgo', () => {
  const now = Date.parse('2026-11-18T12:00:00Z');
  it('rounds sensibly', () => {
    expect(timeAgo('2026-11-18T11:59:50Z', now)).toBe('just now');
    expect(timeAgo('2026-11-18T11:45:00Z', now)).toBe('15 min ago');
    expect(timeAgo('2026-11-18T09:00:00Z', now)).toBe('3 h ago');
    expect(timeAgo('2026-11-16T12:00:00Z', now)).toBe('2 d ago');
  });
});

describe('the day in the name of a file', () => {
  it('goes by the clock on the wall', () => {
    const late = new Date(2026, 11, 3, 23, 5).toISOString();
    expect([fileDay(late), fileDay(late, true)]).toEqual(['2026-12-03', '2026-12-03 23.05']);
  });
});

describe('the day and the time of something', () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  /** A moment by the clock on the wall. */
  const at = (...when: [number, number, number, number, number, number?]) => new Date(...when).toISOString();
  const now = new Date(2026, 11, 23, 0, 10).getTime();

  it('says today and yesterday by the clock of whoever reads it, not by how many hours have passed', () => {
    expect(dayOf(at(2026, 11, 23, 0, 5), now)).toBe('Today');
    expect(dayOf(at(2026, 11, 22, 23, 55), now)).toBe('Yesterday');
    expect(dayOf(at(2026, 11, 22, 0, 0), now)).toBe('Yesterday');
    expect(dayOf(at(2026, 11, 21, 23, 59), now)).toBe('Monday 21 December');
    process.env.TZ = 'America/Los_Angeles';
    expect(dayOf('2026-12-23T05:00:00Z', Date.parse('2026-12-23T20:00:00Z'))).toBe('Yesterday');
    process.env.TZ = 'Asia/Tokyo';
    expect(dayOf('2026-12-23T05:00:00Z', Date.parse('2026-12-23T20:00:00Z'))).toBe('Yesterday');
    expect(dayOf('2026-12-22T14:00:00Z', Date.parse('2026-12-23T20:00:00Z'))).toBe('Tuesday 22 December');
  });
  it('adds the year when it is another one', () => {
    expect(dayOf(at(2025, 11, 21, 14, 5), now)).toBe('Sunday 21 December 2025');
    expect(whenOf(at(2025, 11, 21, 14, 5), false, now)).toMatch(/^21 December 2025, \d+:05/);
    expect(dayOf(at(2025, 11, 31, 14, 5), new Date(2026, 0, 1, 9, 0).getTime())).toBe('Yesterday');
  });
  it('is not mistaken when the clocks have changed', () => {
    process.env.TZ = 'Europe/Berlin';
    // On 25 October 2026 a day has 25 hours, on 29 March it has 23.
    expect(dayOf(at(2026, 9, 25, 0, 1), new Date(2026, 9, 26, 23, 59).getTime())).toBe('Yesterday');
    expect(dayOf(at(2026, 9, 24, 23, 59), new Date(2026, 9, 26, 0, 1).getTime())).toBe('Saturday 24 October');
    expect(dayOf(at(2026, 2, 28, 23, 59), new Date(2026, 2, 30, 0, 1).getTime())).toBe('Saturday 28 March');
    expect(dayOf(at(2026, 2, 29, 0, 1), new Date(2026, 2, 30, 0, 1).getTime())).toBe('Yesterday');
  });
  it('says the seconds only when they are needed', () => {
    const [a, b] = [at(2026, 11, 21, 14, 5, 7), at(2026, 11, 21, 14, 5, 9)];
    expect(clockOf(a)).toBe(clockOf(b));
    expect(clockOf(a)).toMatch(/^\d+:05(\s[AP]M)?$/);
    expect(clockOf(a, true)).toMatch(/^\d+:05:07(\s[AP]M)?$/);
    expect(whenOf(a, false, now)).toBe(`21 December, ${clockOf(a)}`);
    expect(whenOf(at(2026, 11, 22, 14, 5), false, now)).toBe(`yesterday, ${clockOf(a)}`);
  });
});

describe('initials', () => {
  it('uses first and last name', () => {
    expect(initials('Amadin Idu')).toBe('AI');
    expect(initials('aaron')).toBe('A');
    expect(initials('  ')).toBe('?');
  });
});
