import { describe, expect, it } from 'vitest';
import { EMPTY_TITLE_PAGE, type SnapshotDetail, type SnapshotSummary } from '@writers-room/shared';
import { clockOf } from '../lib/time';
import { aboutPages, goBackQuestion, snapshotLabel, snapshotName, wentBack } from './names';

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

it('says what there is to see in a version', () => {
  expect([aboutPages(104, true), aboutPages(1, false), aboutPages(0, true), aboutPages(0, false)]).toEqual(['104 pages and a title page.', '1 page.', 'Only a title page is written in it.', 'Nothing is written in it.']);
});

describe('the question before going back', () => {
  const [written, today] = [{ ...EMPTY_TITLE_PAGE, title: 'The Long Night' }, { ...EMPTY_TITLE_PAGE, title: 'The Longer Night' }];
  const ask = (titlePage: SnapshotDetail['titlePage'], now_: SnapshotDetail['titlePage']) => goBackQuestion({ ...version({ kind: 'named', name: 'Draft 2' }), blocks: [], lines: [], titlePage }, now_, now);
  const [before, after] = [`Restore Draft 2 (21 December, ${time})? Everybody in the project gets this version.`, ' What is in the script now stays in History, under \u201cBefore restore\u201d.'];

  it('says that the title page comes back, or stays', () => {
    expect(ask(written, today)).toBe(`${before} Its title page comes back as well.${after}`);
    expect(ask(null, today)).toBe(`${before} The title page stays as it is today, because this version is from before there was one.${after}`);
  });
  it('says so when that empties it', () => {
    expect(ask(EMPTY_TITLE_PAGE, today)).toBe(`${before} Its title page was empty, so what is on the title page now goes as well.${after}`);
  });
  it('does not speak of it when there is none', () => {
    for (const nothing of [null, EMPTY_TITLE_PAGE]) expect(ask(nothing, null)).toBe(before + after);
    expect(ask(null, EMPTY_TITLE_PAGE)).toBe(before + after);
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
