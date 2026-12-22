// A script that is open in this page: the shared document, the connection to the server and the copy
// in this browser. It knows what can be said about them: "Saved" only when the server has stored
// everything that was written here.
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';
import type { EditorView } from '@tiptap/pm/view';
import { can, getProfile, shownText, type CurrentUser, type LiveHello, type LiveMark, type LiveMessage, type LiveRefusal, type ProjectDetail, type Role } from '@writers-room/shared';
import { SCRIPT_FORMAT, ScriptDoc, runsText, type ScriptLine } from '@writers-room/shared/script';
import { api } from '../api';
import { BrowserCopy, strayCopies } from './browserCopy';
import type { Presence } from './presence';
import { hearCaret, keepSteady } from './steady';
import { ScriptBinding } from './sync/binding';
import { ScriptUndo } from './sync/undo';

export type SyncStatus =
  | 'connecting'
  | 'saving'
  /** Everything written here is stored on the server. */
  | 'saved'
  /** The server could not store the script, and keeps trying. */
  | 'not-saved'
  | 'offline'
  | 'readonly'
  /** This page is not connected any more and does not try to be; `refusal` says why. */
  | 'ended';

export interface ScriptState {
  status: SyncStatus;
  refusal: LiveRefusal | null;
  /** There is a script to show, from the server or from the copy in this browser. */
  loaded: boolean;
  /** It takes longer than it should to reach the server. */
  slow: boolean;
  /** What is written without a connection survives closing this page. */
  kept: boolean;
  editable: boolean;
}

/** Something to tell the writer that they must not miss. */
export interface Notice {
  text: string;
  /** The version that this is about is in History. */
  inHistory?: boolean;
  /** Words that could not go into the script, to take along. */
  words?: string;
}

/** After this long without an answer from the server, the page says so. */
const SLOW_MS = 10_000;
/** Being away for less than this is a part of writing together. */
const AWAY_MS = 30_000;
const TRY_AGAIN_MS = 5_000;
/** While somebody is typing, the server is told this often how far they are. */
const MARK_MS = 400;

const REFUSALS: readonly string[] = ['update-required', 'other-edition', 'signed-out', 'no-access'] satisfies LiveRefusal[];

