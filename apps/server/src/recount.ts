// The numbers of pages that are stored with scripts and versions. They stand in lists, so they are worked out when something
// is stored. After an update that breaks pages in another way, and after somebody has changed how the pages of a project are
// laid out, they are counted anew here, a little at a time, so that nobody who is writing has to wait for it.
import * as Y from 'yjs';
import { countedAs, FORMAT_PROFILES, HEADING_SPACES, paginate, getProfile, type PageSetup, type WrappedLine } from '@writers-room/shared';
import { SCRIPT_FORMAT, ScriptDoc } from '@writers-room/shared/script';
import type { Db } from './db';
import { blocksOf, SETUP } from './docs';
import { unpackLines, type VersionLine } from './snapshots';

/** `counted_as` as it should be, for the project `p` in a query: see `countedAs`. */
const SHOULD_BE = `(case ${FORMAT_PROFILES.flatMap((formatProfile) => HEADING_SPACES.map((headingSpace) => `when p.format_profile = '${formatProfile}' and p.heading_space = ${headingSpace} then '${countedAs({ formatProfile, headingSpace })}'`)).join(' ')} end)`;

export class Recounter {
  private again = false;
  private running: Promise<void> | null = null;
  private stopping = false;
  private later: NodeJS.Timeout | null = null;

  /** `done`: told of every project whose versions have other numbers now. */
  constructor(
    private readonly db: Db,
    private readonly log: (message: string, error?: unknown) => void,
    private readonly done: (projectId: string) => void = () => {},
    private readonly retry = 5 * 60_000,
  ) {}

  /** Something may have to be counted anew. Comes back at once. */
  start(): void {
    this.again = true;
    this.running ??= this.run().finally(() => (this.running = null));
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.later) clearTimeout(this.later);
    await this.running;
  }

  private async run(): Promise<void> {
    while (this.again && !this.stopping) {
      this.again = false;
      try {
        // What stands in the list of projects first.
        await this.scripts();
        await this.versions();
      } catch (error) {
        this.log(`The numbers of pages could not all be counted anew. The next try is in ${this.retry / 60_000} minutes.`, error);
        if (this.later) clearTimeout(this.later);
        this.later = setTimeout(() => this.start(), this.retry).unref();
      }
    }
  }

  /** Count, and leave most of the time to everybody else. */
  private async count(lines: readonly Pick<VersionLine, 'element' | 'runs'>[], setup: PageSetup, known?: Map<string, WrappedLine[]>): Promise<number> {
    const started = performance.now();
    const blocks = blocksOf(lines);
    const pages = blocks.every(({ text }) => !text) ? 0 : paginate(blocks, getProfile(setup), known).pages.length;
    await new Promise((resolve) => setTimeout(resolve, 2 * (performance.now() - started)));
    return pages;
  }

  private async scripts(): Promise<void> {
    const { rows } = await this.db.query<{ id: string }>(`select p.id from projects p join project_docs d on d.project_id = p.id where d.format = $1 and d.counted_as is distinct from ${SHOULD_BE} order by p.updated_at desc`, [SCRIPT_FORMAT]);
    for (const { id } of rows) {
      if (this.stopping) return;
      const { rows: found } = await this.db.query<{ state: Buffer; revision: number; setup: PageSetup }>(`select d.state, d.revision, ${SETUP} as setup from projects p join project_docs d on d.project_id = p.id where p.id = $1`, [id]);
      if (!found[0]) continue;
      const { state, revision, setup } = found[0];
      try {
        const doc = new Y.Doc();
        Y.applyUpdate(doc, new Uint8Array(state));
        const count = await this.count(new ScriptDoc(doc).lines, setup);
        // Whoever has stored it in the meantime has counted it, too.
        await this.db.query('update project_docs set page_count = $3, counted_as = $4 where project_id = $1 and revision = $2', [id, revision, count, countedAs(setup)]);
      } catch (error) {
        this.log(`The pages of project ${id} could not be counted anew`, error);
      }
    }
  }

  private async versions(): Promise<void> {
    const { rows: projects } = await this.db.query<{ id: string; setup: PageSetup }>(
      `select p.id, ${SETUP} as setup from projects p where exists (select from snapshots s where s.project_id = p.id and s.lines is not null and s.counted_as is distinct from ${SHOULD_BE}) order by p.updated_at desc`,
    );
    for (const { id: projectId, setup } of projects) {
      // Most lines are the same in all versions of a script.
      const known = new Map<string, WrappedLine[]>();
      const { rows } = await this.db.query<{ id: string }>('select id from snapshots where project_id = $1 and lines is not null and counted_as is distinct from $2 order by created_at desc', [projectId, countedAs(setup)]);
      for (const { id } of rows) {
        // Somebody has changed it once more. That starts a round of its own.
        if (this.stopping || this.again) return;
        const { rows: found } = await this.db.query<{ lines: Buffer }>('select lines from snapshots where id = $1', [id]);
        if (!found[0]) continue;
        try {
          if (known.size > 50_000) known.clear();
          const count = await this.count(await unpackLines(found[0].lines), setup, known);
          await this.db.query('update snapshots set page_count = $2, counted_as = $3 where id = $1', [id, count, countedAs(setup)]);
        } catch (error) {
          this.log(`The pages of version ${id} could not be counted anew`, error);
        }
      }
      this.done(projectId);
    }
  }
}
