// The copy of a script that this browser keeps. What is written while there is no connection
// survives a reload in it, and is sent when the connection returns.
//
// It is named after the project and its edition (see ProjectDetail): a copy from before a backup was
// put back must not be mixed into the script again.
import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';

/** Some browsers never answer when they do not want to store anything. */
const OPEN_MS = 2500;

const nameOf = (projectId: string, edition: string) => `wr2:${projectId}:${edition}`;
/** Up to version 1 of the way scripts are stored. */
const oldName = (projectId: string) => `writers-room-${projectId}`;

const PENDING = 'pending-';

const answer = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('storage error'));
  });

const within = <T>(ms: number, promise: Promise<T>) =>
  Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('no answer')), ms))]);

/** Opens a database that is there already; null when it is not. */
async function existing(name: string): Promise<IDBDatabase | null> {
  const request = indexedDB.open(name);
  let made = false;
  request.onupgradeneeded = () => (made = true);
  const db = await within(OPEN_MS, answer(request));
  if (!made) return db;
  db.close();
  indexedDB.deleteDatabase(name);
  return null;
}

export class BrowserCopy {
  /** Something could not be written, so this copy is not complete any more. */
  broken = false;

  private constructor(
    private readonly store: IndexeddbPersistence,
    private readonly tab: string,
    /** The marks that earlier pages have left: they had words in here that the server may not have. */
    private readonly earlier: readonly string[],
    private readonly onBroken: () => void,
  ) {
    const fail = () => {
      if (this.broken) return;
      this.broken = true;
      this.onBroken();
    };
    for (const event of ['error', 'abort', 'close']) store.db!.addEventListener(event, fail);
  }

  /** Loads what is kept into the document. Null when this browser does not store anything for us. */
  static async open(projectId: string, edition: string, doc: Y.Doc, onBroken: () => void): Promise<BrowserCopy | null> {
    try {
      // The library does not say when it cannot store anything, so try that first.
      (await within(OPEN_MS, answer(indexedDB.open('wr-check')))).close();
      const store = new IndexeddbPersistence(nameOf(projectId, edition), doc);
      await within(OPEN_MS, store.whenSynced);
      const keys = await within(OPEN_MS, answer(store.db!.transaction('custom').objectStore('custom').getAllKeys()));
      return new BrowserCopy(store, `${PENDING}${doc.clientID}`, keys.map(String).filter((key) => key.startsWith(PENDING)), onBroken);
    } catch {
      return null;
    }
  }

  get hadPending(): boolean {
    return this.earlier.length > 0;
  }

  /** Remember that there are words in here that the server has not stored yet, or that it has them all. */
  async setPending(pending: boolean): Promise<void> {
    if (pending) return this.note(this.tab, 'yes');
    // What earlier pages had left in here was sent with this one.
    for (const mark of [this.tab, ...this.earlier]) await this.note(mark, null);
  }

  /** A note that survives a reload. */
  async note(key: string, value: string | null): Promise<void> {
    await (value === null ? this.store.del(key) : this.store.set(key, value)).catch(() => undefined);
  }

  async readNote(key: string): Promise<string | null> {
    const value = await this.store.get(key).catch(() => null);
    return typeof value === 'string' ? value : null;
  }

  async close(): Promise<void> {
    await this.store.destroy().catch(() => undefined);
  }

  /** Remove the copy from this browser. */
  async clear(): Promise<void> {
    await this.store.clearData().catch(() => undefined);
  }
}

export interface StrayCopy {
  /** Stored in the way of version 1; only the server can still read that. */
  old: boolean;
  update: Uint8Array;
  remove(): void;
}

/** Copies in this browser that do not belong to the script as it is now, but have words that the server may not have. */
export async function strayCopies(projectId: string, edition: string): Promise<StrayCopy[]> {
  const out: StrayCopy[] = [];
  try {
    const others = ((await indexedDB.databases?.()) ?? []).flatMap(({ name }) => (name?.startsWith(nameOf(projectId, '')) && name !== nameOf(projectId, edition) ? [name] : []));
    for (const name of [oldName(projectId), ...others]) {
      const db = await existing(name);
      if (!db) continue;
      const old = name === oldName(projectId);
      const stores = db.transaction(['updates', 'custom']);
      const updates = (await answer(stores.objectStore('updates').getAll())) as Uint8Array[];
      const keys = await answer(stores.objectStore('custom').getAllKeys());
      db.close();
      const remove = () => void indexedDB.deleteDatabase(name);
      if (updates.length && (old || keys.some((key) => String(key).startsWith(PENDING)))) out.push({ old, update: Y.mergeUpdates(updates), remove });
      else remove();
    }
  } catch {
    /* no storage, no copies */
  }
  return out;
}
