// A script that is open in this page: the shared document, the connection to the server and the copy
// in this browser. It knows what can be said about them: "Saved" only when the server has stored
// everything that was written here.
import * as Y from 'yjs';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import type { EditorView } from '@tiptap/pm/view';
import { can, getProfile, PAGE_RULES, shownText, TITLE_PAGE_FIELDS, TITLE_PAGE_LABELS, titlePageOf, titlePageText, type CurrentUser, type LiveHello, type LiveMark, type LiveMessage, type LiveRefusal, type PageSetup, type ProjectDetail, type Role, type TitlePage, type TitlePageField } from '@writers-room/shared';
import { SCRIPT_FORMAT, ScriptDoc, runsText, type ScriptLine } from '@writers-room/shared/script';
import { api } from '../api';
import { lastPersonIsGone, LEAVING } from '../lib/signOut';
import { BrowserCopy, keptScripts, onlyForOthers, strayCopies, type StrayCopy } from './browserCopy';
import { PatientProvider } from './patience';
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
  /** It is out of date as soon as this person has another role, or may edit the script. */
  until?: 'other role' | 'editing';
}

/** After this long without an answer from the server, the page says so. */
const SLOW_MS = 10_000;
/** Being away for less than this is a part of writing together. */
const AWAY_MS = 30_000;
const TRY_AGAIN_MS = 5_000;
/** Without this, a page can take half a minute to notice that the server is back. */
const CONNECT_AGAIN = { maxDelay: TRY_AGAIN_MS };
/** A new connection on which the server has not said anything for so long is dead. */
const SILENT_MS = 30_000;
/** While somebody is typing, the server is told this often how far they are. */
const MARK_MS = 400;
/** After this long, a page that is being closed is gone, and what was written in it is in this browser. */
const CLOSING_MS = 1_000;

const REFUSALS: Record<LiveRefusal, true> = { 'update-required': true, 'other-edition': true, 'not-in-backup': true, 'not-converted': true, 'signed-out': true, 'other-person': true, 'account-closed': true, 'no-access': true };

/** What is noted for one person is not for the next one who uses this browser. */
const noteOf = (what: 'away' | 'untold', { id }: CurrentUser): string => `${what}-${id}`;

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

/** Whether a field of the title page reads differently from what this person had made of it, because others have changed it too. */
export const titleChangedByBoth = (base: TitlePage | null, mine: TitlePage | null, merged: TitlePage | null): boolean =>
  TITLE_PAGE_FIELDS.some((field) => {
    const [was, had, is] = [base, mine, merged].map((page) => page?.[field] ?? '');
    return had !== was && had !== is;
  });

/** The fields of the title page and the lines with letters of this kind, as they are shown. */
function wordsWith(script: ScriptDoc, setup: PageSetup, letters: (client: number, end: number) => boolean): string {
  const profile = getProfile(setup);
  const fields = TITLE_PAGE_FIELDS.filter((field) => script.titlePieces(field).some(({ client, clock, text }) => letters(client, clock + text.length)));
  const lines = script.lines.filter(({ ids }) => ids.some(([client, clock, length]) => letters(client, clock + length)));
  return [
    ...fields.map((field) => `Title page, ${TITLE_PAGE_LABELS[field]}: ${titlePageText(field, script.titleField(field))}`),
    ...lines.map(({ element, runs }) => shownText(profile, element, runsText(runs))),
  ].join('\n');
}

function scriptIn({ update }: StrayCopy): ScriptDoc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return new ScriptDoc(doc);
}

const readingOf = (script: ScriptDoc): Contents => ({ lines: script.version(), titlePage: script.titlePage() });

/** The whole script of a copy, and its title page. */
export const contentsOf = (copy: StrayCopy): Contents => readingOf(scriptIn(copy));

/** The lines in a copy with words of this person that the server may not have. */
export function unsentWords(copy: StrayCopy, by: string): string {
  const stored = new Map(copy.unsent.flatMap((note) => (note.by === by ? note.stored : [])));
  return stored.size ? wordsWith(scriptIn(copy), copy.project, (client, end) => end > (stored.get(client) ?? Infinity)) : '';
}

/** What a script reads like. */
export interface Contents {
  lines: ScriptLine[];
  /** Null as long as nobody has written in one. */
  titlePage: TitlePage | null;
}

interface Away {
  /** When this page last heard from the server. */
  since: number;
  /** The script as both sides had it then. */
  base: Contents;
  /** What this person had made of it when it returned. */
  mine?: Contents;
}

