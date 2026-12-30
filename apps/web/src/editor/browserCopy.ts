// The copy of a script that this browser keeps. What is written while there is no connection
// survives a reload in it, and is sent when the connection returns.
//
// It is named after the project and its edition (see ProjectDetail): a copy from before a backup was
// put back must not be mixed into the script again.
import * as Y from 'yjs';
import { IndexeddbPersistence, fetchUpdates } from 'y-indexeddb';
import type { CurrentUser, PageSetup, ProjectDetail } from '@writers-room/shared';
import { api } from '../api';

/** Some browsers never answer when they do not want to store anything. */
const OPEN_MS = 2500;

const nameOf = (projectId: string, edition: string) => `wr2:${projectId}:${edition}`;
/** Up to version 1 of the way scripts are stored. */
const oldName = (projectId: string) => `writers-room-${projectId}`;
const editionIn = (name: string) => name.split(':')[2] ?? '';

/** Under such a name every page notes that there are words in here which the server may not have, and which ones. */
const UNSENT = 'pending-';
/** Under such a name it is noted who has had the script open in this browser: once with the id, once with the address. After a backup was put back, somebody can have a new account. */
const READER = 'reader-';
/** Under this name it is noted which project this is. */
const PROJECT = 'project';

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
  let missing = false;
  request.onupgradeneeded = () => {
    missing = true;
    // An empty one must not come into being: a page that opens the script at this moment would take it for a copy.
    request.transaction!.abort();
  };
  return within(OPEN_MS, answer(request)).catch((error) => {
    if (missing) return null;
    throw error;
  });
}

/** Shows the other pages in this browser that this one is still open, until the function that comes back is called. */
function hold(name: string): () => void {
  let release = () => {};
  const released = new Promise<void>((done) => (release = done));
  void navigator.locks?.request(name, () => released).catch(() => undefined);
  return release;
}

async function heldNames(): Promise<Set<string | undefined>> {
  const locks = await within(OPEN_MS, (async () => navigator.locks.query())()).catch(() => null);
  return new Set(locks?.held?.map(({ name }) => name));
}

/** The notes of pages that are not open any more. */
async function closed(notes: string[]): Promise<string[]> {
  const open = notes.length ? await heldNames() : null;
  return notes.filter((name) => !open!.has(name));
}

/** All tabs with the same script share its copy, so no page may take anything away that another one still needs. */
export class BrowserCopy {
  /** Something could not be written, so this copy is not complete any more, and nothing is added to it. */
  broken = false;
  /** When this page was opened, there were words in here which the server may not have. */
  hadPending = false;
  /** All of them are from somebody else who has used this browser. They must not go into the script under another name. */
  ofSomebodyElse = false;
  /** The notes about them from pages that were closed by then. Their words are all in this page now. */
  private earlier: string[] = [];
  /** Not null as long as there is a note of this page. */
  private release: (() => void) | null = null;

