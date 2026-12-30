import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CommentThread } from '@writers-room/shared';
import type { Anchors } from './anchors';

/** Something that is being written in the comments and has not been sent. */
export interface Written {
  text: string;
  /** The ids of those who are mentioned in it. */
  mentions: string[];
  /** What it read like before, when it is a change of a comment. */
  was?: string;
  /** Which words it is about, when it is a new comment. */
  place?: Place;
  /** It is on its way to the server. */
  sending?: boolean;
  /** Why it could not be sent the last time. */
  error?: string;
}

/**
 * The fields for writing: one for each new comment, because the next can be begun while the last is on its way; one in each
 * thread for a reply, one for each comment that is changed.
 */
export type Field = `new:${number}` | `reply:${string}` | `edit:${string}`;
export type Fields = ReadonlyMap<Field, Written>;
export const isNew = (field: Field): boolean => field.startsWith('new:');

/** Which words a new comment is about. */
export interface Place extends Anchors {
  /** It was begun on other words. */
  moved: boolean;
}

export const NOTHING: Written = { text: '', mentions: [] };

export const isUnsent = ({ text, was }: Written): boolean => text.trim() !== '' && text !== was;

/** The same for whoever has to close the script. */
export interface HalfWritten {
  current: string;
  /** All of it is on its way to the server. */
  sending?: boolean;
}

/** Everything in these fields that has not been sent. */
export const unsentIn = (fields: Fields): string => [...fields.values()].filter(isUnsent).map(({ text }) => text).join('\n\n');

/** An empty field, or a comment that has not been changed, goes away again. A new comment keeps the words that it is about. */
export const worthKeeping = (fields: Fields): Fields => new Map([...fields].filter(([field, written]) => isNew(field) || isUnsent(written)));

/** The new comment that somebody goes on with when they press Comment. What is on its way is finished, also when it could not be sent then. */
export const newOne = (fields: Fields): Field | undefined => [...fields].reverse().find(([field, { sending, error }]) => isNew(field) && !sending && !error)?.[0];

/** Another place for a new comment. What has been written of it stays. */
export function placeAt(next: Anchors, written: Written): Place {
  const { place: before } = written;
  if (!before || !isUnsent(written)) return { ...next, moved: false };
  return { ...next, moved: before.moved || before.anchorStart !== next.anchorStart || before.anchorEnd !== next.anchorEnd };
}

/** What is still being written to a thread, or in a comment, that somebody has deleted in the meantime. */
export function orphans(fields: Fields, threads: readonly CommentThread[]): Field[] {
  const there = new Set<string>(threads.flatMap((t) => [`reply:${t.id}`, ...t.comments.map((c) => `edit:${c.id}`)]));
  return [...fields.keys()].filter((field) => !isNew(field) && !there.has(field));
}

/**
 * What is half-written in the comments. It is kept here and not in the panel, so that closing the panel or looking at the
 * history does not lose it. The same goes for whether it is on its way, and for why it could not be sent. `halfWritten`
 * always holds the same words, for whoever has to close the script.
 */
export function useUnsent(halfWritten: HalfWritten) {
  const [fields, setFields] = useState<Fields>(new Map());
  /** The field that somebody has just opened. It takes the keyboard. */
  const [fresh, setFresh] = useState<Field | null>(null);

  /** Nothing happens when the field is gone. */
  const write = useCallback((field: Field, change: Partial<Written>) => {
    setFields((now) => {
      const written = now.get(field);
      return written ? new Map(now).set(field, { ...written, ...change }) : now;
    });
  }, []);
  const open = useCallback((field: Field, written: Written = NOTHING) => {
    setFields((now) => new Map(worthKeeping(now)).set(field, now.get(field) ?? written));
    setFresh(field);
  }, []);
  /** It has been sent, or nobody wants it any more. */
  const drop = useCallback((field: Field) => setFields((now) => new Map([...now].filter(([other]) => other !== field))), []);
  /** The panel has been closed. */
  const closed = useCallback(() => setFields(worthKeeping), []);

  const written = useRef(fields);
  written.current = fields;
  const count = useRef(0);
  /** Begin a comment on these words, or go on with the one that is half-written there. */
  const begin = useCallback(
    (on: Anchors) => {
      const field = newOne(written.current) ?? (`new:${++count.current}` as const);
      const place = placeAt(on, written.current.get(field) ?? NOTHING);
      open(field, { ...NOTHING, place });
      write(field, { place });
    },
    [open, write],
  );
  const taken = useCallback(() => setFresh(null), []);

  const text = useMemo(() => unsentIn(fields), [fields]);
  const sending = [...fields.values()].filter(isUnsent).every((written) => written.sending);
  useEffect(() => void Object.assign(halfWritten, { current: text, sending }), [halfWritten, text, sending]);
  return { fields, fresh, text, write, open, drop, closed, begin, taken };
}

export type Unsent = ReturnType<typeof useUnsent>;
