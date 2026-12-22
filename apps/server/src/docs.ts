// The stored script of a project: one Yjs document as binary (see @writers-room/shared/script).
import * as Y from 'yjs';
import { getProfile, paginate, type FormatProfileId, type ScriptBlock } from '@writers-room/shared';
import { newLineId, Pen, runsText, SCRIPT_FORMAT, ScriptDoc, type ScriptLine } from '@writers-room/shared/script';
import type { Queryable } from './db';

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
  profile: FormatProfileId;
}

export async function loadScript(db: Queryable, projectId: string): Promise<StoredScript> {
  const { rows } = await db.query<{ crdt_state: Buffer; edition: string; format: number; format_profile: FormatProfileId }>(
    'select d.crdt_state, d.edition, d.format, p.format_profile from project_docs d join projects p on p.id = d.project_id where d.project_id = $1',
    [projectId],
  );
  const row = rows[0];
  if (row?.format !== SCRIPT_FORMAT) throw new Error(row ? `The script of project ${projectId} is stored in format ${row.format}` : `There is no project ${projectId}`);
  return { state: new Uint8Array(row.crdt_state), edition: row.edition, profile: row.format_profile };
}

/** Says false when this edition of the script is not there any more. `pageCount` null = not known, leave it. */
export async function storeScript(db: Queryable, projectId: string, edition: string, state: Uint8Array, pageCount: number | null, editor: string | null): Promise<boolean> {
  const { rowCount } = await db.query(
    `with doc as (
       update project_docs set crdt_state = $3, page_count = coalesce($4, page_count), updated_at = now()
        where project_id = $1 and edition = $2 returning project_id)
     update projects p set updated_at = now(), updated_by = coalesce($5, p.updated_by) from doc where p.id = doc.project_id`,
    [projectId, edition, Buffer.from(state), pageCount, editor],
  );
  return rowCount === 1;
}
