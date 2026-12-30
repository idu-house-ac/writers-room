// Until December 2026 a script was stored as one Yjs element per line (format 1). When the server
// starts, everything that is still stored like that is converted once: scripts, the places of their
// comments, and the versions in the history. All that knows about format 1 is in here.
import { readdir } from 'node:fs/promises';
import * as Y from 'yjs';
import { countedAs, ELEMENT_TYPES, type ElementType, type PageSetup } from '@writers-room/shared';
import { countIds, idAt, idToText, MARKS, pushRun, runsText, SCRIPT_FORMAT, type ScriptDoc, type TextRun } from '@writers-room/shared/script';
import { SettingsError } from './config';
import { migrate, MIGRATIONS_DIR, patiently, withTransaction, type Db, type Queryable } from './db';
import { newScript, pageCountOf, SETUP, stateOf } from './docs';
import { hashOf, packLines } from './snapshots';

interface OldLine {
  element: ElementType;
  runs: TextRun[];
}

const elementOf = (name: string): ElementType => ((ELEMENT_TYPES as readonly string[]).includes(name) ? (name as ElementType) : 'action');

const fragmentOf = (doc: Y.Doc) => doc.getXmlFragment('script');

/** The pieces of text of a line; there is hardly ever more than one. */
const textsOf = (line: unknown): Y.XmlText[] => (line instanceof Y.XmlElement ? line.toArray().filter((part) => part instanceof Y.XmlText) : []);

export function linesOfOldScript(doc: Y.Doc): OldLine[] {
  return fragmentOf(doc)
    .toArray()
    .filter((line) => line instanceof Y.XmlElement)
    .map((line) => {
      const runs: TextRun[] = [];
      for (const text of textsOf(line)) {
        for (const { insert, attributes } of text.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
          if (typeof insert === 'string') pushRun(runs, insert, MARKS.filter((mark) => attributes?.[mark]));
        }
      }
      return { element: elementOf(line.nodeName), runs };
    });
}

export interface OldNode {
  type: string;
  text?: string;
  marks?: { type: string }[];
  content?: OldNode[];
}

/** A version in the history was the JSON of the editor's document. */
export function linesOfOldVersion(content: OldNode): OldLine[] {
  return (content.content ?? []).map((line) => {
    const runs: TextRun[] = [];
    for (const { text, marks = [] } of line.content ?? []) if (text) pushRun(runs, text, MARKS.filter((mark) => marks.some(({ type }) => type === mark)));
    return { element: elementOf(line.type), runs };
  });
}

/** Where an old comment began or ended: the line and the offset in it. */
function oldPlace(doc: Y.Doc, anchor: string): [row: number, offset: number] | null {
  try {
    const place = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(new Uint8Array(Buffer.from(anchor, 'base64'))), doc);
    if (!place || place.type._item?.deleted) return null;
    const { type, index } = place;
    const lines = fragmentOf(doc).toArray();
    if (type === (fragmentOf(doc) as Y.AbstractType<unknown>)) return [index, 0];
    const row = lines.findIndex((line) => line === type || textsOf(line).includes(type as Y.XmlText));
    if (row < 0) return null;
    const texts = textsOf(lines[row]);
    const before = lines[row] === type ? texts.slice(0, index) : texts.slice(0, texts.indexOf(type as Y.XmlText));
    return [row, before.reduce((n, text) => n + text.length, lines[row] === type ? 0 : index)];
  } catch {
    return null;
  }
}

/** The first and last letter between two places, or null when there is none. */
function letters(script: ScriptDoc, from: readonly [number, number] | null, to: readonly [number, number] | null): [string, string] | null {
  if (!from || !to) return null;
  const { lines } = script;
  let [row, offset] = from;
  while (lines[row] && offset >= countIds(lines[row]!.ids)) [row, offset] = [row + 1, 0];
  let [lastRow, end] = to;
  while (lastRow > 0 && end === 0) end = countIds(lines[--lastRow]?.ids ?? []);
  if (row > lastRow || (row === lastRow && offset >= end)) return null;
  const [first, last] = [idAt(lines[row]?.ids ?? [], offset), idAt(lines[lastRow]?.ids ?? [], end - 1)];
  return first && last && [idToText(first), idToText(last)];
}

const reading = (lines: readonly { element: ElementType; runs: readonly TextRun[] }[]) => lines.map(({ element, runs }) => `${element} ${runsText(runs)}`).join('\n');

export function convertScript(state: Uint8Array): { old: Y.Doc; script: ScriptDoc } {
  const old = new Y.Doc();
  Y.applyUpdate(old, state);
  const lines = linesOfOldScript(old);
  const script = newScript(lines);
  if (reading(script.lines) !== reading(lines)) throw new Error('the converted script does not read the same');
  return { old, script };
}