  private constructor(
    private readonly store: IndexeddbPersistence,
    private readonly tab: string,
    /** The id of whoever has this page open. */
    private readonly person: string,
    private readonly onBroken: () => void,
  ) {
    // When the storage is gone, the library throws. Then nobody after it would hear of a change any more,
    // and nothing would be sent.
    store.doc.off('update', store._storeUpdate);
    store.doc.on('update', this.write);
    // It would stop in the middle of everything, see `close`.
    store.doc.off('destroy', store.destroy);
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
  static async open(projectId: string, edition: string, doc: Y.Doc, person: string, onBroken: () => void): Promise<BrowserCopy | null> {
    try {
      // The library does not say when it cannot store anything, so try that first.
      (await within(OPEN_MS, answer(indexedDB.open('wr-check')))).close();
      const open = await heldNames();
      const copy = new BrowserCopy(new IndexeddbPersistence(nameOf(projectId, edition), doc), `${UNSENT}${doc.clientID}`, person, onBroken);
      await copy.load(open);
      return copy;
    } catch {
      return null;
    }
  }

  /** `open`: the pages that were open before. */
  private async load(open: Awaited<ReturnType<typeof heldNames>>): Promise<void> {
    const { store } = this;
    await within(OPEN_MS, store.whenSynced);
    const db = store.db!;
    // The last of these comes when somebody wants to delete all this: another tab, or whoever clears the browser.
    for (const event of ['error', 'abort', 'close', 'versionchange']) db.addEventListener(event, this.fail);
    const notes = await this.notesOfOthers();
    this.hadPending = notes.size > 0;
    this.ofSomebodyElse = this.hadPending && ![...notes.values()].includes(this.person);
    // A page that is still open can write more in here, and this one would not know of it.
    this.earlier = await closed([...notes.keys()].filter((name) => !open.has(name)));
  }

  /** The names under which other pages have noted that there are words of theirs in here, and who wrote them. */
  private async notesOfOthers(): Promise<Map<string, string>> {
    const { unsent } = await within(OPEN_MS, notesIn(this.store.db!));
    return new Map(unsent.flatMap(({ note, by }) => (note === this.tab ? [] : [[note, by]])));
  }

  /**
   * Another page can have been closed since this one was opened, before its words had reached the server.
   * They are in here, so they can go into this page, which then sends them. Says whether there were any.
   */
  async takeOver(): Promise<boolean> {
    const theirs = [...(await this.notesOfOthers())].flatMap(([name, by]) => (by === this.person && !this.earlier.includes(name) ? name : []));
    const left = await closed(theirs);
    if (!left.length) return false;
    await fetchUpdates(this.store);
    this.earlier.push(...left);
    return true;
  }

  /** Remember that there are words in here that the server has not stored yet, or that it has them all. */
  async setUnsent(unsent: Unsent | null): Promise<void> {
    if (unsent) {
      // Nothing gets into this one any more. The next one notes for itself what is not stored yet.
      if (this.broken) return;
      this.release ??= hold(this.tab);
      return this.note(this.tab, JSON.stringify(unsent));
    }
    this.release?.();
    this.release = null;
    // What earlier pages had left in here was sent with this one.
    for (const name of [this.tab, ...this.earlier.splice(0)]) await this.note(name, null);
  }

  /** Remember what this is and who has it open. If the server should lose it, they can still have what is in here. */
  async belongsTo({ title, formatProfile, headingSpace }: KeptProject, { id, email }: Pick<CurrentUser, 'id' | 'email'>): Promise<void> {
    await this.note(PROJECT, JSON.stringify({ title, formatProfile, headingSpace }));
    for (const reader of [id, email]) await this.note(READER + reader, '1');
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
    const { store } = this;
    this.release?.();
    store.doc.off('update', this.write);
    clearTimeout(store._storeTimeoutId);
    // Now and then the library puts all changes together into one. If it was stopped while it does that, it would
    // delete what another tab has added without having read it. This waits until it is done.
    await within(OPEN_MS, (async () => answer(store.db!.transaction('updates', 'readwrite').objectStore('updates').count()))()).catch(() => undefined);
    await store.destroy().catch(() => undefined);
  }

  /** Remove the copy from this browser, unless it has words of another page that the server may not have. */
  async clear(): Promise<void> {
    await this.note(this.tab, null);
    const notes = await (async () => notesIn(this.store.db!))().catch(() => null);
    await this.close();
    if (notes?.unsent.length === 0) indexedDB.deleteDatabase(this.store.name);
  }
}

export type KeptProject = Pick<ProjectDetail, 'title'> & PageSetup;

/** What is noted in a copy. */
interface Notes {
  project: KeptProject;
  /** What the pages before have written in it and the server may not have, and under which name they have noted that. */
  unsent: (Unsent & { note: string })[];
  /** The ids and addresses of those who have had it open. */
  readers: string[];
}

export const hasRead = ({ readers }: Pick<Notes, 'readers'>, { id, email }: Pick<CurrentUser, 'id' | 'email'>): boolean => readers.includes(id) || readers.includes(email);

/** Whether there are words in a copy that only somebody else may send. When both have written in it, either of them can. */
export const onlyForOthers = ({ unsent }: Pick<Notes, 'unsent'>, person: string): boolean => unsent.length > 0 && !unsent.some(({ by }) => by === person);

export interface StrayCopy extends Notes {
  /** Stored in the way of version 1; only the server can still read that, and nobody knows what it had been sent. */
  old: boolean;
  edition: string;
  update: Uint8Array;
  remove(): void;
}

const isUnsent = (value: unknown): value is Unsent => typeof (value as Unsent | null)?.by === 'string' && Array.isArray((value as Unsent).stored);

async function notesIn(db: IDBDatabase): Promise<Notes> {
  const store = db.transaction('custom').objectStore('custom');
  const [names, values] = await Promise.all([answer(store.getAllKeys()), answer(store.getAll())]);
  const out: Notes = { project: { title: 'Untitled', formatProfile: 'feature' }, unsent: [], readers: [] };
  names.map(String).forEach((name, i) => {
    if (name.startsWith(READER)) out.readers.push(name.slice(READER.length));
    if (name !== PROJECT && !name.startsWith(UNSENT)) return;
    try {
      const note: unknown = JSON.parse(String(values[i]));
      if (name === PROJECT) Object.assign(out.project, note);
      else if (isUnsent(note)) out.unsent.push({ ...note, note: name });
    } catch {
      /* somebody else's */
    }
  });
  return out;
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
      const notes = await notesIn(db);
      db.close();
      const remove = () => void indexedDB.deleteDatabase(name);
      if (updates.length) out.push({ ...notes, old: name === oldName(projectId), edition: editionIn(name), update: Y.mergeUpdates(updates), remove });
      else remove();
    }
  } catch {
    /* no storage, no copies */
  }
  return out;
}

