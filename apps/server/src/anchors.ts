// Comments whose words are gone. Often they are in the script again somewhere, because they were cut
// and pasted, or typed again. Then the comment belongs to them there, for everybody.
import { runsText, findPlace, findStretch, idAt, idFromText, idToText, type ScriptDoc } from '@writers-room/shared/script';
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

/** The first and last letter of these words, if they are in the script exactly once. */
export function findQuote(script: ScriptDoc, quote: string, near: number | null): [string, string] | null {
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
  const found = [...text.matchAll(new RegExp(words.map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\s+'), 'giu'))];
  if (found.length !== 1) return null;
  const place = (at: number) => {
    const row = starts.findLastIndex((start) => start <= at);
    return { row, id: idAt(lines[row]!.ids, at - starts[row]!) };
  };
  const [{ index, 0: match }] = found as [RegExpExecArray];
  const [first, last] = [place(index), place(index + match.length - 1)];
  if (!first.id || !last.id) return null;
  if (match.length < LONG && (near === null || Math.abs(first.row - near) > NEAR_LINES)) return null;
  return [idToText(first.id), idToText(last.id)];
}

/** Says whether there was anything to change. */
export async function reattachComments(db: Queryable, projectId: string, script: ScriptDoc): Promise<boolean> {
  const { rows } = await db.query<Thread>('select id, anchor_start, anchor_end, quoted_text from comment_threads where project_id = $1', [projectId]);
  let changed = false;
  for (const thread of rows) {
    const [first, last] = [idFromText(thread.anchor_start), idFromText(thread.anchor_end)];
    if (first && last && findStretch(script, first, last)) continue;
    const place = first && findPlace(script, first, 'before');
    const found = findQuote(script, thread.quoted_text, place && script.lines.findIndex(({ id }) => id === place.line));
    if (!found) continue;
    // Somebody may have attached it by hand in the meantime.
    await db.query('update comment_threads set anchor_start = $3, anchor_end = $4 where id = $1 and anchor_start = $2', [thread.id, thread.anchor_start, ...found]);
    changed = true;
  }
  return changed;
}