async function convertProject(db: Queryable, projectId: string): Promise<void> {
  const { rows } = await db.query<{ state: Buffer; setup: PageSetup }>(
    `select d.state, ${SETUP} as setup from project_docs d join projects p on p.id = d.project_id where d.project_id = $1 and abs(d.format) = 1 for update of d`,
    [projectId],
  );
  if (!rows[0]) return;
  const { state, setup } = rows[0];
  const { old, script } = convertScript(new Uint8Array(state));

  const { rows: threads } = await db.query<{ id: string; anchor_start: string; anchor_end: string }>('select id, anchor_start, anchor_end from comment_threads where project_id = $1', [projectId]);
  for (const { id, anchor_start, anchor_end } of threads) {
    const [first, last] = letters(script, oldPlace(old, anchor_start), oldPlace(old, anchor_end)) ?? ['', ''];
    await db.query('update comment_threads set anchor_start = $2, anchor_end = $3 where id = $1', [id, first, last]);
  }

  const { rows: versions } = await db.query<{ id: string }>('select id from snapshots where project_id = $1 and lines is null', [projectId]);
  for (const { id } of versions) {
    const { rows: found } = await db.query<{ content: OldNode }>('select content from snapshots where id = $1', [id]);
    const lines = linesOfOldVersion(found[0]!.content);
    await db.query('update snapshots set lines = $2, content_hash = $3, content = null, crdt_snapshot = null where id = $1', [id, await packLines(lines), hashOf({ lines, titlePage: null })]);
  }

  await db.query('insert into project_docs_v1 (project_id, state) values ($1, $2)', [projectId, state]);
  await db.query('update project_docs set state = $2, page_count = $3, format = $4, counted_as = $5, edition = gen_random_uuid() where project_id = $1', [
    projectId,
    Buffer.from(stateOf(script)),
    pageCountOf(script.lines, setup),
    SCRIPT_FORMAT,
    countedAs(setup),
  ]);
}

/**
 * What a server does with the database before anything else. Of two that start at the same time, the
 * second one waits until the first is done with it.
 */
export async function prepareDatabase(db: Db, log: (message: string) => void): Promise<void> {
  const client = await db.connect();
  try {
    await client.query(patiently(`select pg_advisory_lock(hashtext('writers-room: prepare'))`));
    await assertNotNewer(db);
    const applied = await migrate(db);
    if (applied.length) log(`Applied migrations: ${applied.join(', ')}`);
    await convertScripts(db, log);
  } finally {
    // The lock ends with its connection.
    client.release(true);
  }
}

/**
 * An older version of the app must not run on the database of a newer one. It would not know that an account is closed, for
 * example, and let that person in.
 */
export async function assertNotNewer(db: Queryable): Promise<void> {
  const { rows: there } = await db.query(`select to_regclass('schema_migrations') as there`);
  if (!there[0].there) return;
  const files = new Set(await readdir(MIGRATIONS_DIR));
  const { rows } = await db.query<{ name: string }>('select name from schema_migrations order by name');
  const unknown = rows.map((row) => row.name).filter((name) => !files.has(name));
  if (unknown.length) throw new SettingsError([`The database belongs to a newer version of Writers Room than this one (${unknown.join(', ')}). Install the newer one, or put back the backup from before it was installed.`]);
}

/** Convert what is still stored in format 1. A script that cannot be converted stays as it is; the others are not held up by it. */
export async function convertScripts(db: Db, log: (message: string) => void): Promise<void> {
  // The version before may have made projects while this one was already starting. They have no script yet.
  await db.query('insert into project_docs (project_id) select id from projects on conflict do nothing');
  const { rows } = await db.query<{ project_id: string }>('select project_id from project_docs where abs(format) = 1 order by updated_at desc');
  for (const [i, { project_id: id }] of rows.entries()) {
    try {
      await withTransaction(db, (tx) => convertProject(tx, id));
      log(`Script ${i + 1} of ${rows.length} is stored in the new way.`);
    } catch (error) {
      log(`The script of project ${id} could not be converted: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    }
  }
}

/**
 * After a backup was put back: a script in it that this version cannot convert must not keep all the others away. It is marked
 * as known (its format is negative), so that `GET /api/health` does not complain about it any more. It still cannot be opened,
 * Administrators still hear about it, and every start tries it again. Returns the titles.
 */
export async function skipUnconverted(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ title: string }>(
    'update project_docs d set format = -d.format from projects p where p.id = d.project_id and d.format > 0 and d.format < $1 returning p.title',
    [SCRIPT_FORMAT],
  );
  return rows.map(({ title }) => title.replace(/\s+/g, ' '));
}

/**
 * A copy of a script in format 1 that somebody's browser still had. Its lines, if it has words that
 * never reached the server, otherwise null.
 */
export async function unsentLinesOf(db: Queryable, projectId: string, update: Uint8Array): Promise<OldLine[] | null> {
  const { rows } = await db.query<{ state: Buffer }>('select state from project_docs_v1 where project_id = $1', [projectId]);
  const doc = new Y.Doc();
  if (rows[0]) Y.applyUpdate(doc, new Uint8Array(rows[0].state));
  const before = linesOfOldScript(doc);
  Y.applyUpdate(doc, update);
  const lines = linesOfOldScript(doc);
  return hashOf({ lines, titlePage: null }) === hashOf({ lines: before, titlePage: null }) || !runsText(lines.flatMap(({ runs }) => runs)).trim() ? null : lines;
}
