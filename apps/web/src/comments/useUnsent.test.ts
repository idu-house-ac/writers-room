import { describe, expect, it } from 'vitest';
import type { CommentThread } from '@writers-room/shared';
import { isUnsent, orphans, placeAt, unsentIn, type Field, type Written } from './useUnsent';

const words = (text: string, was?: string): Written => ({ text, mentions: [], was });
const on = (at: string, quotedText: string) => ({ anchorStart: `${at}1`, anchorEnd: `${at}2`, quotedText });
const thread = (id: string, ...comments: string[]) => ({ id, comments: comments.map((c) => ({ id: c })) }) as CommentThread;

it('counts as unsent what somebody has written, and not an empty field or a comment as it was', () => {
  expect([words(''), words('  \n'), words('Yes', 'Yes'), words('Yes'), words('Yes!', 'Yes')].map(isUnsent)).toEqual([false, false, false, true, true]);
  const fields = new Map<Field, Written>([
    ['new', words('How many?')],
    ['reply:t', words(' ')],
    ['edit:c', words('Seven', 'Six')],
  ]);
  expect(unsentIn(fields)).toBe('How many?\n\nSeven');
});

describe('a new comment that is begun on other words', () => {
  const boxes = { ...on('a', 'boxes'), moved: false };
  it('says so when something is written already', () => {
    expect(placeAt(on('b', 'rain'), boxes, words('How many?'))).toEqual({ ...on('b', 'rain'), moved: true });
    expect(placeAt(on('c', 'mug'), { ...on('b', 'rain'), moved: true }, words('How many?')).moved).toBe(true);
  });
  it('does not when there is nothing written, or when the words are the same', () => {
    expect(placeAt(on('b', 'rain'), boxes, words('')).moved).toBe(false);
    expect(placeAt(on('a', 'boxes'), boxes, words('How many?')).moved).toBe(false);
    expect(placeAt(on('b', 'rain'), null, undefined).moved).toBe(false);
  });
});

it('finds what was being written for a comment that somebody has deleted', () => {
  const fields = new Map<Field, Written>((['new', 'reply:t', 'reply:gone', 'edit:c', 'edit:d'] as const).map((field) => [field, words('x')]));
  expect(orphans(fields, [thread('t', 'c')])).toEqual(['reply:gone', 'edit:d']);
});
