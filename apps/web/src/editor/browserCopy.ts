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

/** Under such a name every page notes that there are words in here which the server may not have, and which ones. */
const UNSENT = 'pending-';

/** What somebody has written in a page and the server may not have. */
export interface Unsent {
  /** The id of whoever wrote it. */
  by: string;
  /** The numbers that the page writes under, and up to where the server has everything. */
  stored: [client: number, clock: number][];
}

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
  /** Something could not be written, so this copy is not complete any more, and nothing is added to it. */
  broken = false;
  /** The notes that earlier pages have left about words which the server may not have. */
  private earlier: string[] = [];

  private constructor(
    private readonly store: IndexeddbPersistence,
    private readonly tab: string,
    private readonly onBroken: () => void,
  ) {
    // When the storage is gone, the library throws. Then nobody after it would hear of a change any more,
    // and nothing would be sent.
    store.doc.off('update', store._storeUpdate);
    store.doc.on('update', this.write);
  }

  private readonly write = (update: Uint8Array, origin: unknown): void => {
    try {
      this.store._storeUpdate(update, origin);
    } catch {
      this.fail();
    }
  };

  private readonly fail = (): void => {
    if (this.broken) return;
    this.broken = true;
    void this.close();
    this.onBroken();
  };

  /** Loads what is kept into the document. Null when this browser does not store anything for us. */
  static async open(projectId: string, edition: string, doc: Y.Doc, onBroken: () => void): Promise<BrowserCopy | null> {
    try {
      // The library does not say when it cannot store anything, so try that first.
      (await within(OPEN_MS, answer(indexedDB.open('wr-check')))).close();
      const copy = new BrowserCopy(new IndexeddbPersistence(nameOf(projectId, edition), doc), `${UNSENT}${doc.clientID}`, onBroken);
      await copy.load();
      return copy;
    } catch {
      return null;
    }
  }

  private async load(): Promise<void> {
    const { store } = this;
    await within(OPEN_MS, store.whenSynced);
    const db = store.db!;
    // The last of these comes when somebody wants to delete all this: another tab, or whoever clears the browser.
    for (const event of ['error', 'abort', 'close', 'versionchange']) db.addEventListener(event, this.fail);
    const keys = await within(OPEN_MS, answer(db.transaction('custom').objectStore('custom').getAllKeys()));
    this.earlier = keys.map(String).filter((key) => key.startsWith(UNSENT));
  }

  get hadPending(): boolean {
    return this.earlier.length > 0;
  }

  /** Remember that there are words in here that the server has not stored yet, or that it has them all. */
  async setUnsent(unsent: Unsent | null): Promise<void> {
    if (unsent) return this.note(this.tab, JSON.stringify(unsent));
    // What earlier pages had left in here was sent with this one.
    for (const name of [this.tab, ...this.earlier]) await this.note(name, null);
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
    this.store.doc.off('update', this.write);
    await this.store.destroy().catch(() => undefined);
  }

  /** Remove the copy from this browser. */
  async clear(): Promise<void> {
    this.store.doc.off('update', this.write);
    await this.store.clearData().catch(() => undefined);
  }
}

export interface StrayCopy {
  /** Stored in the way of version 1; only the server can still read that, and nobody knows what it had been sent. */
  old: boolean;
  /** What the pages before have written in it and the server may not have. */
  unsent: Unsent[];
  update: Uint8Array;
  remove(): void;
}

const isUnsent = (value: unknown): value is Unsent => typeof (value as Unsent | null)?.by === 'string' && Array.isArray((value as Unsent).stored);

async function unsentIn(db: IDBDatabase): Promise<Unsent[]> {
  const notes = db.transaction('custom').objectStore('custom');
  const [names, values] = await Promise.all([answer(notes.getAllKeys()), answer(notes.getAll())]);
  return names.flatMap((name, i) => {
    if (!String(name).startsWith(UNSENT)) return [];
    try {
      const note: unknown = JSON.parse(String(values[i]));
      return isUnsent(note) ? [note] : [];
    } catch {
      return [];
    }
  });
}

const databases = async () => ((await indexedDB.databases?.()) ?? []).flatMap(({ name }) => name ?? []);

/** Copies in this browser of the script as it was before an update, or before a backup was put back. */
export async function strayCopies(projectId: string, edition: string): Promise<StrayCopy[]> {
  const out: StrayCopy[] = [];
  try {
    const others = (await databases()).filter((name) => name.startsWith(nameOf(projectId, '')) && name !== nameOf(projectId, edition));
    for (const name of [oldName(projectId), ...others]) {
      const db = await existing(name);
      if (!db) continue;
      const updates = (await answer(db.transaction('updates').objectStore('updates').getAll())) as Uint8Array[];
      const unsent = await unsentIn(db);
      db.close();
      const remove = () => void indexedDB.deleteDatabase(name);
      if (updates.length) out.push({ old: name === oldName(projectId), unsent, update: Y.mergeUpdates(updates), remove });
      else remove();
    }
  } catch {
    /* no storage, no copies */
  }
  return out;
}

/** The ids of the projects of which this browser has words of somebody that the server may not have. */
export async function waitingProjects(by: string): Promise<Set<string>> {
  const out = new Set<string>();
  try {
    for (const name of await databases()) {
      const [kind, projectId] = name.split(':');
      const db = kind === 'wr2' ? await existing(name) : null;
      if (!db) continue;
      const unsent = await unsentIn(db);
      db.close();
      if (unsent.some((note) => note.by === by)) out.add(projectId!);
    }
  } catch {
    /* no storage, no words */
  }
  return out;
}
