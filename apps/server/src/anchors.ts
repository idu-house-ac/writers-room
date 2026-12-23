// Comments whose words are gone. Often they are in the script again somewhere, because they were cut
// and pasted, or typed again. Then the comment belongs to them there, for everybody.
import * as Y from 'yjs';
import { countIds, findPlace, findStretch, idFromText, idToText, lastId, runsText, sliceIds, type IdRun, type ScriptDoc } from '@writers-room/shared/script';
import type { Queryable } from './db';

/** Shorter words can stand somewhere else by accident. They only count close to where they were. */
const LONG = 12;
const NEAR_LINES = 10;

interface Thread {
  id: string;
  anchor_start: string;
  anchor_end: string;
  quoted_text: string;
}

/** The letters that a script had at some moment: up to which number, for everybody who has written in it. */
type Letters = ReadonlyMap<number, number>;

const lettersOf = (script: ScriptDoc): Letters => Y.decodeStateVector(Y.encodeStateVector(script.doc));

const countNew = (ids: readonly IdRun[], had: Letters): number =>
  ids.reduce((n, [client, clock, length]) => n + Math.min(length, Math.max(0, clock + length - (had.get(client) ?? 0))), 0);

/**
 * The first and last letter of these words, if they are in the script exactly once. Where they stood
 * already when the script had the letters `had`, they are not meant: most of the letters must be newer.
 */
export function findQuote(script: ScriptDoc, quote: string, near: number | null, had: Letters): [string, string] | null {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const { lines } = script;
  const starts: number[] = [];
  let text = '';
  for (const line of lines) {
    starts.push(text.length);
    text += `${runsText(line.runs)}\n`;
  }
  // Quotes are kept the way the page showed them, so capitals and line breaks can be different.
  const like = new RegExp(words.map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\s+'), 'giu');
  const found = [...text.matchAll(like)].flatMap(({ index, 0: { length } }) => {
    const row = starts.findLastIndex((start) => start <= index);
    const ids = lines.slice(row).flatMap((line, i) => (starts[row + i]! < index + length ? sliceIds(line.ids, index - starts[row + i]!, index + length - starts[row + i]!) : []));
    return countNew(ids, had) * 2 > countIds(ids) ? { row, length, ids } : [];
  });
  if (found.length !== 1) return null;
  const [{ row, length, ids }] = found as [(typeof found)[0]];
  if (length < LONG && (near === null || Math.abs(row - near) > NEAR_LINES)) return null;
  return [idToText([ids[0]![0], ids[0]![1]]), idToText(lastId(ids)!)];
}

/** Looks after the comments of a script. */
export class CommentKeeper {
  /** For every comment whose words are gone: the letters there were when they were last seen, or when it was put there. */
  private readonly lost = new Map<string, Letters>();
  /** The letters there were at the last look. */
  private had: Letters;

  constructor(private readonly script: ScriptDoc) {
    this.had = lettersOf(script);
  }

  /** A comment was put somewhere. Its words are there now, so what reads the same in other places is not meant. */
  placed(id: string): void {
    this.lost.set(id, lettersOf(this.script));
  }

  /** Says whether there was anything to change. */
  async look(db: Queryable, projectId: string): Promise<boolean> {
    const { script, lost } = this;
    const now = lettersOf(script);
    const { rows } = await db.query<Thread>('select id, anchor_start, anchor_end, quoted_text from comment_threads where project_id = $1', [projectId]);
    let changed = false;
    for (const thread of rows) {
      const [first, last] = [idFromText(thread.anchor_start), idFromText(thread.anchor_end)];
      if (first && last && findStretch(script, first, last)) {
        lost.delete(thread.id);
        continue;
      }
      // Words that have not arrived here yet are not gone.
      if ([first, last].some((letter) => letter && (now.get(letter[0]) ?? 0) <= letter[1])) continue;
      const had = lost.get(thread.id) ?? this.had;
      lost.set(thread.id, had);
      const place = first && findPlace(script, first, 'before');
      const found = findQuote(script, thread.quoted_text, place && script.lines.findIndex(({ id }) => id === place.line), had);
      if (!found) continue;
      // Somebody may have attached it by hand in the meantime.
      await db.query('update comment_threads set anchor_start = $3, anchor_end = $4 where id = $1 and anchor_start = $2', [thread.id, thread.anchor_start, ...found]);
      lost.delete(thread.id);
      changed = true;
    }
    this.had = now;
    return changed;
  }
}
