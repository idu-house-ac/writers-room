// What the server sees of a browser page that has a script open: a copy of the script and a connection.
import WebSocket from 'ws';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { PAGE_RULES, type LiveMark, type LiveMessage, type ProjectDetail } from '@writers-room/shared';
import { idAt, idToText, newLineId, Pen, runsText, SCRIPT_FORMAT, ScriptDoc, type ScriptLine } from '@writers-room/shared/script';
import { loadScript } from '../src/docs';
import { until, type TestContext } from './helpers';

export interface PageOptions {
  /** What it says when it introduces itself, if that is not the right thing. */
  hello?: unknown;
  /** The name of the shared document. */
  name?: string;
  origin?: string;
  /** Another page of the same browser: they have the same number. */
  client?: number;
}

export class Page {
  readonly doc = new Y.Doc();
  readonly script = new ScriptDoc(this.doc);
  readonly messages: LiveMessage[] = [];
  readonly closed: number[] = [];
  refused: string | null = null;
  /** How often it has got the script. */
  synced = 0;
  readonly socket: HocuspocusProviderWebsocket;
  readonly provider: HocuspocusProvider;

  constructor(port: number, cookie: string | null, project: Pick<ProjectDetail, 'id' | 'edition'>, { hello, name, origin, client }: PageOptions) {
    if (client) this.doc.clientID = client;
    class BrowserSocket extends WebSocket {
      constructor(url: string, protocols?: string | string[]) {
        super(url, protocols, { headers: { ...(cookie && { cookie }), ...(origin && { origin }) } });
        // In a browser nothing happens when nobody listens.
        this.on('error', () => undefined);
      }
    }
    this.socket = new HocuspocusProviderWebsocket({ url: `ws://127.0.0.1:${port}/collab`, WebSocketPolyfill: BrowserSocket, delay: 50, minDelay: 50, jitter: false });
    this.provider = new HocuspocusProvider({
      websocketProvider: this.socket,
      name: name ?? project.id,
      document: this.doc,
      token: typeof hello === 'string' ? hello : JSON.stringify(hello ?? { v: SCRIPT_FORMAT, rules: PAGE_RULES, edition: project.edition }),
      onAuthenticationFailed: ({ reason }) => void (this.refused = reason),
      onSynced: () => void this.synced++,
      onStateless: ({ payload }) => void this.messages.push(JSON.parse(payload) as LiveMessage),
      onClose: ({ event }) => void this.closed.push(event.code),
    });
    this.provider.attach();
  }

  get texts(): string[] {
    return this.script.lines.map(({ runs }) => runsText(runs));
  }

  get reads(): string {
    return this.texts.join(' / ');
  }

  private rewrite(lines: ScriptLine[]): void {
    this.doc.transact(() => new Pen(this.script).rewrite(lines));
  }

  /** Make the script read like this. Lines keep who they are. */
  write(...texts: string[]): this {
    const { lines } = this.script;
    this.rewrite(texts.map((text, i) => ({ id: lines[i]?.id ?? newLineId(), element: lines[i]?.element ?? 'action', runs: text ? [{ text }] : [] })));
    return this;
  }

  /** Write a new line at the end. */
  add(text: string): this {
    this.rewrite([...this.script.version(), { id: newLineId(), element: 'action', runs: [{ text }] }]);
    return this;
  }

  /** Write a new line at the end that does not get through to the server. */
  lose(text: string): this {
    const lines = [...this.script.version(), { id: newLineId(), element: 'action' as const, runs: [{ text }] }];
    // What comes from the server is not sent there.
    this.doc.transact(() => new Pen(this.script).rewrite(lines), this.provider);
    return this;
  }

  /** Take out all lines but these. */
  keep(which: (row: number) => boolean): this {
    this.rewrite(this.script.version().filter((_line, row) => which(row)));
    return this;
  }

  /** What a comment on these words is attached to. */
  anchors(row: number, from: number, to: number) {
    const { ids, runs } = this.script.lines[row]!;
    return { anchorStart: idToText(idAt(ids, from)!), anchorEnd: idToText(idAt(ids, to - 1)!), quotedText: runsText(runs).slice(from, to) };
  }

  /** Say how far this page is; the server answers when everything until now is stored. */
  mark(n: number): void {
    const written = this.script.own.map((client): [number, number] => [client, Y.getState(this.doc.store, client)]);
    this.provider.sendStateless(JSON.stringify({ mark: n, written } satisfies LiveMark));
  }

  heard<T extends LiveMessage['type']>(type: T): Extract<LiveMessage, { type: T }>[] {
    return this.messages.filter((message) => message.type === type) as Extract<LiveMessage, { type: T }>[];
  }

  /** How far this page knows its words to be stored. */
  get savedUpTo(): number {
    return this.heard('saved').at(-1)?.upTo ?? -1;
  }

  /**
   * Wait until everything up to this mark is stored. Like the real page, it asks again when it had to connect
   * again: that happens when it comes just while the server puts the script away after the last page before it.
   */
  async stored(n: number): Promise<void> {
    let asked = 0;
    await until('it is stored', () => {
      if (asked < this.synced) this.mark(n);
      asked = this.synced;
      return this.savedUpTo === n;
    });
  }

  close(): void {
    this.provider.destroy();
    this.socket.destroy();
  }
}

/** Open a script and wait until it is there, or until that is refused. */
export async function openPage(ctx: TestContext, cookie: string | null, project: Pick<ProjectDetail, 'id' | 'edition'>, options: PageOptions = {}): Promise<Page> {
  const page = new Page(await ctx.port(), cookie, project, options);
  await until('the page has the script or was refused', () => page.synced || page.refused !== null);
  return page;
}

/** How a script reads in the database. */
export async function storedText(ctx: TestContext, projectId: string): Promise<string> {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, (await loadScript(ctx.db, projectId)).state);
  return new ScriptDoc(doc).lines.map(({ runs }) => runsText(runs)).join(' / ');
}
