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
}

/** The fields for writing: one for a new comment, one in each thread for a reply, one for each comment that is changed. */
export type Field = 'new' | `reply:${string}` | `edit:${string}`;

/** Which words the new comment is about. */
export interface Place extends Anchors {
  /** It was begun on other words. */
  moved: boolean;
}

export const NOTHING: Written = { text: '', mentions: [] };

export const isUnsent = ({ text, was }: Written): boolean => text.trim() !== '' && text !== was;

/** Everything in these fields that has not been sent. */
export const unsentIn = (fields: ReadonlyMap<Field, Written>): string => [...fields.values()].filter(isUnsent).map(({ text }) => text).join('\n\n');

/** Another place for the new comment. What has been written of it stays. */
export function placeAt(next: Anchors, before: Place | null, written: Written | undefined): Place {
  if (!before || !written || !isUnsent(written)) return { ...next, moved: false };
  return { ...next, moved: before.moved || before.anchorStart !== next.anchorStart || before.anchorEnd !== next.anchorEnd };
}

/** What is still being written to a thread, or in a comment, that somebody has deleted in the meantime. */
export function orphans(fields: ReadonlyMap<Field, Written>, threads: readonly CommentThread[]): Field[] {
  const there = new Set<string>(['new', ...threads.flatMap((t) => [`reply:${t.id}`, ...t.comments.map((c) => `edit:${c.id}`)])]);
  return [...fields.keys()].filter((field) => !there.has(field));
}

/**
 * What is half-written in the comments. It is kept here and not in the panel, so that closing the panel or looking at the
 * history does not lose it. `halfWritten` always holds the same, for whoever has to close the script.
 */
export function useUnsent(halfWritten: { current: string }) {
  const [fields, setFields] = useState<ReadonlyMap<Field, Written>>(new Map());
  const [place, setPlace] = useState<Place | null>(null);
  /** The field that somebody has just opened. It takes the keyboard. */
  const [fresh, setFresh] = useState<Field | null>(null);

  const write = useCallback((field: Field, written: Written) => setFields((now) => new Map(now).set(field, written)), []);
  const open = useCallback((field: Field, written: Written = NOTHING) => {
    // An empty field that was opened before goes away again.
    setFields((now) => new Map([...now].filter(([other, words]) => other === field || other === 'new' || isUnsent(words))).set(field, now.get(field) ?? written));
    setFresh(field);
  }, []);
  /** It has been sent, or nobody wants it any more. */
  const drop = useCallback((field: Field) => {
    setFields((now) => new Map([...now].filter(([other]) => other !== field)));
    if (field === 'new') setPlace(null);
  }, []);
  /** Begin a comment on these words, or go on with the one that is half-written there. */
  const written = useRef(fields);
  written.current = fields;
  const begin = useCallback(
    (on: Anchors) => {
      setPlace((before) => placeAt(on, before, written.current.get('new')));
      open('new');
    },
    [open],
  );
  const taken = useCallback(() => setFresh(null), []);

  const text = useMemo(() => unsentIn(fields), [fields]);
  useEffect(() => void (halfWritten.current = text), [halfWritten, text]);
  return { fields, place, fresh, text, write, open, drop, begin, taken };
}

export type Unsent = ReturnType<typeof useUnsent>;
