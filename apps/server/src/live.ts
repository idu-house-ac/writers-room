// The scripts that people have open right now. There is one shared document per script, which
// Hocuspocus keeps the same in all browsers over WebSockets at /collab. This decides who is let in
// and for how long, stores what is written and says so when it is stored, and takes the automatic
// versions.
import { Hocuspocus, isTransactionOrigin, OutgoingMessage, type Connection, type Document, type LocalTransactionOrigin } from '@hocuspocus/server';
import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import * as Y from 'yjs';
import { z } from 'zod';
import { can, countedAs, EMPTY_TITLE_PAGE, PAGE_RULES, type LiveMessage, type LiveRefusal, type PageSetup, type Role, type UserSummary } from '@writers-room/shared';
import { isUntidy, Pen, SCRIPT_FORMAT, ScriptDoc, tidy } from '@writers-room/shared/script';
import { CommentKeeper } from './anchors';
import type { Db } from './db';
import { loadScript, pageCountOf, stateOf, storeScript, writtenBy, type About } from './docs';
import { HttpError } from './errors';
import { correctSnapshot, snapshotSummary, takeSnapshot, withIds, type Reading, type Version } from './snapshots';

export interface LiveOptions {
  /** Changes are stored when nobody has written for this long, and at the latest after `maxDebounce`. */
  debounce: number;
  maxDebounce: number;
  /** While somebody is writing, there is an automatic version this often. */
  versionEvery: number;
  /** How often to look whether everybody may still be here, and whether a version is due. */
  checkEvery: number;
  /** How long to wait before storing is tried again, the first time, the second time and so on. */
  retries: readonly number[];
  log: (message: string, error?: unknown) => void;
}

const DEFAULTS: LiveOptions = {
  debounce: 2_000,
  maxDebounce: 10_000,
  versionEvery: 10 * 60_000,
  checkEvery: 60_000,
  retries: [5_000, 10_000, 20_000, 30_000],
  log: (message, error) => console.error(message, ...(error === undefined ? [] : [error])),
};

/** One page that has a script open. */
interface Seat {
  sessionId: string | null;
  user: UserSummary;
  role: Role;
  /** Which script the page knows, see `Room`. */
  edition: string;
  /** The number under which this page says where its caret is. */
  client: number | null;
  /** It has sent everything it had that was not here, and nothing that it has sent since was refused. */
  whole: boolean;
  /** The page asked to hear when everything up to its mark `n` is stored. For that the changes up to `at` must be. */
  marks: { n: number; at: number }[];
  /** The last mark that it was told of. */
  told: number;
  /** It was told that storing does not work. */
  warned: boolean;
}

type Page = Connection<Seat>;

interface Which {
  sessionId?: string;
  userId?: string;
  projectId?: string;
  page?: Page;
}

/** A script that is loaded. */
interface Room {
  /** Another one every time a script is loaded. */
  readonly id: string;
  readonly document: Document;
  readonly script: ScriptDoc;
  readonly edition: string;
  setup: PageSetup;
  /** The one in the database that this is based on. */
  revision: number;
  /** Its changes are counted. This many there have been, and this many are in the database. */
  changes: number;
  stored: number;
  changedAt: number;
  /** Who changed it last. */
  editor: string | null;
  /** How often storing has failed since it last worked. */
  failures: number;
  retry: NodeJS.Timeout | null;
  /** This many were there at the last automatic version. When that was, and who has written since. */
  versioned: number;
  versionAt: number;
  authors: Set<string>;
  /** Who has written since the last version of any kind. */
  since: Set<string>;
  readonly comments: CommentKeeper;
  /** This many were there when its comments were last looked after. */
  commented: number;
}

const MARKS_KEPT = 1_000;
/** The kind of message with which a page sends everything it has that is not here. */
const ALL_IT_HAS = 1;
/** The code with which a page is told to connect again. */
const RESET = { code: 4205, reason: 'Reset Connection' };
const RESTART = { code: 1012, reason: 'Restart' };

/** Tidying changes nothing that anybody sees, and it is only done right before storing. */
const TIDYING: LocalTransactionOrigin = { source: 'local', skipStoreHooks: true };
/** The same for what another server has stored: it is stored again together with the rest. */
const FROM_ANOTHER_SERVER: LocalTransactionOrigin = { source: 'local', skipStoreHooks: true };

