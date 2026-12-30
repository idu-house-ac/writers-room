import { describe, expect, it } from 'vitest';
import type { CommentThread } from '@writers-room/shared';
import { isUnsent, newOne, orphans, placeAt, unsentIn, worthKeeping, type Field, type Written } from './useUnsent';

const words = (text: string, was?: string): Written => ({ text, mentions: [], was });
const on = (at: string, quotedText: string) => ({ anchorStart: `${at}1`, anchorEnd: `${at}2`, quotedText });
const thread = (id: string, ...comments: string[]) => ({ id, comments: comments.map((c) => ({ id: c })) }) as CommentThread;

it('counts as unsent what somebody has written, and not an empty field or a comment as it was', () => {
  expect([words(''), words('  \n'), words('Yes', 'Yes'), words('Yes'), words('Yes!', 'Yes')].map(isUnsent)).toEqual([false, false, false, true, true]);
  const fields = new Map<Field, Written>([
    ['new:1', words('How many?')],
    ['reply:t', words(' ')],
    ['edit:c', words('Seven', 'Six')],
  ]);
  expect(unsentIn(fields)).toBe('How many?\n\nSeven');
});

it('keeps what is written, and a new comment for its place, when the comments are closed', () => {
  const fields = new Map<Field, Written>([
    ['new:1', words('')],
    ['reply:t', words(' ')],
    ['reply:u', words('Seven')],
    ['edit:c', words('Six', 'Six')],
    ['edit:d', words('Seven', 'Six')],
    ['edit:e', { ...words('Eight', 'Six'), sending: true }],
  ]);
  expect([...worthKeeping(fields).keys()]).toEqual(['new:1', 'reply:u', 'edit:d', 'edit:e']);
});

describe('a new comment that is begun on other words', () => {
  const boxes = (text: string): Written => ({ ...words(text), place: { ...on('a', 'boxes'), moved: false } });
  it('says so when something is written already', () => {
    expect(placeAt(on('b', 'rain'), boxes('How many?'))).toEqual({ ...on('b', 'rain'), moved: true });
    expect(placeAt(on('c', 'mug'), { ...words('How many?'), place: { ...on('b', 'rain'), moved: true } }).moved).toBe(true);
  });
  it('does not when there is nothing written, or when the words are the same', () => {
    expect(placeAt(on('b', 'rain'), boxes('')).moved).toBe(false);
    expect(placeAt(on('a', 'boxes'), boxes('How many?')).moved).toBe(false);
    expect(placeAt(on('b', 'rain'), words('')).moved).toBe(false);
  });
  it('is the one that is open, unless that has been sent, whether or not it has arrived', () => {
    const sending = { ...boxes('How many?'), sending: true };
    expect(newOne(new Map<Field, Written>([['reply:t', words('Seven')]]))).toBeUndefined();
    expect(newOne(new Map<Field, Written>([['new:1', sending]]))).toBeUndefined();
    expect(newOne(new Map<Field, Written>([['new:1', sending], ['new:2', boxes('')], ['reply:t', words('Seven')]]))).toBe('new:2');
    // One that could not be sent waits there about its own words.
    expect(newOne(new Map<Field, Written>([['new:1', { ...boxes('How many?'), error: 'No connection' }], ['new:2', sending]]))).toBeUndefined();
  });
});

it('finds what was being written for a comment that somebody has deleted', () => {
  const fields = new Map<Field, Written>((['new:1', 'reply:t', 'reply:gone', 'edit:c', 'edit:d'] as const).map((field) => [field, words('x')]));
  expect(orphans(fields, [thread('t', 'c')])).toEqual(['reply:gone', 'edit:d']);
});
