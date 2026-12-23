// The stored script of a project: one Yjs document as binary (see @writers-room/shared/script).
import * as Y from 'yjs';
import { getProfile, paginate, type FormatProfileId, type ScriptBlock } from '@writers-room/shared';
import { newLineId, Pen, runsText, SCRIPT_FORMAT, ScriptDoc, type ScriptLine } from '@writers-room/shared/script';
import type { Queryable } from './db';
import { conflict } from './errors';

type Line = Pick<ScriptLine, 'element' | 'runs'>;

export const blocksOf = (lines: readonly Line[]): ScriptBlock[] => lines.map(({ element, runs }) => ({ type: element, text: runsText(runs) }));

export function pageCountOf(lines: readonly Line[], profile: FormatProfileId): number {
  const blocks = blocksOf(lines);
  return blocks.every((block) => !block.text) ? 0 : paginate(blocks, getProfile(profile)).pages.length;
}

/** A new document that holds these lines and nothing else: no history, no lines that were taken out. */
export function newScript(lines: readonly (Line & { id?: string })[]): ScriptDoc {
  const script = new ScriptDoc(new Y.Doc());
  script.doc.transact(() => new Pen(script, null, 'placed').rewrite(lines.map(({ id, element, runs }) => ({ id: id || newLineId(), element, runs }))));
  return script;
}

export const stateOf = (script: ScriptDoc): Uint8Array => Y.encodeStateAsUpdate(script.doc);

export interface StoredScript {
  state: Uint8Array;
  edition: string;
  /** How often it has been stored. */
  revision: number;
  profile: FormatProfileId;
}

export async function findScript(db: Queryable, projectId: string): Promise<StoredScript | null> {
  const { rows } = await db.query<{ state: Buffer; edition: string; revision: number; format: number; format_profile: FormatProfileId }>(
    'select d.state, d.edition, d.revision, d.format, p.format_profile from project_docs d join projects p on p.id = d.project_id where d.project_id = $1',
    [projectId],
  );
  const row = rows[0];
  if (!row) return null;
  if (row.format !== SCRIPT_FORMAT) throw conflict('This script could not be converted to the present version, so it cannot be opened right now. Nothing in it is lost.', 'not_converted');
  return { state: new Uint8Array(row.state), edition: row.edition, revision: row.revision, profile: row.format_profile };
}

export async function loadScript(db: Queryable, projectId: string): Promise<StoredScript> {
  const found = await findScript(db, projectId);
  if (!found) throw new Error(`There is no project ${projectId}`);
  return found;
}

/**
 * Store a script in the place of the revision that it is based on. `pageCount` null = not known, leave it.
 * When there is another one in the database by now, nothing is stored and this says what is there: null
 * when this edition of the script is gone.
 */
export async function storeScript(
  db: Queryable,
  projectId: string,
  { edition, revision }: Pick<StoredScript, 'edition' | 'revision'>,
  state: Uint8Array,
  pageCount: number | null,
  editor: string | null,
): Promise<'stored' | StoredScript | null> {
  const { rowCount } = await db.query(
    `with doc as (
       update project_docs set state = $4, revision = revision + 1, page_count = coalesce($5, page_count), updated_at = now()
        where project_id = $1 and edition = $2 and revision = $3 returning project_id)
     update projects p set updated_at = now(), updated_by = coalesce($6, p.updated_by) from doc where p.id = doc.project_id`,
    [projectId, edition, revision, Buffer.from(state), pageCount, editor],
  );
  if (rowCount) return 'stored';
  const there = await findScript(db, projectId);
  return there?.edition === edition ? there : null;
}