const collabUrl = (): string => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/collab`;

function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** How many lines read differently from what this person had left, because others have changed them too. */
export function changedByBoth(base: readonly ScriptLine[], mine: readonly ScriptLine[], merged: readonly ScriptLine[]): number {
  const [was, now] = [base, merged].map((lines) => new Map(lines.map((line) => [line.id, line]))) as [Map<string, ScriptLine>, Map<string, ScriptLine>];
  const same = (a: ScriptLine, b: ScriptLine | undefined) => a.element === b?.element && runsText(a.runs) === runsText(b.runs);
  const left = new Set(mine.map((line) => line.id));
  // Those I had taken out are there again when somebody else has written in them.
  return mine.filter((line) => !same(line, was.get(line.id)) && !same(line, now.get(line.id))).length + base.filter(({ id }) => !left.has(id) && now.has(id)).length;
}

interface Away {
  /** When this page last heard from the server. */
  since: number;
  /** The script as both sides had it then. */
  base: ScriptLine[];
  /** What this person had made of it when it returned. */
  mine?: ScriptLine[];
}

export class OpenScript {
  readonly script: ScriptDoc;
  readonly binding: ScriptBinding;
  readonly undo: ScriptUndo;
  readonly provider: HocuspocusProvider;
  state: ScriptState = { status: 'connecting', refusal: null, loaded: false, slow: false, kept: false, editable: false };

  private readonly listeners = new Set<() => void>();
  private readonly readers = new Set<(message: LiveMessage) => void>();
  private readonly tellers = new Set<(notice: Notice) => void>();
  /** Notices from before anybody listened. */
  private readonly untold: Notice[] = [];

  private synced = false;
  private heard = Date.now();
  private everSynced = false;
  private everReady = false;
  private slow = false;
  private failed = false;
  private refusal: LiveRefusal | null = null;
  /** The script was in this browser already. */
  private readonly inCopy: boolean;

  /** Changes made in this page are numbered. */
  private changes = 0;
  /** Up to which number the server has stored them. Before its first answer nothing is known. */
  private stored = -1;
  /** The numbers that the server was told on this connection, with how far this page had written by then. */
  private marks: { number: number; written: Map<number, number> }[] = [];
  private markTimer: ReturnType<typeof setTimeout> | null = null;
  /** How far this page had written when the server last had everything from here. */
  private sent = new Map<number, number>();

  /** Whether the copy in this browser says that it has words which the server may not have; null = not looked. */
  private pending: boolean | null = null;
  private awayKept: boolean;
  private lookedForStrays = false;
  private readonly timers: ReturnType<typeof setTimeout>[] = [];

  private constructor(
    private readonly doc: Y.Doc,
    readonly project: Pick<ProjectDetail, 'id' | 'edition' | 'formatProfile'>,
    private readonly user: CurrentUser,
    private role: Role,
    private copy: BrowserCopy | null,
    private away: Away | null,
  ) {
    this.script = new ScriptDoc(doc);
    this.binding = new ScriptBinding(this.script, { hear: (host) => hearCaret(host as EditorView), steady: (host, work) => keepSteady(host as EditorView, work) });
    this.undo = new ScriptUndo(this.binding);
    this.inCopy = this.script.lines.length > 0;
    this.awayKept = Boolean(away);
    // Until the server answers, this page does not know what others have written since.
    if (this.inCopy) this.away ??= { since: Date.now(), base: this.script.version() };
    const hello: LiveHello = { v: SCRIPT_FORMAT, edition: project.edition };
    this.provider = new HocuspocusProvider({
      url: collabUrl(),
      name: project.id,
      document: doc,
      // Who this is, the server knows from the session cookie.
      token: JSON.stringify(hello),
      onStatus: ({ status }) => this.onStatus(status === 'connected'),
      onMessage: () => void (this.heard = Date.now()),
      onSynced: () => this.onSynced(),
      onClose: () => this.onDropped(),
      onAuthenticationFailed: ({ reason }) => this.onRefused(reason),
      onStateless: ({ payload }) => this.onMessage(payload),
    });
    this.introduce();
    doc.on('update', this.onUpdate);
    window.addEventListener('online', this.refresh);
    window.addEventListener('offline', this.refresh);
    window.addEventListener('pageshow', this.introduce);
    window.addEventListener('beforeunload', this.onLeave);
    this.later(SLOW_MS, () => {
      this.slow = !this.everSynced;
      this.refresh();
    });
    this.refresh();
  }

  static async open(project: ProjectDetail, user: CurrentUser): Promise<OpenScript> {
    let doc = new Y.Doc();
    let open: OpenScript | null = null;
    let copy = await BrowserCopy.open(project.id, project.edition, doc, () => open?.refresh());
    let notice: Notice | null = null;
    if (copy?.hadPending && !can(project.myRole, 'edit')) {
      // Words that this person may not add any more. They must not look as if they were in the script.
      await copy.close();
      copy = null;
      doc = new Y.Doc();
      notice = { text: 'This browser has words of yours that never reached the server, and you can no longer edit this script. They stay in this browser and go in if you can edit it again.' };
    }
    let away: Away | null = null;
    try {
      away = JSON.parse((await copy?.readNote('away')) ?? 'null') as Away | null;
    } catch {
      /* then nothing is known about it */
    }
    open = new OpenScript(doc, project, user, project.myRole, copy, away);
    if (notice) open.tell(notice);
    return open;
  }

  get presence(): Presence {
    return this.provider.awareness!;
  }

  // --- Who wants to know --------------------------------------------------------------------------

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  readonly getState = (): ScriptState => this.state;

  /** What the server says to everybody in this script. */
  onLive(reader: (message: LiveMessage) => void): () => void {
    this.readers.add(reader);
    return () => void this.readers.delete(reader);
  }

  onNotice(teller: (notice: Notice) => void): () => void {
    this.tellers.add(teller);
    for (const notice of this.untold.splice(0)) teller(notice);
    return () => void this.tellers.delete(teller);
  }

  tell(notice: Notice): void {
    if (!this.tellers.size) this.untold.push(notice);
    for (const teller of this.tellers) teller(notice);
  }

  private readonly refresh = (): void => {
    const { refusal } = this;
    const loaded = this.inCopy || this.everSynced;
    const mayEdit = can(this.role, 'edit');
    const ready = this.synced && navigator.onLine;
    this.everReady ||= ready;
    let status: SyncStatus;
    if (refusal) status = 'ended';
    else if (!ready) status = this.everReady || this.slow || !navigator.onLine ? 'offline' : 'connecting';
    else if (!mayEdit) status = 'readonly';
    else if (this.failed) status = 'not-saved';
    else status = this.stored >= this.changes ? 'saved' : 'saving';
    const next: ScriptState = { status, refusal, loaded, slow: this.slow, kept: Boolean(this.copy && !this.copy.broken), editable: mayEdit && loaded && !refusal };
    if ((Object.keys(next) as (keyof ScriptState)[]).every((key) => next[key] === this.state[key])) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  };

  // --- The connection -------------------------------------------------------------------------------

  private onStatus(connected: boolean): void {
    if (connected) {
      // What others have written in the meantime is not in here yet.
      if (this.away && !this.synced && Date.now() - this.away.since >= AWAY_MS) this.away.mine = this.script.version();
      return;
    }
    if (!this.synced) return;
    // It can take a while until it is clear that there is no connection any more.
    if (can(this.role, 'edit') && !this.refusal) this.away = { since: this.heard, base: this.agreed() };
    this.synced = false;
    this.refresh();
  }

  private onSynced(): void {
    this.synced = this.everSynced = true;
    this.slow = false;
    this.marks = [];
    this.mark();
    this.refresh();
    void this.compare();
    void this.sendStrays();
  }

  /** The server has let go of the script. It does not hang up when it does that, so that is up to this side. */
  private onDropped(): void {
    const { webSocket } = this.provider.configuration.websocketProvider;
    if (webSocket?.readyState === WebSocket.OPEN) webSocket.close();
  }

  /** Tell the server how far this page is. It answers when everything up to here is stored. */
  private readonly mark = (): void => {
    if (this.markTimer) clearTimeout(this.markTimer);
    this.markTimer = null;
    if (!this.synced) return;
    this.marks.push({ number: this.changes, written: this.written() });
    this.provider.sendStateless(JSON.stringify({ mark: this.changes } satisfies LiveMark));
  };

  private readonly onUpdate = (_update: Uint8Array, origin: unknown): void => {
    if (origin === this.provider) return;
    this.changes++;
    this.markTimer ??= setTimeout(this.mark, MARK_MS);
    if (!this.pending) {
      this.pending = true;
      void this.copy?.setPending(true);
    }
    if (!this.synced && this.away && !this.awayKept) {
      this.awayKept = true;
      void this.copy?.note('away', JSON.stringify(this.away));
    }
    this.refresh();
  };

  private onMessage(payload: string): void {
    let message: LiveMessage;
    try {
      message = JSON.parse(payload) as LiveMessage;
    } catch {
      return;
    }
    if (message.type === 'saved') this.onSaved(message.upTo);
    else if (message.type === 'store-failed') this.failed = true;
    else if (message.type === 'ended') this.end(message.reason);
    else if (message.type === 'role') {
      if (message.role === this.role) return;
      this.role = message.role;
    }
    this.refresh();
    for (const reader of [...this.readers]) reader(message);
  }

  private onSaved(upTo: number): void {
    this.failed = false;
    this.stored = Math.max(this.stored, upTo);
    const at = this.marks.findIndex(({ number }) => number === upTo);
    if (at >= 0) {
      this.sent = this.marks[at]!.written;
      this.marks.splice(0, at);
    }
    if (this.stored >= this.changes && this.pending !== false) {
      this.pending = false;
      void this.copy?.setPending(false);
    }
  }

  private onRefused(reason: string): void {
    if (REFUSALS.includes(reason)) return this.end(reason as LiveRefusal);
    // The server could not find out just now.
    this.provider.disconnect();
    this.later(TRY_AGAIN_MS, () => !this.refusal && this.connect());
  }

  private end(reason: LiveRefusal): void {
    this.refusal = reason;
    this.provider.disconnect();
    if (reason === 'no-access') void this.forget();
    this.refresh();
  }

  /** Try again, after signing in. */
  reconnect(): void {
    this.refusal = null;
    this.refresh();
    this.connect();
  }

  private connect(): void {
    // The connection before may still be closing. Then this one starts when it is gone.
    this.provider.configuration.websocketProvider.shouldConnect = true;
    void this.provider.connect();
  }

  // --- What was written here --------------------------------------------------------------------------

  /** The script without the words from here that the server may not have. */
  private agreed(): ScriptLine[] {
    const { sent, script } = this;
    return script.lines.map(({ id, element, runs, ids }) => {
      const text = runsText(runs);
      let at = 0;
      const known = ids.map(([client, clock, length]) => {
        const from = at;
        at += length;
        return text.slice(from, script.isOwn(client) ? from + Math.min(length, Math.max(0, (sent.get(client) ?? 0) - clock)) : at);
      });
      return { id, element, runs: [{ text: known.join('') }] };
    });
  }

  /** Whether there are words from this page that are not known to be stored. */
  get unsaved(): boolean {
    return this.changes > Math.max(0, this.stored);
  }

  /** How far this page has written, for each of the numbers that it writes under. */
  private written(): Map<number, number> {
    const { store } = this.doc;
    return new Map([...store.clients.keys()].filter((client) => this.script.isOwn(client)).map((client) => [client, Y.getState(store, client)]));
  }

  /** The lines with words from this page that the server may not have, as they are shown. */
  unsent(): string {
    if (!this.unsaved) return '';
    const { sent, script } = this;
    const profile = getProfile(this.project.formatProfile);
    return script.lines
      .filter(({ ids }) => ids.some(([client, clock, length]) => script.isOwn(client) && clock + length > (sent.get(client) ?? 0)))
      .map(({ element, runs }) => shownText(profile, element, runsText(runs)))
      .join('\n');
  }

  /** Keep a version of what this person had, for everybody to look up in History. */
  private async keep(lines: readonly ScriptLine[]): Promise<boolean> {
    return (await api<{ kept: boolean }>(`/projects/${this.project.id}/snapshots/own`, { method: 'POST', body: { lines } })).kept;
  }

  /** Before this page starts again with another edition of the script. Says whether a version was kept. */
  async keepUnsent(): Promise<boolean> {
    if (!this.unsaved) return false;
    const kept = await this.keep(this.script.version());
    await this.forget();
    return kept;
  }

  /** Take the copy of the script out of this browser. */
  async forget(): Promise<void> {
    const { copy } = this;
    this.copy = null;
    this.refresh();
    await copy?.clear();
  }

  /** After being away: whether others have changed the same lines. */
  private async compare(): Promise<void> {
    const { away } = this;
    this.away = null;
    if (this.awayKept) void this.copy?.note('away', null);
    this.awayKept = false;
    if (!away?.mine) return;
    const count = changedByBoth(away.base, away.mine, this.script.version());
    if (!count) return;
    const inHistory = await this.keep(away.mine).catch(() => false);
    const lines = count === 1 ? 'one line' : `${count} lines`;
    this.tell({
      text: `While you were offline, somebody else changed ${lines} that you changed too. The script has the changes of both of you, so please read ${count === 1 ? 'it' : 'them'} again.${inHistory ? ' Your own copy is in History.' : ''}`,
      inHistory,
    });
  }

  /** Words in this browser that belong to the script as it was before an update or before a backup was put back. */
  private async sendStrays(): Promise<void> {
    if (this.lookedForStrays || !can(this.role, 'edit')) return;
    this.lookedForStrays = true;
    let kept = false;
    for (const { old, update, remove } of await strayCopies(this.project.id, this.project.edition)) {
      try {
        if (old) kept = (await api<{ kept: boolean }>(`/projects/${this.project.id}/snapshots/old-copy`, { method: 'POST', body: { update: base64(update) } })).kept || kept;
        else {
          const doc = new Y.Doc();
          Y.applyUpdate(doc, update);
          kept = (await this.keep(new ScriptDoc(doc).version())) || kept;
        }
        remove();
      } catch (error) {
        console.error('A copy in this browser could not be sent yet', error);
      }
    }
    if (kept) this.tell({ text: 'This browser had words that never reached the server. They are in History as a version of their own.', inHistory: true });
  }

  // --- The page ----------------------------------------------------------------------------------------

  /** Say who is here. Again when the page comes back out of the browser's memory. */
  private readonly introduce = (): void => {
    const { awareness } = this.provider;
    if (!awareness) return;
    if (awareness.getLocalState() === null) awareness.setLocalState({});
    const { id, name, colour } = this.user;
    awareness.setLocalStateField('user', { id, name, color: colour });
  };

  private readonly onLeave = (event: BeforeUnloadEvent): void => {
    if (this.unsaved && !this.state.kept && !this.refusal) event.preventDefault();
  };

  private later(ms: number, work: () => void): void {
    this.timers.push(setTimeout(work, ms));
  }

  destroy(): void {
    this.timers.forEach(clearTimeout);
    if (this.markTimer) clearTimeout(this.markTimer);
    window.removeEventListener('online', this.refresh);
    window.removeEventListener('offline', this.refresh);
    window.removeEventListener('pageshow', this.introduce);
    window.removeEventListener('beforeunload', this.onLeave);
    this.doc.off('update', this.onUpdate);
    this.listeners.clear();
    this.provider.destroy();
    void this.copy?.close();
    this.script.destroy();
    this.doc.destroy();
  }
}
