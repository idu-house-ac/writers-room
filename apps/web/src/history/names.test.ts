import { describe, expect, it } from 'vitest';
import type { SnapshotSummary } from '@writers-room/shared';
import { clockOf } from '../lib/time';
import { snapshotLabel, snapshotName, wentBack } from './names';

const now = new Date(2026, 11, 23, 12, 0).getTime();
const version = (change: Partial<SnapshotSummary> = {}): SnapshotSummary => ({
  id: 'a',
  kind: 'auto',
  name: null,
  pageCount: 3,
  createdAt: new Date(2026, 11, 21, 14, 5, 9).toISOString(),
  createdBy: null,
  authors: [],
  ...change,
});
const ben = { id: 'b', name: 'Ben', colour: '#123456', avatarUrl: null };
const time = clockOf(version().createdAt);

describe('the name of a version', () => {
  it('always says the day and the time', () => {
    const versions = [version(), version({ kind: 'named', name: 'Draft 2' }), version({ kind: 'pre_restore' }), version({ kind: 'offline', createdBy: ben })];
    expect(versions.map((v) => snapshotName(v, now))).toEqual([
      `Automatic (21 December, ${time})`,
      `Draft 2 (21 December, ${time})`,
      `Before restore (21 December, ${time})`,
      `Own copy of Ben (21 December, ${time})`,
    ]);
    expect(versions.map((v) => snapshotLabel(v, now))).toEqual([
      `the automatic version (21 December, ${time})`,
      `Draft 2 (21 December, ${time})`,
      `the copy from before a restore (21 December, ${time})`,
      `Ben\u2019s own copy (21 December, ${time})`,
    ]);
  });
  it('is another one for two from the same minute', () => {
    const [a, b] = [9, 48].map((second) => version({ sameMinute: true, createdAt: new Date(2026, 11, 21, 14, 5, second).toISOString() }));
    expect(snapshotName(a!, now)).not.toBe(snapshotName(b!, now));
    expect(snapshotName(a!, now)).toContain(':05:09');
  });
});

describe('what is said when somebody has gone back to a version', () => {
  const draft = version({ kind: 'named', name: 'Draft 2' });
  const where = 'What was there before is in History, under \u201cBefore restore\u201d.';
  it('names the version, and says where the script from before is', () => {
    expect(wentBack({ type: 'restore', by: 'Amadin', version: draft }, now)).toBe(`Amadin went back to Draft 2 (21 December, ${time}). ${where}`);
    expect(wentBack({ type: 'restore', by: 'Amadin', version: draft, before: 'x' }, now)).toBe(`You went back to Draft 2 (21 December, ${time}). ${where}`);
  });
  it('does not speak of History to those who have none', () => {
    expect(wentBack({ type: 'restore', by: 'Amadin', version: null }, now)).toBe('Amadin went back to an earlier version.');
  });
});
