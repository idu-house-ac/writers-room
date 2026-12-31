// The stored script of a project: one Yjs document as binary (see @writers-room/shared/script).
import * as Y from 'yjs';
import { countedAs, getProfile, paginate, USUAL_CREDIT, type PageSetup, type ScriptBlock, type TitlePage, type WrittenBy } from '@writers-room/shared';
import { newLineId, Pen, runsText, SCRIPT_FORMAT, ScriptDoc, type ScriptLine } from '@writers-room/shared/script';
import type { Queryable } from './db';
import { conflict } from './errors';

type Line = Pick<ScriptLine, 'element' | 'runs'>;

export const blocksOf = (lines: readonly Line[]): ScriptBlock[] => lines.map(({ element, runs }) => ({ type: element, text: runsText(runs) }));

export function pageCountOf(lines: readonly Line[], setup: PageSetup): number {
  const blocks = blocksOf(lines);
  return blocks.every((block) => !block.text) ? 0 : paginate(blocks, getProfile(setup)).pages.length;
}

/** What the title page says about who has written it. Null when it names nobody. */
export const writtenBy = (titlePage: TitlePage | null | undefined): WrittenBy | null => (titlePage?.authors.trim() ? { credit: titlePage.credit.trim() || USUAL_CREDIT, authors: titlePage.authors.trim() } : null);

/** A new document that holds these lines and this title page and nothing else: no history, no lines that were taken out. */
export function newScript(lines: readonly (Line & { id?: string })[], titlePage?: TitlePage | null): ScriptDoc {
  const script = new ScriptDoc(new Y.Doc());
  script.doc.transact(() => new Pen(script, null, 'placed').rewrite(lines.map(({ id, element, runs }) => ({ id: id || newLineId(), element, runs }))));
  if (titlePage) script.setTitlePage(titlePage);
  return script;
}

export const stateOf = (script: ScriptDoc): Uint8Array => Y.encodeStateAsUpdate(script.doc);

/** The page setup of the project `p`, in a query. */
export const SETUP = `json_build_object('formatProfile', p.format_profile, 'headingSpace', p.heading_space)`;

export interface StoredScript {
  state: Uint8Array;
  edition: string;
  /** How often it has been stored. */
  revision: number;
  setup: PageSetup;
}

export async function findScript(db: Queryable, projectId: string): Promise<StoredScript | null> {
  const { rows } = await db.query<{ state: Buffer; edition: string; revision: number; format: number; setup: PageSetup }>(
    `select d.state, d.edition, d.revision, d.format, ${SETUP} as setup from project_docs d join projects p on p.id = d.project_id where d.project_id = $1`,
    [projectId],
  );
  const row = rows[0];
  if (!row) return null;
  if (row.format !== SCRIPT_FORMAT) throw conflict('This script could not be converted to the present version, so it cannot be opened right now. Nothing in it is lost.', 'not_converted');
  return { state: new Uint8Array(row.state), edition: row.edition, revision: row.revision, setup: row.setup };
}

export async function loadScript(db: Queryable, projectId: string): Promise<StoredScript> {
  const found = await findScript(db, projectId);
  if (!found) throw new Error(`There is no project ${projectId}`);
  return found;
}

/**
 * Store a script in the place of the revision that it is based on. `about` null = not known, leave it.
 * When there is another one in the database by now, nothing is stored and this says what is there: null
 * when this edition of the script is gone.
 */
/** The page setup of the project is that of whoever has stored it last, and can be another one than somebody has counted with. */
export interface Stored {
  setup: PageSetup;
}

/** What the list of projects says about a script. */
export interface About {
  pages: number;
  /** What they were counted with. */
  setup: PageSetup;
  writtenBy: WrittenBy | null;
}

export async function storeScript(
  db: Queryable,
  projectId: string,
  { edition, revision }: Pick<StoredScript, 'edition' | 'revision'>,
  state: Uint8Array,
  about: About | null,
  editor: string | null,
): Promise<Stored | StoredScript | null> {
  const { rows } = await db.query<Stored>(
    `with doc as (
       update project_docs set state = $4, revision = revision + 1, page_count = coalesce($5, page_count), counted_as = coalesce($7, counted_as),
              written_by = case when $5::int is null then written_by else $8::jsonb end, updated_at = now()
        where project_id = $1 and edition = $2 and revision = $3 returning project_id)
     update projects p set updated_at = now(), updated_by = coalesce($6, p.updated_by) from doc where p.id = doc.project_id returning ${SETUP} as setup`,
    [projectId, edition, revision, Buffer.from(state), about?.pages ?? null, editor, about && countedAs(about.setup), about?.writtenBy ? JSON.stringify(about.writtenBy) : null],
  );
  if (rows[0]) return rows[0];
  const there = await findScript(db, projectId);
  return there?.edition === edition ? there : null;
}