/** Such a note as this browser keeps it. Before there were title pages, only the lines were in it. */
type AwayNote = Omit<Away, 'base' | 'mine'> & { base: Contents | ScriptLine[]; mine?: Contents | ScriptLine[] };

function awayOf(note: AwayNote | null): Away | null {
  if (!note) return null;
  const whole = (contents: Contents | ScriptLine[]): Contents => (Array.isArray(contents) ? { lines: contents, titlePage: null } : contents);
  return { since: note.since, base: whole(note.base), ...(note.mine && { mine: whole(note.mine) }) };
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

  /** This browser had words from an earlier page, and the server has not said yet that it has them. */
  private inherited: boolean;
  /** Changes made in this page are numbered. */
  private changes = 0;
  /** Up to which number the server has stored them. Before its first answer nothing is known. */
  private stored = -1;
  /** The numbers that the server was told on this connection, with how far this page had written by then. */
  private marks: { number: number; written: Map<number, number> }[] = [];
  private markTimer: ReturnType<typeof setTimeout> | null = null;
  private silence: ReturnType<typeof setTimeout> | null = null;
  /** How far this page had written when the server last had everything from here. */
  private sent = new Map<number, number>();

  /** The copy in this browser says that it has words of this page which the server may not have, for so many numbers that the page writes under; null = not looked. */
  private noted: number | null = null;
  private awayKept: boolean;
  /** Not null while this page gets a new copy. */
  private renewing: Promise<void> | null = null;
  private lookedForStrays = false;
  private readonly timers: ReturnType<typeof setTimeout>[] = [];

  private constructor(
    private readonly doc: Y.Doc,
    readonly project: Pick<ProjectDetail, 'id' | 'edition' | 'title' | 'formatProfile' | 'headingSpace'>,
    private readonly user: CurrentUser,
    /** As the server has said last. */
    public role: Role,
    private copy: BrowserCopy | null,
    private away: Away | null,
    /**
     * The copy, when it may have words that did not reach the server before this person became somebody who may
     * not edit, or that somebody else has written in this browser. They must not look as if they were in the script, so
     * this page does without the copy.
     */
    private readonly held: { copy: BrowserCopy; doc: Y.Doc; looked?: boolean } | null,
  ) {
    this.script = new ScriptDoc(doc);
    this.binding = new ScriptBinding(this.script, { hear: (host) => hearCaret(host as EditorView), steady: (host, ...rest) => keepSteady(host as EditorView, ...rest) });
    this.undo = new ScriptUndo(this.binding);
    this.inCopy = this.script.lines.length > 0;
    this.inherited = Boolean(copy?.hadPending);
    this.awayKept = Boolean(away);
    // Until the server answers, this page does not know what others have written since.
    if (this.inCopy) this.away ??= { since: Date.now(), base: readingOf(this.script) };
    const hello: LiveHello = { v: SCRIPT_FORMAT, rules: PAGE_RULES, edition: project.edition, user: user.id };
    this.provider = new PatientProvider(
      {
        url: collabUrl(),
        ...CONNECT_AGAIN,
        name: project.id,
        document: doc,
        // Who this is, the server knows from the session cookie. That can be somebody else by now.
        token: JSON.stringify(hello),
        onStatus: ({ status }) => {
          if (status !== 'connected') this.expectWord(status === 'connecting');
          this.onStatus(status === 'connected');
        },
        onMessage: () => {
          this.heard = Date.now();
          this.expectWord(false);
        },
        onSynced: () => this.onSynced(),
        onClose: () => this.onDropped(),
        onAuthenticationFailed: ({ reason }) => this.onRefused(reason),
        onStateless: ({ payload }) => this.onMessage(payload),
      },
      () => this.binding.composing,
    );
    this.introduce();
    doc.on('update', this.onUpdate);
    window.addEventListener('online', this.refresh);
    window.addEventListener('offline', this.refresh);
    window.addEventListener('pageshow', this.introduce);
    window.addEventListener('focus', this.onReturn);
    for (const event of ['beforeunload', LEAVING]) window.addEventListener(event, this.onLeave);
    this.later(SLOW_MS, () => {
      this.slow = !this.everSynced;
      this.refresh();
    });
    this.refresh();
  }

  static async open(project: ProjectDetail, user: CurrentUser): Promise<OpenScript> {
    let doc = new Y.Doc();
    let open: OpenScript | null = null;
    await lastPersonIsGone();
    let copy = await BrowserCopy.open(project.id, project.edition, doc, user.id, () => open?.refresh());
    if (!copy?.ofSomebodyElse) void copy?.belongsTo(project, user);
    let held: OpenScript['held'] = null;
    if (copy?.hadPending && (copy.ofSomebodyElse || !can(project.myRole, 'edit'))) {
      held = { copy, doc };
      copy = null;
      doc = new Y.Doc();
    }
    // The version before this one did not say for whom these notes are. This loop can go with the next version.
    for (const name of ['away', 'untold'] as const) {
      const old = await copy?.readNote(name);
      if (old) await copy?.note(noteOf(name, user), old).then(() => copy?.note(name, null));
    }
    const note = async <T>(name: Parameters<typeof noteOf>[0]): Promise<T | null> => {
      try {
        return JSON.parse((await copy?.readNote(noteOf(name, user))) ?? 'null') as T | null;
      } catch {
        return null;
      }
    };
    open = new OpenScript(doc, project, user, project.myRole, copy, awayOf(await note<AwayNote>('away')), held);
    for (const notice of (await note<Notice[]>('untold')) ?? []) open.tell(notice);
    void copy?.note(noteOf('untold', user), null);
    return open;
  }

  get presence(): Presence {
    return this.provider.awareness!;
  }

  /** Somebody who may edit again has to open the script anew. Then the page has its copy, and what was held back goes in. */
  get withoutCopy(): boolean {
    return this.held !== null;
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

  /** The library only looks after a connection when the server has said something on it, and would wait for that for ever. */
  private expectWord(waiting: boolean): void {
    if (this.silence) clearTimeout(this.silence);
    this.silence = waiting ? setTimeout(() => this.provider.configuration.websocketProvider.onClose({ event: { code: 4408, reason: 'silent' } as CloseEvent }), SILENT_MS) : null;
  }

  private onStatus(connected: boolean): void {
    if (connected) {
      // What others have written in the meantime is not in here yet.
      if (this.away && !this.synced) this.away.mine = Date.now() - this.away.since >= AWAY_MS ? readingOf(this.script) : undefined;
      return;
    }
    if (!this.synced) return;
    // It can take a while until it is clear that there is no connection any more.
    if (can(this.role, 'edit') && !this.refusal) this.away = { since: this.heard, base: this.agreed() };
    this.synced = false;
    // When the library gives up a connection that has gone silent, it forgets to tell its other half, which
    // would never say again that it is in sync.
    this.provider.onClose();
    this.refresh();
  }

  private onSynced(): void {
    this.synced = this.everSynced = true;
    this.slow = false;
    this.marks = [];
    this.mark();
    this.refresh();
    if (this.copy?.broken) this.renewing ??= this.renewCopy().finally(() => (this.renewing = null));
    void this.takeOver();
    void this.compare();
    void this.sendStrays();
    void this.lookIntoHeld();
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
    const written = this.written();
    this.marks.push({ number: this.changes, written });
    this.provider.sendStateless(JSON.stringify({ mark: this.changes, written: [...written] } satisfies LiveMark));
  };

  private readonly onUpdate = (_update: Uint8Array, origin: unknown): void => {
    if (origin === this.provider) return;
    this.changes++;
    this.markTimer ??= setTimeout(this.mark, MARK_MS);
    if (this.noted !== this.script.own.length) this.noteUnsent();
    if (!this.synced && this.away) {
      // Connected, but still without what the others have written.
      if (this.away.mine) this.away.mine = readingOf(this.script);
      if (!this.awayKept) void this.copy?.note(noteOf('away', this.user), JSON.stringify(this.away));
      this.awayKept = true;
    }
    this.refresh();
  };

  private noteUnsent(): void {
    const { own } = this.script;
    this.noted = own.length;
    void this.copy?.setUnsent({ by: this.user.id, stored: own.map((client) => [client, this.sent.get(client) ?? 0]) });
  }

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
    // Somebody who may not edit has sent nothing, and hears that nothing is missing.
    if (this.stored < this.changes || !can(this.role, 'edit')) return;
    this.inherited = false;
    if (this.noted === 0) return;
    this.noted = 0;
    void this.copy?.setUnsent(null);
  }

  private onRefused(reason: string): void {
    if (Object.hasOwn(REFUSALS, reason)) return this.end(reason as LiveRefusal);
    // The server could not find out just now.
    this.provider.disconnect();
    this.later(TRY_AGAIN_MS, () => !this.refusal && this.connect());
  }

  /** This page has nothing to say to the server any more, or not for whoever is signed in now. */
  end(reason: LiveRefusal): void {
    this.refusal = reason;
    this.provider.disconnect();
    // Somebody who was removed does not keep the script, but can still take along what the server never got.
    if ((reason === 'no-access' || reason === 'account-closed') && !this.unsaved) void this.forget();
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
  private agreed(): Contents {
    const { sent, script } = this;
    const known = (client: number, clock: number, length: number) => (script.isOwn(client) ? Math.min(length, Math.max(0, (sent.get(client) ?? 0) - clock)) : length);
    const field = (name: TitlePageField) => titlePageText(name, script.titlePieces(name).map(({ client, clock, text }) => text.slice(0, known(client, clock, text.length))).join(''));
    const titlePage = script.titlePage() && titlePageOf(Object.fromEntries(TITLE_PAGE_FIELDS.map((name) => [name, field(name)])));
    const lines = script.lines.map(({ id, element, runs, ids }) => {
      const text = runsText(runs);
      let at = 0;
      const parts = ids.map(([client, clock, length]) => {
        const from = at;
        at += length;
        return text.slice(from, from + known(client, clock, length));
      });
      return { id, element, runs: [{ text: parts.join('') }] };
    });
    return { lines, titlePage };
  }

  /** Whether there are words in here, from this page or an earlier one in this browser, that are not known to be stored. */
  get unsaved(): boolean {
    return this.inherited || this.changes > Math.max(0, this.stored);
  }

  /** Whether there are such words, and they can still get to the server from here. */
  private get sending(): boolean {
    return this.unsaved && !this.refusal && can(this.role, 'edit');
  }

  /** How far this page has written, for each of the numbers that it writes under. */
  private written(): Map<number, number> {
    const { store } = this.doc;
    return new Map(this.script.own.map((client) => [client, Y.getState(store, client)]));
  }

  /** The fields of the title page and the lines with words from this page that the server may not have, as they are shown. */
  unsent(): string {
    if (!this.unsaved) return '';
    const { sent, script } = this;
    return wordsWith(script, this.project, (client, end) => script.isOwn(client) && end > (sent.get(client) ?? 0));
  }

  /** What another page in this browser had not sent when it was closed goes in with what is written here. */
  private async takeOver(): Promise<void> {
    if (can(this.role, 'edit') && (await this.copy?.takeOver().catch(() => false))) this.sendTheirs();
  }

  /** With a number of their own: when the server answers to it, it has them. Then the note of that page goes away, too. */
  private sendTheirs(): void {
    this.inherited = true;
    this.noted = null;
    this.changes++;
    this.mark();
    this.refresh();
  }

  /**
   * Signing out takes the copies out of this browser, also those of pages that are still open. When the same person has signed
   * in again over this page, it gets a new one. It is not opened anew for that: they may be typing in it already.
   */
  private async renewCopy(): Promise<void> {
    const { id, edition } = this.project;
    await lastPersonIsGone();
    const there = (await keptScripts()).find((kept) => kept.id === id && kept.edition === edition);
    // Somebody else can have written here in the meantime. As in `held`, this page then does without a copy.
    if (there?.unsent.length && (onlyForOthers(there, this.user.id) || !can(this.role, 'edit'))) return;
    const copy = await BrowserCopy.open(id, edition, this.doc, this.user.id, () => this.refresh());
    if (!copy) return;
    if (this.doc.isDestroyed) return copy.close();
    this.copy = copy;
    void copy.belongsTo(this.project, this.user);
    // The whole script is in there now, with what was written here until now. The notes about that are not.
    const behind = this.unsaved;
    this.noted = null;
    if (copy.hadPending) this.sendTheirs();
    if (behind) this.noteUnsent();
    this.refresh();
  }

  /** Somebody comes back to this page, perhaps because they have closed another one. That takes a moment. */
  private readonly onReturn = (): void => this.later(CLOSING_MS, () => this.synced && void this.takeOver());

  /** Keep a version of what this person had, for everybody to look up in History. */
  private async keep({ lines, titlePage }: Contents): Promise<boolean> {
    return (await api<{ kept: boolean }>(`/projects/${this.project.id}/snapshots/own`, { method: 'POST', body: { lines, titlePage } })).kept;
  }

  /**
   * Before this page starts again with the script from a backup: what is newer than the backup is only
   * here, even if all of it had been saved. Says whether there was something to keep.
   */
  async keepOwn(): Promise<boolean> {
    const now = readingOf(this.script);
    const kept = can(this.role, 'edit') && now.lines.length > 0 && (await this.keep(now));
    await this.forget();
    return kept;
  }

  /** Take the copy of the script out of this browser. */
  async forget(): Promise<void> {
    if (this.renewing) await this.renewing;
    const { copy } = this;
    this.copy = null;
    this.refresh();
    await copy?.clear();
  }

  /** After being away: whether others have changed the same lines. */
  private async compare(): Promise<void> {
    const { away } = this;
    this.away = null;
    if (this.awayKept) void this.copy?.note(noteOf('away', this.user), null);
    this.awayKept = false;
    if (!away?.mine) return;
    const { base, mine } = away;
    const merged = readingOf(this.script);
    const count = changedByBoth(base.lines, mine.lines, merged.lines);
    const title = titleChangedByBoth(base.titlePage, mine.titlePage, merged.titlePage);
    if (!count && !title) return;
    const inHistory = await this.keep(mine).catch(() => false);
    const lines = count && (count === 1 ? 'one line' : `${count} lines`);
    const what = [lines, title && 'the title page'].filter(Boolean).join(' and ');
    this.tell({
      text: `While you were offline, somebody else changed ${what} that you changed too. The script has the changes of both of you, so please read ${count > 1 || (count && title) ? 'them' : 'it'} again.${inHistory ? ' Your own copy is in History.' : ''}`,
      inHistory,
    });
  }

  /** What is only in this browser, in a copy from before an update or before a backup was put back. */
  private async sendStrays(): Promise<void> {
    if (this.lookedForStrays || !can(this.role, 'edit')) return;
    this.lookedForStrays = true;
    const kept = new Set<string>();
    for (const copy of await strayCopies(this.project.id, this.project.edition)) {
      if (onlyForOthers(copy, this.user.id)) continue;
      const { old, update, remove } = copy;
      try {
        if (old) {
          const answer = await api<{ kept: boolean }>(`/projects/${this.project.id}/snapshots/old-copy`, { method: 'POST', body: { update: base64(update) } });
          if (answer.kept) kept.add('This browser had words that never reached the server. They are in History as a version of their own.');
        } else if (!Y.snapshotContainsUpdate(Y.snapshot(this.doc), update)) {
          if (await this.keep(contentsOf(copy))) kept.add('This script was put back from a backup. What this browser had of it is in History as a version of its own.');
        }
        remove();
      } catch (error) {
        console.error('A copy in this browser could not be sent yet', error);
      }
    }
    for (const text of kept) this.tell({ text, inHistory: true });
  }

  /** Words that may not go in from this page, unless the server has got them after all. */
  private async lookIntoHeld(): Promise<void> {
    const { held } = this;
    if (!held || held.looked) return;
    held.looked = true;
    if (Y.snapshotContainsUpdate(Y.snapshot(this.doc), Y.encodeStateAsUpdate(held.doc))) await held.copy.setUnsent(null);
    else if (held.copy.ofSomebodyElse) {
      this.tell({ text: 'Somebody else has used this browser and has written words in this script that never reached the server. They go in when that person signs in here and opens it.' });
    } else {
      const words = wordsWith(new ScriptDoc(held.doc), this.project, (client, end) => end > Y.getState(this.doc.store, client));
      this.tell({
        text: `This browser has ${words ? 'words' : 'changes'} of yours that never reached the server, and you can no longer edit this script. They stay in this browser and go in if you can edit it again.`,
        ...(words && { words }),
        until: 'editing',
      });
    }
    await held.copy.close();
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

  private readonly onLeave = (event: Event): void => {
    // Over somebody who is signed out stands that their words are sent once they have signed in again.
    if ((this.sending || (this.unsaved && this.refusal === 'signed-out')) && !this.state.kept) event.preventDefault();
  };

  private later(ms: number, work: () => void): void {
    this.timers.push(setTimeout(work, ms));
  }

  /** The script has been left. What the server does not have yet is still sent, however long that takes. */
  destroy(): void {
    this.listeners.clear();
    window.removeEventListener('focus', this.onReturn);
    if (!this.sending) return this.close();
    window.removeEventListener('pageshow', this.introduce);
    this.provider.awareness!.setLocalState(null);
    const stop = this.subscribe(() => {
      if (this.sending) return;
      stop();
      setTimeout(() => this.close());
    });
  }

  private close(): void {
    // Whoever opens the script next in this browser hears what nobody was here for.
    if (this.untold.length) void this.copy?.note(noteOf('untold', this.user), JSON.stringify(this.untold));
    this.timers.forEach(clearTimeout);
    if (this.markTimer) clearTimeout(this.markTimer);
    this.expectWord(false);
    window.removeEventListener('online', this.refresh);
    window.removeEventListener('offline', this.refresh);
    window.removeEventListener('pageshow', this.introduce);
    for (const event of ['beforeunload', LEAVING]) window.removeEventListener(event, this.onLeave);
    this.doc.off('update', this.onUpdate);
    this.provider.destroy();
    void this.copy?.close();
    void this.held?.copy.close();
    this.script.destroy();
    this.doc.destroy();
  }
}