/** A script that this browser has a copy of. */
export interface KeptScript extends Notes {
  id: string;
  edition: string;
}

export async function keptScripts(): Promise<KeptScript[]> {
  const out: KeptScript[] = [];
  try {
    for (const name of await databases()) {
      const [kind, id] = name.split(':');
      const db = kind === 'wr2' ? await existing(name) : null;
      if (!db) continue;
      out.push({ ...(await notesIn(db)), id: id!, edition: editionIn(name) });
      db.close();
    }
  } catch {
    /* no storage, no copies */
  }
  return out;
}

/** Whether the server has the script of which there is a copy here. It has another one when a backup was put back. */
export const isOnServer = async (projectId: string, edition: string): Promise<boolean> => (await api<{ current: boolean }>(`/projects/${projectId}/editions/${edition}`)).current;

/**
 * Somebody signs out, or somebody else has signed in: nobody shall find scripts in this browser that they may not read. Every
 * copy goes that the server has as well, whoever has had it open. Those with words that it may not have stay, and wait for
 * whoever wrote them. `look` only says of which scripts this person has such words here.
 */
export async function leaveBrowser(person: string, { look = false } = {}): Promise<{ unsent: string[] }> {
  const kept = await keptScripts();
  if (!look) await removeCopies(await sentCopies(kept));
  return { unsent: kept.flatMap(({ project, unsent }) => (unsent.some(({ by }) => by === person) ? project.title : [])) };
}

/** The names of the copies that the server has as well. It only says so to somebody who is signed in. */
export async function sentCopies(kept: KeptScript[]): Promise<string[]> {
  const sure = async ({ id, edition, unsent }: KeptScript) => !unsent.length && (await isOnServer(id, edition).catch(() => false));
  return (await Promise.all(kept.map(async (copy) => ((await sure(copy)) ? nameOf(copy.id, copy.edition) : [])))).flat();
}

export const removeCopies = async (names: string[]): Promise<void> => void (await Promise.all(names.map(removeSent)));

/** While the server was asked, a page can have noted new words. */
async function removeSent(name: string): Promise<void> {
  try {
    const db = await existing(name);
    if (!db) return;
    const { unsent } = await notesIn(db);
    db.close();
    // Pages that still have it open close it when they hear of this, see `load`.
    if (!unsent.length) await within(OPEN_MS, answer(indexedDB.deleteDatabase(name)));
  } catch {
    /* it goes as soon as nobody uses it */
  }
}