const helloSchema = z.object({ v: z.number(), rules: z.number().optional(), edition: z.string().max(100), user: z.string().max(100).optional() });
const markSchema = z.object({ mark: z.int().nonnegative(), written: z.array(z.tuple([z.int().nonnegative(), z.int().nonnegative()])).max(20) });
const charSchema = z.tuple([z.int().nonnegative(), z.int().nonnegative()]).nullable();
const pointSchema = z.object({ left: charSchema, right: charSchema });
const cursorSchema = z.object({ anchor: pointSchema, head: pointSchema });

function readJson<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

/**
 * Why somebody who is not in a project does not get in. Only members learn the edition of a script. So when a
 * page knows another one, a backup was put back, and nobody has removed this person.
 */
const notHere = (known: string, edition: string | null): LiveRefusal => (known === edition ? 'no-access' : 'not-in-backup');

/** The page finds the reason in the refusal of its connection. */
const refuse = (reason: LiveRefusal): Error => Object.assign(new Error(), { reason });

export const isId = (name: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(name);

/** The script as it reads now, with its title page. */
const readingOf = (script: ScriptDoc) => ({ lines: script.version(), titlePage: script.titlePage() });

const send = (page: Page, message: LiveMessage): void => page.sendStateless(JSON.stringify(message));

export class LiveScripts {
  private readonly server: Hocuspocus<Seat>;
  private readonly rooms = new WeakMap<Y.Doc, Room>();
  /** Called when a number of pages may have been stored that was counted with another page setup than the project has now. */
  onMiscounted: () => void = () => {};
  private readonly opts: LiveOptions;
  private readonly timer: NodeJS.Timeout;
  private looking = false;
  private stopping = false;
  /** Checks run one after the other, so that an old answer never comes after a newer one. */
  private checks: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly db: Db,
    opts: Partial<LiveOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...opts };
    this.server = new Hocuspocus<Seat>({
      quiet: true,
      debounce: this.opts.debounce,
      maxDebounce: this.opts.maxDebounce,
      onAuthenticate: ({ documentName, token, context, connectionConfig }) => this.letIn(documentName, token, context, connectionConfig),
      connected: ({ connection }) => this.welcome(connection),
      onLoadDocument: ({ document }) => this.load(document),
      beforeSync: async ({ connection, type }) => {
        const { context: seat, document } = connection;
        // A backup was put back after this page was let in and before its script was loaded.
        if (this.rooms.get(document)!.edition !== seat.edition) this.end(connection, 'other-edition');
        if (type === ALL_IT_HAS) seat.whole = !connection.readOnly;
      },
      onStateless: async ({ connection, payload }) => this.onMark(connection, payload),
      beforeHandleAwareness: async ({ connection, states, removedClients }) => this.checkPresence(connection, states, removedClients),
      onStoreDocument: ({ document }) => this.write(this.rooms.get(document)!),
      onDisconnect: async ({ document, clientsCount }) => {
        if (!clientsCount) await this.leave(this.rooms.get(document)!);
      },
      // Whatever happens, words that are not stored stay in memory.
      beforeUnloadDocument: async ({ document }) => {
        const room = this.rooms.get(document)!;
        if (room.stored < room.changes) throw new Error();
      },
    });
    this.timer = setInterval(() => void this.look(), this.opts.checkEvery);
    this.timer.unref();
  }

  /** The scripts that are loaded. */
  private open(): Room[] {
    return [...this.server.documents.values()].flatMap((document) => this.rooms.get(document) ?? []);
  }

  private pages(): Page[] {
    return this.open().flatMap(({ document }) => document.getConnections() as Page[]);
  }

  private room(projectId: string): Room | undefined {
    const document = this.server.documents.get(projectId);
    return document && this.rooms.get(document);
  }

  // --- Who is let in, and for how long -------------------------------------------------------------

  /** A WebSocket that was opened with this session. */
  connect(socket: WebSocket, sessionId: string | null): void {
    if (this.stopping) return socket.close(RESTART.code, RESTART.reason);
    const seat: Partial<Seat> = { sessionId, client: null, whole: false, marks: [], told: -1, warned: false };
    const client = this.server.handleConnection(socket, new Request('http://localhost/collab'), seat as Seat);
    socket.on('message', (data) => {
      const { buffer, byteOffset, byteLength } = data as Buffer;
      client.handleMessage(new Uint8Array(buffer, byteOffset, byteLength));
    });
    socket.on('close', (code, reason) => client.handleClose({ code, reason: reason.toString() }));
    socket.on('pong', () => client.touch());
  }

  private async letIn(projectId: string, token: string, { sessionId }: Seat, connection: { readOnly: boolean }): Promise<Pick<Seat, 'user' | 'role' | 'edition'>> {
    // Pages from before an update say something else here, and must not write in the way they know.
    const hello = readJson(helloSchema, token);
    if (hello?.v !== SCRIPT_FORMAT || hello.rules !== PAGE_RULES) throw refuse('update-required');
    const { rows } = await this.db.query<UserSummary & { role: Role | null; edition: string; format: number }>(
      `select u.id, u.name, u.avatar_url as "avatarUrl", u.colour, m.role, d.format, d.edition
         from sessions s join users u on u.id = s.user_id
         left join project_members m on m.user_id = u.id and m.project_id = $2
         left join project_docs d on d.project_id = $2
        where s.id = $1 and s.expires_at > now() and u.closed_at is null`,
      // The name of the shared document. The same id written in another way would be another document.
      [sessionId, isId(projectId) ? projectId : null],
    );
    if (!rows[0]) throw refuse((await this.isClosed(hello.user)) ? 'account-closed' : 'signed-out');
    const { role, edition, format, ...user } = rows[0];
    // What is in this page is not theirs, and must not go into the script under their name.
    if ((hello.user ?? user.id) !== user.id) throw refuse('other-person');
    if (!role) throw refuse(notHere(hello.edition, edition));
    if (edition !== hello.edition) throw refuse('other-edition');
    if (format !== SCRIPT_FORMAT) throw refuse('not-converted');
    const room = this.room(projectId);
    if (room && room.edition !== edition) {
      this.putAside(room);
      throw new Error('The script as it was before a backup was put back is still open');
    }
    connection.readOnly = !can(role, 'edit');
    return { user, role, edition };
  }

  private async isClosed(userId: string | undefined): Promise<boolean> {
    if (!userId || !isId(userId)) return false;
    return Boolean((await this.db.query('select from users where id = $1 and closed_at is not null', [userId])).rowCount);
  }

  private async welcome(page: Page): Promise<void> {
    // The document may just have been put away, because the last page before this one was closed.
    if (this.server.documents.get(page.document.name) !== page.document) return this.hangUp(page, RESET);
    send(page, { type: 'role', role: page.context.role });
    // What changed while it was being let in was not told to it.
    await this.recheck({ page }).catch(this.notChecked);
  }

  private readonly notChecked = (error: unknown): void => this.opts.log('It could not be looked up whether everybody may still be here', error);

  /**
   * Look up again what people may do. Everything that takes something away from somebody calls this,
   * and it is done for everybody every minute.
   */
  recheck(which: Which = {}): Promise<void> {
    const check = this.checks.then(() => this.check(which));
    this.checks = check.catch(() => undefined);
    return check;
  }

  private async check(which: Which): Promise<void> {
    const pages = this.pages().filter(
      (page) =>
        page === (which.page ?? page) &&
        page.context.sessionId === (which.sessionId ?? page.context.sessionId) &&
        page.context.user.id === (which.userId ?? page.context.user.id) &&
        page.document.name === (which.projectId ?? page.document.name),
    );
    if (!pages.length) return;
    const { rows } = await this.db.query<{ closed: boolean; signed_in: boolean; role: Role | null; edition: string | null }>(
      `select u.closed_at is not null as closed, s.id is not null as signed_in, m.role, d.edition
         from unnest($1::text[], $2::uuid[], $3::uuid[]) with ordinality as page(session_id, project_id, user_id, n)
         left join users u on u.id = page.user_id
         left join sessions s on s.id = page.session_id and s.expires_at > now()
         left join project_members m on m.user_id = s.user_id and m.project_id = page.project_id
         left join project_docs d on d.project_id = page.project_id
        order by page.n`,
      [pages.map((page) => page.context.sessionId), pages.map((page) => page.document.name), pages.map((page) => page.context.user.id)],
    );
    rows.forEach(({ closed, signed_in, role, edition }, i) => {
      const page = pages[i]!;
      if (closed) this.end(page, 'account-closed');
      else if (!signed_in) this.end(page, 'signed-out');
      else if (!role) this.end(page, notHere(page.context.edition, edition));
      else if (role !== page.context.role) {
        page.context.role = role;
        page.readOnly = !can(role, 'edit');
        send(page, { type: 'role', role });
        if (page.readOnly) page.context.whole = false;
        // What it sent until now was not taken, and what it sends from now on can only go in after that.
        else page.send(new OutgoingMessage(page.messageAddress).createSyncMessage().writeFirstSyncStepFor(page.document).toUint8Array());
      }
    });
  }

  private end(page: Page, reason: LiveRefusal): void {
    // What it has already sent is still read, but must not get into the script any more.
    page.readOnly = true;
    send(page, { type: 'ended', reason });
    this.hangUp(page, RESET);
  }

  /** A backup was put back. What these pages have belongs to the script as it was before that. */
  private putAside(room: Room): void {
    room.stored = room.changes;
    for (const page of room.document.getConnections() as Page[]) this.end(page, 'other-edition');
  }

  private hangUp(page: Page, event: typeof RESET): void {
    page.close(event);
    page.webSocket.close(event.code, event.reason);
  }

  /**
   * What a page says about the person in front of it is shown to everybody else. The page only
   * decides where the caret is; who it is, the server knows.
   */
  private checkPresence(page: Page | undefined, states: Map<number, Record<string, unknown>>, removed: Set<number>): void {
    if (!page) return;
    const { context: seat, document } = page;
    const { id, name, colour } = seat.user;
    const others = (document.getConnections() as Page[]).filter((other) => other !== page);
    for (const client of [...states.keys(), ...removed]) {
      seat.client ??= others.some(({ context }) => context.client === client && context.user.id !== id) ? null : client;
      if (client === seat.client) continue;
      states.delete(client);
      removed.delete(client);
    }
    const client = seat.client;
    const state = client !== null && states.get(client);
    if (!state) return;
    states.set(client, { user: { id, name, color: colour }, cursor: cursorSchema.safeParse(state.cursor).data ?? null });
    // The connection that this page had before may not be closed yet. It must not take the caret with it.
    for (const other of others) if (other.context.client === client) document.getClients(other).delete(client);
    document.getClients(page).add(client);
  }

  // --- Storing ---------------------------------------------------------------------------------------

  private async load(document: Document): Promise<void> {
    const { state, edition, revision, setup } = await loadScript(this.db, document.name);
    Y.applyUpdate(document, state);
    const script = new ScriptDoc(document);
    const room: Room = {
      id: randomUUID(),
      document,
      script,
      edition,
      setup,
      revision,
      changes: 0,
      stored: 0,
      changedAt: 0,
      editor: null,
      failures: 0,
      retry: null,
      versioned: 0,
      versionAt: Date.now(),
      authors: new Set(),
      since: new Set(),
      comments: new CommentKeeper(script),
      commented: 0,
    };
    this.rooms.set(document, room);
    document.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin === TIDYING) return;
      room.changes++;
      room.changedAt = Date.now();
      if (!isTransactionOrigin(origin) || origin.source === 'redis') return;
      const { user } = ((origin.source === 'connection' ? origin.connection.context : origin.context) ?? {}) as Partial<Seat>;
      if (!user) return;
      room.editor = user.id;
      room.authors.add(user.id);
      room.since.add(user.id);
    });
  }

  /** Only one thing at a time is done with what is stored of a script. */
  private alone<T>({ document }: Room, work: () => Promise<T>): Promise<T> {
    return document.saveMutex.runExclusive(work);
  }

  private async write(room: Room): Promise<void> {
    const { document, script, setup } = room;
    if (room.stored === room.changes) return;
    let about: About | null = null;
    try {
      // Not in between two messages of somebody.
      const quiet = !document.getConnectionsCount() || Date.now() - room.changedAt >= this.opts.debounce / 2;
      if (quiet && isUntidy(script)) document.transact(() => tidy(script), TIDYING);
      about = { pages: pageCountOf(script.lines, setup), setup, writtenBy: writtenBy(script.titlePage()) };
    } catch (error) {
      // Storing the words is more important than either of these.
      this.opts.log(`Something is wrong with the script of project ${document.name}`, error);
    }
    const count = room.changes;
    try {
      const there = await storeScript(this.db, document.name, room, stateOf(script), about, room.editor);
      room.failures = 0;
      if (!there) return this.putAside(room);
      if ('state' in there) {
        // Another server is running as well, as in the middle of some updates. What people have written there belongs in here, too.
        room.revision = there.revision;
        Y.applyUpdate(document, there.state, FROM_ANOTHER_SERVER);
        return await this.write(room);
      }
      room.revision++;
      room.stored = count;
      // Somebody has changed how the pages are laid out while this script was being opened or stored.
      if (countedAs(there.setup) !== countedAs(room.setup)) {
        room.setup = there.setup;
        this.onMiscounted();
      }
    } catch (error) {
      const wait = this.opts.retries[Math.min(room.failures++, this.opts.retries.length - 1)]!;
      this.opts.log(`The script of project ${document.name} could not be stored. The next try is in ${wait / 1000} s.`, error);
      if (!this.stopping) room.retry ??= setTimeout(() => void this.again(room), wait).unref();
    }
    for (const page of document.getConnections() as Page[]) this.answer(room, page);
  }

  private async again(room: Room): Promise<void> {
    room.retry = null;
    const { document } = room;
    if (document.getConnectionsCount()) return this.alone(room, () => this.write(room));
    // Everybody has left in the meantime.
    await this.leave(room);
    await this.server.unloadDocument(document);
  }

  /** A page says how far it is and wants to know when that is stored. */
  private onMark(connection: Connection, payload: string): void {
    const page = connection as Page;
    const { document, context: seat } = page;
    const said = payload.length < 2_000 ? readJson(markSchema, payload) : null;
    if (!said) return;
    const { mark, written } = said;
    const room = this.rooms.get(document)!;
    if (this.server.documents.get(document.name) !== document) return this.hangUp(page, RESET);
    // Words from before this mark may still be on their way. A page that may only read has nothing to store;
    // if it wrote something all the same, that was not taken.
    if (!seat.whole && !(page.readOnly && mark === 0)) return;
    // Something never got here, and what comes after it cannot go in without it. When the page connects again, it sends everything.
    if (!page.readOnly && written.some(([client, clock]) => Y.getState(document.store, client) < clock)) return this.hangUp(page, RESET);
    const last = seat.marks.at(-1);
    if (last?.at === room.changes) last.n = mark;
    else seat.marks.push({ n: mark, at: room.changes });
    if (seat.marks.length > MARKS_KEPT) seat.marks.shift();
    this.answer(room, page);
  }

  private answer(room: Room, page: Page): void {
    const { context: seat } = page;
    if (room.failures) {
      if (!seat.warned) send(page, { type: 'store-failed' });
      seat.warned = true;
      return;
    }
    const at = seat.marks.findLastIndex((mark) => mark.at <= room.stored);
    if (at < 0) return;
    // This one stays, to be said again when storing has failed and works again.
    seat.marks.splice(0, at);
    const { n } = seat.marks[0]!;
    if (n === seat.told && !seat.warned) return;
    seat.told = n;
    seat.warned = false;
    send(page, { type: 'saved', upTo: n });
  }

  /** How many scripts have words that could not be stored. */
  get failing(): number {
    return this.open().filter(({ failures }) => failures > 0).length;
  }

  // --- What is done now and then -----------------------------------------------------------------------

  private async look(): Promise<void> {
    if (this.looking || this.stopping) return;
    this.looking = true;
    try {
      // When the database cannot be asked, everybody stays for now.
      await this.recheck().catch(this.notChecked);
      for (const room of this.open()) {
        if (Date.now() - room.versionAt >= this.opts.versionEvery) await this.takeVersion(room);
        await this.lookAfterComments(room);
        if (!room.document.getConnectionsCount()) await this.server.unloadDocument(room.document);
      }
    } finally {
      this.looking = false;
    }
  }

  /** The last person has left. */
  private async leave(room: Room): Promise<void> {
    await this.takeVersion(room);
    await this.lookAfterComments(room);
  }

  /**
   * What a version can be made of: the script as it reads now, as soon as it is stored like that. Words
   * that only a version has would be there twice when somebody goes back to it before the page comes back
   * that they were written in.
   */
  private async storedNow(room: Room): Promise<{ reading: Reading; changes: number }> {
    const { script, changes } = room;
    const reading = readingOf(script);
    await this.write(room);
    if (room.stored < changes) throw new HttpError(503, 'not_stored', 'The script cannot be stored right now. Try again in a moment.');
    return { reading, changes };
  }

  /** An automatic version. */
  private takeVersion(room: Room): Promise<void> {
    return this.alone(room, async () => {
      const { document, setup, changes, authors, since } = room;
      if (room.versioned === changes) return this.write(room);
      room.authors = new Set();
      room.since = new Set();
      try {
        const { reading } = await this.storedNow(room);
        await takeSnapshot(this.db, document.name, reading, { kind: 'auto', authors: [...authors], setup, unlessSameAs: 'latest' });
        room.versioned = changes;
        room.versionAt = Date.now();
      } catch (error) {
        for (const author of authors) room.authors.add(author);
        for (const author of since) room.since.add(author);
        // That the script itself cannot be stored has been said already.
        if (!room.failures) this.opts.log(`There is no automatic version of project ${document.name} yet`, error);
      }
    });
  }

  private lookAfterComments(room: Room): Promise<void> {
    return this.alone(room, async () => {
      const { document, comments, changes } = room;
      if (room.commented === changes) return;
      try {
        if (await comments.look(this.db, document.name)) this.tell(document.name, { type: 'comments' });
        room.commented = changes;
      } catch (error) {
        this.opts.log(`The comments of project ${document.name} could not be looked after`, error);
      }
    });
  }

  // --- For the rest of the server ------------------------------------------------------------------------

  /** Say something to everybody who has this script open. */
  tell(projectId: string, message: LiveMessage): void {
    this.server.documents.get(projectId)?.broadcastStateless(JSON.stringify(message));
  }

  /** Somebody has another name now. The others see it at the latest when that person's caret moves. */
  rename(userId: string, name: string): void {
    for (const { context: seat } of this.pages()) if (seat.user.id === userId) seat.user = { ...seat.user, name };
  }

  /** A comment was put somewhere. */
  commented(projectId: string, threadId: string): void {
    this.room(projectId)?.comments.placed(threadId);
  }

  /** Who has these scripts open. */
  presence(projectIds: readonly string[]): Record<string, UserSummary[]> {
    const out: Record<string, UserSummary[]> = {};
    for (const id of projectIds) {
      const people = new Map(((this.server.documents.get(id)?.getConnections() ?? []) as Page[]).map(({ context: { user } }) => [user.id, user]));
      if (people.size) out[id] = [...people.values()];
    }
    return out;
  }

  /**
   * Keep the script as it reads now under a name, and say the id of that version. It is credited to those who have written since
   * the last version of any kind. They also stay with the next automatic one, which has their words in it as well.
   */
  async nameDraft(projectId: string, name: string, by: string): Promise<string> {
    const keep = async (reading: Reading, setup: PageSetup, authors: Iterable<string>) => (await takeSnapshot(this.db, projectId, reading, { kind: 'named', name, createdBy: by, authors: [...authors], setup }))!;
    const room = this.room(projectId);
    if (!room) {
      const now = await this.read(projectId);
      return keep(now, now.setup, []);
    }
    return this.alone(room, async () => {
      const { since, setup } = room;
      room.since = new Set();
      try {
        return await keep((await this.storedNow(room)).reading, setup, since);
      } catch (error) {
        for (const author of since) room.since.add(author);
        throw error;
      }
    });
  }

  /** A script as it reads now, whether it is open or not. */
  async read(projectId: string): Promise<Reading & { setup: PageSetup }> {
    const room = this.room(projectId);
    if (room) return { ...readingOf(room.script), setup: room.setup };
    const { state, setup } = await loadScript(this.db, projectId);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    return { ...readingOf(new ScriptDoc(doc)), setup };
  }

  /** Another text whenever a script that is open reads differently. Null when it is not open: then its revision in the database says it. */
  markOf(projectId: string): string | null {
    const room = this.room(projectId);
    return room ? `${room.id} ${room.changes}` : null;
  }

  /** The pages of a project are laid out in another way from now on. */
  setUp(projectId: string, setup: PageSetup): void {
    const room = this.room(projectId);
    if (room) room.setup = setup;
  }

  /**
   * Make a script read like one of its versions again. For everybody who is in it that is an ordinary
   * edit. How it read until then becomes a version of its own.
   */
  async restore(projectId: string, by: UserSummary, { detail, lines, titlePage }: Version): Promise<void> {
    const direct = await this.server.openDirectConnection(projectId, { user: by } as Seat);
    try {
      const room = this.rooms.get(direct.document!)!;
      const { script, document, setup } = room;
      const stored = () => this.alone(room, () => this.storedNow(room));
      let kept = await stored();
      // Whoever takes it back wants no title page either when there was none. In other versions null says that nobody had written one yet.
      const all = (reading: Reading): Reading => ({ ...reading, titlePage: reading.titlePage ?? EMPTY_TITLE_PAGE });
      const before = await takeSnapshot(this.db, projectId, all(kept.reading), { kind: 'pre_restore', createdBy: by.id, authors: [...room.authors], setup });
      // Somebody may have written on while that was being stored. Nothing is taken out before it is in the history.
      for (let i = 0; i < 10 && kept.changes !== room.changes; i++) {
        kept = await stored();
        await correctSnapshot(this.db, before!, all(kept.reading), setup);
      }
      const late = kept.changes === room.changes ? null : readingOf(script);
      await direct.transact(() => {
        new Pen(script, null, 'placed').rewrite(withIds(lines, script.lines));
        if (titlePage) script.setTitlePage(titlePage);
      });
      Object.assign(room, { versioned: room.changes, versionAt: Date.now(), authors: new Set(), since: new Set() } satisfies Partial<Room>);
      if (late) await correctSnapshot(this.db, before!, all(late), setup).catch((error: unknown) => this.opts.log(`The last words before going back in project ${projectId} are not in the history`, error));
      await this.alone(room, () => this.write(room));
      await this.lookAfterComments(room);
      document.flush();
      // Asked for again: the copy from before can be one from the same minute. By now the script has changed, so everybody
      // has to hear of it in any case.
      const { blocks: _blocks, lines: _lines, titlePage: _titlePage, ...known } = detail;
      const version = await snapshotSummary(this.db, known.id).catch((error: unknown) => {
        this.opts.log(`The version that project ${projectId} went back to could not be looked up again`, error);
        return known;
      });
      for (const page of document.getConnections() as Page[]) {
        const { user, role } = page.context;
        const mine = user.id === by.id && can(role, 'restore_version');
        send(page, { type: 'restore', by: by.name, version: can(role, 'read_history') ? version : null, ...(mine && { before: before! }) });
      }
      this.tell(projectId, { type: 'comments' });
    } finally {
      await direct.disconnect();
    }
  }

  /** Store everything and let go of everybody. Their browsers connect again by themselves. */
  async stop(within = 15_000): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    const deadline = Date.now() + within;
    const rooms = this.open();
    const pages = this.pages();
    for (const page of pages) this.hangUp(page, RESTART);
    await Promise.all(pages.map((page) => page.waitForPendingMessages()));
    await Promise.all(
      rooms.map(async (room) => {
        if (room.retry) clearTimeout(room.retry);
        for (;;) {
          await this.leave(room);
          if (room.stored === room.changes || Date.now() + 1_000 > deadline) break;
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
        if (room.stored < room.changes) this.opts.log(`The last words in the script of project ${room.document.name} could not be stored. The browsers they were written in still have them.`);
      }),
    );
  }
}
